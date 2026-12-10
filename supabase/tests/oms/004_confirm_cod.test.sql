-- pgTAP: api.confirm_cod_order_core and api.confirm_cod_order (migration 0032), COD confirmation, M1 skeleton.
-- Spec: PRD 5.3, docs/05-system-design.md section 28/29, docs/DBSCHEMA.md 9, 11.
-- Orders are placed with the real api.place_order as real callers (set local role authenticated + request.jwt.claims), then confirmed.
-- Successful calls are stored in a temp table (tag -> response) so assertions can run as the migrating role.
-- pgTAP cannot be called while acting as r_worker (no usage on `extensions`): that path is run as a plain statement and asserted after reset role.
-- Fixtures are inserted inside the test transaction and rolled back. Ids are hex uuids, unique per section.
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
  ('52000000-0000-7000-8000-000000000001', '0b000000-0000-7000-8000-0000000000a1', 'Seller One', 'Seller One Pvt Ltd', 'cod-s1', 'A', '08AAAAA0011A1Z5', '08', 'approved', 'enabled', now(), '0b000000-0000-7000-8000-0000000000a2'),
  ('52000000-0000-7000-8000-000000000002', '0b000000-0000-7000-8000-0000000000a1', 'Seller Two', 'Seller Two Pvt Ltd', 'cod-s2', 'A', '08AAAAA0012A1Z5', '08', 'approved', 'enabled', now(), '0b000000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('62000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', 'W1', '{}', '302001'),
  ('62000000-0000-7000-8000-000000000002', '52000000-0000-7000-8000-000000000002', 'W2', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('52000000-0000-7000-8000-000000000001', '{SELF}'),
  ('52000000-0000-7000-8000-000000000002', '{SELF}');

insert into catalog.category (id, slug, name, path) values ('72000000-0000-7000-8000-000000000001', 'cod-cat', 'COD Category', 'cod-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d2000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', '72000000-0000-7000-8000-000000000001', 'Blue vase', '6913', 'published'),
  ('d2000000-0000-7000-8000-000000000002', '52000000-0000-7000-8000-000000000002', '72000000-0000-7000-8000-000000000001', 'Clay pot',  '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a2000000-0000-7000-8000-000000000001', 'd2000000-0000-7000-8000-000000000001', 'A', 'ready', 60000),
  ('b3000000-0000-7000-8000-000000000001', 'd2000000-0000-7000-8000-000000000002', 'B', 'ready', 20000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e2000000-0000-7000-8000-000000000001', 'd2000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', 'cod-l1', 'live'),
  ('e2000000-0000-7000-8000-000000000002', 'd2000000-0000-7000-8000-000000000002', '52000000-0000-7000-8000-000000000002', 'cod-l2', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a2000000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0b000000-0000-7000-8000-0000000000a2'),
  ('b3000000-0000-7000-8000-000000000001', 20000, 20000, tstzrange(now() - interval '1 day', null, '[)'), '0b000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a2000000-0000-7000-8000-000000000001', '62000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', 100, '0b000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('b3000000-0000-7000-8000-000000000001', '62000000-0000-7000-8000-000000000002', '52000000-0000-7000-8000-000000000002', 100, '0b000000-0000-7000-8000-0000000000a2');

-- customers: U1 (two sellers: happy path, replay), U2 (expired reservation), U3 (cancelled), U4 (worker core, invalid via),
--            U5 (stranger), U6 (prepaid order)
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad200000-0000-7000-8000-000000000001', 'c2000000-0000-7000-8000-000000000001', 'U1 Home', '+919999910001', '1 Main Road', 'Jaipur', '08', '302001'),
  ('ad200000-0000-7000-8000-000000000002', 'c2000000-0000-7000-8000-000000000002', 'U2 Home', '+919999910002', '2 Main Road', 'Jaipur', '08', '302001'),
  ('ad200000-0000-7000-8000-000000000003', 'c2000000-0000-7000-8000-000000000003', 'U3 Home', '+919999910003', '3 Main Road', 'Jaipur', '08', '302001'),
  ('ad200000-0000-7000-8000-000000000004', 'c2000000-0000-7000-8000-000000000004', 'U4 Home', '+919999910004', '4 Main Road', 'Jaipur', '08', '302001'),
  ('ad200000-0000-7000-8000-000000000006', 'c2000000-0000-7000-8000-000000000006', 'U6 Home', '+919999910006', '6 Main Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values
  ('ca200000-0000-7000-8000-000000000001', 'c2000000-0000-7000-8000-000000000001', '302001'),
  ('ca200000-0000-7000-8000-000000000002', 'c2000000-0000-7000-8000-000000000002', '302001'),
  ('ca200000-0000-7000-8000-000000000003', 'c2000000-0000-7000-8000-000000000003', '302001'),
  ('ca200000-0000-7000-8000-000000000004', 'c2000000-0000-7000-8000-000000000004', '302001'),
  ('ca200000-0000-7000-8000-000000000006', 'c2000000-0000-7000-8000-000000000006', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('cb200000-0000-7000-8000-000000000001', 'ca200000-0000-7000-8000-000000000001', 'a2000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', 2, '{}', 50000),
  ('cb200000-0000-7000-8000-000000000002', 'ca200000-0000-7000-8000-000000000001', 'b3000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000002', 1, '{}', 20000),
  ('cb200000-0000-7000-8000-000000000003', 'ca200000-0000-7000-8000-000000000002', 'a2000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb200000-0000-7000-8000-000000000004', 'ca200000-0000-7000-8000-000000000003', 'a2000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb200000-0000-7000-8000-000000000005', 'ca200000-0000-7000-8000-000000000004', 'a2000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb200000-0000-7000-8000-000000000006', 'ca200000-0000-7000-8000-000000000006', 'a2000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', 1, '{}', 50000);

-- place the five orders as their owners
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-cod-1', 'cod', 'ad200000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-cod-2', 'cod', 'ad200000-0000-7000-8000-000000000002');
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-cod-3', 'cod', 'ad200000-0000-7000-8000-000000000003');
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-cod-4', 'cod', 'ad200000-0000-7000-8000-000000000004');
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'p6', api.place_order('k-cod-6', 'cod', 'ad200000-0000-7000-8000-000000000006');
reset role;

select is((select count(*)::int from res where tag like 'p%'), 5, 'A. five COD orders were placed');
select is((select count(*)::int from oms."order" where id in (select (r ->> 'order_id')::uuid from res) and status = 'pending_payment'), 5,
          'A. all five are pending_payment before confirmation');

-- ============================================================================
-- B. Structure and privileges
-- ============================================================================
select has_function('api', 'confirm_cod_order_core', array['uuid', 'uuid', 'text']::name[], 'B. api.confirm_cod_order_core(uuid, uuid, text) exists');
select has_function('api', 'confirm_cod_order', array['uuid']::name[], 'B. api.confirm_cod_order(uuid) exists');
select ok((select prosecdef from pg_proc where oid = 'api.confirm_cod_order_core(uuid,uuid,text)'::regprocedure), 'B. the core is SECURITY DEFINER');
select ok((select prosecdef from pg_proc where oid = 'api.confirm_cod_order(uuid)'::regprocedure), 'B. the caller-facing RPC is SECURITY DEFINER');
select ok(exists (select 1 from pg_proc p, unnest(p.proconfig) cfg
                   where p.oid = 'api.confirm_cod_order_core(uuid,uuid,text)'::regprocedure and cfg = 'search_path=""'), 'B. the core pins search_path to empty');
select ok(exists (select 1 from pg_proc p, unnest(p.proconfig) cfg
                   where p.oid = 'api.confirm_cod_order(uuid)'::regprocedure and cfg = 'search_path=""'), 'B. the RPC pins search_path to empty');
select is((select pg_get_userbyid(proowner)::text from pg_proc where oid = 'api.confirm_cod_order_core(uuid,uuid,text)'::regprocedure), 'postgres', 'B. the core is owned by postgres');
select is((select pg_get_userbyid(proowner)::text from pg_proc where oid = 'api.confirm_cod_order(uuid)'::regprocedure), 'postgres', 'B. the RPC is owned by postgres');
select is(has_function_privilege(r, 'api.confirm_cod_order_core(uuid,uuid,text)', 'EXECUTE'), false, 'B. ' || r || ' cannot execute the core')
  from unnest(array['anon', 'authenticated', 'service_role']) as r;
select is(has_function_privilege('r_worker', 'api.confirm_cod_order_core(uuid,uuid,text)', 'EXECUTE'), true, 'B. r_worker can execute the core');
select is(has_function_privilege('postgres', 'api.confirm_cod_order_core(uuid,uuid,text)', 'EXECUTE'), true, 'B. postgres can execute the core');
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                       where p.oid = 'api.confirm_cod_order_core(uuid,uuid,text)'::regprocedure and a.grantee = 0), 'B. the core is not executable by PUBLIC');
select is(has_function_privilege('authenticated', 'api.confirm_cod_order(uuid)', 'EXECUTE'), true, 'B. authenticated can execute the RPC');
select is(has_function_privilege(r, 'api.confirm_cod_order(uuid)', 'EXECUTE'), false, 'B. ' || r || ' cannot execute the RPC')
  from unnest(array['anon', 'service_role', 'r_worker']) as r;
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                       where p.oid = 'api.confirm_cod_order(uuid)'::regprocedure and a.grantee = 0), 'B. the RPC is not executable by PUBLIC');
select is((select count(*)::int from pg_proc where proname in ('confirm_cod_order', 'confirm_cod_order_core') and pronamespace = 'api'::regnamespace), 2,
          'B. exactly one overload of each function');

-- ============================================================================
-- C. Authentication, ownership, privileges at call time (nothing confirmed yet)
-- ============================================================================
set local role anon;
select throws_ok(format($$select api.confirm_cod_order(%L)$$, (select (r ->> 'order_id') from res where tag = 'p1')), '42501', null, 'C. anon cannot call the RPC');
select throws_ok(format($$select api.confirm_cod_order_core(%L, null, 'otp')$$, (select (r ->> 'order_id') from res where tag = 'p1')), '42501', null, 'C. anon cannot call the core');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok(format($$select api.confirm_cod_order(%L)$$, (select (r ->> 'order_id') from res where tag = 'p1')), 'P0001', 'forbidden',
                 'C. an authenticated session without a subject gets forbidden');
-- a stranger (U5) cannot confirm U1's order, and the answer is the same as for a missing order
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select throws_ok(format($$select api.confirm_cod_order(%L)$$, (select (r ->> 'order_id') from res where tag = 'p1')), 'P0001', 'not_found',
                 'C. another customer cannot confirm the order (not_found, existence not revealed)');
select throws_ok($$select api.confirm_cod_order('00000000-0000-7000-8000-00000000dead')$$, 'P0001', 'not_found', 'C. an unknown order is not_found');
select throws_ok($$select api.confirm_cod_order(null)$$, 'P0001', 'not_found', 'C. a null order id is not_found');
-- a client role cannot reach the core even for its own order
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.confirm_cod_order_core(%L, null, 'skeleton_self')$$, (select (r ->> 'order_id') from res where tag = 'p1')), '42501', null,
                 'C. authenticated cannot call the core directly (even for its own order)');
reset role;
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 'pending_payment',
          'C. the rejected calls left the order pending_payment');
select is((select count(*)::int from platform.outbox_event where event_type = 'order.confirmed' and aggregate_id = (select r ->> 'order_id' from res where tag = 'p1')), 0,
          'C. the rejected calls emitted no outbox event');

-- ============================================================================
-- D. Happy path (U1: two sellers, two shipments, two reservations)
-- ============================================================================
insert into snap select 'A_on_hand',  on_hand  from inventory.stock where sku_id = 'a2000000-0000-7000-8000-000000000001';
insert into snap select 'A_reserved', reserved from inventory.stock where sku_id = 'a2000000-0000-7000-8000-000000000001';
insert into snap select 'B_on_hand',  on_hand  from inventory.stock where sku_id = 'b3000000-0000-7000-8000-000000000001';
insert into snap select 'B_reserved', reserved from inventory.stock where sku_id = 'b3000000-0000-7000-8000-000000000001';
insert into snap select 'A_moves', count(*) from inventory.stock_movement where sku_id = 'a2000000-0000-7000-8000-000000000001';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'c1', api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p1'));
reset role;

select is((select r ->> 'status' from res where tag = 'c1'), 'confirmed', 'D. the response says confirmed');
select is((select r ->> 'order_id' from res where tag = 'c1'), (select r ->> 'order_id' from res where tag = 'p1'), 'D. the response carries the order id');
select is((select r ->> 'order_no' from res where tag = 'c1'), (select r ->> 'order_no' from res where tag = 'p1'), 'D. the response carries the order_no');
select is((select jsonb_array_length(r -> 'shipments') from res where tag = 'c1'), 2, 'D. the response lists both shipments');
select is((select o.status || '|' || o.version from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 'confirmed|1',
          'D. order status confirmed and version bumped once');
select is((select array_agg(s.status || ':' || s.version order by s.seller_id) from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')),
          array['confirmed:1', 'confirmed:1'], 'D. both shipments are confirmed (version bumped)');
select is((select array_agg(v.status || ':' || v.qty order by v.sku_id) from inventory.reservation v where v.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')),
          array['committed:2', 'committed:1'], 'D. both reservations are committed');
select is((select reserved from inventory.stock where sku_id = 'a2000000-0000-7000-8000-000000000001'), (select v from snap where k = 'A_reserved')::int,
          'D. stock A reserved is unchanged (commit keeps the stock reserved)');
select is((select on_hand from inventory.stock where sku_id = 'a2000000-0000-7000-8000-000000000001'), (select v from snap where k = 'A_on_hand')::int,
          'D. stock A on_hand is unchanged (deduction happens at dispatch)');
select is((select reserved from inventory.stock where sku_id = 'b3000000-0000-7000-8000-000000000001'), (select v from snap where k = 'B_reserved')::int, 'D. stock B reserved is unchanged');
select is((select on_hand from inventory.stock where sku_id = 'b3000000-0000-7000-8000-000000000001'), (select v from snap where k = 'B_on_hand')::int, 'D. stock B on_hand is unchanged');
select is((select count(*) from inventory.stock_movement where sku_id = 'a2000000-0000-7000-8000-000000000001'), (select v from snap where k = 'A_moves'),
          'D. no stock movement was written by the confirmation');

select is((select count(*)::int from oms.shipment_event e join oms.shipment s on s.id = e.shipment_id
            where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1') and e.from_status = 'pending_payment' and e.to_status = 'confirmed'), 2,
          'D. one confirmed shipment_event per shipment');
select is((select count(*)::int from oms.shipment_event e join oms.shipment s on s.id = e.shipment_id
            where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1') and e.to_status = 'confirmed'
              and e.source = 'rpc' and e.actor_role = 'customer' and e.actor_id = 'c2000000-0000-7000-8000-000000000001'
              and e.reason = 'cod_confirmed' and e.payload ->> 'via' = 'skeleton_self'), 2,
          'D. the events record the customer, source rpc, reason cod_confirmed and via skeleton_self');

select is((select count(*)::int from platform.outbox_event where aggregate_type = 'order' and event_type = 'order.confirmed'
              and aggregate_id = (select r ->> 'order_id' from res where tag = 'p1')), 1, 'D. exactly one order.confirmed outbox event');
select is((select (payload ->> 'order_no') || '|' || (payload ->> 'via') || '|' || (payload ->> 'status') || '|' || jsonb_array_length(payload -> 'shipment_ids')
                   || '|' || jsonb_array_length(payload -> 'seller_ids') || '|' || (actor_id::text)
             from platform.outbox_event where event_type = 'order.confirmed' and aggregate_id = (select r ->> 'order_id' from res where tag = 'p1')),
          (select r ->> 'order_no' from res where tag = 'p1') || '|skeleton_self|confirmed|2|2|c2000000-0000-7000-8000-000000000001',
          'D. the outbox payload carries order_no, via, status, two shipment ids, two seller ids and the actor');
select is((select aggregate_seq from platform.outbox_event where event_type = 'order.confirmed' and aggregate_id = (select r ->> 'order_id' from res where tag = 'p1')), 2::bigint,
          'D. order.confirmed is the second event of the order aggregate (after order.placed)');

-- ============================================================================
-- E. Idempotent replay
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'c1b', api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p1'));
reset role;
select is((select r from res where tag = 'c1b'), (select r from res where tag = 'c1'), 'E. the replay returns the same body');
select is((select count(*)::int from oms.shipment_event e join oms.shipment s on s.id = e.shipment_id
            where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1') and e.to_status = 'confirmed'), 2, 'E. the replay wrote no second shipment_event');
select is((select count(*)::int from platform.outbox_event where event_type = 'order.confirmed' and aggregate_id = (select r ->> 'order_id' from res where tag = 'p1')), 1,
          'E. the replay emitted no second outbox event');
select is((select o.version from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'p1')), 1, 'E. the replay did not bump the order version');
select is((select count(*)::int from inventory.reservation where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p1') and status = 'committed'), 2,
          'E. both reservations are still committed (no second commit)');
select is((select reserved from inventory.stock where sku_id = 'a2000000-0000-7000-8000-000000000001'), (select v from snap where k = 'A_reserved')::int, 'E. stock A reserved is still unchanged');

-- ============================================================================
-- F. Expired reservation: reservation_expired, everything untouched (U2)
-- ============================================================================
update inventory.reservation set status = 'expired', expires_at = now() - interval '1 minute'
 where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p2');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(format($$select api.confirm_cod_order(%L)$$, (select (r ->> 'order_id') from res where tag = 'p2')), 'P0001', 'reservation_expired',
                 'F. an order whose reservation expired cannot be confirmed (reservation_expired)');
reset role;
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p2')), 'pending_payment', 'F. the order is still pending_payment');
select is((select s.status from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p2')), 'pending_payment', 'F. the shipment is still pending_payment');
select is((select count(*)::int from oms.shipment_event e join oms.shipment s on s.id = e.shipment_id
            where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p2') and e.to_status = 'confirmed'), 0, 'F. no confirmed shipment_event');
select is((select count(*)::int from platform.outbox_event where event_type = 'order.confirmed' and aggregate_id = (select r ->> 'order_id' from res where tag = 'p2')), 0, 'F. no outbox event');
select is((select v.status from inventory.reservation v where v.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p2')), 'expired',
          'F. the reservation is untouched (not re-reserved)');
-- an order with no reservation at all is the same case
delete from inventory.reservation where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p2');
select throws_ok(format($$select api.confirm_cod_order_core(%L, null, 'otp')$$, (select (r ->> 'order_id') from res where tag = 'p2')), 'P0001', 'reservation_expired',
                 'F. an order with no reservation raises reservation_expired (run as the migrating role)');

-- ============================================================================
-- G. Wrong state: cancelled, payment_expired, and a prepaid order
-- ============================================================================
update oms."order" set status = 'cancelled' where id = (select (r ->> 'order_id')::uuid from res where tag = 'p3');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok(format($$select api.confirm_cod_order(%L)$$, (select (r ->> 'order_id') from res where tag = 'p3')), 'P0001', 'invalid_state',
                 'G. a cancelled order cannot be confirmed (invalid_state)');
reset role;
update oms."order" set status = 'payment_expired' where id = (select (r ->> 'order_id')::uuid from res where tag = 'p3');
select throws_ok(format($$select api.confirm_cod_order_core(%L, null, 'otp')$$, (select (r ->> 'order_id') from res where tag = 'p3')), 'P0001', 'invalid_state',
                 'G. a payment_expired order cannot be confirmed (invalid_state)');
select is((select s.status from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p3')), 'pending_payment', 'G. the shipment of the rejected order is untouched');
select is((select v.status from inventory.reservation v where v.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p3')), 'held', 'G. the reservation of the rejected order is untouched');
update oms."order" set payment_method = 'prepaid' where id = (select (r ->> 'order_id')::uuid from res where tag = 'p6');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select throws_ok(format($$select api.confirm_cod_order(%L)$$, (select (r ->> 'order_id') from res where tag = 'p6')), 'P0001', 'invalid_state',
                 'G. a non-COD order is invalid_state');
reset role;

-- ============================================================================
-- H. The core: invalid input, then r_worker runs it for U4 (via whatsapp, no actor)
-- ============================================================================
select throws_ok(format($$select api.confirm_cod_order_core(%L, null, 'sms')$$, (select (r ->> 'order_id') from res where tag = 'p4')), 'P0001', 'invalid_input',
                 'H. an unknown via is invalid_input');
select throws_ok(format($$select api.confirm_cod_order_core(%L, null, null)$$, (select (r ->> 'order_id') from res where tag = 'p4')), 'P0001', 'invalid_input',
                 'H. a null via is invalid_input');
select throws_ok($$select api.confirm_cod_order_core(null, null, 'otp')$$, 'P0001', 'invalid_input', 'H. a null order id is invalid_input');
select throws_ok($$select api.confirm_cod_order_core('00000000-0000-7000-8000-00000000dead', null, 'otp')$$, 'P0001', 'not_found', 'H. an unknown order is not_found');
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p4')), 'pending_payment', 'H. the rejected calls left the order pending_payment');

set local role r_worker;
insert into res select 'c4', api.confirm_cod_order_core((select (r ->> 'order_id')::uuid from res where tag = 'p4'), null, 'whatsapp');
reset role;
select is((select r ->> 'status' from res where tag = 'c4'), 'confirmed', 'H. r_worker can run the core: the order is confirmed');
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p4')), 'confirmed', 'H. the order row is confirmed');
select is((select s.status from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p4')), 'confirmed', 'H. the shipment is confirmed');
select is((select v.status from inventory.reservation v where v.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p4')), 'committed', 'H. the reservation is committed');
select is((select count(*)::int from oms.shipment_event e join oms.shipment s on s.id = e.shipment_id
            where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p4') and e.to_status = 'confirmed'
              and e.source = 'worker' and e.actor_role = 'system' and e.actor_id is null and e.payload ->> 'via' = 'whatsapp'), 1,
          'H. the worker event records source worker, role system, no actor and via whatsapp');
select is((select payload ->> 'via' from platform.outbox_event where event_type = 'order.confirmed' and aggregate_id = (select r ->> 'order_id' from res where tag = 'p4')), 'whatsapp',
          'H. the outbox payload carries via whatsapp');
-- the core is idempotent too
select is((select api.confirm_cod_order_core((select (r ->> 'order_id')::uuid from res where tag = 'p4'), null, 'whatsapp')), (select r from res where tag = 'c4'),
          'H. a second core call returns the same body');
select is((select count(*)::int from platform.outbox_event where event_type = 'order.confirmed' and aggregate_id = (select r ->> 'order_id' from res where tag = 'p4')), 1,
          'H. the second core call emitted no second outbox event');
-- every accepted via is valid
select lives_ok(format($$select api.confirm_cod_order_core(%L, null, v)$$, (select (r ->> 'order_id') from res where tag = 'p4')) || ' from unnest(array[''otp'', ''trusted_customer'', ''skeleton_self'']) v',
                'H. otp, trusted_customer and skeleton_self are accepted vias (replays here)');

select * from finish();
rollback;
