-- pgTAP: prepaid checkout on the MOCK provider (migration 0041): api.place_order prepaid branch, api.dev_simulate_payment (DEV ONLY),
-- seller visibility of unpaid prepaid shipments, api.expire_unpaid_prepaid_orders.
-- Spec: docs/05-system-design.md s28 (steps 2-5), s29; docs/DBSCHEMA.md 4.1, 11, 12; PRD 5.2.
-- Orders are placed through the real api.place_order (prepaid) as authenticated callers, then paid through api.create_payment_intent and
-- api.dev_simulate_payment as the customer. Results go to a temp table so assertions run as the migrating role. Fixtures roll back.
-- The dev marker platform.config_value env.name="dev" may or may not exist in the database: the test deletes it first (dev_only case),
-- then inserts it (the positive cases). Ids are hex uuids prefixed 4x.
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
  ('54000000-0000-7000-8000-000000000001', '0c000000-0000-7000-8000-0000000000a1', 'Pre One', 'Pre One Pvt Ltd', 'pre-s1', 'A', '08AAAAA0041A1Z5', '08', 'approved', 'enabled', now(), '0c000000-0000-7000-8000-0000000000a2'),
  ('54000000-0000-7000-8000-000000000002', '0c000000-0000-7000-8000-0000000000a1', 'Pre Two', 'Pre Two Pvt Ltd', 'pre-s2', 'A', '08AAAAA0042A1Z5', '08', 'approved', 'enabled', now(), '0c000000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('64000000-0000-7000-8000-000000000001', '54000000-0000-7000-8000-000000000001', 'W1', '{}', '302001'),
  ('64000000-0000-7000-8000-000000000002', '54000000-0000-7000-8000-000000000002', 'W2', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('54000000-0000-7000-8000-000000000001', '{SELF}'),
  ('54000000-0000-7000-8000-000000000002', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('74000000-0000-7000-8000-000000000001', 'pre-cat', 'Prepaid Category', 'pre-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d4000000-0000-7000-8000-000000000001', '54000000-0000-7000-8000-000000000001', '74000000-0000-7000-8000-000000000001', 'Blue vase', '6913', 'published'),
  ('d4000000-0000-7000-8000-000000000002', '54000000-0000-7000-8000-000000000002', '74000000-0000-7000-8000-000000000001', 'Clay pot',  '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a4000000-0000-7000-8000-000000000001', 'd4000000-0000-7000-8000-000000000001', 'PA', 'ready', 60000),
  ('b5000000-0000-7000-8000-000000000001', 'd4000000-0000-7000-8000-000000000002', 'PB', 'ready', 20000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e4000000-0000-7000-8000-000000000001', 'd4000000-0000-7000-8000-000000000001', '54000000-0000-7000-8000-000000000001', 'pre-l1', 'live'),
  ('e4000000-0000-7000-8000-000000000002', 'd4000000-0000-7000-8000-000000000002', '54000000-0000-7000-8000-000000000002', 'pre-l2', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a4000000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0c000000-0000-7000-8000-0000000000a2'),
  ('b5000000-0000-7000-8000-000000000001', 20000, 20000, tstzrange(now() - interval '1 day', null, '[)'), '0c000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4000000-0000-7000-8000-000000000001', '64000000-0000-7000-8000-000000000001', '54000000-0000-7000-8000-000000000001', 100, '0c000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('b5000000-0000-7000-8000-000000000001', '64000000-0000-7000-8000-000000000002', '54000000-0000-7000-8000-000000000002', 100, '0c000000-0000-7000-8000-0000000000a2');

-- customers U1 (pays), U2 (fails then retries), U3 (hold expires), U4 (stranger, no cart), U5 (no payment intent)
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad4' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('c4' || lpad(n::text, 6, '0') || '-0000-7000-8000-000000000001')::uuid,
       'U' || n || ' Home', '+91999942000' || n, n || ' Main Road', 'Jaipur', '08', '302001'
  from generate_series(1, 5) n;
insert into cart.cart (id, user_id, pincode)
select ('ca4' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('c4' || lpad(n::text, 6, '0') || '-0000-7000-8000-000000000001')::uuid, '302001'
  from generate_series(1, 5) n where n <> 4;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('cb400000-0000-7000-8000-000000000001', 'ca400001-0000-7000-8000-000000000001', 'a4000000-0000-7000-8000-000000000001', '54000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb400000-0000-7000-8000-000000000002', 'ca400001-0000-7000-8000-000000000001', 'b5000000-0000-7000-8000-000000000001', '54000000-0000-7000-8000-000000000002', 1, '{}', 20000),
  ('cb400000-0000-7000-8000-000000000003', 'ca400002-0000-7000-8000-000000000001', 'a4000000-0000-7000-8000-000000000001', '54000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb400000-0000-7000-8000-000000000004', 'ca400003-0000-7000-8000-000000000001', 'a4000000-0000-7000-8000-000000000001', '54000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb400000-0000-7000-8000-000000000005', 'ca400005-0000-7000-8000-000000000001', 'a4000000-0000-7000-8000-000000000001', '54000000-0000-7000-8000-000000000001', 1, '{}', 50000);

-- seller staff of S1 (sees only S1 shipments)
insert into identity.role (id, code, scope) values ('ae400000-0000-7000-8000-000000000001', 'pgt_pre_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f400000-0000-7000-8000-000000000001', 'c4000000-0000-7000-8000-0000000000e1', 'seller', '54000000-0000-7000-8000-000000000001',
   'ae400000-0000-7000-8000-000000000001', 'active', '0c000000-0000-7000-8000-0000000000a2');

-- ============================================================================
-- B. Structure and privileges
-- ============================================================================
select has_function('api', 'dev_simulate_payment', array['uuid', 'text']::name[], 'B. api.dev_simulate_payment exists');
select has_function('api', 'expire_unpaid_prepaid_orders', array['integer']::name[], 'B. api.expire_unpaid_prepaid_orders exists');
select ok((select bool_and(prosecdef) from pg_proc where oid in (
  'api.dev_simulate_payment(uuid,text)'::regprocedure, 'api.expire_unpaid_prepaid_orders(int)'::regprocedure)), 'B. both are SECURITY DEFINER');
select ok((select bool_and(exists (select 1 from unnest(p.proconfig) cfg where cfg = 'search_path=""')) from pg_proc p where p.oid in (
  'api.dev_simulate_payment(uuid,text)'::regprocedure, 'api.expire_unpaid_prepaid_orders(int)'::regprocedure)), 'B. both pin search_path');
select is(has_function_privilege('authenticated', 'api.dev_simulate_payment(uuid,text)', 'EXECUTE'), true, 'B. authenticated can execute dev_simulate_payment');
select is(has_function_privilege(r, 'api.dev_simulate_payment(uuid,text)', 'EXECUTE'), false, 'B. ' || r || ' cannot execute dev_simulate_payment')
  from unnest(array['anon', 'service_role', 'r_worker']) as r;
select is(has_function_privilege(r, 'api.expire_unpaid_prepaid_orders(int)', 'EXECUTE'), false, 'B. ' || r || ' cannot execute expire_unpaid_prepaid_orders')
  from unnest(array['anon', 'authenticated', 'service_role']) as r;
select is(has_function_privilege('r_worker', 'api.expire_unpaid_prepaid_orders(int)', 'EXECUTE'), true, 'B. r_worker can execute expire_unpaid_prepaid_orders');
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                       where p.oid in ('api.dev_simulate_payment(uuid,text)'::regprocedure, 'api.expire_unpaid_prepaid_orders(int)'::regprocedure)
                         and a.grantee = 0), 'B. neither is executable by PUBLIC');
select is(has_function_privilege('authenticated', 'api.place_order(text,text,uuid,bigint,jsonb)', 'EXECUTE'), true, 'B. place_order is still executable by authenticated');

-- ============================================================================
-- C. Prepaid place_order (U1: A + B, two sellers; U2, U3, U5 one line)
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4000001-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-pre-1', 'prepaid', 'ad400001-0000-7000-8000-000000000001', 70000);
insert into res select 'p1r', api.place_order('k-pre-1', 'prepaid', 'ad400001-0000-7000-8000-000000000001', 70000);
select set_config('request.jwt.claims', '{"sub":"c4000002-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-pre-2', 'prepaid', 'ad400002-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4000003-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-pre-3', 'prepaid', 'ad400003-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4000005-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p5', api.place_order('k-pre-5', 'prepaid', 'ad400005-0000-7000-8000-000000000001');
reset role;

-- the S1 shipment of U1's order (read as the migrating role: the seller role cannot read oms tables directly)
insert into res select 'sh1', to_jsonb(s.id) from oms.shipment s
 where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1') and s.seller_id = '54000000-0000-7000-8000-000000000001';

select is((select r ->> 'payment_method' from res where tag = 'p1'), 'prepaid', 'C. the response says prepaid');
select is((select r ->> 'status' from res where tag = 'p1'), 'pending_payment', 'C. the response says pending_payment');
select is((select (r ->> 'grand_total_paise')::bigint from res where tag = 'p1'), 70000::bigint, 'C. grand total is the line sum');
select is((select (r ->> 'cod_fee_paise')::bigint from res where tag = 'p1'), 0::bigint, 'C. no COD fee on a prepaid order');
select is((select r from res where tag = 'p1r'), (select r from res where tag = 'p1') || '{"replayed": true}'::jsonb, 'C. the same key replays the stored response');
select is((select count(*)::int from oms."order" where customer_id = 'c4000001-0000-7000-8000-000000000001'), 1, 'C. the replay created no second order');
select is((select o.payment_method || '|' || o.status || '|' || o.cod_fee_paise || '|' || o.grand_total_paise from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')),
          'prepaid|pending_payment|0|70000', 'C. the order is prepaid, pending_payment, no COD fee');
select is((select array_agg(s.payment_method || ':' || s.cod_amount_paise || ':' || s.status order by s.seller_id) from oms.shipment s
            where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')),
          array['prepaid:0:pending_payment', 'prepaid:0:pending_payment'], 'C. both shipments are prepaid with cod_amount 0, pending_payment');
select is((select array_agg(v.status order by v.sku_id) from inventory.reservation v where v.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')),
          array['held', 'held'], 'C. the reservations are held, not committed');
select is((select (o.expires_at - o.placed_at) between interval '1 minute' and interval '1 day' from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), true,
          'C. the order has a hold window (expires_at after placed_at)');
select is((select count(*)::int from tax.invoice i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 0, 'C. no invoice before payment');
select is((select count(*)::int from ledger.journal_entry e
            where e.idempotency_key in (select 'cod_pending:' || s.id::text from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1'))), 0,
          'C. no ledger entry before payment');
select is((select payload ->> 'payment_method' from platform.outbox_event
            where event_type = 'order.placed' and aggregate_id = (select r ->> 'order_id' from res where tag = 'p1')), 'prepaid', 'C. order.placed carries payment_method prepaid');
select is((select count(*)::int from payments.payment_intent where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 0, 'C. place_order itself creates no payment intent');
select is((select status from cart.cart where id = 'ca400001-0000-7000-8000-000000000001'), 'converted', 'C. the cart is converted');

-- ============================================================================
-- D. Seller visibility: the unpaid prepaid shipments are hidden
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4000000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
insert into res select 'sl_before', api.seller_orders(50, 0, null);
select throws_ok(format($$select api.get_seller_order(%L)$$, (select r #>> '{}' from res where tag = 'sh1')),
                 'P0001', 'not_found', 'D. an unpaid prepaid shipment is not_found for its seller');
reset role;
select is((select count(*)::int from jsonb_array_elements((select r -> 'items' from res where tag = 'sl_before')) e
            where e ->> 'order_no' in (select r ->> 'order_no' from res where tag in ('p1', 'p2', 'p3', 'p5'))), 0,
          'D. seller_orders lists none of the unpaid prepaid orders');

-- ============================================================================
-- E. dev_simulate_payment guards
-- ============================================================================
delete from platform.config_value where key = 'env.name' and scope = 'global';
set local role anon;
select throws_ok(format($$select api.dev_simulate_payment(%L, 'captured')$$, (select r ->> 'order_id' from res where tag = 'p1')), '42501', null, 'E. anon cannot call dev_simulate_payment');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok(format($$select api.dev_simulate_payment(%L, 'captured')$$, (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'not_authenticated',
                 'E. a session without a subject gets not_authenticated');
select set_config('request.jwt.claims', '{"sub":"c4000001-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.dev_simulate_payment(%L, 'captured')$$, (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'dev_only',
                 'E. without the dev marker the function refuses (dev_only)');
reset role;
select is((select count(*)::int from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p1') and status = 'pending_payment'), 1, 'E. dev_only changed nothing');

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('env.name', 'global', '"dev"'::jsonb, 'text', tstzrange('2026-01-01+00', null),
        '00000000-0000-7000-8000-000000000001', 'pgTAP dev marker')
on conflict do nothing;
select is((select count(*)::int from platform.config_value where key = 'env.name' and scope = 'global' and value = '"dev"'::jsonb and valid @> now()), 1,
          'E. the dev marker is in place for the rest of the test');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4000004-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.dev_simulate_payment(%L, 'captured')$$, (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'not_found',
                 'E. another customer gets not_found (existence not revealed)');
select throws_ok($$select api.dev_simulate_payment('00000000-0000-7000-8000-00000000dead', 'captured')$$, 'P0001', 'not_found', 'E. an unknown order is not_found');
select set_config('request.jwt.claims', '{"sub":"c4000001-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.dev_simulate_payment(%L, 'refunded')$$, (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'invalid_input', 'E. an unknown outcome is invalid_input');
select throws_ok($$select api.dev_simulate_payment(null, 'captured')$$, 'P0001', 'invalid_input', 'E. a null order is invalid_input');
select throws_ok(format($$select api.dev_simulate_payment(%L, 'captured')$$, (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'no_payment_intent',
                 'E. no intent yet: no_payment_intent');
reset role;

-- ============================================================================
-- F. U1 pays: intent, capture
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4000001-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i1', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'k-pre-pi-1');
insert into res select 'c1', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'captured');
reset role;
select is((select r ->> 'result' from res where tag = 'c1'), 'captured', 'F. the result is captured');
select is((select r ->> 'order_status' from res where tag = 'c1'), 'confirmed', 'F. the response says confirmed');
select is((select r ->> 'outcome' from res where tag = 'c1'), 'captured', 'F. the response echoes the outcome');
select is((select o.status from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 'confirmed', 'F. the order is confirmed');
select is((select array_agg(s.status order by s.seller_id) from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')),
          array['confirmed', 'confirmed'], 'F. both shipments are confirmed');
select is((select array_agg(v.status order by v.sku_id) from inventory.reservation v where v.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')),
          array['committed', 'committed'], 'F. the reservations are committed');
select is((select count(*)::int from tax.invoice i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 2, 'F. one invoice per shipment');
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key = 'capture:' || (select r ->> 'payment_id' from res where tag = 'c1')), 1, 'F. one capture ledger entry');
select is((select a.amount_paise || '|' || a.status from payments.payment_attempt a where a.id = (select (r ->> 'payment_id')::uuid from res where tag = 'c1')),
          '70000|captured', 'F. the attempt carries the intent amount');
select is((select a.pa_payment_id ~ '^mock_pay_[0-9a-f]{32}$' from payments.payment_attempt a where a.id = (select (r ->> 'payment_id')::uuid from res where tag = 'c1')), true,
          'F. the payment id is a generated mock id');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4000001-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.dev_simulate_payment(%L, 'captured')$$, (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'invalid_state',
                 'F. a confirmed order cannot be paid again (invalid_state)');
select set_config('request.jwt.claims', '{"sub":"c4000000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
insert into res select 'sl_after', api.seller_orders(50, 0, null);
insert into res select 'sl_one', api.get_seller_order((select (r #>> '{}')::uuid from res where tag = 'sh1'));
reset role;
select is((select count(*)::int from jsonb_array_elements((select r -> 'items' from res where tag = 'sl_after')) e
            where e ->> 'order_no' = (select r ->> 'order_no' from res where tag = 'p1')), 1, 'F. after capture the seller sees the paid shipment (its own only)');
select is((select (r ->> 'status') || '|' || (r ->> 'payment_method') || '|' || (r ->> 'cod_amount_paise') from res where tag = 'sl_one'), 'confirmed|prepaid|0',
          'F. get_seller_order returns the paid shipment');

-- ============================================================================
-- G. U2: failed payment keeps the order open, a retry can still pay
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4000002-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i2', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'k-pre-pi-2');
insert into res select 'f2', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'failed');
reset role;
select is((select (r ->> 'result') || '|' || (r ->> 'order_status') from res where tag = 'f2'), 'failed|pending_payment', 'G. a failed payment leaves the order pending_payment');
select is((select i.status from payments.payment_intent i where i.id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i2')), 'failed', 'G. the intent is failed');
select is((select array_agg(v.status) from inventory.reservation v where v.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p2')), array['held'], 'G. the stock is still held');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4000002-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.dev_simulate_payment(%L, 'captured')$$, (select r ->> 'order_id' from res where tag = 'p2')), 'P0001', 'no_payment_intent',
                 'G. with the intent failed there is no open intent (no_payment_intent)');
insert into res select 'i2b', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'k-pre-pi-2b');
insert into res select 'c2', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'captured');
reset role;
select is((select r ->> 'status' from res where tag = 'i2b'), 'created', 'G. create_payment_intent reopened the failed intent');
select is((select (r ->> 'result') || '|' || (r ->> 'order_status') from res where tag = 'c2'), 'captured|confirmed', 'G. the retry captured and confirmed the order');

-- ============================================================================
-- H. U5: placed, no intent -> no_payment_intent
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4000005-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.dev_simulate_payment(%L, 'captured')$$, (select r ->> 'order_id' from res where tag = 'p5')), 'P0001', 'no_payment_intent',
                 'H. an order without an intent gets no_payment_intent');
reset role;

-- ============================================================================
-- I. Expiry (U3 with an intent, U5 without; U1 and U2 are confirmed and must not move)
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4000003-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i3', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p3'), 'k-pre-pi-3');
reset role;

select throws_ok($$select api.expire_unpaid_prepaid_orders(0)$$, 'P0001', 'invalid_input', 'I. a zero limit is invalid_input');
-- while the holds are still held nothing of ours expires
select lives_ok($$select api.expire_unpaid_prepaid_orders(1000)$$, 'I. the expiry job runs');
select is((select count(*)::int from oms."order" where id in (select (r ->> 'order_id')::uuid from res where tag in ('p3', 'p5')) and status = 'pending_payment'), 2,
          'I. orders with held reservations are not expired');

-- the holds run out (as the sweeper would do)
update inventory.reservation set status = 'expired', expires_at = now() - interval '1 minute'
 where order_id in (select (r ->> 'order_id')::uuid from res where tag in ('p3', 'p5'));

set local role r_worker;
insert into res select 'x1', jsonb_build_object('n', api.expire_unpaid_prepaid_orders(1000));
reset role;
select ok((select (r ->> 'n')::int from res where tag = 'x1') >= 2, 'I. at least the two fixture orders were expired');
select is((select count(*)::int from oms."order" where id in (select (r ->> 'order_id')::uuid from res where tag in ('p3', 'p5')) and status = 'payment_expired'), 2,
          'I. both unpaid orders are payment_expired');
select is((select i.status from payments.payment_intent i where i.id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i3')), 'expired', 'I. the open intent is expired');
select is((select count(*)::int from oms."order" where id in (select (r ->> 'order_id')::uuid from res where tag in ('p1', 'p2')) and status = 'confirmed'), 2,
          'I. paid orders did not move');
select is((select count(*)::int from platform.outbox_event where event_type = 'order.payment_expired'
              and aggregate_id in (select r ->> 'order_id' from res where tag in ('p3', 'p5'))), 2, 'I. one order.payment_expired event per expired order');

select lives_ok($$select api.expire_unpaid_prepaid_orders(1000)$$, 'I. a second run works');
select is((select count(*)::int from platform.outbox_event where event_type = 'order.payment_expired'
              and aggregate_id in (select r ->> 'order_id' from res where tag in ('p3', 'p5'))), 2, 'I. a second run is idempotent (no second event)');

-- an expired order cannot be paid through the dev function
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4000003-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.dev_simulate_payment(%L, 'captured')$$, (select r ->> 'order_id' from res where tag = 'p3')), 'P0001', 'invalid_state',
                 'I. an expired order cannot be paid through the dev function (invalid_state)');
reset role;

select * from finish();
rollback;
