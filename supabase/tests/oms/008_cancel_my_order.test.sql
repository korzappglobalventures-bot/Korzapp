-- pgTAP: customer cancels their own order (migration 0042): api.cancel_my_order and the new "can_cancel" key of api.get_my_order.
-- Orders are placed with the real api.place_order, confirmed with api.confirm_cod_order, the seller acts with the real 0038 RPCs.
-- place_order is COD only (0031): the prepaid case is a placed COD order converted by a direct update (as 002_payment_rpcs does).
-- Customers and sellers are real callers (`set local role authenticated` + request.jwt.claims); results go to temp tables so the
-- assertions run as the migrating role. Fixtures are rolled back. Ids are hex uuids prefixed 42. Demo seed rows may exist: every
-- count is scoped to fixture ids.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_function('api', 'cancel_my_order', array['uuid', 'text']::name[], 'A. api.cancel_my_order(uuid, text) exists');
select is((select pg_get_userbyid(p.proowner)::text from pg_proc p where p.oid = 'api.cancel_my_order(uuid,text)'::regprocedure), 'postgres',
          'A. api.cancel_my_order is owned by the migrating role');
select ok((select p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false) from pg_proc p where p.oid = 'api.cancel_my_order(uuid,text)'::regprocedure),
          'A. api.cancel_my_order is SECURITY DEFINER with an empty search_path');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join (values ('api.cancel_my_order(uuid,text)'), ('api.get_my_order(uuid)')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0 and p.proname in ('cancel_my_order', 'get_my_order')), 0,
          'A. neither RPC is executable by PUBLIC');

-- ============================================================================
-- B. Fixtures (as the migrating role)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
create temp table kv  (k text primary key, v text);
create temp table ord (tag text primary key, id uuid);
create temp table sh  (tag text primary key, id uuid);
grant all on res, kv, ord, sh to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('54200000-0000-7000-8000-000000000001', '0a420000-0000-7000-8000-0000000000a1', 'Shop One', 'Shop One Pvt Ltd', 'cnc-s1', 'A', '08AAAAA4201A1Z5', '08', 'approved', 'enabled', now(), '0a420000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('64200000-0000-7000-8000-000000000001', '54200000-0000-7000-8000-000000000001', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('54200000-0000-7000-8000-000000000001', '{SELF}');

insert into catalog.category (id, slug, name, path) values ('74200000-0000-7000-8000-000000000001', 'cnc-cat', 'Cancel Test Category', 'cnc-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d4200000-0000-7000-8000-000000000001', '54200000-0000-7000-8000-000000000001', '74200000-0000-7000-8000-000000000001', 'Blue vase', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a4200000-0000-7000-8000-000000000001', 'd4200000-0000-7000-8000-000000000001', 'CA', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e4200000-0000-7000-8000-000000000001', 'd4200000-0000-7000-8000-000000000001', '54200000-0000-7000-8000-000000000001', 'cnc-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a4200000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a420000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4200000-0000-7000-8000-000000000001', '64200000-0000-7000-8000-000000000001', '54200000-0000-7000-8000-000000000001', 100, '0a420000-0000-7000-8000-0000000000a2');

-- customers c1..c6, one order each: p1 (x2) COD confirmed -> cancelled by the customer; p2 COD unconfirmed -> cancelled; p3 COD confirmed then
-- seller-accepted (cannot cancel); p4 COD confirmed, later a prepaid order without a captured intent (invalid_state, 0045); p5 prepaid pending_payment with an intent
-- (cancel, then a late capture); p6 COD confirmed then rejected by the seller (customer cancel is invalid_state)
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad42000' || n || '-0000-7000-8000-000000000001')::uuid, ('c4200000-0000-7000-8000-00000000000' || n)::uuid,
       'C' || n || ' Home', '+91994200000' || n, n || ' Main Road', 'Jaipur', '08', '302001'
  from generate_series(1, 6) n;
insert into cart.cart (id, user_id, pincode)
select ('ca42000' || n || '-0000-7000-8000-000000000001')::uuid, ('c4200000-0000-7000-8000-00000000000' || n)::uuid, '302001'
  from generate_series(1, 6) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb42000' || n || '-0000-7000-8000-000000000001')::uuid, ('ca42000' || n || '-0000-7000-8000-000000000001')::uuid,
       'a4200000-0000-7000-8000-000000000001', '54200000-0000-7000-8000-000000000001', case when n = 1 then 2 else 1 end, '{}', 50000
  from generate_series(1, 6) n;

-- seller staff e1 of S1 (accept / reject / list)
insert into identity.role (id, code, scope) values ('ae420000-0000-7000-8000-000000000001', 'pgt_cnc_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f420000-0000-7000-8000-000000000001', 'c4200000-0000-7000-8000-0000000000e1', 'seller', '54200000-0000-7000-8000-000000000001', 'ae420000-0000-7000-8000-000000000001', 'active', '0a420000-0000-7000-8000-0000000000a2');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-cnc-1', 'cod', 'ad420001-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-cnc-2', 'cod', 'ad420002-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-cnc-3', 'cod', 'ad420003-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-cnc-4', 'cod', 'ad420004-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'p5', api.place_order('k-cnc-5', 'cod', 'ad420005-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'p6', api.place_order('k-cnc-6', 'cod', 'ad420006-0000-7000-8000-000000000001');
reset role;

insert into ord select tag, (r ->> 'order_id')::uuid from res where tag in ('p1', 'p2', 'p3', 'p4', 'p5', 'p6');
insert into sh select 'p' || n || 's1', s.id
  from generate_series(1, 6) n join oms.shipment s on s.order_id = (select id from ord where tag = 'p' || n);

-- confirm p1, p3, p4, p6 as their customers (p2 and p5 stay pending_payment)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'c1', api.confirm_cod_order((select id from ord where tag = 'p1'));
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'c3', api.confirm_cod_order((select id from ord where tag = 'p3'));
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'c4', api.confirm_cod_order((select id from ord where tag = 'p4'));
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'c6', api.confirm_cod_order((select id from ord where tag = 'p6'));
reset role;

-- p5 becomes a prepaid order (fixture) and gets a payment intent from its customer
update oms."order" set payment_method = 'prepaid' where id = (select id from ord where tag = 'p5');
update oms.shipment set payment_method = 'prepaid', cod_amount_paise = 0 where id = (select id from sh where tag = 'p5s1');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'pi5', api.create_payment_intent((select id from ord where tag = 'p5'), 'k-cnc-pi5');
reset role;

select is((select count(*)::int from oms.shipment s where s.id in (select id from sh) and s.status = 'confirmed'), 4, 'B. four shipments are confirmed (p1, p3, p4, p6)');
select is((select count(*)::int from oms.shipment s where s.id in (select id from sh) and s.status = 'pending_payment'), 2, 'B. two are pending_payment (p2, p5)');
select is((select st.reserved from inventory.stock st where st.sku_id = 'a4200000-0000-7000-8000-000000000001'), 7, 'B. 7 units reserved (2 + 1 x 5)');
select is((select r ->> 'status' from res where tag = 'pi5'), 'created', 'B. the p5 intent is created');

-- ============================================================================
-- C. Input, authentication, ownership
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.cancel_my_order('00000000-0000-7000-8000-000000000001', null)$$, 'P0001', 'not_authenticated', 'C. no subject: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.cancel_my_order(null, null)$$, 'P0001', 'invalid_input', 'C. null order id: invalid_input');
select throws_ok(format($q$select api.cancel_my_order(%L, %L)$q$, (select id from ord where tag = 'p1'), repeat('x', 201)), 'P0001', 'invalid_input',
                 'C. a 201-character reason: invalid_input');
select throws_ok($$select api.cancel_my_order('00000000-0000-7000-8000-0000000000ff', null)$$, 'P0001', 'not_found', 'C. unknown order: not_found');
select throws_ok(format($q$select api.cancel_my_order(%L, null)$q$, (select id from ord where tag = 'p4')), 'P0001', 'not_found',
                 'C. another customer''s order: not_found (same as unknown)');
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select throws_ok(format($q$select api.cancel_my_order(%L, null)$q$, (select id from ord where tag = 'p1')), 'P0001', 'not_found',
                 'C. seller staff cannot cancel a customer order: not_found');
reset role;
select is((select count(*)::int from oms."order" o where o.id in (select id from ord) and o.status = 'cancelled'), 0, 'C. the refused calls changed nothing');

-- ============================================================================
-- D. can_cancel before any action, and the existing get_my_order keys
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'g1', api.get_my_order((select id from ord where tag = 'p1'));
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'g2', api.get_my_order((select id from ord where tag = 'p2'));
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'g3', api.get_my_order((select id from ord where tag = 'p3'));
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'g4', api.get_my_order((select id from ord where tag = 'p4'));
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'g5', api.get_my_order((select id from ord where tag = 'p5'));
reset role;
select is((select r ->> 'can_cancel' from res where tag = 'g1'), 'true', 'D. can_cancel: COD confirmed, no seller accepted (p1)');
select is((select r ->> 'can_cancel' from res where tag = 'g2'), 'true', 'D. can_cancel: COD pending_payment (p2)');
select is((select r ->> 'can_cancel' from res where tag = 'g3'), 'true', 'D. can_cancel: COD confirmed, not yet accepted (p3)');
select is((select r ->> 'can_cancel' from res where tag = 'g5'), 'true', 'D. can_cancel: prepaid pending_payment (p5)');
select ok((select r ?& array['order_id', 'order_no', 'status', 'payment_method', 'placed_at', 'tax_mode', 'totals', 'items', 'shipments', 'invoices', 'can_cancel']
             from res where tag = 'g1'), 'D. every pre-0042 key is still present next to can_cancel');
select is((select jsonb_typeof(r -> 'can_cancel') from res where tag = 'g1'), 'boolean', 'D. can_cancel is a JSON boolean');

-- ============================================================================
-- E. Seller accepts p3, seller rejects p6: the customer can no longer cancel
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
insert into res select 'acc3', api.seller_accept_shipment((select id from sh where tag = 'p3s1'));
insert into res select 'rej6', api.seller_reject_shipment((select id from sh where tag = 'p6s1'), 'Out of stock');
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'g3b', api.get_my_order((select id from ord where tag = 'p3'));
select throws_ok(format($q$select api.cancel_my_order(%L, 'too late')$q$, (select id from ord where tag = 'p3')), 'P0001', 'invalid_state',
                 'E. cancelling after the seller accepted: invalid_state');
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'g6', api.get_my_order((select id from ord where tag = 'p6'));
select throws_ok(format($q$select api.cancel_my_order(%L, null)$q$, (select id from ord where tag = 'p6')), 'P0001', 'invalid_state',
                 'E. an order the seller already cancelled: invalid_state (not a customer cancellation)');
reset role;
select is((select r ->> 'can_cancel' from res where tag = 'g3b'), 'false', 'E. can_cancel is false once a seller accepted (p3)');
select is((select r ->> 'can_cancel' from res where tag = 'g6'), 'false', 'E. can_cancel is false for a cancelled order (p6)');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p3')), 'confirmed', 'E. p3 order is unchanged');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p3s1')), 'seller_accepted', 'E. p3 shipment is unchanged');
select is((select v.status from inventory.reservation v where v.order_id = (select id from ord where tag = 'p3')), 'committed', 'E. p3 reservation is still committed');
select is((select count(*)::int from oms.cancellation c where c.shipment_id in (select id from sh where tag in ('p3s1')) ), 0, 'E. p3 has no cancellation row');
select is((select st.reserved from inventory.stock st where st.sku_id = 'a4200000-0000-7000-8000-000000000001'), 6, 'E. reserved 7 -> 6 (the seller reject of p6 released one unit)');

-- ============================================================================
-- F. Case (b): COD confirmed, nobody accepted (p1, quantity 2) -> cancelled by the customer
-- ============================================================================
insert into kv select 'p1_ship_version', s.version::text from oms.shipment s where s.id = (select id from sh where tag = 'p1s1');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'can1', api.cancel_my_order((select id from ord where tag = 'p1'), '  Changed my mind  ');
insert into res select 'g1c', api.get_my_order((select id from ord where tag = 'p1'));
reset role;

select is((select r ->> 'status' from res where tag = 'can1'), 'cancelled', 'F. returns status cancelled');
select is((select r ->> 'order_id' from res where tag = 'can1'), (select id::text from ord where tag = 'p1'), 'F. returns the order id');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p1')), 'cancelled', 'F. the order is cancelled');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p1s1')), 'cancelled', 'F. the shipment is cancelled');
select is((select s.version from oms.shipment s where s.id = (select id from sh where tag = 'p1s1')), (select v::int + 1 from kv where k = 'p1_ship_version'), 'F. shipment version bumped by 1');
select is((select e.reason || '|' || e.actor_role || '|' || e.source || '|' || e.from_status || '|' || e.actor_id::text from oms.shipment_event e
            where e.shipment_id = (select id from sh where tag = 'p1s1') and e.to_status = 'cancelled'),
          'Changed my mind|customer|rpc|confirmed|c4200000-0000-7000-8000-000000000001', 'F. one event: trimmed reason, role customer, source rpc, from confirmed, actor the customer');
select is((select c.cancelled_by || '|' || c.reason_code || '|' || c.reason_text || '|' || c.stock_released::text || '|' || c.seller_penalty::text || '|' || coalesce(c.refund_id::text, 'none')
             from oms.cancellation c where c.shipment_id = (select id from sh where tag = 'p1s1')),
          'customer|customer_cancelled|Changed my mind|true|false|none', 'F. cancellation row: customer, no seller penalty, stock released, no refund (COD)');
select is((select v.status from inventory.reservation v where v.order_id = (select id from ord where tag = 'p1')), 'released', 'F. the committed reservation is released (C-22)');
select is((select st.reserved from inventory.stock st where st.sku_id = 'a4200000-0000-7000-8000-000000000001'), 4, 'F. reserved 6 -> 4 (the two units are back to available)');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'p1s1')), 'voided', 'F. the pending COD ledger entry is voided');
select is((select count(*)::int from ledger.journal_entry e where e.source_id = (select id::text from sh where tag = 'p1s1') and e.source_type = 'shipment'), 1,
          'F. no compensating entry was created (the pending one was voided)');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'p3s1')), 'pending',
          'F. another order''s pending entry (p3) is untouched');
select is((select i.status from tax.invoice i where i.shipment_id = (select id from sh where tag = 'p1s1')), 'issued',
          'F. the sale invoice stays issued (no credit notes yet: documented gap, as C-30)');
select is((select count(*)::int from platform.outbox_event o where o.event_type = 'order.cancelled' and o.aggregate_type = 'order'
              and o.aggregate_id = (select id::text from ord where tag = 'p1')), 1, 'F. one order.cancelled outbox event');
select is((select o.payload ->> 'cancelled_by' || '|' || (o.payload ->> 'previous_status') || '|' || (o.payload ->> 'payment_method') from platform.outbox_event o
            where o.event_type = 'order.cancelled' and o.aggregate_id = (select id::text from ord where tag = 'p1')),
          'customer|confirmed|cod', 'F. outbox payload: cancelled_by, previous_status, payment_method');
select is((select o.payload::text like '%Changed my mind%' or o.payload::text like '%Main Road%' from platform.outbox_event o
            where o.event_type = 'order.cancelled' and o.aggregate_id = (select id::text from ord where tag = 'p1')), false, 'F. no reason text or address in the outbox payload');
select is((select count(*)::int from platform.outbox_event o where o.event_type = 'ledger.entry_voided'
              and o.payload ->> 'idempotency_key' = 'cod_pending:' || (select id::text from sh where tag = 'p1s1')), 1, 'F. the ledger voiding emitted its own outbox event');
select is((select r ->> 'status' || '|' || (r ->> 'can_cancel') || '|' || (r -> 'shipments' -> 0 ->> 'status') from res where tag = 'g1c'),
          'cancelled|false|cancelled', 'F. get_my_order now shows cancelled, can_cancel false, shipment cancelled');

-- replay: same body, nothing written
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'can1b', api.cancel_my_order((select id from ord where tag = 'p1'), 'something else');
reset role;
select is((select r from res where tag = 'can1b'), (select r from res where tag = 'can1'), 'F. replay returns the same body');
select is((select count(*)::int from oms.cancellation c where c.shipment_id = (select id from sh where tag = 'p1s1')), 1, 'F. replay writes no second cancellation row');
select is((select count(*)::int from oms.shipment_event e where e.shipment_id = (select id from sh where tag = 'p1s1') and e.to_status = 'cancelled'), 1, 'F. replay writes no second event');
select is((select count(*)::int from platform.outbox_event o where o.event_type = 'order.cancelled' and o.aggregate_id = (select id::text from ord where tag = 'p1')), 1, 'F. replay emits no second outbox event');
select is((select st.reserved from inventory.stock st where st.sku_id = 'a4200000-0000-7000-8000-000000000001'), 4, 'F. replay does not release stock twice');
select is((select s.version from oms.shipment s where s.id = (select id from sh where tag = 'p1s1')), (select v::int + 1 from kv where k = 'p1_ship_version'), 'F. replay does not bump the version');

-- the seller no longer sees an acceptable shipment: it is listed as cancelled and accepting it is refused
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
insert into res select 'sl', api.seller_orders(50, 0, 'cancelled');
insert into res select 'sg', api.get_seller_order((select id from sh where tag = 'p1s1'));
select throws_ok(format($q$select api.seller_accept_shipment(%L)$q$, (select id from sh where tag = 'p1s1')), 'P0001', 'invalid_state',
                 'F. the seller cannot accept the cancelled shipment: invalid_state');
reset role;
select ok((select exists (select 1 from jsonb_array_elements(r -> 'items') e where e ->> 'shipment_id' = (select id::text from sh where tag = 'p1s1')) from res where tag = 'sl'),
          'F. the seller list (status cancelled) contains the shipment');
select is((select r ->> 'status' from res where tag = 'sg'), 'cancelled', 'F. get_seller_order shows the shipment as cancelled');

-- ============================================================================
-- G. Case (a): COD pending_payment (p2), no reason
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'can2', api.cancel_my_order((select id from ord where tag = 'p2'));
reset role;
select is((select r ->> 'status' from res where tag = 'can2'), 'cancelled', 'G. returns status cancelled');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p2')), 'cancelled', 'G. the order is cancelled');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p2s1')), 'cancelled', 'G. the shipment is cancelled');
select is((select e.from_status || '|' || e.actor_role || '|' || coalesce(e.reason, 'none') from oms.shipment_event e
            where e.shipment_id = (select id from sh where tag = 'p2s1') and e.to_status = 'cancelled'), 'pending_payment|customer|none', 'G. event: from pending_payment, no reason');
select is((select c.cancelled_by || '|' || coalesce(c.reason_text, 'none') || '|' || c.stock_released::text from oms.cancellation c where c.shipment_id = (select id from sh where tag = 'p2s1')),
          'customer|none|true', 'G. cancellation row: customer, no reason text, stock released');
select is((select v.status from inventory.reservation v where v.order_id = (select id from ord where tag = 'p2')), 'released', 'G. the held reservation is released');
select is((select st.reserved from inventory.stock st where st.sku_id = 'a4200000-0000-7000-8000-000000000001'), 3, 'G. reserved 4 -> 3');
select is((select count(*)::int from ledger.journal_entry e where e.source_id = (select id::text from sh where tag = 'p2s1')), 0, 'G. no ledger entry existed and none was written');
select is((select count(*)::int from tax.invoice i where i.order_id = (select id from ord where tag = 'p2')), 0, 'G. no invoice was ever issued');
select is((select o.payload ->> 'previous_status' from platform.outbox_event o where o.event_type = 'order.cancelled' and o.aggregate_id = (select id::text from ord where tag = 'p2')),
          'pending_payment', 'G. outbox: previous_status pending_payment');

-- ============================================================================
-- H. A prepaid order past pending_payment WITHOUT a captured intent (p4 converted by a direct update) is refused (0045: paid ones are
-- cancellable and refunded, see oms/009)
-- ============================================================================
update oms."order" set payment_method = 'prepaid' where id = (select id from ord where tag = 'p4');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'g4b', api.get_my_order((select id from ord where tag = 'p4'));
select throws_ok(format($q$select api.cancel_my_order(%L, null)$q$, (select id from ord where tag = 'p4')), 'P0001', 'invalid_state',
                 'H. a prepaid order with no captured payment: invalid_state');
reset role;
select is((select r ->> 'can_cancel' from res where tag = 'g4b'), 'false', 'H. can_cancel is false for a prepaid order with no captured payment');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p4')), 'confirmed', 'H. the order is unchanged');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p4s1')), 'confirmed', 'H. the shipment is unchanged');
select is((select v.status from inventory.reservation v where v.order_id = (select id from ord where tag = 'p4')), 'committed', 'H. the reservation is unchanged');
select is((select count(*)::int from oms.cancellation c where c.shipment_id = (select id from sh where tag = 'p4s1')), 0, 'H. no cancellation row');

-- ============================================================================
-- I. Prepaid pending_payment (p5): cancel closes the intent; a late capture is refunded, not confirmed
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4200000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'can5', api.cancel_my_order((select id from ord where tag = 'p5'), 'Ordered by mistake');
select throws_ok(format($q$select api.create_payment_intent(%L, 'k-cnc-pi5b')$q$, (select id from ord where tag = 'p5')), 'P0001', 'invalid_state',
                 'I. a payment intent can no longer be created for the cancelled order');
reset role;
select is((select r ->> 'status' from res where tag = 'can5'), 'cancelled', 'I. returns status cancelled');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p5')), 'cancelled', 'I. the order is cancelled');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p5s1')), 'cancelled', 'I. the shipment is cancelled');
select is((select i.status from payments.payment_intent i where i.order_id = (select id from ord where tag = 'p5')), 'expired', 'I. the open payment intent is expired');
select is((select v.status from inventory.reservation v where v.order_id = (select id from ord where tag = 'p5')), 'released', 'I. the held reservation is released');
select is((select st.reserved from inventory.stock st where st.sku_id = 'a4200000-0000-7000-8000-000000000001'), 2, 'I. reserved 3 -> 2 (p3 and p4 remain)');
select is((select count(*)::int from payments.refund f join payments.payment_intent i on i.id = f.intent_id where i.order_id = (select id from ord where tag = 'p5')), 0,
          'I. nothing was captured, so no refund row yet');

-- the provider reports a capture for the cancelled order (as the worker would; the migrating role holds EXECUTE too)
insert into res select 'cap5', api.apply_payment_captured('mock', (select r ->> 'provider_order_id' from res where tag = 'pi5'), 'pay_cnc_fake_5',
                                                          (select (r ->> 'amount_paise')::bigint from res where tag = 'pi5'), 'upi');
select is((select r ->> 'result' || '|' || (r ->> 'order_status') from res where tag = 'cap5'), 'cancelled_late_capture|cancelled',
          'I. late capture: result cancelled_late_capture, order_status stays cancelled (0039 handles it, unchanged)');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p5')), 'cancelled', 'I. the order is NOT confirmed by the capture');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p5s1')), 'cancelled', 'I. the shipment stays cancelled');
select is((select count(*)::int from payments.refund f join payments.payment_intent i on i.id = f.intent_id
            where i.order_id = (select id from ord where tag = 'p5') and f.reason = 'late_capture' and f.status = 'initiated'), 1, 'I. one late_capture refund row (initiated)');
select is((select f.amount_paise from payments.refund f join payments.payment_intent i on i.id = f.intent_id where i.order_id = (select id from ord where tag = 'p5')),
          (select (r ->> 'amount_paise')::bigint from res where tag = 'pi5'), 'I. the refund is for the captured amount');
select is((select count(*)::int from platform.outbox_event o where o.event_type = 'refund.requested' and o.payload ->> 'order_id' = (select id::text from ord where tag = 'p5')), 1,
          'I. one refund.requested outbox event');
select is((select count(*)::int from platform.outbox_event o where o.event_type = 'order.cancelled' and o.aggregate_id = (select id::text from ord where tag = 'p5')), 1,
          'I. still exactly one order.cancelled event (the capture adds none)');
select is((select count(*)::int from inventory.reservation v where v.order_id = (select id from ord where tag = 'p5') and v.status in ('held', 'committed')), 0,
          'I. the capture re-reserved no stock for the cancelled order');
select is((select st.reserved from inventory.stock st where st.sku_id = 'a4200000-0000-7000-8000-000000000001'), 2, 'I. reserved is still 2');

select * from finish();
rollback;
