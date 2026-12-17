-- pgTAP: real refunds, slice S3 of the Razorpay plan (migration 0183, DBSCHEMA C-183): wire keys, the duplicate-payment refund, refund events in any
-- order (the 0044 gap), a failed provider refund becoming MANUAL, awaiting float, the finance desk (record by one person, confirm by another).
-- No provider is called: the database side only. The worker side is covered by the vitest suites of apps/worker/src/payments.
-- Orders are placed through the real api.place_order (prepaid) and paid through api.create_payment_intent + api.dev_simulate_payment as the customer
-- (the pattern of 004_refund_engine); every order is 50000 paise. Ids are hex uuids prefixed 8x. Fixtures roll back.
-- U1 order O1: wire keys, the cap, a refund after a partial refund.   U2 O2: events before mark_refund_pending, mismatches, the mock failure.
-- U3 O3 (provider razorpay): a failed refund becomes manual.   U4 O4: a duplicate payment.   U5 O5 (provider razorpay): float, manual, record, confirm.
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
  ('58000000-0000-7000-8000-000000000001', '0c800000-0000-7000-8000-0000000000a1', 'Sthree One', 'Sthree One Pvt Ltd', 's3-s1', 'A', '08AAAAA8300A1Z5', '08', 'approved', 'enabled', now(), '0c800000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('68000000-0000-7000-8000-000000000001', '58000000-0000-7000-8000-000000000001', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('58000000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('78000000-0000-7000-8000-000000000001', 's3-cat', 'Sthree Category', 's3-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d8000000-0000-7000-8000-000000000001', '58000000-0000-7000-8000-000000000001', '78000000-0000-7000-8000-000000000001', 'Blue vase s3', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a8000000-0000-7000-8000-000000000001', 'd8000000-0000-7000-8000-000000000001', 'S3A', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e8000000-0000-7000-8000-000000000001', 'd8000000-0000-7000-8000-000000000001', '58000000-0000-7000-8000-000000000001', 's3-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a8000000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0c800000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a8000000-0000-7000-8000-000000000001', '68000000-0000-7000-8000-000000000001', '58000000-0000-7000-8000-000000000001', 100, '0c800000-0000-7000-8000-0000000000a2');

-- customers U1..U5 (c8000001..c8000005), one address and one cart each
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad8' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('c8' || lpad(n::text, 6, '0') || '-0000-7000-8000-000000000001')::uuid,
       'U' || n || ' Home', '+91999980000' || n, n || ' Main Road', 'Jaipur', '08', '302001'
  from generate_series(1, 5) n;
insert into cart.cart (id, user_id, pincode)
select ('ca8' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('c8' || lpad(n::text, 6, '0') || '-0000-7000-8000-000000000001')::uuid, '302001'
  from generate_series(1, 5) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb8' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('ca8' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid,
       'a8000000-0000-7000-8000-000000000001', '58000000-0000-7000-8000-000000000001', 1, '{}', 50000
  from generate_series(1, 5) n;

-- finance staff: a maker (settlement.prepare), a checker (settlement.approve), a super admin (both)
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('f8000000-0000-7000-8000-0000000000a1', 'finance_maker'), ('f8000000-0000-7000-8000-0000000000a2', 'finance_checker'),
               ('f8000000-0000-7000-8000-0000000000a3', 'super_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;

-- dev marker (dev_simulate_payment needs it)
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange('2026-01-01+00', null),
        '00000000-0000-7000-8000-000000000001', 'pgTAP dev marker')
on conflict do nothing;

-- ============================================================================
-- B. Five paid orders
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c8000001-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-s3-1', 'prepaid', 'ad800001-0000-7000-8000-000000000001');
insert into res select 'i1', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'k-s3-pi-1');
insert into res select 'c1', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'captured');
select set_config('request.jwt.claims', '{"sub":"c8000002-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-s3-2', 'prepaid', 'ad800002-0000-7000-8000-000000000001');
insert into res select 'i2', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'k-s3-pi-2');
insert into res select 'c2', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'captured');
select set_config('request.jwt.claims', '{"sub":"c8000003-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-s3-3', 'prepaid', 'ad800003-0000-7000-8000-000000000001');
insert into res select 'i3', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p3'), 'k-s3-pi-3');
insert into res select 'c3', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p3'), 'captured');
select set_config('request.jwt.claims', '{"sub":"c8000004-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-s3-4', 'prepaid', 'ad800004-0000-7000-8000-000000000001');
insert into res select 'i4', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p4'), 'k-s3-pi-4');
insert into res select 'c4', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p4'), 'captured');
select set_config('request.jwt.claims', '{"sub":"c8000005-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p5', api.place_order('k-s3-5', 'prepaid', 'ad800005-0000-7000-8000-000000000001');
insert into res select 'i5', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p5'), 'k-s3-pi-5');
insert into res select 'c5', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p5'), 'captured');
reset role;

select is((select string_agg(r ->> 'result', ',' order by tag) from res where tag in ('c1', 'c2', 'c3', 'c4', 'c5')), 'captured,captured,captured,captured,captured',
          'B. five orders are paid (captured)');
select is((select min(i.amount_paise)::text || '/' || max(i.amount_paise)::text from payments.payment_intent i
            where i.id in (select (r ->> 'payment_intent_id')::uuid from res where tag in ('i1', 'i2', 'i3', 'i4', 'i5'))), '50000/50000',
          'B. every order is 50000 paise');
-- U3 and U5 are paid through a REAL provider: only the provider name of the intent differs (nothing here calls it)
update payments.payment_intent set pa_provider = 'razorpay'
 where id in (select (r ->> 'payment_intent_id')::uuid from res where tag in ('i3', 'i5'));

-- ============================================================================
-- C. Structure and privileges
-- ============================================================================
select has_column('payments', 'refund', 'attempt_id', 'C. refund.attempt_id');
select has_column('payments', 'refund', 'pa_payment_id', 'C. refund.pa_payment_id');
select has_column('payments', 'refund', 'wire_key', 'C. refund.wire_key');
select has_column('payments', 'refund', 'call_no', 'C. refund.call_no');
select has_column('payments', 'refund', 'awaiting_float_since', 'C. refund.awaiting_float_since');
select has_column('payments', 'refund', 'manual_reference', 'C. refund.manual_reference');
select ok(exists (select 1 from pg_indexes where schemaname = 'payments' and indexname = 'refund_wire_key_uq'), 'C. the wire key is unique');
select ok(exists (select 1 from pg_indexes where schemaname = 'payments' and indexname = 'refund_attempt_live_uq'), 'C. one live refund per payment attempt');
select ok(exists (select 1 from pg_indexes where schemaname = 'payments' and indexname = 'refund_manual_reference_uq'), 'C. a manual reference is used once');
select is(has_function_privilege(r.role, f.sig, 'EXECUTE'), false, 'C. ' || r.role || ' cannot execute ' || f.sig)
  from (values ('api.request_duplicate_refund(uuid)'), ('api.duplicate_refund_candidates(int)'), ('api.refund_work_list(int)'),
               ('api.apply_refund_event(text,text,text,text,text,bigint,text)'), ('api.refund_hold_awaiting_float(uuid)'),
               ('api.refund_mark_manual(uuid,text)')) as f(sig)
 cross join (values ('anon'), ('authenticated'), ('service_role')) as r(role);
select is(has_function_privilege('r_worker', f.sig, 'EXECUTE'), true, 'C. r_worker can execute ' || f.sig)
  from (values ('api.request_duplicate_refund(uuid)'), ('api.duplicate_refund_candidates(int)'), ('api.refund_work_list(int)'),
               ('api.apply_refund_event(text,text,text,text,text,bigint,text)'), ('api.refund_hold_awaiting_float(uuid)'),
               ('api.refund_mark_manual(uuid,text)')) as f(sig);
select is(has_function_privilege('authenticated', f.sig, 'EXECUTE'), true, 'C. the finance desk function ' || f.sig || ' is callable by signed-in staff (the permission check is inside)')
  from (values ('api.admin_manual_refunds(int)'), ('api.admin_manual_refund_record(uuid,text,text)'), ('api.admin_manual_refund_confirm(uuid)'),
               ('api.admin_refund_release_float(uuid,text)')) as f(sig);
select is(has_function_privilege('anon', f.sig, 'EXECUTE'), false, 'C. anon cannot execute ' || f.sig)
  from (values ('api.admin_manual_refunds(int)'), ('api.admin_manual_refund_record(uuid,text,text)'), ('api.admin_manual_refund_confirm(uuid)'),
               ('api.admin_refund_release_float(uuid,text)')) as f(sig);
select ok((select bool_and(p.prosecdef and exists (select 1 from unnest(p.proconfig) cfg where cfg = 'search_path=""')) from pg_proc p
            where p.oid in ('api.request_duplicate_refund(uuid)'::regprocedure, 'api.duplicate_refund_candidates(int)'::regprocedure,
                            'api.refund_work_list(int)'::regprocedure, 'api.apply_refund_event(text,text,text,text,text,bigint,text)'::regprocedure,
                            'api.refund_hold_awaiting_float(uuid)'::regprocedure, 'api.refund_mark_manual(uuid,text)'::regprocedure,
                            'api.admin_manual_refunds(int)'::regprocedure, 'api.admin_manual_refund_record(uuid,text,text)'::regprocedure,
                            'api.admin_manual_refund_confirm(uuid)'::regprocedure, 'api.admin_refund_release_float(uuid,text)'::regprocedure)),
        'C. every new function is SECURITY DEFINER with search_path pinned');
-- the returns promise sweep pauses a refund that waits for float
select ok(position('awaiting_float_since' in pg_get_functiondef('returns.sweep_refund_sla()'::regprocedure)) > 0,
          'C. returns.sweep_refund_sla skips a refund that waits for float');
-- the two callers that sum a payment''s refunds ignore a duplicate payment''s refund
select ok(position('attempt_id is null' in pg_get_functiondef('api.cancel_my_order(uuid,text)'::regprocedure)) > 0, 'C. cancel_my_order cap ignores duplicate-payment refunds');
select ok(position('attempt_id is null' in pg_get_functiondef('api.seller_reject_shipment(uuid,text)'::regprocedure)) > 0, 'C. seller_reject_shipment cap ignores duplicate-payment refunds');
select ok(position('attempt_id is null' in pg_get_functiondef('api.request_refund(uuid,text,bigint,uuid,text)'::regprocedure)) > 0, 'C. request_refund cap ignores duplicate-payment refunds');

-- ============================================================================
-- D. Wire keys, the cap, a refund after a partial refund (O1, 50000)
-- ============================================================================
insert into res select 'a1', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1'), 'cancel', 10000, null, 'k-s3-a');
insert into res select 'a2', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1'), 'return', 5000, null, 'rf_return_s3x');
insert into res select 'a3', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1'), 'rto', 5000, null, 'k-s3-c');
insert into res select 'a4', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1'), 'goodwill', 5000, null, 'k-s3-d');
insert into res select 'a5', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1'), 'late_capture', 5000, null, 'k-s3-e');
select is((select f.wire_key from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'a1')),
          'rc' || left(encode(sha256(convert_to('k-s3-a', 'UTF8')), 'hex'), 32), 'D. a cancel refund: kind rc + 32 hex of sha256(key)');
select is((select f.wire_key from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'a2')),
          'rf' || left(encode(sha256(convert_to('rf_return_s3x', 'UTF8')), 'hex'), 32), 'D. a return refund: kind rf');
select is((select left(f.wire_key, 2) from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'a3')), 'rc', 'D. an RTO refund: kind rc');
select is((select left(f.wire_key, 2) from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'a4')), 'rg', 'D. a goodwill refund: kind rg');
select is((select left(f.wire_key, 2) from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'a5')), 'rl', 'D. a late-capture refund: kind rl');
select is((select min(length(f.wire_key)) || '/' || max(length(f.wire_key)) from payments.refund f
            where f.id in (select (r ->> 'refund_id')::uuid from res where tag in ('a1', 'a2', 'a3', 'a4', 'a5'))), '34/34', 'D. every wire key is 34 characters (provider limit 36)');
select is((select count(distinct f.wire_key)::int from payments.refund f
            where f.id in (select (r ->> 'refund_id')::uuid from res where tag in ('a1', 'a2', 'a3', 'a4', 'a5'))), 5, 'D. five refunds, five different wire keys');
select is(payments.refund_wire_key('return', 'rf_return_s3x', 1), (select f.wire_key from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'a2')),
          'D. refund_wire_key gives the stored value');
select is(payments.refund_action_key('k-s3-a', 1), 'k-s3-a', 'D. the first call uses the business key as the action key');
select is(payments.refund_action_key('k-s3-a', 3), 'k-s3-a#3', 'D. a later call appends #n');
select isnt(payments.refund_wire_key('cancel', 'k-s3-a', 2), payments.refund_wire_key('cancel', 'k-s3-a', 1), 'D. a later call has another wire key and receipt');
-- the stored wire key follows call_no
update payments.refund set call_no = 2 where id = (select (r ->> 'refund_id')::uuid from res where tag = 'a1');
select is((select f.wire_key from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'a1')), payments.refund_wire_key('cancel', 'k-s3-a', 2),
          'D. changing call_no recomputes the wire key');
update payments.refund set call_no = 1 where id = (select (r ->> 'refund_id')::uuid from res where tag = 'a1');

-- the cap: 30000 used, 20000 left
select throws_ok(format($$select api.request_refund(%L, 'claim', 20001, null, 'k-s3-over')$$, (select r ->> 'payment_intent_id' from res where tag = 'i1')),
                 'P0001', 'refund_exceeds_captured', 'D. a refund above what is left is refused (after partial refunds)');
insert into res select 'a6', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1'), 'claim', 20000, null, 'k-s3-rest');
select is((select r ->> 'status' from res where tag = 'a6'), 'initiated', 'D. the exact remainder is accepted');
select throws_ok(format($$select api.request_refund(%L, 'claim', 1, null, 'k-s3-one')$$, (select r ->> 'payment_intent_id' from res where tag = 'i1')),
                 'P0001', 'refund_exceeds_captured', 'D. nothing is left');
select throws_ok(format($$select api.request_refund(%L, 'cancel', 50001, null, 'k-s3-big')$$, (select r ->> 'payment_intent_id' from res where tag = 'i2')),
                 'P0001', 'refund_exceeds_captured', 'D. a refund above the captured amount is refused outright');

-- ============================================================================
-- E. Refund events in any order (O2, 50000)
-- ============================================================================
insert into res select 'b1', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i2'), 'cancel', 20000, null, 'k-s3-b1');
-- refund.processed arrives BEFORE mark_refund_pending; the refund is found by notes.korza_refund_id
insert into res select 'e1', api.apply_refund_event('mock', 'processed', 'pa_s3_b1', (select r ->> 'refund_id' from res where tag = 'b1'), null, 20000, null);
select is((select r ->> 'result' from res where tag = 'e1'), 'processed', 'E. processed before mark_refund_pending is applied to the right refund');
select is((select f.status || '|' || f.pa_refund_id from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'b1')), 'processed|pa_s3_b1',
          'E. the provider refund id was stored by the event');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'refund:' || (select r ->> 'refund_id' from res where tag = 'b1')), 'posted', 'E. the ledger entry is posted');
-- the executor's mark_refund_pending for the same id arrives later: a replay, not an error
select is((select api.mark_refund_pending((select (r ->> 'refund_id')::uuid from res where tag = 'b1'), 'pa_s3_b1') ->> 'status'), 'processed',
          'E. the late mark_refund_pending is an idempotent replay (crash between the answer and our write)');
select is(api.apply_refund_event('mock', 'created', 'pa_s3_b1', (select r ->> 'refund_id' from res where tag = 'b1'), null, 20000, null) ->> 'result', 'duplicate',
          'E. refund.created after processed changes nothing');
select is(api.apply_refund_event('mock', 'processed', 'pa_s3_b1', null, null, 20000, null) ->> 'result', 'duplicate', 'E. a replay of processed is a duplicate');
select is((select count(*)::int from platform.outbox_event where event_type = 'refund.processed' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i2')), 1,
          'E. refund.processed was emitted once');

-- refund.created by RECEIPT only, then processed by the provider refund id
insert into res select 'b2', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i2'), 'return', 10000, null, 'rf_return_s3b2');
select is(api.apply_refund_event('mock', 'created', 'pa_s3_b2', null, (select f.wire_key from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'b2')), 10000, null) ->> 'result',
          'pending', 'E. refund.created matched by the receipt (wire key)');
select is((select f.status || '|' || f.pa_refund_id from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'b2')), 'pending|pa_s3_b2', 'E. pending with the provider id');
select is(api.apply_refund_event('mock', 'processed', 'pa_s3_b2', null, null, null, null) ->> 'result', 'processed', 'E. processed matched by the provider refund id alone');
-- a provider refund id that differs from the stored one is a conflict, never applied
select is(api.apply_refund_event('mock', 'processed', 'pa_s3_other', (select r ->> 'refund_id' from res where tag = 'b2'), null, null, null) ->> 'result', 'pa_refund_id_mismatch',
          'E. another provider refund id for the same refund is refused');
-- an amount that differs from ours is a conflict and changes nothing
insert into res select 'b3', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i2'), 'cancel', 5000, null, 'k-s3-b3');
select is(api.apply_refund_event('mock', 'processed', 'pa_s3_b3', (select r ->> 'refund_id' from res where tag = 'b3'), null, 4999, null) ->> 'result', 'amount_mismatch',
          'E. an event with another amount is not applied');
select is((select f.status || '|' || coalesce(f.pa_refund_id, 'none') from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'b3')), 'initiated|none',
          'E. the refund is untouched by the mismatching event');
select ok((select count(*) >= 2 from platform.outbox_event where event_type = 'refund.event_conflict' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i2')),
          'E. finance is told about both conflicts');
-- unknown refund, another provider, bad input
select is(api.apply_refund_event('mock', 'processed', 'pa_nobody', null, 'rcpt-nobody', null, null) ->> 'result', 'ignored', 'E. an event for no refund of ours is ignored');
select is(api.apply_refund_event('razorpay', 'processed', 'pa_s3_b2', (select r ->> 'refund_id' from res where tag = 'b2'), null, null, null) ->> 'result', 'ignored',
          'E. the provider of the intent must match');
select throws_ok($$select api.apply_refund_event('mock', 'bogus', 'pa_x')$$, 'P0001', 'invalid_input', 'E. an unknown event name is invalid_input');
select throws_ok($$select api.apply_refund_event('mock', 'processed', null)$$, 'P0001', 'invalid_input', 'E. a missing provider refund id is invalid_input');
-- the dev mock keeps the 0044 meaning of a failed refund
insert into res select 'b4', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i2'), 'cancel', 5000, null, 'k-s3-b4');
select is(api.apply_refund_event('mock', 'failed', 'pa_s3_b4', (select r ->> 'refund_id' from res where tag = 'b4'), null, 5000, 'declined') ->> 'result', 'failed', 'E. a failed mock refund is failed (entry voided)');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'refund:' || (select r ->> 'refund_id' from res where tag = 'b4')), 'voided', 'E. its ledger entry is voided');

-- ============================================================================
-- F. A failed REAL-provider refund becomes manual (O3, provider razorpay)
-- ============================================================================
insert into res select 'f1', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i3'), 'return', 20000, null, 'rf_return_s3f1');
select is(api.apply_refund_event('razorpay', 'created', 'rfnd_s3_f1', (select r ->> 'refund_id' from res where tag = 'f1'), (select f.wire_key from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'f1')), 20000, null) ->> 'result',
          'pending', 'F. refund.created: pending');
select is(api.apply_refund_event('razorpay', 'failed', 'rfnd_s3_f1', null, null, 20000, 'refund_failed') ->> 'result', 'manual', 'F. refund.failed on a real provider: manual');
select is((select f.status || '|' || f.manual_reason from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'f1')), 'manual|refund_failed',
          'F. status manual with the reason');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'refund:' || (select r ->> 'refund_id' from res where tag = 'f1')), 'pending',
          'F. the ledger entry stays PENDING: the customer is still owed the money');
select is((select count(*)::int from platform.outbox_event where event_type = 'refund.manual_required' and (payload ->> 'refund_id') = (select r ->> 'refund_id' from res where tag = 'f1')), 1,
          'F. finance is alerted once');
select throws_ok(format($$select api.request_refund(%L, 'goodwill', 30001, null, 'k-s3-f-over')$$, (select r ->> 'payment_intent_id' from res where tag = 'i3')),
                 'P0001', 'refund_exceeds_captured', 'F. a manual refund still counts against the cap (finance owns it)');
select is(api.apply_refund_event('razorpay', 'processed', 'rfnd_s3_f1', null, null, 20000, null) ->> 'result', 'ignored_manual',
          'F. a provider event on a refund finance owns changes nothing and raises a conflict');
select is((select f.status from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'f1')), 'manual', 'F. still manual');

-- ============================================================================
-- G. The duplicate payment (O4)
-- ============================================================================
select is((select sum(b.posted_paise)::bigint from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'customer_order_liability' and a.owner_id = 'c8000004-0000-7000-8000-000000000001'), 50000::bigint, 'G. before: the order''s liability is its captured amount');
insert into res select 'd0', api.apply_payment_captured('mock', (select i.pa_order_id from payments.payment_intent i where i.id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i4')),
                                                         'mock_dup_pay_s3', 50000, 'upi');
select is((select r ->> 'result' from res where tag = 'd0'), 'duplicate_capture', 'G. a second payment on a paid intent is a duplicate capture');
select is((select count(*)::int from jsonb_array_elements(api.duplicate_refund_candidates(50)) e where e ->> 'attempt_id' = (select r ->> 'payment_id' from res where tag = 'd0')), 1,
          'G. the duplicate has no refund yet: it is a candidate');
insert into res select 'd1', api.request_duplicate_refund((select (r ->> 'payment_id')::uuid from res where tag = 'd0'));
select is((select r ->> 'status' || '|' || (r ->> 'amount_paise') || '|' || (r ->> 'duplicate') from res where tag = 'd1'), 'initiated|50000|false', 'G. the refund is the duplicate''s own amount');
select is((select f.reason || '|' || (f.attempt_id = (select (r ->> 'payment_id')::uuid from res where tag = 'd0')) || '|' || f.pa_payment_id || '|' || left(f.wire_key, 2) || '|' || f.idempotency_key
             from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'd1')),
          'duplicate|true|mock_dup_pay_s3|rd|rf_dup_' || (select r ->> 'payment_id' from res where tag = 'd0'), 'G. the refund names the attempt and the duplicate''s own provider payment, kind rd');
select is((select e.status || '|' || e.kind from ledger.journal_entry e where e.idempotency_key = 'dup:' || (select r ->> 'payment_id' from res where tag = 'd0')), 'posted|capture',
          'G. the money that arrived is booked (posted)');
select is((select string_agg(a.code || ':' || l.direction || ':' || l.amount_paise, ',' order by a.code)
             from ledger.journal_line l join ledger.journal_entry e on e.id = l.entry_id and e.created_at = l.entry_created_at join ledger.account a on a.id = l.account_id
            where e.idempotency_key = 'dup:' || (select r ->> 'payment_id' from res where tag = 'd0')),
          'customer_refund_payable:C:50000,pa_escrow_clearing:D:50000', 'G. D pa_escrow_clearing / C customer_refund_payable');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'refund:' || (select r ->> 'refund_id' from res where tag = 'd1')), 'pending', 'G. the way out is a pending refund entry');
select is((select string_agg(a.code || ':' || l.direction || ':' || l.amount_paise, ',' order by a.code)
             from ledger.journal_line l join ledger.journal_entry e on e.id = l.entry_id and e.created_at = l.entry_created_at join ledger.account a on a.id = l.account_id
            where e.idempotency_key = 'refund:' || (select r ->> 'refund_id' from res where tag = 'd1')),
          'customer_refund_payable:D:50000,pa_escrow_clearing:C:50000', 'G. D customer_refund_payable / C pa_escrow_clearing');
-- the ORIGINAL order's books and state are untouched
select is((select sum(b.posted_paise)::bigint || '|' || sum(b.pending_paise)::bigint from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'customer_order_liability' and a.owner_id = 'c8000004-0000-7000-8000-000000000001'), '50000|0', 'G. the order''s liability is unchanged');
select is((select o.status from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'p4')), 'confirmed', 'G. the order is still confirmed');
select is((select i.status from payments.payment_intent i where i.id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i4')), 'captured', 'G. the intent is still captured');
-- replay
select is(api.request_duplicate_refund((select (r ->> 'payment_id')::uuid from res where tag = 'd0')) ->> 'duplicate', 'true', 'G. a second request is a replay');
select is((select count(*)::int from payments.refund where attempt_id = (select (r ->> 'payment_id')::uuid from res where tag = 'd0')), 1, 'G. one refund per duplicate payment');
select is((select count(*)::int from ledger.journal_entry where idempotency_key = 'dup:' || (select r ->> 'payment_id' from res where tag = 'd0')), 1, 'G. booked once');
select is((select count(*)::int from jsonb_array_elements(api.duplicate_refund_candidates(50)) e where e ->> 'attempt_id' = (select r ->> 'payment_id' from res where tag = 'd0')), 0,
          'G. no longer a candidate');
-- the cap of the order's own payment is NOT used up by the duplicate's refund: the whole original amount can still be refunded, and no more
insert into res select 'd2', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i4'), 'cancel', 50000, null, 'k-s3-d-full');
select is((select r ->> 'status' from res where tag = 'd2'), 'initiated', 'G. the order''s own full refund is accepted while the duplicate''s refund is in flight');
select throws_ok(format($$select api.request_refund(%L, 'goodwill', 1, null, 'k-s3-d-over')$$, (select r ->> 'payment_intent_id' from res where tag = 'i4')),
                 'P0001', 'refund_exceeds_captured', 'G. and the original payment''s cap is still exact');
-- the worker refunds each against its OWN payment
select is((select e ->> 'provider_payment_id' from jsonb_array_elements(api.refund_work_list(500)) e where e ->> 'refund_id' = (select r ->> 'refund_id' from res where tag = 'd1')),
          'mock_dup_pay_s3', 'G. the work list sends the duplicate''s refund to the duplicate''s payment');
select isnt((select e ->> 'provider_payment_id' from jsonb_array_elements(api.refund_work_list(500)) e where e ->> 'refund_id' = (select r ->> 'refund_id' from res where tag = 'd2')),
            'mock_dup_pay_s3', 'G. and the order''s refund to the order''s payment');
-- finishing it
select is(api.mark_refund_pending((select (r ->> 'refund_id')::uuid from res where tag = 'd1'), 'pa_s3_d1') ->> 'status', 'pending', 'G. marked pending');
select is(api.apply_refund_processed('mock', 'pa_s3_d1') ->> 'result', 'processed', 'G. processed');
select is((select coalesce(sum(b.posted_paise), 0)::bigint || '|' || coalesce(sum(b.pending_paise), 0)::bigint from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'customer_refund_payable'), '0|0', 'G. customer_refund_payable is back to zero');
-- guards
select throws_ok(format($$select api.request_duplicate_refund(%L)$$, (select a.id from payments.payment_attempt a where a.intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i4') and a.status = 'captured')),
                 'P0001', 'invalid_state', 'G. a captured payment is not a duplicate');
select throws_ok($$select api.request_duplicate_refund('00000000-0000-7000-8000-00000000dead')$$, 'P0001', 'not_found', 'G. an unknown attempt is not_found');
select throws_ok($$select api.request_duplicate_refund(null)$$, 'P0001', 'invalid_input', 'G. null is invalid_input');
select throws_ok(format($$insert into payments.refund (id, intent_id, reason, amount_paise, idempotency_key, attempt_id)
                          values (gen_random_uuid(), %L, 'duplicate', 100, 'k-s3-dup-twice', %L)$$,
                         (select r ->> 'payment_intent_id' from res where tag = 'i4'), (select r ->> 'payment_id' from res where tag = 'd0')),
                 '23505', null, 'G. the database allows one live refund per attempt');
select throws_ok(format($$insert into payments.refund (id, intent_id, reason, amount_paise, idempotency_key)
                          values (gen_random_uuid(), %L, 'duplicate', 100, 'k-s3-dup-noattempt')$$, (select r ->> 'payment_intent_id' from res where tag = 'i4')),
                 '23514', null, 'G. a duplicate-payment refund needs its attempt');
select throws_ok(format($$insert into payments.refund (id, intent_id, reason, amount_paise, idempotency_key, attempt_id)
                          values (gen_random_uuid(), %L, 'cancel', 100, 'k-s3-cancel-attempt', %L)$$,
                         (select r ->> 'payment_intent_id' from res where tag = 'i4'), (select r ->> 'payment_id' from res where tag = 'd0')),
                 '23514', null, 'G. an ordinary refund has no attempt');

-- ============================================================================
-- H. Float, manual, record by one person, confirm by another (O5, provider razorpay)
-- ============================================================================
insert into res select 'h1', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i5'), 'cancel', 15000, null, 'k-s3-h1');
insert into res select 'h2', api.request_refund((select (r ->> 'payment_intent_id')::uuid from res where tag = 'i5'), 'cancel', 10000, null, 'k-s3-h2');
-- the work list for the executor
select is((select e ->> 'wire_kind' || '|' || (e ->> 'call_no') || '|' || (e ->> 'action_key') || '|' || (e ->> 'wire_key' = (select f.wire_key from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'h1')))::text
             || '|' || (e ->> 'provider') || '|' || (e ->> 'provider_disabled') || '|' || coalesce(e ->> 'speed', 'none') || '|' || coalesce(e ->> 'action_status', 'none')
             from jsonb_array_elements(api.refund_work_list(500)) e where e ->> 'refund_id' = (select r ->> 'refund_id' from res where tag = 'h1')),
          'rc|1|k-s3-h1|true|razorpay|false|none|none', 'H. the work list carries kind, call number, action key, wire key, provider; no speed and no action yet');
select is((select e ->> 'provider_payment_id' from jsonb_array_elements(api.refund_work_list(500)) e where e ->> 'refund_id' = (select r ->> 'refund_id' from res where tag = 'h1')),
          (select a.pa_payment_id from payments.payment_attempt a where a.intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i5') and a.status = 'captured'),
          'H. the captured payment of the order');
-- config: speed and the kill switch are read only from APPROVED rows
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('payments.refund.speed', 'global', '"optimum"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', 'pgTAP draft');
select is((select e ->> 'speed' from jsonb_array_elements(api.refund_work_list(500)) e where e ->> 'refund_id' = (select r ->> 'refund_id' from res where tag = 'h1')), null, 'H. an unapproved speed row is ignored');
update platform.config_value set approved_by = '00000000-0000-7000-8000-000000000002' where key = 'payments.refund.speed';
select is((select e ->> 'speed' from jsonb_array_elements(api.refund_work_list(500)) e where e ->> 'refund_id' = (select r ->> 'refund_id' from res where tag = 'h1')), 'optimum', 'H. the approved speed row is read');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('payments.refund.provider_disabled', 'global', 'true'::jsonb, 'bool', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is((select e ->> 'provider_disabled' from jsonb_array_elements(api.refund_work_list(500)) e where e ->> 'refund_id' = (select r ->> 'refund_id' from res where tag = 'h1')), 'true', 'H. the approved kill switch is read');
delete from platform.config_value where key in ('payments.refund.speed', 'payments.refund.provider_disabled');

-- awaiting float
select is(api.refund_hold_awaiting_float((select (r ->> 'refund_id')::uuid from res where tag = 'h1')) ->> 'status', 'awaiting_float', 'H. a refused call for float: awaiting_float');
select is((select f.status || '|' || (f.awaiting_float_since is not null) from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'h1')), 'initiated|true',
          'H. the refund stays initiated with the marker (its ledger entry stays pending)');
select is((select count(*)::int from jsonb_array_elements(api.refund_work_list(500)) e where e ->> 'refund_id' = (select r ->> 'refund_id' from res where tag = 'h1')), 0,
          'H. the executor does not see it while it waits');
select is(api.refund_hold_awaiting_float((select (r ->> 'refund_id')::uuid from res where tag = 'h1')) ->> 'status', 'awaiting_float', 'H. a repeat is a no-op');
select is((select count(*)::int from platform.outbox_event where event_type = 'refund.awaiting_float' and (payload ->> 'refund_id') = (select r ->> 'refund_id' from res where tag = 'h1')), 1,
          'H. one alert');
select throws_ok(format($$select api.refund_hold_awaiting_float(%L)$$, (select r ->> 'refund_id' from res where tag = 'f1')), 'P0001', 'invalid_state', 'H. a manual refund cannot wait for float');
-- the finance desk: permissions
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c8000001-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.admin_manual_refunds()$$, 'P0001', 'forbidden', 'H. a customer cannot read the list');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.admin_manual_refunds()$$, 'P0001', 'not_authenticated', 'H. nor a caller with no user');
select set_config('request.jwt.claims', '{"sub":"f8000000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.admin_manual_refunds()$$, 'P0001', 'forbidden', 'H. a maker without an AAL2 token has no platform permission');
select set_config('request.jwt.claims', '{"sub":"f8000000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
insert into res select 'l1', api.admin_manual_refunds();
reset role;
select is((select count(*)::int from jsonb_array_elements((select r -> 'items' from res where tag = 'l1')) e where e ->> 'id' = (select r ->> 'refund_id' from res where tag = 'h1')), 1,
          'H. the maker sees the refund that waits for float');
select is((select e ->> 'state' || '|' || (e ->> 'amount_paise') || '|' || (e ->> 'reason') || '|' || (e ->> 'provider') from jsonb_array_elements((select r -> 'items' from res where tag = 'l1')) e
            where e ->> 'id' = (select r ->> 'refund_id' from res where tag = 'h1')), 'awaiting_float|15000|cancel|razorpay', 'H. its state, amount, reason, provider');
select is((select count(*)::int from jsonb_array_elements((select r -> 'items' from res where tag = 'l1')) e where e ->> 'id' = (select r ->> 'refund_id' from res where tag = 'f1')), 1,
          'H. and the manual refund of section F');
select is((select string_agg(k, ',' order by k) from (select distinct jsonb_object_keys(e) k from jsonb_array_elements((select r -> 'items' from res where tag = 'l1')) e) s),
          'amount_paise,code,id,initiated_at,order_no,provider,provider_payment_id,reason,recorded_at,recorded_by_me,reference,since,state,version',
          'H. the fixed key set: no customer, no contact, no address');
-- release: a new call, a new key
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f8000000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_refund_release_float(%L, 'ab')$$, (select r ->> 'refund_id' from res where tag = 'h1')), 'P0001', 'invalid_input', 'H. releasing needs a reason');
select throws_ok(format($$select api.admin_refund_release_float(%L, 'funds added')$$, (select r ->> 'refund_id' from res where tag = 'f1')), 'P0001', 'invalid_state', 'H. a refund that is not waiting cannot be released');
select set_config('request.jwt.claims', '{"sub":"f8000000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_refund_release_float(%L, 'funds added')$$, (select r ->> 'refund_id' from res where tag = 'h1')), 'P0001', 'forbidden', 'H. a checker cannot run the maker step');
select set_config('request.jwt.claims', '{"sub":"f8000000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
insert into res select 'rl1', api.admin_refund_release_float((select (r ->> 'refund_id')::uuid from res where tag = 'h1'), 'funds added to the balance');
reset role;
select is((select r ->> 'status' from res where tag = 'rl1'), 'initiated', 'H. released');
select is((select f.call_no || '|' || (f.awaiting_float_since is null) from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'h1')), '2|true', 'H. call number 2, marker cleared');
select is((select e ->> 'action_key' || '|' || (e ->> 'wire_key' = payments.refund_wire_key('cancel', 'k-s3-h1', 2))::text from jsonb_array_elements(api.refund_work_list(500)) e
            where e ->> 'refund_id' = (select r ->> 'refund_id' from res where tag = 'h1')), 'k-s3-h1#2|true', 'H. back in the work list with a NEW action key and wire key');
select is((select count(*)::int from audit.audit_log where action = 'finance.refund.release_float' and target_id = (select r ->> 'refund_id' from res where tag = 'h1')), 1, 'H. audited');

-- manual: marked by the worker, recorded by one person, confirmed by another
select is(api.refund_mark_manual((select (r ->> 'refund_id')::uuid from res where tag = 'h1'), 'not_refundable') ->> 'status', 'manual', 'H. a payment the provider cannot refund: manual');
select is(api.refund_mark_manual((select (r ->> 'refund_id')::uuid from res where tag = 'h1'), 'not_refundable') ->> 'duplicate', 'true', 'H. a repeat is a no-op');
select throws_ok(format($$select api.refund_mark_manual(%L, 'Bad Code!')$$, (select r ->> 'refund_id' from res where tag = 'h2')), 'P0001', 'invalid_input', 'H. the code is a short machine word');
select is(api.refund_mark_manual((select (r ->> 'refund_id')::uuid from res where tag = 'h2'), 'already_refunded') ->> 'status', 'manual', 'H. a second manual refund');
select is((select count(*)::int from platform.outbox_event where event_type = 'refund.manual_required' and (payload ->> 'refund_id') = (select r ->> 'refund_id' from res where tag = 'h1')), 1, 'H. one alert');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f8000000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_manual_refund_record(%L, 'ab')$$, (select r ->> 'refund_id' from res where tag = 'h1')), 'P0001', 'invalid_input', 'H. the reference must be real (3 characters or more)');
select throws_ok(format($$select api.admin_manual_refund_confirm(%L)$$, (select r ->> 'refund_id' from res where tag = 'h1')), 'P0001', 'forbidden', 'H. a maker cannot confirm');
insert into res select 'rc1', api.admin_manual_refund_record((select (r ->> 'refund_id')::uuid from res where tag = 'h1'), 'RZP-DASH-REF-0001', 'refunded from the dashboard');
select is((select r ->> 'recorded' from res where tag = 'rc1'), 'true', 'H. the reference is recorded');
select is(api.admin_manual_refund_record((select (r ->> 'refund_id')::uuid from res where tag = 'h1'), 'RZP-DASH-REF-0001', 'refunded from the dashboard') ->> 'recorded', 'true', 'H. the same entry again is a no-op');
select throws_ok(format($$select api.admin_manual_refund_record(%L, 'RZP-DASH-REF-9999')$$, (select r ->> 'refund_id' from res where tag = 'h1')), 'P0001', 'invalid_state', 'H. a second, different reference is refused');
select throws_ok(format($$select api.admin_manual_refund_record(%L, 'RZP-DASH-REF-0001')$$, (select r ->> 'refund_id' from res where tag = 'h2')), 'P0001', 'duplicate_reference', 'H. a reference is used once');
select throws_ok(format($$select api.admin_manual_refund_record(%L, 'RZP-DASH-REF-0002')$$, (select r ->> 'refund_id' from res where tag = 'b1')), 'P0001', 'invalid_state', 'H. only a manual refund takes a reference');
insert into res select 'l2', api.admin_manual_refunds();
reset role;
select is((select e ->> 'state' || '|' || (e ->> 'reference') || '|' || (e ->> 'recorded_by_me') from jsonb_array_elements((select r -> 'items' from res where tag = 'l2')) e
            where e ->> 'id' = (select r ->> 'refund_id' from res where tag = 'h1')), 'manual|RZP-DASH-REF-0001|true', 'H. the list shows the reference and that the maker recorded it');
select is((select count(*)::int from audit.audit_log where action = 'finance.refund.manual_record' and target_id = (select r ->> 'refund_id' from res where tag = 'h1')), 1, 'H. the record is audited once');
-- confirm: not the one who recorded
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f8000000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_manual_refund_confirm(%L)$$, (select r ->> 'refund_id' from res where tag = 'h2')), 'P0001', 'invalid_state', 'H. nothing to confirm before a reference is recorded');
select throws_ok(format($$select api.admin_manual_refund_record(%L, 'RZP-DASH-REF-0003')$$, (select r ->> 'refund_id' from res where tag = 'h2')), 'P0001', 'forbidden', 'H. a checker cannot record');
-- a super admin holds both keys: recording and then confirming it herself is the maker-checker case
select set_config('request.jwt.claims', '{"sub":"f8000000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_manual_refund_record((select (r ->> 'refund_id')::uuid from res where tag = 'h2'), 'RZP-DASH-REF-0003') ->> 'recorded', 'true', 'H. the super admin records');
select throws_ok(format($$select api.admin_manual_refund_confirm(%L)$$, (select r ->> 'refund_id' from res where tag = 'h2')), 'P0001', 'maker_checker', 'H. the person who recorded cannot confirm');
select set_config('request.jwt.claims', '{"sub":"f8000000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
insert into res select 'cf1', api.admin_manual_refund_confirm((select (r ->> 'refund_id')::uuid from res where tag = 'h1'));
select is(api.admin_manual_refund_confirm((select (r ->> 'refund_id')::uuid from res where tag = 'h1')) ->> 'status', 'processed', 'H. the same confirmation again is a no-op');
reset role;
select is((select r ->> 'status' from res where tag = 'cf1'), 'processed', 'H. a different person confirms: processed');
select is((select f.status || '|' || (f.processed_at is not null) || '|' || (f.manual_confirmed_by = 'f8000000-0000-7000-8000-0000000000a2') from payments.refund f where f.id = (select (r ->> 'refund_id')::uuid from res where tag = 'h1')),
          'processed|true|true', 'H. processed, with who confirmed');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'refund:' || (select r ->> 'refund_id' from res where tag = 'h1')), 'posted', 'H. the ledger entry is posted');
select is((select count(*)::int from platform.outbox_event where event_type = 'refund.processed' and (payload ->> 'refund_id') = (select r ->> 'refund_id' from res where tag = 'h1') and (payload ->> 'manual') = 'true'), 1,
          'H. refund.processed (manual) was emitted once');
select is((select count(*)::int from audit.audit_log where action = 'finance.refund.manual_confirm' and target_id = (select r ->> 'refund_id' from res where tag = 'h1')), 1, 'H. the confirmation is audited once');
select is(api.apply_refund_event('razorpay', 'processed', 'rfnd_late', (select r ->> 'refund_id' from res where tag = 'h1'), null, null, null) ->> 'result', 'duplicate',
          'H. a provider event after the manual confirmation changes nothing');

select * from finish();
rollback;
