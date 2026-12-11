-- pgTAP: seller accept / reject of shipments (migration 0038): api.seller_accept_shipment, api.seller_reject_shipment.
-- Orders are placed with the real api.place_order and confirmed with api.confirm_cod_order (customers), then the seller staff act
-- as real callers (`set local role authenticated` + request.jwt.claims). Results are stored in temp tables so assertions run as the
-- migrating role. Fixtures are rolled back. Ids are hex uuids prefixed 38. Demo seed rows may exist: every count is scoped to
-- fixture ids (shipment ids, fixture seller ids, fixture sku ids).
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_function('api', 'seller_accept_shipment', array['uuid']::name[], 'A. api.seller_accept_shipment(uuid) exists');
select has_function('api', 'seller_reject_shipment', array['uuid', 'text']::name[], 'A. api.seller_reject_shipment(uuid, text) exists');
select is(pg_get_userbyid(p.proowner)::text, 'postgres', 'A. api.' || p.proname || ' is owned by the migrating role')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('seller_accept_shipment', 'seller_reject_shipment');
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false),
          'A. api.' || p.proname || ' is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('seller_accept_shipment', 'seller_reject_shipment');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join (values ('api.seller_accept_shipment(uuid)'), ('api.seller_reject_shipment(uuid, text)')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0
              and p.proname in ('seller_accept_shipment', 'seller_reject_shipment')), 0, 'A. neither RPC is executable by PUBLIC');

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
  ('53800000-0000-7000-8000-000000000001', '0a380000-0000-7000-8000-0000000000a1', 'Shop One', 'Shop One Pvt Ltd', 'act-s1', 'A', '08AAAAA3801A1Z5', '08', 'approved', 'enabled', now(), '0a380000-0000-7000-8000-0000000000a2'),
  ('53800000-0000-7000-8000-000000000002', '0a380000-0000-7000-8000-0000000000a1', 'Shop Two', 'Shop Two Pvt Ltd', 'act-s2', 'A', '08AAAAA3802A1Z5', '08', 'approved', 'enabled', now(), '0a380000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('63800000-0000-7000-8000-000000000001', '53800000-0000-7000-8000-000000000001', 'W1', '{}', '302001'),
  ('63800000-0000-7000-8000-000000000002', '53800000-0000-7000-8000-000000000002', 'W2', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('53800000-0000-7000-8000-000000000001', '{SELF}'),
  ('53800000-0000-7000-8000-000000000002', '{SELF}');

insert into catalog.category (id, slug, name, path) values ('73800000-0000-7000-8000-000000000001', 'act-cat', 'Action Test Category', 'act-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d3800000-0000-7000-8000-000000000001', '53800000-0000-7000-8000-000000000001', '73800000-0000-7000-8000-000000000001', 'Blue vase', '6913', 'published'),
  ('d3800000-0000-7000-8000-000000000002', '53800000-0000-7000-8000-000000000002', '73800000-0000-7000-8000-000000000001', 'Clay pot',  '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a3800000-0000-7000-8000-000000000001', 'd3800000-0000-7000-8000-000000000001', 'AA', 'ready', 60000),
  ('a3800000-0000-7000-8000-000000000002', 'd3800000-0000-7000-8000-000000000002', 'AB', 'ready', 20000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e3800000-0000-7000-8000-000000000001', 'd3800000-0000-7000-8000-000000000001', '53800000-0000-7000-8000-000000000001', 'act-l1', 'live'),
  ('e3800000-0000-7000-8000-000000000002', 'd3800000-0000-7000-8000-000000000002', '53800000-0000-7000-8000-000000000002', 'act-l2', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a3800000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a380000-0000-7000-8000-0000000000a2'),
  ('a3800000-0000-7000-8000-000000000002', 20000, 20000, tstzrange(now() - interval '1 day', null, '[)'), '0a380000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a3800000-0000-7000-8000-000000000001', '63800000-0000-7000-8000-000000000001', '53800000-0000-7000-8000-000000000001', 100, '0a380000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a3800000-0000-7000-8000-000000000002', '63800000-0000-7000-8000-000000000002', '53800000-0000-7000-8000-000000000002', 100, '0a380000-0000-7000-8000-0000000000a2');

-- customers: c1 = P1 (S1 x2), c2 = P2 (S1 x1), c3 = P3 (S1 x1 + S2 x1), c4 = P4 (S1 x1, never confirmed)
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad380000-0000-7000-8000-000000000001', 'c3800000-0000-7000-8000-000000000001', 'C1 Home', '+919938000001', '1 Main Road', 'Jaipur', '08', '302001'),
  ('ad380000-0000-7000-8000-000000000002', 'c3800000-0000-7000-8000-000000000002', 'C2 Home', '+919938000002', '2 Main Road', 'Jaipur', '08', '302001'),
  ('ad380000-0000-7000-8000-000000000003', 'c3800000-0000-7000-8000-000000000003', 'C3 Home', '+919938000003', '3 Main Road', 'Jaipur', '08', '302001'),
  ('ad380000-0000-7000-8000-000000000004', 'c3800000-0000-7000-8000-000000000004', 'C4 Home', '+919938000004', '4 Main Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values
  ('ca380000-0000-7000-8000-000000000001', 'c3800000-0000-7000-8000-000000000001', '302001'),
  ('ca380000-0000-7000-8000-000000000002', 'c3800000-0000-7000-8000-000000000002', '302001'),
  ('ca380000-0000-7000-8000-000000000003', 'c3800000-0000-7000-8000-000000000003', '302001'),
  ('ca380000-0000-7000-8000-000000000004', 'c3800000-0000-7000-8000-000000000004', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('cb380000-0000-7000-8000-000000000001', 'ca380000-0000-7000-8000-000000000001', 'a3800000-0000-7000-8000-000000000001', '53800000-0000-7000-8000-000000000001', 2, '{}', 50000),
  ('cb380000-0000-7000-8000-000000000002', 'ca380000-0000-7000-8000-000000000002', 'a3800000-0000-7000-8000-000000000001', '53800000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb380000-0000-7000-8000-000000000003', 'ca380000-0000-7000-8000-000000000003', 'a3800000-0000-7000-8000-000000000001', '53800000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb380000-0000-7000-8000-000000000004', 'ca380000-0000-7000-8000-000000000003', 'a3800000-0000-7000-8000-000000000002', '53800000-0000-7000-8000-000000000002', 1, '{}', 20000),
  ('cb380000-0000-7000-8000-000000000005', 'ca380000-0000-7000-8000-000000000004', 'a3800000-0000-7000-8000-000000000001', '53800000-0000-7000-8000-000000000001', 1, '{}', 50000);

-- identity: seller staff of S1 (e1) and of S2 (e2); e5 is a signed-in user with no membership at all
insert into identity.role (id, code, scope) values ('ae380000-0000-7000-8000-000000000001', 'pgt_act_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f380000-0000-7000-8000-000000000001', 'c3800000-0000-7000-8000-0000000000e1', 'seller', '53800000-0000-7000-8000-000000000001', 'ae380000-0000-7000-8000-000000000001', 'active', '0a380000-0000-7000-8000-0000000000a2'),
  ('5f380000-0000-7000-8000-000000000002', 'c3800000-0000-7000-8000-0000000000e2', 'seller', '53800000-0000-7000-8000-000000000002', 'ae380000-0000-7000-8000-000000000001', 'active', '0a380000-0000-7000-8000-0000000000a2');

-- place the four orders, confirm P1..P3 as their customers
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-act-1', 'cod', 'ad380000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-act-2', 'cod', 'ad380000-0000-7000-8000-000000000002');
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-act-3', 'cod', 'ad380000-0000-7000-8000-000000000003');
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-act-4', 'cod', 'ad380000-0000-7000-8000-000000000004');
reset role;

insert into ord select tag, (r ->> 'order_id')::uuid from res where tag in ('p1', 'p2', 'p3', 'p4');
insert into sh select 'p1s1', s.id from oms.shipment s where s.order_id = (select id from ord where tag = 'p1');
insert into sh select 'p2s1', s.id from oms.shipment s where s.order_id = (select id from ord where tag = 'p2');
insert into sh select 'p3s1', s.id from oms.shipment s where s.order_id = (select id from ord where tag = 'p3') and s.seller_id = '53800000-0000-7000-8000-000000000001';
insert into sh select 'p3s2', s.id from oms.shipment s where s.order_id = (select id from ord where tag = 'p3') and s.seller_id = '53800000-0000-7000-8000-000000000002';
insert into sh select 'p4s1', s.id from oms.shipment s where s.order_id = (select id from ord where tag = 'p4');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'c1', api.confirm_cod_order((select id from ord where tag = 'p1'));
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'c2', api.confirm_cod_order((select id from ord where tag = 'p2'));
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'c3', api.confirm_cod_order((select id from ord where tag = 'p3'));
reset role;

select is((select count(*)::int from sh), 5, 'B. five fixture shipments');
select is((select count(*)::int from oms.shipment s where s.id in (select id from sh) and s.status = 'confirmed'), 4, 'B. four are confirmed');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p4s1')), 'pending_payment', 'B. P4 is still pending_payment');
select is((select st.reserved from inventory.stock st where st.sku_id = 'a3800000-0000-7000-8000-000000000001'), 5, 'B. S1 sku: 5 units reserved (2 + 1 + 1 + 1)');
select is((select b.pending_paise::text from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'seller_receivable' and a.owner_id = '53800000-0000-7000-8000-000000000001'), '2000',
          'B. S1 receivable pending = 1000 (P1) + 500 (P2) + 500 (P3)');

-- ============================================================================
-- C. Accept: authentication, authorisation, state
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.seller_accept_shipment('00000000-0000-7000-8000-000000000001')$$, 'P0001', 'not_authenticated', 'C. accept without a subject: not_authenticated');
select throws_ok($$select api.seller_reject_shipment('00000000-0000-7000-8000-000000000001', 'x')$$, 'P0001', 'not_authenticated', 'C. reject without a subject: not_authenticated');

select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select throws_ok($$select api.seller_accept_shipment(null)$$, 'P0001', 'invalid_input', 'C. accept null id: invalid_input');
select throws_ok($$select api.seller_accept_shipment('00000000-0000-7000-8000-0000000000ff')$$, 'P0001', 'not_found', 'C. accept unknown id: not_found');
select throws_ok(format($q$select api.seller_accept_shipment(%L)$q$, (select id from sh where tag = 'p3s2')), 'P0001', 'not_found',
                 'C. S1 staff cannot accept an S2 shipment: not_found (same as unknown)');
select throws_ok(format($q$select api.seller_accept_shipment(%L)$q$, (select id from sh where tag = 'p4s1')), 'P0001', 'invalid_state',
                 'C. accepting a pending_payment shipment: invalid_state');
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-0000000000e5","role":"authenticated"}', true);
select throws_ok(format($q$select api.seller_accept_shipment(%L)$q$, (select id from sh where tag = 'p1s1')), 'P0001', 'not_found',
                 'C. a user with no seller membership: not_found');
reset role;
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p1s1')), 'confirmed', 'C. the refused calls changed nothing');

-- ============================================================================
-- D. Accept: happy path and replay (P1)
-- ============================================================================
insert into kv select 'p1_version', s.version::text from oms.shipment s where s.id = (select id from sh where tag = 'p1s1');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
insert into res select 'acc1', api.seller_accept_shipment((select id from sh where tag = 'p1s1'));
reset role;

select is((select r ->> 'status' from res where tag = 'acc1'), 'seller_accepted', 'D. accept returns status seller_accepted');
select is((select r ->> 'shipment_id' from res where tag = 'acc1'), (select id::text from sh where tag = 'p1s1'), 'D. accept returns the shipment id');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p1s1')), 'seller_accepted', 'D. the shipment is seller_accepted');
select is((select s.version from oms.shipment s where s.id = (select id from sh where tag = 'p1s1')), (select v::int + 1 from kv where k = 'p1_version'), 'D. version bumped by exactly 1');
select is((select count(*)::int from oms.shipment_event e where e.shipment_id = (select id from sh where tag = 'p1s1')
              and e.from_status = 'confirmed' and e.to_status = 'seller_accepted' and e.actor_role = 'seller' and e.source = 'rpc'
              and e.actor_id = 'c3800000-0000-7000-8000-0000000000e1'), 1, 'D. one shipment_event, actor = the staff user, role seller, source rpc');
select is((select count(*)::int from platform.outbox_event o where o.event_type = 'shipment.seller_accepted' and o.aggregate_type = 'shipment'
              and o.aggregate_id = (select id::text from sh where tag = 'p1s1')), 1, 'D. one shipment.seller_accepted outbox event');
select is((select o.payload ->> 'seller_id' from platform.outbox_event o where o.event_type = 'shipment.seller_accepted'
              and o.aggregate_id = (select id::text from sh where tag = 'p1s1')), '53800000-0000-7000-8000-000000000001', 'D. the outbox payload carries the seller id');
select is((select o.payload::text like '%Main Road%' or o.payload::text like '%+9199%' from platform.outbox_event o
            where o.event_type = 'shipment.seller_accepted' and o.aggregate_id = (select id::text from sh where tag = 'p1s1')), false, 'D. no customer PII in the outbox payload');
select is((select st.reserved from inventory.stock st where st.sku_id = 'a3800000-0000-7000-8000-000000000001'), 5, 'D. accept does not touch stock');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
insert into res select 'acc1b', api.seller_accept_shipment((select id from sh where tag = 'p1s1'));
reset role;
select is((select r from res where tag = 'acc1b'), (select r from res where tag = 'acc1'), 'D. replay returns the same body');
select is((select count(*)::int from oms.shipment_event e where e.shipment_id = (select id from sh where tag = 'p1s1') and e.to_status = 'seller_accepted'), 1, 'D. replay writes no second event');
select is((select count(*)::int from platform.outbox_event o where o.event_type = 'shipment.seller_accepted' and o.aggregate_id = (select id::text from sh where tag = 'p1s1')), 1, 'D. replay emits no second outbox event');
select is((select s.version from oms.shipment s where s.id = (select id from sh where tag = 'p1s1')), (select v::int + 1 from kv where k = 'p1_version'), 'D. replay does not bump the version');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select throws_ok(format($q$select api.seller_reject_shipment(%L, 'changed my mind')$q$, (select id from sh where tag = 'p1s1')), 'P0001', 'invalid_state',
                 'D. rejecting an already accepted shipment: invalid_state');
reset role;
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p1s1')), 'seller_accepted', 'D. the refused reject changed nothing');

-- ============================================================================
-- E. Reject: input, authorisation
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select throws_ok(format($q$select api.seller_reject_shipment(%L, null)$q$, (select id from sh where tag = 'p2s1')), 'P0001', 'invalid_input', 'E. null reason: invalid_input');
select throws_ok(format($q$select api.seller_reject_shipment(%L, '   ')$q$, (select id from sh where tag = 'p2s1')), 'P0001', 'invalid_input', 'E. blank reason: invalid_input');
select throws_ok(format($q$select api.seller_reject_shipment(%L, %L)$q$, (select id from sh where tag = 'p2s1'), repeat('x', 201)), 'P0001', 'invalid_input', 'E. 201-character reason: invalid_input');
select throws_ok($$select api.seller_reject_shipment(null, 'out of stock')$$, 'P0001', 'invalid_input', 'E. null id: invalid_input');
select throws_ok($$select api.seller_reject_shipment('00000000-0000-7000-8000-0000000000ff', 'out of stock')$$, 'P0001', 'not_found', 'E. unknown id: not_found');
select throws_ok(format($q$select api.seller_reject_shipment(%L, 'out of stock')$q$, (select id from sh where tag = 'p3s2')), 'P0001', 'not_found', 'E. S1 staff cannot reject an S2 shipment: not_found');
select throws_ok(format($q$select api.seller_reject_shipment(%L, 'out of stock')$q$, (select id from sh where tag = 'p4s1')), 'P0001', 'invalid_state', 'E. rejecting a pending_payment shipment: invalid_state');
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-0000000000e5","role":"authenticated"}', true);
select throws_ok(format($q$select api.seller_reject_shipment(%L, 'out of stock')$q$, (select id from sh where tag = 'p2s1')), 'P0001', 'not_found', 'E. a user with no seller membership: not_found');
reset role;
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p2s1')), 'confirmed', 'E. the refused calls changed nothing');
select is((select count(*)::int from oms.cancellation c where c.shipment_id in (select id from sh)), 0, 'E. no cancellation row was written');

-- ============================================================================
-- F. Reject happy path: P2 (single shipment order)
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
insert into res select 'rej2', api.seller_reject_shipment((select id from sh where tag = 'p2s1'), '  Out of stock  ');
reset role;

select is((select r ->> 'status' from res where tag = 'rej2'), 'cancelled', 'F. reject returns status cancelled');
select is((select r ->> 'shipment_id' from res where tag = 'rej2'), (select id::text from sh where tag = 'p2s1'), 'F. reject returns the shipment id');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p2s1')), 'cancelled', 'F. the shipment is cancelled');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p2')), 'cancelled', 'F. the order is cancelled (all its shipments are)');
select is((select e.reason || '|' || e.actor_role || '|' || e.source || '|' || e.from_status from oms.shipment_event e
            where e.shipment_id = (select id from sh where tag = 'p2s1') and e.to_status = 'cancelled'),
          'Out of stock|seller|rpc|confirmed', 'F. one event: trimmed reason, role seller, source rpc, from confirmed');
select is((select c.cancelled_by || '|' || c.reason_code || '|' || c.reason_text || '|' || c.stock_released::text || '|' || c.seller_penalty::text || '|' || coalesce(c.refund_id::text, 'none')
             from oms.cancellation c where c.shipment_id = (select id from sh where tag = 'p2s1')),
          'seller|seller_rejected|Out of stock|true|true|none', 'F. cancellation row: seller, penalty flagged, stock released, no refund (COD)');
select is((select v.status from inventory.reservation v where v.order_id = (select id from ord where tag = 'p2')), 'released', 'F. the reservation is released');
select is((select st.reserved from inventory.stock st where st.sku_id = 'a3800000-0000-7000-8000-000000000001'), 4, 'F. S1 sku reserved fell from 5 to 4 (stock back to available)');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'p2s1')), 'voided', 'F. the pending COD ledger entry is voided');
select ok((select e.resolved_at is not null from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'p2s1')), 'F. the voided entry has resolved_at');
select is((select b.pending_paise::text || '|' || b.posted_paise::text from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'seller_receivable' and a.owner_id = '53800000-0000-7000-8000-000000000001'), '1500|0',
          'F. S1 receivable pending 2000 -> 1500, nothing posted (books stay balanced)');
select is((select count(*)::int from ledger.journal_entry e where e.source_id = (select id::text from sh where tag = 'p2s1') and e.source_type = 'shipment'), 1,
          'F. no compensating entry was created (the pending one was voided)');
select is((select i.status from tax.invoice i where i.shipment_id = (select id from sh where tag = 'p2s1')), 'issued',
          'F. the sale invoice is NOT deleted and stays issued (credit-note issuing does not exist yet: spec gap)');
select is((select count(*)::int from platform.outbox_event o where o.event_type = 'shipment.seller_rejected' and o.aggregate_type = 'shipment'
              and o.aggregate_id = (select id::text from sh where tag = 'p2s1')), 1, 'F. one shipment.seller_rejected outbox event');
select is((select o.payload ->> 'reason' || '|' || (o.payload ->> 'seller_penalty') || '|' || (o.payload ->> 'order_cancelled') from platform.outbox_event o
            where o.event_type = 'shipment.seller_rejected' and o.aggregate_id = (select id::text from sh where tag = 'p2s1')),
          'Out of stock|true|true', 'F. outbox payload: reason, seller_penalty, order_cancelled');
select is((select count(*)::int from platform.outbox_event o where o.event_type = 'ledger.entry_voided'
              and o.payload ->> 'idempotency_key' = 'cod_pending:' || (select id::text from sh where tag = 'p2s1')), 1, 'F. the ledger voiding emitted its own outbox event');

-- replay and follow-ups
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
insert into res select 'rej2b', api.seller_reject_shipment((select id from sh where tag = 'p2s1'), 'Out of stock');
select throws_ok(format($q$select api.seller_accept_shipment(%L)$q$, (select id from sh where tag = 'p2s1')), 'P0001', 'invalid_state', 'F. accepting a cancelled shipment: invalid_state');
reset role;
select is((select r from res where tag = 'rej2b'), (select r from res where tag = 'rej2'), 'F. replay returns the same body');
select is((select count(*)::int from oms.cancellation c where c.shipment_id = (select id from sh where tag = 'p2s1')), 1, 'F. replay writes no second cancellation row');
select is((select count(*)::int from oms.shipment_event e where e.shipment_id = (select id from sh where tag = 'p2s1') and e.to_status = 'cancelled'), 1, 'F. replay writes no second event');
select is((select count(*)::int from platform.outbox_event o where o.event_type = 'shipment.seller_rejected' and o.aggregate_id = (select id::text from sh where tag = 'p2s1')), 1, 'F. replay emits no second outbox event');
select is((select st.reserved from inventory.stock st where st.sku_id = 'a3800000-0000-7000-8000-000000000001'), 4, 'F. replay does not release stock twice');

-- ============================================================================
-- G. Reject one shipment of a two-seller order (P3): the other shipment and the order survive
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
insert into res select 'rej3', api.seller_reject_shipment((select id from sh where tag = 'p3s1'), 'Capacity full this week');
reset role;

select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p3s1')), 'cancelled', 'G. the S1 shipment is cancelled');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p3s2')), 'confirmed', 'G. the S2 shipment is untouched');
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p3')), 'confirmed', 'G. the order stays confirmed while a shipment is alive');
select is((select (o.payload ->> 'order_cancelled') from platform.outbox_event o where o.event_type = 'shipment.seller_rejected'
              and o.aggregate_id = (select id::text from sh where tag = 'p3s1')), 'false', 'G. outbox says order_cancelled = false');
select is((select array_agg(v.status order by v.sku_id) from inventory.reservation v where v.order_id = (select id from ord where tag = 'p3')),
          array['released', 'committed'], 'G. only the S1 reservation is released; the S2 one stays committed');
select is((select st.reserved from inventory.stock st where st.sku_id = 'a3800000-0000-7000-8000-000000000001'), 3, 'G. S1 sku reserved 4 -> 3');
select is((select st.reserved from inventory.stock st where st.sku_id = 'a3800000-0000-7000-8000-000000000002'), 1, 'G. S2 sku reserved unchanged (1)');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'p3s1')), 'voided', 'G. the S1 entry is voided');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'p3s2')), 'pending', 'G. the S2 entry is still pending');
select is((select b.pending_paise::text from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'seller_receivable' and a.owner_id = '53800000-0000-7000-8000-000000000001'), '1000', 'G. S1 receivable pending 1500 -> 1000 (only P1 left)');
select is((select b.pending_paise::text from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'seller_receivable' and a.owner_id = '53800000-0000-7000-8000-000000000002'), '200', 'G. S2 receivable pending untouched (200)');

-- the second seller rejects its own shipment: now every shipment is cancelled, so the order is
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
insert into res select 'rej3b', api.seller_reject_shipment((select id from sh where tag = 'p3s2'), 'Stock-out');
reset role;
select is((select o.status from oms."order" o where o.id = (select id from ord where tag = 'p3')), 'cancelled', 'G. after the last shipment is rejected the order is cancelled');
select is((select st.reserved from inventory.stock st where st.sku_id = 'a3800000-0000-7000-8000-000000000002'), 0, 'G. S2 sku reserved back to 0');

-- ============================================================================
-- H. A prepaid shipment with no captured payment is refused (0045 refunds paid ones; this fixture has no intent): nothing changes
-- ============================================================================
update oms.shipment set status = 'confirmed', payment_method = 'prepaid' where id = (select id from sh where tag = 'p4s1');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3800000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select throws_ok(format($q$select api.seller_reject_shipment(%L, 'out of stock')$q$, (select id from sh where tag = 'p4s1')), 'P0001', 'invalid_state',
                 'H. rejecting a prepaid shipment without a captured payment: invalid_state');
reset role;
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'p4s1')), 'confirmed', 'H. the prepaid shipment is unchanged');
select is((select count(*)::int from oms.cancellation c where c.shipment_id = (select id from sh where tag = 'p4s1')), 0, 'H. no cancellation row for it');

select * from finish();
rollback;
