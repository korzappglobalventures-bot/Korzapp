-- pgTAP: prepaid payment RPCs on the MOCK provider (migration 0039): api.create_payment_intent, payments.record_webhook_event,
-- api.apply_payment_captured, api.apply_payment_failed, late capture (05 s29), privileges.
-- Spec: docs/05-system-design.md D8, s16, s28 steps 3-5, s29; docs/DBSCHEMA.md 4.1, 12, 13.7 A.
-- place_order is COD only (0031), so a prepaid order is a placed COD order converted by a direct update (fixture, as 004 does for
-- its "non-COD" case). Every call is made as its real caller; worker calls run as r_worker into a temp table (pgTAP is not callable as
-- r_worker), business errors of worker-only functions are asserted as the migrating role.
-- Fixtures live inside the test transaction and are rolled back. Ids are hex uuids, unique per section.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Fixtures (as the migrating role)
-- ============================================================================
create temp table res  (tag text primary key, r jsonb);
create temp table snap (k text primary key, v bigint);
grant all on res, snap to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('53000000-0000-7000-8000-000000000001', '0b000000-0000-7000-8000-0000000000a1', 'Seller One', 'Seller One Pvt Ltd', 'pay-s1', 'A', '08AAAAA0031A1Z5', '08', 'approved', 'enabled', now(), '0b000000-0000-7000-8000-0000000000a2'),
  ('53000000-0000-7000-8000-000000000002', '0b000000-0000-7000-8000-0000000000a1', 'Seller Two', 'Seller Two Pvt Ltd', 'pay-s2', 'A', '08AAAAA0032A1Z5', '08', 'approved', 'enabled', now(), '0b000000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('63000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 'W1', '{}', '302001'),
  ('63000000-0000-7000-8000-000000000002', '53000000-0000-7000-8000-000000000002', 'W2', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('53000000-0000-7000-8000-000000000001', '{SELF}'),
  ('53000000-0000-7000-8000-000000000002', '{SELF}');

insert into catalog.category (id, slug, name, path) values ('73000000-0000-7000-8000-000000000001', 'pay-cat', 'Pay Category', 'pay-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d3000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', '73000000-0000-7000-8000-000000000001', 'Blue vase', '6913', 'published'),
  ('d3000000-0000-7000-8000-000000000002', '53000000-0000-7000-8000-000000000002', '73000000-0000-7000-8000-000000000001', 'Clay pot',  '6913', 'published');
-- sku A (S1), sku B (S2) shared by several orders; sku C (S2) used only by the late-capture-failure order (own stock row)
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a3000000-0000-7000-8000-000000000001', 'd3000000-0000-7000-8000-000000000001', 'A', 'ready', 60000),
  ('b4000000-0000-7000-8000-000000000001', 'd3000000-0000-7000-8000-000000000002', 'B', 'ready', 20000),
  ('c4000000-0000-7000-8000-000000000001', 'd3000000-0000-7000-8000-000000000002', 'C', 'ready', 20000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e3000000-0000-7000-8000-000000000001', 'd3000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 'pay-l1', 'live'),
  ('e3000000-0000-7000-8000-000000000002', 'd3000000-0000-7000-8000-000000000002', '53000000-0000-7000-8000-000000000002', 'pay-l2', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a3000000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0b000000-0000-7000-8000-0000000000a2'),
  ('b4000000-0000-7000-8000-000000000001', 20000, 20000, tstzrange(now() - interval '1 day', null, '[)'), '0b000000-0000-7000-8000-0000000000a2'),
  ('c4000000-0000-7000-8000-000000000001', 20000, 20000, tstzrange(now() - interval '1 day', null, '[)'), '0b000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a3000000-0000-7000-8000-000000000001', '63000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 100, '0b000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('b4000000-0000-7000-8000-000000000001', '63000000-0000-7000-8000-000000000002', '53000000-0000-7000-8000-000000000002', 100, '0b000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('c4000000-0000-7000-8000-000000000001', '63000000-0000-7000-8000-000000000002', '53000000-0000-7000-8000-000000000002', 5, '0b000000-0000-7000-8000-0000000000a2');

-- customers: U1 happy path (A x2 + B x1, two shipments), U2 amount mismatch then a good capture, U3 failed then retry,
--            U4 late capture, reservation expired (success), U5 late capture, no stock (failure), U6 COD / expired order,
--            U7 order payment_expired then captured (re-reserve success)
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad3' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('c3' || lpad(n::text, 6, '0') || '-0000-7000-8000-000000000001')::uuid,
       'U' || n || ' Home', '+91999992000' || n, n || ' Main Road', 'Jaipur', '08', '302001'
  from generate_series(1, 7) n;
insert into cart.cart (id, user_id, pincode)
select ('ca3' || lpad(n::text, 5, '0') || '-0000-7000-8000-000000000001')::uuid, ('c3' || lpad(n::text, 6, '0') || '-0000-7000-8000-000000000001')::uuid, '302001'
  from generate_series(1, 7) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('cb300000-0000-7000-8000-000000000001', 'ca300001-0000-7000-8000-000000000001', 'a3000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 2, '{}', 50000),
  ('cb300000-0000-7000-8000-000000000002', 'ca300001-0000-7000-8000-000000000001', 'b4000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000002', 1, '{}', 20000),
  ('cb300000-0000-7000-8000-000000000003', 'ca300002-0000-7000-8000-000000000001', 'a3000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb300000-0000-7000-8000-000000000004', 'ca300003-0000-7000-8000-000000000001', 'a3000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb300000-0000-7000-8000-000000000005', 'ca300004-0000-7000-8000-000000000001', 'a3000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb300000-0000-7000-8000-000000000006', 'ca300005-0000-7000-8000-000000000001', 'c4000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000002', 1, '{}', 20000),
  ('cb300000-0000-7000-8000-000000000007', 'ca300006-0000-7000-8000-000000000001', 'a3000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb300000-0000-7000-8000-000000000008', 'ca300007-0000-7000-8000-000000000001', 'a3000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 1, '{}', 50000);

-- place the seven COD orders as their owners (place_order is COD only)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3000001-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-pay-1', 'cod', 'ad300001-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c3000002-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-pay-2', 'cod', 'ad300002-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c3000003-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-pay-3', 'cod', 'ad300003-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c3000004-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-pay-4', 'cod', 'ad300004-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c3000005-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p5', api.place_order('k-pay-5', 'cod', 'ad300005-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c3000006-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p6', api.place_order('k-pay-6', 'cod', 'ad300006-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c3000007-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p7', api.place_order('k-pay-7', 'cod', 'ad300007-0000-7000-8000-000000000001');
reset role;

select is((select count(*)::int from res where tag like 'p%'), 7, 'A. seven orders were placed');
-- convert U1..U5 and U7 to prepaid (fixture); U6 stays COD for now
update oms."order" set payment_method = 'prepaid'
 where id in (select (r ->> 'order_id')::uuid from res where tag in ('p1', 'p2', 'p3', 'p4', 'p5', 'p7'));
update oms.shipment set payment_method = 'prepaid', cod_amount_paise = 0
 where order_id in (select (r ->> 'order_id')::uuid from res where tag in ('p1', 'p2', 'p3', 'p4', 'p5', 'p7'));
select is((select count(*)::int from oms."order" where id in (select (r ->> 'order_id')::uuid from res) and status = 'pending_payment'), 7,
          'A. all seven are pending_payment');

-- ============================================================================
-- B. Structure and privileges
-- ============================================================================
select has_function('api', 'create_payment_intent', array['uuid', 'text']::name[], 'B. api.create_payment_intent exists');
select has_function('api', 'apply_payment_captured', array['text', 'text', 'text', 'bigint', 'text']::name[], 'B. api.apply_payment_captured exists');
select has_function('api', 'apply_payment_failed', array['text', 'text', 'text', 'text']::name[], 'B. api.apply_payment_failed exists');
select has_function('payments', 'record_webhook_event', array['text', 'text', 'text', 'boolean', 'jsonb']::name[], 'B. payments.record_webhook_event exists');
select has_function('payments', 'mark_webhook_event', array['bigint', 'text']::name[], 'B. payments.mark_webhook_event exists');
select has_function('payments', 'list_open_intents', array['integer', 'integer']::name[], 'B. payments.list_open_intents exists');
select ok((select bool_and(prosecdef) from pg_proc where oid in (
  'api.create_payment_intent(uuid,text)'::regprocedure, 'api.apply_payment_captured(text,text,text,bigint,text)'::regprocedure,
  'api.apply_payment_failed(text,text,text,text)'::regprocedure, 'payments.record_webhook_event(text,text,text,boolean,jsonb)'::regprocedure,
  'payments.mark_webhook_event(bigint,text)'::regprocedure, 'payments.list_open_intents(int,int)'::regprocedure)), 'B. every new function is SECURITY DEFINER');
select ok((select bool_and(exists (select 1 from unnest(p.proconfig) cfg where cfg = 'search_path=""')) from pg_proc p where p.oid in (
  'api.create_payment_intent(uuid,text)'::regprocedure, 'api.apply_payment_captured(text,text,text,bigint,text)'::regprocedure,
  'api.apply_payment_failed(text,text,text,text)'::regprocedure, 'payments.record_webhook_event(text,text,text,boolean,jsonb)'::regprocedure,
  'payments.mark_webhook_event(bigint,text)'::regprocedure, 'payments.list_open_intents(int,int)'::regprocedure)), 'B. every new function pins search_path');
select is(has_function_privilege('authenticated', 'api.create_payment_intent(uuid,text)', 'EXECUTE'), true, 'B. authenticated can execute create_payment_intent');
select is(has_function_privilege(r, 'api.create_payment_intent(uuid,text)', 'EXECUTE'), false, 'B. ' || r || ' cannot execute create_payment_intent')
  from unnest(array['anon', 'service_role', 'r_worker']) as r;
select is(has_function_privilege(r, f, 'EXECUTE'), false, 'B. ' || r || ' cannot execute ' || f)
  from unnest(array['anon', 'authenticated', 'service_role']) as r,
       unnest(array['api.apply_payment_captured(text,text,text,bigint,text)', 'api.apply_payment_failed(text,text,text,text)',
                    'payments.record_webhook_event(text,text,text,boolean,jsonb)', 'payments.mark_webhook_event(bigint,text)',
                    'payments.list_open_intents(int,int)', 'ledger.ensure_customer_account(uuid)']) as f;
select is(has_function_privilege('r_worker', f, 'EXECUTE'), true, 'B. r_worker can execute ' || f)
  from unnest(array['api.apply_payment_captured(text,text,text,bigint,text)', 'api.apply_payment_failed(text,text,text,text)',
                    'payments.record_webhook_event(text,text,text,boolean,jsonb)', 'payments.mark_webhook_event(bigint,text)',
                    'payments.list_open_intents(int,int)']) as f;
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                       where p.oid in ('api.create_payment_intent(uuid,text)'::regprocedure, 'api.apply_payment_captured(text,text,text,bigint,text)'::regprocedure,
                                       'api.apply_payment_failed(text,text,text,text)'::regprocedure, 'payments.record_webhook_event(text,text,text,boolean,jsonb)'::regprocedure)
                         and a.grantee = 0), 'B. none is executable by PUBLIC');
select is((select pg_get_userbyid(proowner)::text from pg_proc where oid = 'payments.record_webhook_event(text,text,text,boolean,jsonb)'::regprocedure), 'r_payments',
          'B. record_webhook_event is owned by r_payments');
select is((select pg_get_userbyid(proowner)::text from pg_proc where oid = 'api.apply_payment_captured(text,text,text,bigint,text)'::regprocedure), 'postgres',
          'B. the orchestrator apply_payment_captured is owned by postgres (C-25)');

-- ============================================================================
-- C. create_payment_intent: authentication, ownership, state, replay
-- ============================================================================
set local role anon;
select throws_ok(format($$select api.create_payment_intent(%L, 'k')$$, (select r ->> 'order_id' from res where tag = 'p1')), '42501', null, 'C. anon cannot call create_payment_intent');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok(format($$select api.create_payment_intent(%L, 'k')$$, (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'not_authenticated',
                 'C. a session without a subject gets not_authenticated');
-- a stranger (U6) cannot open an intent for U1's order: same answer as for a missing order
select set_config('request.jwt.claims', '{"sub":"c3000006-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.create_payment_intent(%L, 'k-x')$$, (select r ->> 'order_id' from res where tag = 'p1')), 'P0001', 'not_found',
                 'C. another customer gets not_found (existence not revealed)');
select throws_ok($$select api.create_payment_intent('00000000-0000-7000-8000-00000000dead', 'k-x')$$, 'P0001', 'not_found', 'C. an unknown order is not_found');
select throws_ok($$select api.create_payment_intent(null, 'k-x')$$, 'P0001', 'invalid_input', 'C. a null order id is invalid_input');
select throws_ok(format($$select api.create_payment_intent(%L, '')$$, (select r ->> 'order_id' from res where tag = 'p6')), 'P0001', 'invalid_input', 'C. an empty key is invalid_input');
-- U6's order is still COD
select throws_ok(format($$select api.create_payment_intent(%L, 'k-cod')$$, (select r ->> 'order_id' from res where tag = 'p6')), 'P0001', 'invalid_state',
                 'C. a COD order cannot get a payment intent (invalid_state)');
reset role;

-- U6 becomes prepaid but its hold has run out
update oms."order" set payment_method = 'prepaid', expires_at = now() - interval '1 minute' where id = (select (r ->> 'order_id')::uuid from res where tag = 'p6');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3000006-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.create_payment_intent(%L, 'k-exp')$$, (select r ->> 'order_id' from res where tag = 'p6')), 'P0001', 'order_expired',
                 'C. an order past its hold cannot get an intent (order_expired)');
reset role;
select is((select count(*)::int from payments.payment_intent where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p6')), 0, 'C. the rejected calls created no intent');

-- happy create (U1), replay with the same key, and with another key
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3000001-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i1', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'k-pi-1');
insert into res select 'i1b', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'k-pi-1');
insert into res select 'i1c', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p1'), 'k-pi-1-other');
reset role;
select is((select r ->> 'provider' from res where tag = 'i1'), 'mock', 'C. the provider defaults to mock');
select is((select r ->> 'status' from res where tag = 'i1'), 'created', 'C. the intent is created');
select is((select (r ->> 'amount_paise')::bigint from res where tag = 'i1'), 120000::bigint, 'C. the amount is the order grand total (A x2 + B x1)');
select is((select r ->> 'currency' from res where tag = 'i1'), 'INR', 'C. the currency is INR');
select ok((select r ->> 'provider_order_id' from res where tag = 'i1') ~ '^mock_order_[0-9a-f]{32}$', 'C. the mock generated the provider order id');
select is((select r from res where tag = 'i1b'), (select r from res where tag = 'i1'), 'C. a replay with the same key returns the same intent');
select is((select r from res where tag = 'i1c'), (select r from res where tag = 'i1'), 'C. another key for the same order returns the same intent (one per order)');
select is((select count(*)::int from payments.payment_intent where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 1, 'C. exactly one intent row');
select is((select i.idempotency_key || '|' || i.method || '|' || i.pa_provider from payments.payment_intent i where i.id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1')),
          'pi:' || (select r ->> 'order_id' from res where tag = 'p1') || '|prepaid|mock', 'C. the intent carries the pi:{order_id} key');
select is((select i.expires_at from payments.payment_intent i where i.id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1')),
          (select o.expires_at from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 'C. the intent expires with the order hold');

-- intents for the other orders
set local role authenticated;
select set_config('request.jwt.claims', format('{"sub":"c300000%s-0000-7000-8000-000000000001","role":"authenticated"}', 2), true);
insert into res select 'i2', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p2'), 'k-pi-2');
select set_config('request.jwt.claims', format('{"sub":"c300000%s-0000-7000-8000-000000000001","role":"authenticated"}', 3), true);
insert into res select 'i3', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p3'), 'k-pi-3');
select set_config('request.jwt.claims', format('{"sub":"c300000%s-0000-7000-8000-000000000001","role":"authenticated"}', 4), true);
insert into res select 'i4', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p4'), 'k-pi-4');
select set_config('request.jwt.claims', format('{"sub":"c300000%s-0000-7000-8000-000000000001","role":"authenticated"}', 5), true);
insert into res select 'i5', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p5'), 'k-pi-5');
select set_config('request.jwt.claims', format('{"sub":"c300000%s-0000-7000-8000-000000000001","role":"authenticated"}', 7), true);
insert into res select 'i7', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p7'), 'k-pi-7');
reset role;
select is((select count(*)::int from res where tag in ('i2', 'i3', 'i4', 'i5', 'i7')), 5, 'C. five more intents were created');

-- ============================================================================
-- D. record_webhook_event (worker): dedupe, unverified events never claim the key
-- ============================================================================
set local role r_worker;
insert into res select 'w1',  payments.record_webhook_event('mock', 'evt_1', 'payment.captured', true,  '{"a":1}');
insert into res select 'w1b', payments.record_webhook_event('mock', 'evt_1', 'payment.captured', true,  '{"a":1}');
insert into res select 'w2f', payments.record_webhook_event('mock', 'evt_2', 'payment.captured', false, '{"forged":true}');
insert into res select 'w2',  payments.record_webhook_event('mock', 'evt_2', 'payment.captured', true,  '{"a":2}');
insert into res select 'w2b', payments.record_webhook_event('mock', 'evt_2', 'payment.captured', true,  '{"a":2}');
reset role;
select is((select r ->> 'duplicate' from res where tag = 'w1'), 'false', 'D. the first event is recorded');
select is((select r ->> 'duplicate' from res where tag = 'w1b'), 'true', 'D. a replayed event id is a duplicate');
select is((select count(*)::int from payments.webhook_event where provider = 'mock' and event_id = 'evt_1'), 1, 'D. the duplicate wrote no second webhook_event row');
select is((select r ->> 'signature_ok' from res where tag = 'w2f'), 'false', 'D. an unverified event is reported as such');
select is((select r ->> 'duplicate' from res where tag = 'w2'), 'false', 'D. a forged event did not claim the dedupe key: the genuine event is not a duplicate');
select is((select r ->> 'duplicate' from res where tag = 'w2b'), 'true', 'D. the genuine event is then deduped');
select is((select status || '|' || signature_ok from payments.webhook_event where id = (select (r ->> 'webhook_event_id')::bigint from res where tag = 'w2f')), 'ignored|false',
          'D. the unverified event is stored as ignored with signature_ok false');
select is((select status from payments.webhook_event where id = (select (r ->> 'webhook_event_id')::bigint from res where tag = 'w1')), 'received', 'D. a verified event starts as received');
select throws_ok($$select payments.record_webhook_event('mock', '', 'x', true, '{}')$$, 'P0001', 'invalid_input', 'D. an empty event id is invalid_input');
select throws_ok($$select payments.record_webhook_event('mock', 'e', 'x', null, '{}')$$, 'P0001', 'invalid_input', 'D. a null signature flag is invalid_input');
select lives_ok(format($$select payments.mark_webhook_event(%s, 'processed')$$, (select r ->> 'webhook_event_id' from res where tag = 'w1')), 'D. mark_webhook_event works');
select is((select status || '|' || attempts || '|' || (processed_at is not null) from payments.webhook_event where id = (select (r ->> 'webhook_event_id')::bigint from res where tag = 'w1')),
          'processed|1|true', 'D. status, attempts and processed_at changed');
select throws_ok($$select payments.mark_webhook_event(1, 'bogus')$$, 'P0001', 'invalid_input', 'D. an unknown status is invalid_input');

-- ============================================================================
-- E. Happy path (U1): capture confirms the order, commits stock, posts the ledger entry, issues invoices
-- ============================================================================
insert into snap select 'A_on_hand',  on_hand  from inventory.stock where sku_id = 'a3000000-0000-7000-8000-000000000001';
insert into snap select 'A_reserved', reserved from inventory.stock where sku_id = 'a3000000-0000-7000-8000-000000000001';

select throws_ok(format($$select api.apply_payment_captured('mock', %L, 'pay_1', 0, 'upi')$$, (select r ->> 'provider_order_id' from res where tag = 'i1')), 'P0001', 'invalid_input',
                 'E. a zero amount is invalid_input');
select throws_ok($$select api.apply_payment_captured('mock', 'mock_order_unknown', 'pay_x', 100, 'upi')$$, 'P0001', 'not_found', 'E. an unknown provider order is not_found');
select throws_ok($$select api.apply_payment_captured('mock', null, 'pay_x', 100, 'upi')$$, 'P0001', 'invalid_input', 'E. a null provider order id is invalid_input');

set local role r_worker;
insert into res select 'c1', api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'i1'), 'pay_1', 120000, 'upi');
reset role;
select is((select r ->> 'result' from res where tag = 'c1'), 'captured', 'E. the result is captured');
select is((select r ->> 'order_status' from res where tag = 'c1'), 'confirmed', 'E. the response says the order is confirmed');
select is((select r ->> 'order_id' from res where tag = 'c1'), (select r ->> 'order_id' from res where tag = 'p1'), 'E. the response carries the order id');
select is((select o.status || '|' || o.version from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 'confirmed|1', 'E. order confirmed, version bumped once');
select is((select array_agg(s.status || ':' || s.version order by s.seller_id) from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')),
          array['confirmed:1', 'confirmed:1'], 'E. both shipments are confirmed');
select is((select count(*)::int from oms.shipment_event e join oms.shipment s on s.id = e.shipment_id
            where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1') and e.to_status = 'confirmed'
              and e.source = 'worker' and e.actor_role = 'system' and e.reason = 'payment_captured'), 2, 'E. one worker shipment_event per shipment');
select is((select array_agg(v.status || ':' || v.qty order by v.sku_id) from inventory.reservation v where v.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')),
          array['committed:2', 'committed:1'], 'E. both reservations are committed');
select is((select reserved from inventory.stock where sku_id = 'a3000000-0000-7000-8000-000000000001'), (select v from snap where k = 'A_reserved')::int, 'E. stock A reserved is unchanged by the commit');
select is((select on_hand from inventory.stock where sku_id = 'a3000000-0000-7000-8000-000000000001'), (select v from snap where k = 'A_on_hand')::int, 'E. stock A on_hand is unchanged (dispatch deducts)');
select is((select a.status || '|' || a.amount_paise || '|' || a.instrument || '|' || (a.captured_at is not null) from payments.payment_attempt a where a.pa_payment_id = 'pay_1'),
          'captured|120000|upi|true', 'E. the attempt is captured with amount, instrument and captured_at');
select is((select i.status || '|' || i.version from payments.payment_intent i where i.id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1')), 'captured|1', 'E. the intent is captured');

-- ledger: one balanced posted entry, D escrow / C customer liability
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key = 'capture:' || (select r ->> 'payment_id' from res where tag = 'c1')), 1, 'E. one ledger entry capture:{payment_id}');
select is((select e.kind || '|' || e.status || '|' || e.source_type from ledger.journal_entry e where e.idempotency_key = 'capture:' || (select r ->> 'payment_id' from res where tag = 'c1')),
          'capture|posted|payment_attempt', 'E. the entry is a posted capture sourced from the attempt');
select is((select string_agg(a.code || ':' || l.direction || ':' || l.amount_paise, ',' order by l.direction desc)
             from ledger.journal_entry e
             join ledger.journal_line l on l.entry_id = e.id and l.entry_created_at = e.created_at
             join ledger.account a on a.id = l.account_id
            where e.idempotency_key = 'capture:' || (select r ->> 'payment_id' from res where tag = 'c1')),
          'pa_escrow_clearing:D:120000,customer_order_liability:C:120000', 'E. D pa_escrow_clearing / C customer_order_liability, 120000 each');
select is((select a.owner_type || '|' || a.owner_id from ledger.journal_entry e
             join ledger.journal_line l on l.entry_id = e.id and l.entry_created_at = e.created_at
             join ledger.account a on a.id = l.account_id
            where e.idempotency_key = 'capture:' || (select r ->> 'payment_id' from res where tag = 'c1') and a.code = 'customer_order_liability'),
          'customer|c3000001-0000-7000-8000-000000000001', 'E. the liability account belongs to the customer');
select is((select sum(case l.direction when 'D' then l.amount_paise else -l.amount_paise end)::bigint from ledger.journal_entry e
             join ledger.journal_line l on l.entry_id = e.id and l.entry_created_at = e.created_at
            where e.idempotency_key = 'capture:' || (select r ->> 'payment_id' from res where tag = 'c1')), 0::bigint, 'E. the entry nets to zero');

-- invoices: one per shipment, placeholder GST
select is((select count(*)::int from tax.invoice i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 2, 'E. one invoice per shipment');
select is((select count(*)::int from tax.invoice i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1') and i.status = 'issued' and i.number ~ '^INV/[0-9]{4}/[0-9]{6}$'), 2,
          'E. both invoices are issued with the placeholder number format');
select is((select sum(i.total_paise)::bigint || '|' || sum(i.cgst_paise + i.sgst_paise + i.igst_paise)::bigint from tax.invoice i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')),
          '120000|0', 'E. invoice totals equal the order total and carry no GST (placeholder)');

-- outbox
select is((select count(*)::int from platform.outbox_event where event_type = 'payment.captured' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'c1')), 1, 'E. one payment.captured event');
select is((select (payload ->> 'late') || '|' || (payload ->> 'order_confirmed') || '|' || (payload ->> 'amount_paise') from platform.outbox_event
            where event_type = 'payment.captured' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'c1')), 'false|true|120000', 'E. payment.captured payload: not late, order confirmed, amount');
select is((select count(*)::int from platform.outbox_event where event_type = 'order.confirmed' and aggregate_id = (select r ->> 'order_id' from res where tag = 'p1')), 1, 'E. one order.confirmed event');
select is((select (payload ->> 'payment_method') || '|' || (payload ->> 'via') || '|' || jsonb_array_length(payload -> 'shipment_ids') || '|' || jsonb_array_length(payload -> 'invoice_numbers')
             from platform.outbox_event where event_type = 'order.confirmed' and aggregate_id = (select r ->> 'order_id' from res where tag = 'p1')),
          'prepaid|payment|2|2', 'E. order.confirmed carries prepaid, via payment, two shipments and two invoice numbers');

-- ============================================================================
-- F. Replay: nothing is written twice
-- ============================================================================
set local role r_worker;
insert into res select 'c1b', api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'i1'), 'pay_1', 120000, 'upi');
reset role;
select is((select r from res where tag = 'c1b'), (select r from res where tag = 'c1'), 'F. the replay returns the same body');
select is((select count(*)::int from payments.payment_attempt where intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1')), 1, 'F. no second attempt');
select is((select count(*)::int from ledger.journal_entry e where e.source_id = (select r ->> 'payment_id' from res where tag = 'c1')), 1, 'F. no second ledger entry');
select is((select count(*)::int from tax.invoice i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 2, 'F. no second invoice');
select is((select count(*)::int from platform.outbox_event where event_type in ('payment.captured', 'order.confirmed') and aggregate_id in
            ((select r ->> 'payment_intent_id' from res where tag = 'c1'), (select r ->> 'order_id' from res where tag = 'p1'))), 2, 'F. no second outbox event');
select is((select o.version from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 1, 'F. the order version did not move');
-- a second, different payment against the captured intent
select is((select api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'i1'), 'pay_1_dup', 120000, 'card') ->> 'result'), 'duplicate_capture',
          'F. a second payment id on a captured intent is a duplicate_capture');
select is((select a.status || '|' || a.failure_code from payments.payment_attempt a where a.pa_payment_id = 'pay_1_dup'), 'failed|duplicate_capture', 'F. the duplicate is recorded as a failed attempt');
select is((select count(*)::int from platform.outbox_event where event_type = 'payment.duplicate_capture'), 1, 'F. one payment.duplicate_capture event for finance');
select is((select count(*)::int from ledger.journal_entry e where e.source_id = (select r ->> 'payment_id' from res where tag = 'c1')), 1, 'F. the duplicate posted nothing');
-- the order is confirmed: a capture on it with a new payment on a fresh intent cannot happen, but a confirmed order refuses a second confirmation
select is((select api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'i1'), 'pay_1_dup', 120000, 'card') ->> 'result'), 'duplicate_capture',
          'F. the duplicate replay returns the same result');

-- ============================================================================
-- G. Amount mismatch (U2): evidence kept, nothing else changes; then the right amount captures
-- ============================================================================
select is((select api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'i2'), 'pay_2_bad', 49999, 'card') ->> 'result'), 'amount_mismatch',
          'G. a wrong amount returns amount_mismatch');
select is((select a.status || '|' || a.failure_code || '|' || a.amount_paise from payments.payment_attempt a where a.pa_payment_id = 'pay_2_bad'), 'failed|amount_mismatch|49999', 'G. the attempt records the amount PA reported');
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p2')), 'pending_payment', 'G. the order did not change');
select is((select status from payments.payment_intent where id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i2')), 'created', 'G. the intent did not change');
select is((select count(*)::int from inventory.reservation where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p2') and status = 'held'), 1, 'G. the reservation is still held');
select is((select count(*)::int from ledger.journal_entry e where e.source_id = (select a.id::text from payments.payment_attempt a where a.pa_payment_id = 'pay_2_bad')), 0, 'G. no ledger entry');
select is((select count(*)::int from platform.outbox_event where event_type = 'payment.amount_mismatch' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i2')), 1,
          'G. one payment.amount_mismatch event for finance');
select is((select api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'i2'), 'pay_2_bad', 49999, 'card') ->> 'result'), 'amount_mismatch', 'G. the replay is the same result');
select is((select count(*)::int from platform.outbox_event where event_type = 'payment.amount_mismatch' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i2')), 1,
          'G. the replay emitted no second event');
select is((select api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'i2'), 'pay_2_ok', 50000, 'netbanking') ->> 'result'), 'captured',
          'G. a later payment with the right amount captures');
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p2')), 'confirmed', 'G. and the order is confirmed');

-- ============================================================================
-- H. Failed payment (U3): intent failed, order untouched, retry reopens with a new provider order id
-- ============================================================================
select is((select api.apply_payment_failed('mock', (select r ->> 'provider_order_id' from res where tag = 'i3'), 'pay_3_f', 'bank_declined') ->> 'result'), 'failed', 'H. apply_payment_failed returns failed');
select is((select i.status from payments.payment_intent i where i.id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i3')), 'failed', 'H. the intent is failed');
select is((select a.status || '|' || a.failure_code from payments.payment_attempt a where a.pa_payment_id = 'pay_3_f'), 'failed|bank_declined', 'H. the attempt is failed with its code');
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p3')), 'pending_payment', 'H. the order stays pending_payment');
select is((select count(*)::int from inventory.reservation where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p3') and status = 'held'), 1, 'H. the reservation stays held');
select is((select api.apply_payment_failed('mock', (select r ->> 'provider_order_id' from res where tag = 'i3'), 'pay_3_f', 'bank_declined') ->> 'result'), 'failed', 'H. a replay returns failed');
select is((select count(*)::int from payments.payment_attempt where intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i3')), 1, 'H. the replay wrote no second attempt');
select is((select count(*)::int from platform.outbox_event where event_type = 'payment.failed' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i3')), 1, 'H. one payment.failed event');
select throws_ok($$select api.apply_payment_failed('mock', 'mock_order_unknown', null, null)$$, 'P0001', 'not_found', 'H. an unknown provider order is not_found');
-- retry: the customer asks for an intent again
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3000003-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i3r', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p3'), 'k-pi-3-retry');
reset role;
select is((select r ->> 'payment_intent_id' from res where tag = 'i3r'), (select r ->> 'payment_intent_id' from res where tag = 'i3'), 'H. the retry reuses the same intent');
select is((select r ->> 'status' from res where tag = 'i3r'), 'created', 'H. the intent is reopened');
select isnt((select r ->> 'provider_order_id' from res where tag = 'i3r'), (select r ->> 'provider_order_id' from res where tag = 'i3'), 'H. with a new provider order id');
select is((select api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'i3r'), 'pay_3_ok', 50000, 'upi') ->> 'result'), 'captured', 'H. the retry captures');
select is((select api.apply_payment_failed('mock', (select r ->> 'provider_order_id' from res where tag = 'i3r'), 'pay_3_late_fail', 'x') ->> 'result'), 'ignored', 'H. a failure after capture is ignored');
select is((select status from payments.payment_intent where id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i3')), 'captured', 'H. the captured intent stays captured');

-- ============================================================================
-- I. Late capture (U4): the reservation expired and was swept; stock is available -> re-reserve, confirm
-- ============================================================================
update inventory.reservation set status = 'expired', expires_at = now() - interval '1 minute' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p4');
update inventory.stock set reserved = reserved - 1 where sku_id = 'a3000000-0000-7000-8000-000000000001' and location_id = '63000000-0000-7000-8000-000000000001';   -- the sweeper gave it back
insert into snap select 'A_reserved_before_late', reserved from inventory.stock where sku_id = 'a3000000-0000-7000-8000-000000000001';
select is((select api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'i4'), 'pay_4', 50000, 'upi') ->> 'result'), 'captured', 'I. a late capture with stock available is captured');
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p4')), 'confirmed', 'I. the order is confirmed');
select is((select count(*)::int from inventory.reservation where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p4') and status = 'committed'), 1, 'I. a fresh reservation was made and committed');
select is((select count(*)::int from inventory.reservation where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p4') and status = 'expired'), 1, 'I. the expired one is untouched');
select is((select reserved from inventory.stock where sku_id = 'a3000000-0000-7000-8000-000000000001' and location_id = '63000000-0000-7000-8000-000000000001'),
          (select v from snap where k = 'A_reserved_before_late')::int + 1, 'I. stock reserved went up by the re-reserved quantity');
select is((select (payload ->> 'late') from platform.outbox_event where event_type = 'payment.captured' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i4')), 'true', 'I. the event says late');
select is((select count(*)::int from payments.refund where intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i4')), 0, 'I. no refund');
select is((select count(*)::int from tax.invoice where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p4')), 1, 'I. the invoice was issued');

-- U7: the sweeper had already marked the order payment_expired
update oms."order" set status = 'payment_expired' where id = (select (r ->> 'order_id')::uuid from res where tag = 'p7');
update inventory.reservation set status = 'expired', expires_at = now() - interval '1 minute' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p7');
update inventory.stock set reserved = reserved - 1 where sku_id = 'a3000000-0000-7000-8000-000000000001' and location_id = '63000000-0000-7000-8000-000000000001';
select is((select api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'i7'), 'pay_7', 50000, 'wallet') ->> 'result'), 'captured', 'I. a capture on a payment_expired order re-reserves and captures');
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p7')), 'confirmed', 'I. payment_expired -> confirmed');

-- ============================================================================
-- J. Late capture that cannot be honoured (U5): no stock -> cancelled_late_capture + refund row
-- ============================================================================
update inventory.reservation set status = 'expired', expires_at = now() - interval '1 minute' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p5');
update inventory.stock set reserved = 0, on_hand = 0 where sku_id = 'c4000000-0000-7000-8000-000000000001';   -- swept, and nothing left to sell
select is((select api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'i5'), 'pay_5', 20000, 'upi') ->> 'result'), 'cancelled_late_capture',
          'J. a late capture without stock is cancelled_late_capture');
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p5')), 'cancelled_late_capture', 'J. the order is cancelled_late_capture');
select is((select a.status from payments.payment_attempt a where a.pa_payment_id = 'pay_5'), 'captured', 'J. the money IS captured (attempt captured)');
select is((select status from payments.payment_intent where id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i5')), 'captured', 'J. the intent is captured');
select is((select f.idempotency_key || '|' || f.reason || '|' || f.status || '|' || f.amount_paise from payments.refund f where f.intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i5')),
          'refund:' || (select a.id::text from payments.payment_attempt a where a.pa_payment_id = 'pay_5') || ':late|late_capture|initiated|20000', 'J. a refund row refund:{payment_id}:late for the full amount');
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key = 'capture:' || (select a.id::text from payments.payment_attempt a where a.pa_payment_id = 'pay_5')), 1,
          'J. the capture entry is posted (money is in escrow until the refund)');
select is((select count(*)::int from inventory.reservation where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p5') and status in ('held', 'committed')), 0, 'J. nothing is reserved for the cancelled order');
select is((select s.status from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p5')), 'pending_payment', 'J. shipments are untouched (order machine is [TBD])');
select is((select count(*)::int from tax.invoice where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p5')), 0, 'J. no invoice');
select is((select count(*)::int from platform.outbox_event where aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i5') and event_type in ('payment.captured', 'refund.requested')), 2,
          'J. payment.captured and refund.requested were emitted');
select is((select count(*)::int from platform.outbox_event where aggregate_id = (select r ->> 'order_id' from res where tag = 'p5') and event_type = 'order.cancelled_late_capture'), 1,
          'J. order.cancelled_late_capture was emitted');
select is((select (payload ->> 'order_confirmed') from platform.outbox_event where event_type = 'payment.captured' and aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i5')), 'false',
          'J. payment.captured says the order was not confirmed');
select is((select api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'i5'), 'pay_5', 20000, 'upi') ->> 'result'), 'cancelled_late_capture', 'J. the replay returns the same result');
select is((select count(*)::int from payments.refund where intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i5')), 1, 'J. the replay created no second refund');
select is((select count(*)::int from platform.outbox_event where aggregate_id = (select r ->> 'payment_intent_id' from res where tag = 'i5')), 2, 'J. the replay emitted nothing new');

-- ============================================================================
-- K. list_open_intents (polling input), and r_worker really reaches everything it needs
-- ============================================================================
update payments.payment_intent set created_at = now() - interval '10 minutes' where id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i3');
select is((select count(*)::int from payments.list_open_intents(0, 100) where intent_id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i1')), 0, 'K. a captured intent is not listed');
select throws_ok($$select * from payments.list_open_intents(-1, 10)$$, 'P0001', 'invalid_input', 'K. a negative age is invalid_input');
-- open an intent for U6 again (hold restored) to have a created intent
update oms."order" set expires_at = now() + interval '10 minutes' where id = (select (r ->> 'order_id')::uuid from res where tag = 'p6');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3000006-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'i6', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p6'), 'k-pi-6');
reset role;
update payments.payment_intent set created_at = now() - interval '10 minutes' where id = (select (r ->> 'payment_intent_id')::uuid from res where tag = 'i6');
set local role r_worker;
insert into res select 'l1', (select jsonb_agg(jsonb_build_object('intent', intent_id, 'age', age_minutes, 'po', provider_order_id)) from payments.list_open_intents(5, 100) where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p6'));
reset role;
select is((select jsonb_array_length(r) from res where tag = 'l1'), 1, 'K. r_worker lists exactly the open intent older than 5 minutes');
select is((select (r -> 0 ->> 'intent') from res where tag = 'l1'), (select r ->> 'payment_intent_id' from res where tag = 'i6'), 'K. it is the U6 intent');

-- ============================================================================
-- L. Everything written in this transaction passes the commit-time ledger balance check
-- ============================================================================
select lives_ok($$set constraints all immediate$$, 'L. every ledger entry written here passes the commit-time balance check');
select lives_ok($$set constraints all deferred$$, 'L. constraints restored to deferred');

select * from finish();
rollback;
