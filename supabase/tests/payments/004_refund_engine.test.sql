-- pgTAP: refund engine on the MOCK provider (migration 0044): api.request_refund, api.mark_refund_pending, api.apply_refund_processed,
-- api.apply_refund_failed, payments.list_open_refunds, api.dev_process_mock_refunds (DEV ONLY), late-capture refund with a pending ledger entry.
-- Spec: docs/05-system-design.md s16 (two-phase refund entries), s17, s29; docs/DBSCHEMA.md 4.1, 12, 13.
-- Orders are placed through the real api.place_order (prepaid) and paid through api.create_payment_intent + api.dev_simulate_payment as the
-- customer; the refund functions are then called as the migrating role (postgres), which is how definer functions and the worker call them.
-- Results go to a temp table so assertions run as the migrating role. Fixtures roll back. Ids are hex uuids prefixed 6x.
-- U1 order O1: request / replay / conflict / cap.   U2 O2: pending -> processed.   U3 O3: pending -> failed, cap freed.
-- U4 O4: dev_process_mock_refunds.   U5 O5: intent never captured.   U6 O6: late capture without stock.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Fixtures (as the migrating role)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
grant all on res to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('56000000-0000-7000-8000-000000000001', '0c000000-0000-7000-8000-0000000000a1', 'Ref One', 'Ref One Pvt Ltd', 'ref-s1', 'A', '08AAAAA0061A1Z5', '08', 'approved', 'enabled', now(), '0c000000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('66000000-0000-7000-8000-000000000001', '56000000-0000-7000-8000-000000000001', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('56000000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('76000000-0000-7000-8000-000000000001', 'ref-cat', 'Refund Category', 'ref-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d6000000-0000-7000-8000-000000000001', '56000000-0000-7000-8000-000000000001', '76000000-0000-7000-8000-000000000001', 'Blue vase', '6913', 'published'),
  ('d6000000-0000-7000-8000-000000000002', '56000000-0000-7000-8000-000000000001', '76000000-0000-7000-8000-000000000001', 'Clay pot',  '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a6000000-0000-7000-8000-000000000001', 'd6000000-0000-7000-8000-000000000001', 'RA', 'ready', 60000),
  ('b6000000-0000-7000-8000-000000000001', 'd6000000-0000-7000-8000-000000000002', 'RC', 'ready', 20000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e6000000-0000-7000-8000-000000000001', 'd6000000-0000-7000-8000-000000000001', '56000000-0000-7000-8000-000000000001', 'ref-l1', 'live'),
  ('e6000000-0000-7000-8000-000000000002', 'd6000000-0000-7000-8000-000000000002', '56000000-0000-7000-8000-000000000001', 'ref-l2', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a6000000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0c000000-0000-7000-8000-0000000000a2'),
  ('b6000000-0000-7000-8000-000000000001', 20000, 20000, tstzrange(now() - interval '1 day', null, '[)'), '0c000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a6000000-0000-7000-8000-000000000001', '66000000-0000-7000-8000-000000000001', '56000000-0000-7000-8000-000000000001', 100, '0c000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('b6000000-0000-7000-8000-000000000001', '66000000-0000-7000-8000-000000000001', '56000000-0000-7000-8000-000000000001', 5, '0c000000-0000-7000-8000-0000000000a2');

-- customers U1..U6 (c6000001..c6000006), one address and one cart each
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad6' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('c6' || lpad(n::text, 6, '0') || '-0000-7000-8000-000000000001')::uuid,
       'U' || n || ' Home', '+91999960000' || n, n || ' Main Road', 'Jaipur', '08', '302001'
  from generate_series(1, 6) n;
insert into cart.cart (id, user_id, pincode)
select ('ca6' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('c6' || lpad(n::text, 6, '0') || '-0000-7000-8000-000000000001')::uuid, '302001'
  from generate_series(1, 6) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb6' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('ca6' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid,
       case when n = 6 then 'b6000000-0000-7000-8000-000000000001' else 'a6000000-0000-7000-8000-000000000001' end::uuid,
       '56000000-0000-7000-8000-000000000001', 1, '{}', case when n = 6 then 20000 else 50000 end
  from generate_series(1, 6) n;

-- dev marker (dev_simulate_payment needs it); removed and restored again in section I
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange('2026-01-01+00', null),
        '00000000-0000-7000-8000-000000000001', 'pgTAP dev marker')
on conflict do nothing;

-- ============================================================================
-- B. Orders and captured payments (U1..U4 captured, U5 intent only, U6 intent then late capture later)
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6000001-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-rf-1', 'prepaid', 'ad600001-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6000002-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-rf-2', 'prepaid', 'ad600002-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6000003-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-rf-3', 'prepaid', 'ad600003-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6000004-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-rf-4', 'prepaid', 'ad600004-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6000005-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p5', api.place_order('k-rf-5', 'prepaid', 'ad600005-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6000006-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p6', api.place_order('k-rf-6', 'prepaid', 'ad600006-0000-7000-8000-000000000001');
insert into res select 'i6', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p6'), 'k-rf-pi-6');

select set_config('request.jwt.claims', '{"sub":"c6000001-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i1', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'k-rf-pi-1');
insert into res select 'c1', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'captured');
select set_config('request.jwt.claims', '{"sub":"c6000002-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i2', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'k-rf-pi-2');
insert into res select 'c2', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'captured');
select set_config('request.jwt.claims', '{"sub":"c6000003-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i3', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p3'), 'k-rf-pi-3');
insert into res select 'c3', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p3'), 'captured');
select set_config('request.jwt.claims', '{"sub":"c6000004-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i4', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p4'), 'k-rf-pi-4');
insert into res select 'c4', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p4'), 'captured');
select set_config('request.jwt.claims', '{"sub":"c6000005-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i5', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p5'), 'k-rf-pi-5');
reset role;

select is((select string_agg(r ->> 'result', ',' order by tag) from res where tag in ('c1', 'c2', 'c3', 'c4')), 'captured,captured,captured,captured',
          'B. four orders are paid (captured)');
select is((select i.status from payments.payment_intent i where i.id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i5')), 'created',
          'B. the fifth intent is not captured');

-- ============================================================================
-- C. Privileges
-- ============================================================================
select has_function('api', 'request_refund', array['uuid', 'text', 'bigint', 'uuid', 'text']::name[], 'C. api.request_refund exists');
select has_function('api', 'mark_refund_pending', array['uuid', 'text']::name[], 'C. api.mark_refund_pending exists');
select has_function('api', 'apply_refund_processed', array['text', 'text']::name[], 'C. api.apply_refund_processed exists');
select has_function('api', 'apply_refund_failed', array['text', 'text', 'text']::name[], 'C. api.apply_refund_failed exists');
select has_function('payments', 'list_open_refunds', array['integer']::name[], 'C. payments.list_open_refunds exists');
select has_function('api', 'dev_process_mock_refunds', array[]::name[], 'C. api.dev_process_mock_refunds exists');
select is(has_function_privilege(r.role, f.sig, 'EXECUTE'), false, 'C. ' || r.role || ' cannot execute ' || f.sig)
  from (values ('api.request_refund(uuid,text,bigint,uuid,text)'), ('api.mark_refund_pending(uuid,text)'), ('api.apply_refund_processed(text,text)'),
               ('api.apply_refund_failed(text,text,text)'), ('payments.list_open_refunds(int)'), ('api.dev_process_mock_refunds()')) as f(sig)
 cross join (values ('anon'), ('authenticated'), ('service_role')) as r(role);
select is(has_function_privilege('r_worker', f.sig, 'EXECUTE'), true, 'C. r_worker can execute ' || f.sig)
  from (values ('api.request_refund(uuid,text,bigint,uuid,text)'), ('api.mark_refund_pending(uuid,text)'), ('api.apply_refund_processed(text,text)'),
               ('api.apply_refund_failed(text,text,text)'), ('payments.list_open_refunds(int)'), ('api.dev_process_mock_refunds()')) as f(sig);
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                       where p.oid in ('api.request_refund(uuid,text,bigint,uuid,text)'::regprocedure, 'api.mark_refund_pending(uuid,text)'::regprocedure,
                                       'api.apply_refund_processed(text,text)'::regprocedure, 'api.apply_refund_failed(text,text,text)'::regprocedure,
                                       'payments.list_open_refunds(int)'::regprocedure, 'api.dev_process_mock_refunds()'::regprocedure)
                         and a.grantee = 0), 'C. none is executable by PUBLIC');
select ok((select bool_and(p.prosecdef and exists (select 1 from unnest(p.proconfig) cfg where cfg = 'search_path=""')) from pg_proc p
            where p.oid in ('api.request_refund(uuid,text,bigint,uuid,text)'::regprocedure, 'api.mark_refund_pending(uuid,text)'::regprocedure,
                            'api.apply_refund_processed(text,text)'::regprocedure, 'api.apply_refund_failed(text,text,text)'::regprocedure,
                            'payments.list_open_refunds(int)'::regprocedure, 'api.dev_process_mock_refunds()'::regprocedure)),
        'C. all six are SECURITY DEFINER with search_path pinned');
-- a browser role really cannot call them (not just by ACL query)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6000001-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.request_refund(%L, 'cancel', 100)$$, (select r ->> 'payment_intent_id' from res where tag = 'i1')), '42501', null,
                 'C. an authenticated customer cannot call request_refund');
reset role;

-- ============================================================================
-- D. request_refund (O1: captured 50000)
-- ============================================================================
insert into res select 'r1', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1'), 'cancel', 20000);
select is((select r ->> 'status' from res where tag = 'r1'), 'initiated', 'D. the refund is initiated');
select is((select r ->> 'duplicate' from res where tag = 'r1'), 'false', 'D. the first call is not a duplicate');
select is((select (r ->> 'amount_paise')::bigint from res where tag = 'r1'), 20000::bigint, 'D. the response carries the amount');
select is((select f.status || '|' || f.reason || '|' || f.amount_paise || '|' || f.idempotency_key || '|' || (f.journal_key = 'refund:' || f.id::text)
             from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'r1')),
          'initiated|cancel|20000|rf_cancel_' || (select r ->> 'payment_intent_id' from res where tag = 'i1') || '_all|true',
          'D. the row: initiated, reason, amount, default idempotency key, journal_key = refund:{id}');
select is((select e.status || '|' || e.kind || '|' || e.source_type from ledger.journal_entry e where e.idempotency_key = 'refund:' || (select r ->> 'refund_id' from res where tag = 'r1')),
          'pending|refund|refund', 'D. the ledger entry is pending, kind refund');
select is((select count(*)::int from ledger.journal_line l join ledger.journal_entry e on e.id = l.entry_id and e.created_at = l.entry_created_at
            where e.idempotency_key = 'refund:' || (select r ->> 'refund_id' from res where tag = 'r1')), 2, 'D. the entry has two lines');
select is((select string_agg(a.code || ':' || l.direction || ':' || l.amount_paise, ',' order by a.code)
             from ledger.journal_line l join ledger.journal_entry e on e.id = l.entry_id and e.created_at = l.entry_created_at
             join ledger.account a on a.id = l.account_id
            where e.idempotency_key = 'refund:' || (select r ->> 'refund_id' from res where tag = 'r1')),
          'customer_order_liability:D:20000,pa_escrow_clearing:C:20000', 'D. D customer_order_liability / C pa_escrow_clearing for the amount (balanced)');
select is((select a.owner_id from ledger.journal_line l join ledger.journal_entry e on e.id = l.entry_id and e.created_at = l.entry_created_at
             join ledger.account a on a.id = l.account_id
            where e.idempotency_key = 'refund:' || (select r ->> 'refund_id' from res where tag = 'r1') and a.code = 'customer_order_liability'),
          'c6000001-0000-7000-8000-000000000001'::uuid, 'D. the liability line is on the customer''s own account');
select is((select sum(b.pending_paise)::bigint from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'customer_order_liability' and a.owner_id = 'c6000001-0000-7000-8000-000000000001'), -20000::bigint,
          'D. the pending balance of the customer account moved by the refund');
select is((select sum(b.posted_paise)::bigint from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'customer_order_liability' and a.owner_id = 'c6000001-0000-7000-8000-000000000001'), 50000::bigint,
          'D. the posted balance still shows the capture only');
select is((select count(*)::int from platform.outbox_event where event_type = 'refund.requested' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i1')), 1,
          'D. refund.requested was emitted once');
select is((select payload ->> 'refund_id' from platform.outbox_event where event_type = 'refund.requested' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i1')),
          (select r ->> 'refund_id' from res where tag = 'r1'), 'D. the event names the refund');

-- idempotent replay and conflict
insert into res select 'r1b', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1'), 'cancel', 20000);
select is((select r ->> 'refund_id' from res where tag = 'r1b'), (select r ->> 'refund_id' from res where tag = 'r1'), 'D. the replay returns the same refund');
select is((select r ->> 'duplicate' from res where tag = 'r1b'), 'true', 'D. the replay says duplicate');
select is((select count(*)::int from payments.refund where intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1')), 1, 'D. the replay created no second row');
select is((select count(*)::int from ledger.journal_entry where idempotency_key = 'refund:' || (select r ->> 'refund_id' from res where tag = 'r1')), 1, 'D. the replay posted no second ledger entry');
select is((select count(*)::int from platform.outbox_event where event_type = 'refund.requested' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i1')), 1,
          'D. the replay emitted no second event');
select throws_ok(format($$select api.request_refund(%L, 'cancel', 25000)$$, (select r ->> 'payment_intent_id' from res where tag = 'i1')),
                 'P0001', 'idempotency_conflict', 'D. the same key with another amount is idempotency_conflict');
select throws_ok(format($$select api.request_refund(%L, 'goodwill', 100, null, %L)$$, (select r ->> 'payment_intent_id' from res where tag = 'i2'), 'rf_cancel_' || (select r ->> 'payment_intent_id' from res where tag = 'i1') || '_all'),
                 'P0001', 'idempotency_conflict', 'D. the same key against another intent is idempotency_conflict');

-- cap: 20000 + 30000 = captured 50000; one more paisa is refused
insert into res select 'r1c', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1'), 'goodwill', 30000);
select is((select r ->> 'status' from res where tag = 'r1c'), 'initiated', 'D. a second partial refund up to the captured amount is accepted');
select throws_ok(format($$select api.request_refund(%L, 'claim', 1)$$, (select r ->> 'payment_intent_id' from res where tag = 'i1')),
                 'P0001', 'refund_exceeds_captured', 'D. a refund beyond the captured amount is refused');
select is((select count(*)::int from payments.refund where intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1')), 2, 'D. the refused refund left no row');

-- validation
select throws_ok(format($$select api.request_refund(%L, 'bogus', 100)$$, (select r ->> 'payment_intent_id' from res where tag = 'i2')), 'P0001', 'invalid_input', 'D. an unknown reason is invalid_input');
select throws_ok(format($$select api.request_refund(%L, 'cancel', 0)$$, (select r ->> 'payment_intent_id' from res where tag = 'i2')), 'P0001', 'invalid_input', 'D. amount 0 is invalid_input');
select throws_ok(format($$select api.request_refund(%L, 'cancel', -5)$$, (select r ->> 'payment_intent_id' from res where tag = 'i2')), 'P0001', 'invalid_input', 'D. a negative amount is invalid_input');
select throws_ok(format($$select api.request_refund(%L, 'cancel', null)$$, (select r ->> 'payment_intent_id' from res where tag = 'i2')), 'P0001', 'invalid_input', 'D. a null amount is invalid_input');
select throws_ok($$select api.request_refund(null, 'cancel', 100)$$, 'P0001', 'invalid_input', 'D. a null intent is invalid_input');
select throws_ok($$select api.request_refund('00000000-0000-7000-8000-00000000dead', 'cancel', 100)$$, 'P0001', 'not_found', 'D. an unknown intent is not_found');
select throws_ok(format($$select api.request_refund(%L, 'cancel', 100)$$, (select r ->> 'payment_intent_id' from res where tag = 'i5')), 'P0001', 'invalid_state',
                 'D. an intent that is not captured is invalid_state');
select is((select count(*)::int from payments.refund where intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i5')), 0, 'D. nothing was created for the uncaptured intent');

-- ============================================================================
-- E. mark_refund_pending (O2)
-- ============================================================================
insert into res select 'r2', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i2'), 'cancel', 10000,
                                                 'f6000000-0000-7000-8000-000000000001');
select is((select f.shipment_id from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'r2')), 'f6000000-0000-7000-8000-000000000001'::uuid,
          'E. the shipment id is stored');
select is((select f.idempotency_key from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'r2')),
          'rf_cancel_' || (select r ->> 'payment_intent_id' from res where tag = 'i2') || '_f6000000-0000-7000-8000-000000000001', 'E. the default key includes the shipment');
insert into res select 'm2', api.mark_refund_pending((select (r ->> 'refund_id')::uuid from res where tag = 'r2'), 'pa_rf_2');
select is((select r ->> 'status' from res where tag = 'm2'), 'pending', 'E. initiated -> pending');
select is((select f.status || '|' || f.pa_refund_id from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'r2')), 'pending|pa_rf_2', 'E. pa_refund_id is stored');
select is((select api.mark_refund_pending((select (r ->> 'refund_id')::uuid from res where tag = 'r2'), 'pa_rf_2') ->> 'status'), 'pending', 'E. the same pa_refund_id again is idempotent');
select throws_ok(format($$select api.mark_refund_pending(%L, 'pa_rf_other')$$, (select r ->> 'refund_id' from res where tag = 'r2')), 'P0001', 'invalid_state',
                 'E. a pending refund cannot take another pa_refund_id');
select throws_ok($$select api.mark_refund_pending('00000000-0000-7000-8000-00000000dead', 'pa_x')$$, 'P0001', 'not_found', 'E. an unknown refund is not_found');
select throws_ok(format($$select api.mark_refund_pending(%L, 'pa_rf_2')$$, (select r ->> 'refund_id' from res where tag = 'r1')), 'P0001', 'idempotency_conflict',
                 'E. a pa_refund_id that belongs to another refund is refused');
select throws_ok(format($$select api.mark_refund_pending(%L, null)$$, (select r ->> 'refund_id' from res where tag = 'r1')), 'P0001', 'invalid_input', 'E. a null pa_refund_id is invalid_input');

-- ============================================================================
-- F. apply_refund_processed (O2)
-- ============================================================================
insert into res select 'ap2', api.apply_refund_processed('mock', 'pa_rf_2');
select is((select r ->> 'result' from res where tag = 'ap2'), 'processed', 'F. the result is processed');
select is((select r ->> 'refund_id' from res where tag = 'ap2'), (select r ->> 'refund_id' from res where tag = 'r2'), 'F. the result names the refund');
select is((select f.status || '|' || (f.processed_at is not null) from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'r2')), 'processed|true',
          'F. the refund is processed with processed_at set');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'refund:' || (select r ->> 'refund_id' from res where tag = 'r2')), 'posted', 'F. the ledger entry is posted');
select is((select sum(b.pending_paise)::bigint || '|' || sum(b.posted_paise)::bigint from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'customer_order_liability' and a.owner_id = 'c6000002-0000-7000-8000-000000000001'), '0|40000',
          'F. the customer balance: nothing pending, posted = captured minus refund');
select is((select count(*)::int from platform.outbox_event where event_type = 'refund.processed' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i2')), 1,
          'F. refund.processed was emitted once');
select is((select api.apply_refund_processed('mock', 'pa_rf_2') ->> 'result'), 'duplicate', 'F. a replay is duplicate');
select is((select count(*)::int from platform.outbox_event where event_type = 'refund.processed' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i2')), 1,
          'F. the replay emitted no second event');
select is((select api.apply_refund_processed('mock', 'pa_unknown') ->> 'result'), 'ignored', 'F. an unknown pa_refund_id is ignored');
select is((select (api.apply_refund_processed('mock', 'pa_unknown') ->> 'refund_id') is null), true, 'F. ignored carries no refund id');
select is((select api.apply_refund_processed('cashfree', 'pa_rf_2') ->> 'result'), 'ignored', 'F. another provider does not match the refund');
select is((select api.apply_refund_failed('mock', 'pa_rf_2', 'late_noise') ->> 'result'), 'ignored', 'F. a failure after processed is ignored');
select is((select f.status from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'r2')), 'processed', 'F. the refund stayed processed');

-- ============================================================================
-- G. apply_refund_failed (O3): the entry is voided and the cap is freed
-- ============================================================================
insert into res select 'r3', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i3'), 'cancel', 50000);
select throws_ok(format($$select api.request_refund(%L, 'goodwill', 1)$$, (select r ->> 'payment_intent_id' from res where tag = 'i3')), 'P0001', 'refund_exceeds_captured',
                 'G. the full amount is in flight: no room left');
select is((select api.mark_refund_pending((select (r ->> 'refund_id')::uuid from res where tag = 'r3'), 'pa_rf_3') ->> 'status'), 'pending', 'G. marked pending');
insert into res select 'af3', api.apply_refund_failed('mock', 'pa_rf_3', 'bank_error');
select is((select r ->> 'result' from res where tag = 'af3'), 'failed', 'G. the result is failed');
select is((select f.status from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'r3')), 'failed', 'G. the refund is failed');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'refund:' || (select r ->> 'refund_id' from res where tag = 'r3')), 'voided', 'G. the ledger entry is voided');
select is((select sum(b.pending_paise)::bigint || '|' || sum(b.posted_paise)::bigint from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'customer_order_liability' and a.owner_id = 'c6000003-0000-7000-8000-000000000001'), '0|50000',
          'G. the voided entry left the customer balance as captured');
select is((select payload ->> 'failure_code' from platform.outbox_event where event_type = 'refund.failed' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i3')),
          'bank_error', 'G. refund.failed carries the failure code');
select is((select api.apply_refund_failed('mock', 'pa_rf_3', 'bank_error') ->> 'result'), 'duplicate', 'G. a replay is duplicate');
select is((select count(*)::int from platform.outbox_event where event_type = 'refund.failed' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i3')), 1,
          'G. the replay emitted no second event');
select is((select api.apply_refund_processed('mock', 'pa_rf_3') ->> 'result'), 'ignored', 'G. a processed event after failed is ignored');
select is((select f.status from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'r3')), 'failed', 'G. the refund stayed failed');
select is((select api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i3'), 'goodwill', 50000) ->> 'status'), 'initiated',
          'G. a failed refund no longer counts against the cap: finance can request again');
select throws_ok(format($$select api.request_refund(%L, 'claim', 1)$$, (select r ->> 'payment_intent_id' from res where tag = 'i3')), 'P0001', 'refund_exceeds_captured',
                 'G. the new refund uses the room again');

-- ============================================================================
-- H. list_open_refunds
-- ============================================================================
insert into res select 'lst', payments.list_open_refunds(500);
select is((select jsonb_typeof(r) from res where tag = 'lst'), 'array', 'H. the result is a json array');
select is((select e ->> 'status' from jsonb_array_elements((select r from res where tag = 'lst')) e where e ->> 'refund_id' = (select r ->> 'refund_id' from res where tag = 'r1')),
          'initiated', 'H. an initiated refund is listed');
select is((select (select array_agg(k order by k) from jsonb_object_keys(e) k) from jsonb_array_elements((select r from res where tag = 'lst')) e
            where e ->> 'refund_id' = (select r ->> 'refund_id' from res where tag = 'r1')),
          array['amount_paise', 'idempotency_key', 'initiated_at', 'intent_id', 'pa_refund_id', 'provider', 'provider_payment_id', 'refund_id', 'status'],
          'H. the element has exactly the contract keys');
select is((select e ->> 'provider' || '|' || (e ->> 'amount_paise') || '|' || (e ->> 'intent_id') from jsonb_array_elements((select r from res where tag = 'lst')) e
            where e ->> 'refund_id' = (select r ->> 'refund_id' from res where tag = 'r1')),
          'mock|20000|' || (select r ->> 'payment_intent_id' from res where tag = 'i1'), 'H. provider, amount and intent are right');
select is((select e ->> 'provider_payment_id' from jsonb_array_elements((select r from res where tag = 'lst')) e where e ->> 'refund_id' = (select r ->> 'refund_id' from res where tag = 'r1')),
          (select a.pa_payment_id from payments.payment_attempt a where a.intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1') and a.status = 'captured'),
          'H. provider_payment_id is the captured attempt''s payment id');
select is((select count(*)::int from jsonb_array_elements((select r from res where tag = 'lst')) e where e ->> 'refund_id' in (select r ->> 'refund_id' from res where tag in ('r2', 'r3'))), 0,
          'H. processed and failed refunds are not listed');
select is((select jsonb_array_length(payments.list_open_refunds(1))), 1, 'H. the limit is honoured');
select throws_ok($$select payments.list_open_refunds(0)$$, 'P0001', 'invalid_input', 'H. limit 0 is invalid_input');

-- ============================================================================
-- I. dev_process_mock_refunds (O4)
-- ============================================================================
delete from platform.config_value where key = 'env.name' and scope = 'global';
select throws_ok($$select api.dev_process_mock_refunds()$$, 'P0001', 'dev_only', 'I. without the dev marker the function refuses (dev_only)');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange('2026-01-01+00', null),
        '00000000-0000-7000-8000-000000000001', 'pgTAP dev marker');

insert into res select 'r4', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i4'), 'cancel', 15000);
select api.dev_process_mock_refunds();
select is((select f.status from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'r4')), 'initiated', 'I. a refund younger than 20 seconds is left alone');
update payments.refund set initiated_at = now() - interval '30 seconds' where id = (select (r ->> 'refund_id')::uuid from res where tag = 'r4');
select is((select api.dev_process_mock_refunds() >= 1), true, 'I. an older mock refund is processed (count >= 1)');
select is((select f.status || '|' || f.pa_refund_id from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'r4')),
          'processed|mock_rf_' || (select r ->> 'refund_id' from res where tag = 'r4'), 'I. processed with the generated mock_rf_ id');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'refund:' || (select r ->> 'refund_id' from res where tag = 'r4')), 'posted', 'I. its ledger entry is posted');
select is((select f.status from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'r1')), 'initiated', 'I. a fresh refund of another order is still untouched');
select is((select count(*)::int from platform.outbox_event where event_type = 'refund.processed' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i4')), 1,
          'I. refund.processed was emitted once');
select is((select count(*)::int from cron.job where jobname = 'dev-process-mock-refunds'), 1, 'I. the cron job is scheduled by name');
-- a pending mock refund (provider id already stored) is also completed once it is old enough
update payments.refund set initiated_at = now() - interval '30 seconds' where id = (select (r ->> 'refund_id')::uuid from res where tag = 'r1');
select api.mark_refund_pending((select (r ->> 'refund_id')::uuid from res where tag = 'r1'), 'pa_rf_1');
select api.dev_process_mock_refunds();
select is((select f.status from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'r1')), 'processed', 'I. an old pending mock refund is processed with its stored pa_refund_id');

-- ============================================================================
-- J. Late capture now posts a pending ledger entry (O6, no stock left)
-- ============================================================================
update inventory.reservation set status = 'expired', expires_at = now() - interval '1 minute' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p6');
update inventory.stock set reserved = 0, on_hand = 0 where sku_id = 'b6000000-0000-7000-8000-000000000001';
select is((select api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'i6'), 'pay_rf_6', 20000, 'upi') ->> 'result'), 'cancelled_late_capture',
          'J. a late capture without stock is cancelled_late_capture');
select is((select f.idempotency_key || '|' || f.reason || '|' || f.status || '|' || f.amount_paise || '|' || (f.journal_key = 'refund:' || f.id::text)
             from payments.refund f where f.intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i6')),
          'refund:' || (select a.id::text from payments.payment_attempt a where a.pa_payment_id = 'pay_rf_6') || ':late|late_capture|initiated|20000|true',
          'J. the refund keeps its key, reason and status and now has a journal_key');
select is((select e.status || '|' || e.kind from ledger.journal_entry e
            where e.idempotency_key = (select 'refund:' || f.id::text from payments.refund f where f.intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i6'))),
          'pending|refund', 'J. a pending refund ledger entry exists');
select is((select string_agg(a.code || ':' || l.direction || ':' || l.amount_paise, ',' order by a.code)
             from ledger.journal_line l join ledger.journal_entry e on e.id = l.entry_id and e.created_at = l.entry_created_at
             join ledger.account a on a.id = l.account_id
            where e.idempotency_key = (select 'refund:' || f.id::text from payments.refund f where f.intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i6'))),
          'customer_order_liability:D:20000,pa_escrow_clearing:C:20000', 'J. the entry mirrors the capture (balanced)');
select is((select count(*)::int from platform.outbox_event where aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i6') and event_type in ('payment.captured', 'refund.requested')), 2,
          'J. payment.captured and one refund.requested were emitted');
select is((select api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'i6'), 'pay_rf_6', 20000, 'upi') ->> 'result'), 'cancelled_late_capture', 'J. the replay returns the same result');
select is((select count(*)::int from payments.refund where intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i6')), 1, 'J. the replay created no second refund');
select is((select count(*)::int from ledger.journal_entry e where e.kind = 'refund'
             and e.idempotency_key = (select 'refund:' || f.id::text from payments.refund f where f.intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i6'))), 1,
          'J. the replay posted no second ledger entry');
select is((select has_function_privilege('r_worker', 'api.apply_payment_captured(text,text,text,bigint,text)', 'EXECUTE')
              and not has_function_privilege('authenticated', 'api.apply_payment_captured(text,text,text,bigint,text)', 'EXECUTE')
              and not has_function_privilege('anon', 'api.apply_payment_captured(text,text,text,bigint,text)', 'EXECUTE')), true,
          'J. apply_payment_captured keeps its grants');

select * from finish();
rollback;
