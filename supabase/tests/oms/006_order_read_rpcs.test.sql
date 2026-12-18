-- pgTAP: order read RPCs (migration 0036): api.my_orders, api.get_my_order, api.seller_orders, api.get_seller_order,
-- api.admin_orders. Orders are created through the real api.place_order (COD, GST placeholder) as authenticated callers,
-- then read back as real callers (`set local role authenticated` + request.jwt.claims). Results are stored in a temp table
-- (tag -> jsonb) so assertions run as the migrating role. Fixtures are rolled back. Ids are hex uuids prefixed 36.
-- Demo seed rows may exist: seller scoped assertions use fixture sellers; admin assertions are scoped to fixture orders.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_function('api'::name, f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('my_orders', array['integer','integer']), ('get_my_order', array['uuid']),
               ('seller_orders', array['integer','integer','text']), ('get_seller_order', array['uuid']),
               ('admin_orders', array['integer','integer','text','uuid'])) f(n, a);
select is(pg_get_userbyid(p.proowner)::text, 'postgres', 'api.' || p.proname || ' is owned by the migrating role')
  from pg_proc p where p.pronamespace = 'api'::regnamespace
   and p.proname in ('my_orders','get_my_order','seller_orders','get_seller_order','admin_orders');
select ok(p.prosecdef and p.provolatile = 's' and coalesce(p.proconfig @> array['search_path=""'], false),
          'api.' || p.proname || ' is STABLE SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace
   and p.proname in ('my_orders','get_my_order','seller_orders','get_seller_order','admin_orders');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join (values ('api.my_orders(int, int)'), ('api.get_my_order(uuid)'), ('api.seller_orders(int, int, text)'),
                    ('api.get_seller_order(uuid)'), ('api.admin_orders(int, int, text, uuid)')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0
              and p.proname in ('my_orders','get_my_order','seller_orders','get_seller_order','admin_orders')),
          0, 'no order read RPC is executable by PUBLIC');

-- ============================================================================
-- B. Fixtures (as the migrating role)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- sellers S1, S2 (segment A, SELF, COD enabled)
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('51360000-0000-7000-8000-000000000001', '0a360000-0000-7000-8000-0000000000a1', 'Shop One', 'Shop One Pvt Ltd', 'ord-s1', 'A', '08AAAAA3601A1Z5', '08', 'approved', 'enabled', now(), '0a360000-0000-7000-8000-0000000000a2'),
  ('51360000-0000-7000-8000-000000000002', '0a360000-0000-7000-8000-0000000000a1', 'Shop Two', 'Shop Two Pvt Ltd', 'ord-s2', 'A', '08AAAAA3602A1Z5', '08', 'approved', 'enabled', now(), '0a360000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('61360000-0000-7000-8000-000000000001', '51360000-0000-7000-8000-000000000001', 'W1', '{}', '302001'),
  ('61360000-0000-7000-8000-000000000002', '51360000-0000-7000-8000-000000000002', 'W2', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('51360000-0000-7000-8000-000000000001', '{SELF}'),
  ('51360000-0000-7000-8000-000000000002', '{SELF}');

insert into catalog.category (id, slug, name, path) values ('71360000-0000-7000-8000-000000000001', 'ord-cat', 'Order Test Category', 'ord-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d0360000-0000-7000-8000-000000000001', '51360000-0000-7000-8000-000000000001', '71360000-0000-7000-8000-000000000001', 'Blue vase',  '6913', 'published'),
  ('d0360000-0000-7000-8000-000000000002', '51360000-0000-7000-8000-000000000001', '71360000-0000-7000-8000-000000000001', 'Brass lamp', '9405', 'published'),
  ('d0360000-0000-7000-8000-000000000003', '51360000-0000-7000-8000-000000000002', '71360000-0000-7000-8000-000000000001', 'Clay pot',   '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, mrp_paise) values
  ('a1360000-0000-7000-8000-000000000001', 'd0360000-0000-7000-8000-000000000001', 'OA', '{"size":"M"}', 'ready', 60000),
  ('a1360000-0000-7000-8000-000000000002', 'd0360000-0000-7000-8000-000000000002', 'OB', '{}',           'ready', 30000),
  ('a1360000-0000-7000-8000-000000000003', 'd0360000-0000-7000-8000-000000000003', 'OC', '{}',           'ready', 20000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e0360000-0000-7000-8000-000000000001', 'd0360000-0000-7000-8000-000000000001', '51360000-0000-7000-8000-000000000001', 'ord-l1', 'live'),
  ('e0360000-0000-7000-8000-000000000002', 'd0360000-0000-7000-8000-000000000002', '51360000-0000-7000-8000-000000000001', 'ord-l2', 'live'),
  ('e0360000-0000-7000-8000-000000000003', 'd0360000-0000-7000-8000-000000000003', '51360000-0000-7000-8000-000000000002', 'ord-l3', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a1360000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a360000-0000-7000-8000-0000000000a2'),
  ('a1360000-0000-7000-8000-000000000002', 30000, 30000, tstzrange(now() - interval '1 day', null, '[)'), '0a360000-0000-7000-8000-0000000000a2'),
  ('a1360000-0000-7000-8000-000000000003', 20000, 20000, tstzrange(now() - interval '1 day', null, '[)'), '0a360000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a1360000-0000-7000-8000-000000000001', '61360000-0000-7000-8000-000000000001', '51360000-0000-7000-8000-000000000001', 100, '0a360000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a1360000-0000-7000-8000-000000000002', '61360000-0000-7000-8000-000000000001', '51360000-0000-7000-8000-000000000001', 100, '0a360000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a1360000-0000-7000-8000-000000000003', '61360000-0000-7000-8000-000000000002', '51360000-0000-7000-8000-000000000002', 100, '0a360000-0000-7000-8000-0000000000a2');

-- customers: CA (c1360000-...-01), CB (c1360000-...-02); a distinctive address so PII leaks are detectable
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad360000-0000-7000-8000-000000000001', 'c1360000-0000-7000-8000-000000000001', 'Zed Customer A', '+919936000001', '36 Secret Lane', 'Jaipur', '08', '302001'),
  ('ad360000-0000-7000-8000-000000000002', 'c1360000-0000-7000-8000-000000000002', 'Zed Customer B', '+919936000002', '37 Secret Lane', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values
  ('ca360000-0000-7000-8000-000000000001', 'c1360000-0000-7000-8000-000000000001', '302001'),
  ('ca360000-0000-7000-8000-000000000003', 'c1360000-0000-7000-8000-000000000002', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('cb360000-0000-7000-8000-000000000001', 'ca360000-0000-7000-8000-000000000001', 'a1360000-0000-7000-8000-000000000001', '51360000-0000-7000-8000-000000000001', 2, '{}', 50000),
  ('cb360000-0000-7000-8000-000000000002', 'ca360000-0000-7000-8000-000000000001', 'a1360000-0000-7000-8000-000000000002', '51360000-0000-7000-8000-000000000001', 1, '{}', 30000),
  ('cb360000-0000-7000-8000-000000000005', 'ca360000-0000-7000-8000-000000000003', 'a1360000-0000-7000-8000-000000000003', '51360000-0000-7000-8000-000000000002', 1, '{}', 20000);

-- identity fixtures: seller staff of S1 (e1) and S2 (e2), platform admin with orders.view (e3), an admin-like role WITHOUT
-- the permission (e4), a user with no membership at all (e5)
insert into identity.role (id, code, scope) values
  ('ae360000-0000-7000-8000-000000000001', 'pgt_ord_seller_staff', 'seller'),
  ('ae360000-0000-7000-8000-000000000002', 'pgt_ord_viewer',       'platform'),
  ('ae360000-0000-7000-8000-000000000003', 'pgt_ord_nothing',      'platform');
insert into identity.permission (role_id, code) values
  ('ae360000-0000-7000-8000-000000000002', 'orders.view');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f360000-0000-7000-8000-000000000001', 'c1360000-0000-7000-8000-0000000000e1', 'seller', '51360000-0000-7000-8000-000000000001', 'ae360000-0000-7000-8000-000000000001', 'active', '0a360000-0000-7000-8000-0000000000a2'),
  ('5f360000-0000-7000-8000-000000000002', 'c1360000-0000-7000-8000-0000000000e2', 'seller', '51360000-0000-7000-8000-000000000002', 'ae360000-0000-7000-8000-000000000001', 'active', '0a360000-0000-7000-8000-0000000000a2');
insert into identity.user_role (user_id, role_id, granted_by) values
  ('c1360000-0000-7000-8000-0000000000e3', 'ae360000-0000-7000-8000-000000000002', '0a360000-0000-7000-8000-0000000000a2'),
  ('c1360000-0000-7000-8000-0000000000e4', 'ae360000-0000-7000-8000-000000000003', '0a360000-0000-7000-8000-0000000000a2');

-- ============================================================================
-- C. Create orders through api.place_order as real customers
--    A1: CA, S1 only (2 x Blue vase + 1 x Brass lamp = 130000, 1 shipment, 3 units)
--    A2: CA, S1 + S2 (1 x Blue vase + 1 x Clay pot = 70000, 2 shipments)
--    B1: CB, S2 only (1 x Clay pot = 20000)
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
insert into res select 'a1', api.place_order('ord-k-a1', 'cod', 'ad360000-0000-7000-8000-000000000001');
reset role;
insert into cart.cart (id, user_id, pincode) values ('ca360000-0000-7000-8000-000000000002', 'c1360000-0000-7000-8000-000000000001', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('cb360000-0000-7000-8000-000000000003', 'ca360000-0000-7000-8000-000000000002', 'a1360000-0000-7000-8000-000000000001', '51360000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb360000-0000-7000-8000-000000000004', 'ca360000-0000-7000-8000-000000000002', 'a1360000-0000-7000-8000-000000000003', '51360000-0000-7000-8000-000000000002', 1, '{}', 20000);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
insert into res select 'a2', api.place_order('ord-k-a2', 'cod', 'ad360000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-000000000002","role":"authenticated","aal":"aal2"}', true);
insert into res select 'b1', api.place_order('ord-k-b1', 'cod', 'ad360000-0000-7000-8000-000000000002');
reset role;

-- all three were placed in this transaction (identical placed_at): spread them in time so ordering is deterministic.
-- A1 oldest and confirmed (order and its shipment), A2 middle, B1 newest.
update oms."order" set placed_at = now() - interval '3 hours', status = 'confirmed' where id = (select (r ->> 'order_id')::uuid from res where tag = 'a1');
update oms."order" set placed_at = now() - interval '2 hours' where id = (select (r ->> 'order_id')::uuid from res where tag = 'a2');
update oms."order" set placed_at = now() - interval '1 hour'  where id = (select (r ->> 'order_id')::uuid from res where tag = 'b1');
update oms.shipment s set created_at = o.placed_at from oms."order" o where o.id = s.order_id
   and o.id in (select (r ->> 'order_id')::uuid from res);
update oms.shipment set status = 'confirmed' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'a1');

-- shipment ids for later assertions
create temp table ship (tag text primary key, id uuid);
insert into ship select 'a1_s1', s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'a1');
insert into ship select 'a2_s1', s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'a2') and s.seller_id = '51360000-0000-7000-8000-000000000001';
insert into ship select 'a2_s2', s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'a2') and s.seller_id = '51360000-0000-7000-8000-000000000002';
insert into ship select 'b1_s2', s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'b1');
create temp table ord (tag text primary key, id uuid);
insert into ord select tag, (r ->> 'order_id')::uuid from res where tag in ('a1', 'a2', 'b1');
grant all on ship, ord to authenticated;

select is((select count(*)::int from ship), 4, 'C. fixtures: four shipments (A1:1, A2:2, B1:1)');

-- ============================================================================
-- D. Authentication and input
-- ============================================================================
set local role anon;
select throws_ok($$select api.my_orders()$$, '42501', null, 'D. anon cannot call my_orders');
select throws_ok($$select api.admin_orders()$$, '42501', null, 'D. anon cannot call admin_orders');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.my_orders()$$, 'P0001', 'not_authenticated', 'D. my_orders without a subject: not_authenticated');
select throws_ok($$select api.get_my_order('00000000-0000-7000-8000-000000000001')$$, 'P0001', 'not_authenticated', 'D. get_my_order without a subject: not_authenticated');
select throws_ok($$select api.seller_orders()$$, 'P0001', 'not_authenticated', 'D. seller_orders without a subject: not_authenticated');
select throws_ok($$select api.admin_orders()$$, 'P0001', 'not_authenticated', 'D. admin_orders without a subject: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.my_orders(0)$$, 'P0001', 'invalid_input', 'D. my_orders limit 0 is invalid_input');
select throws_ok($$select api.my_orders(-5)$$, 'P0001', 'invalid_input', 'D. my_orders negative limit is invalid_input');
select throws_ok($$select api.my_orders(null)$$, 'P0001', 'invalid_input', 'D. my_orders null limit is invalid_input');
select throws_ok($$select api.my_orders(10, -1)$$, 'P0001', 'invalid_input', 'D. my_orders negative offset is invalid_input');
select throws_ok($$select api.get_my_order(null)$$, 'P0001', 'invalid_input', 'D. get_my_order null id is invalid_input');
select throws_ok($$select api.seller_orders(0)$$, 'P0001', 'invalid_input', 'D. seller_orders limit 0 is invalid_input');
select throws_ok($$select api.seller_orders(10, -1)$$, 'P0001', 'invalid_input', 'D. seller_orders negative offset is invalid_input');
select throws_ok($$select api.seller_orders(10, 0, '  ')$$, 'P0001', 'invalid_input', 'D. seller_orders blank status is invalid_input');
select throws_ok($$select api.get_seller_order(null)$$, 'P0001', 'invalid_input', 'D. get_seller_order null id is invalid_input');
reset role;

-- ============================================================================
-- E. api.my_orders
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
insert into res select 'my_a', api.my_orders();
insert into res select 'my_a_p1', api.my_orders(1, 0);
insert into res select 'my_a_p2', api.my_orders(1, 1);
insert into res select 'my_a_p3', api.my_orders(1, 2);
insert into res select 'my_a_big', api.my_orders(500, 0);
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-000000000002","role":"authenticated","aal":"aal2"}', true);
insert into res select 'my_b', api.my_orders();
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e5","role":"authenticated","aal":"aal2"}', true);
insert into res select 'my_none', api.my_orders();
reset role;

select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'my_a')) k),
          array['items', 'limit', 'offset', 'total'], 'E. my_orders top-level keys are exactly total, limit, offset, items');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'items' -> 0 from res where tag = 'my_a')) k),
          array['grand_total_paise', 'item_count', 'order_id', 'order_no', 'payment_method', 'placed_at', 'status'],
          'E. my_orders item keys are exactly the contract keys');
select is((select concat_ws('|', r ->> 'total', r ->> 'limit', r ->> 'offset', jsonb_array_length(r -> 'items')) from res where tag = 'my_a'),
          '2|20|0|2', 'E. CA has 2 orders; default limit 20, offset 0');
select is((select array_agg(e ->> 'order_no' order by n_) from res, jsonb_array_elements(r -> 'items') with ordinality t(e, n_) where tag = 'my_a'),
          array[(select r ->> 'order_no' from res where tag = 'a2'), (select r ->> 'order_no' from res where tag = 'a1')],
          'E. newest first (A2 before A1)');
select is((select e ->> 'status' || '|' || (e ->> 'grand_total_paise') || '|' || (e ->> 'item_count') || '|' || (e ->> 'payment_method')
             from res, jsonb_array_elements(r -> 'items') e where tag = 'my_a' and e ->> 'order_id' = (select id::text from ord where tag = 'a1')),
          'confirmed|130000|3|cod', 'E. A1: status, grand total, item_count = 3 units, payment method');
select is((select e ->> 'status' || '|' || (e ->> 'grand_total_paise') || '|' || (e ->> 'item_count')
             from res, jsonb_array_elements(r -> 'items') e where tag = 'my_a' and e ->> 'order_id' = (select id::text from ord where tag = 'a2')),
          'pending_payment|70000|2', 'E. A2: pending_payment, 70000, 2 units');
select is((select (r -> 'items' -> 0 ->> 'order_id')::uuid from res where tag = 'my_a_p1'), (select id from ord where tag = 'a2'), 'E. limit 1 offset 0 is the newest order');
select is((select (r -> 'items' -> 0 ->> 'order_id')::uuid from res where tag = 'my_a_p2'), (select id from ord where tag = 'a1'), 'E. limit 1 offset 1 is the older order');
select is((select concat_ws('|', r ->> 'total', jsonb_array_length(r -> 'items')) from res where tag = 'my_a_p3'), '2|0', 'E. offset past the end: empty items, total still 2');
select is((select concat_ws('|', r ->> 'total', r ->> 'limit', r ->> 'offset') from res where tag = 'my_a_p1'), '2|1|0', 'E. limit and offset are echoed');
select is((select r ->> 'limit' from res where tag = 'my_a_big'), '50', 'E. limit 500 is clamped to 50 and echoed as 50');
select is((select concat_ws('|', r ->> 'total', jsonb_array_length(r -> 'items'), r -> 'items' -> 0 ->> 'order_id') from res where tag = 'my_b'),
          '1|1|' || (select id::text from ord where tag = 'b1'), 'E. CB sees only their own order');
select is((select concat_ws('|', r ->> 'total', jsonb_array_length(r -> 'items')) from res where tag = 'my_none'), '0|0', 'E. a user with no orders gets an empty list, not an error');
select is((select r -> 'items' from res where tag = 'my_none'), '[]'::jsonb, 'E. empty items is [] (not null)');
select is((select jsonb_typeof(r -> 'total') || '/' || jsonb_typeof(r -> 'items' -> 0 -> 'grand_total_paise') from res where tag = 'my_a'),
          'number/number', 'E. money and counts are JSON numbers');

-- ============================================================================
-- F. api.get_my_order
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
insert into res select 'go_a1', api.get_my_order((select id from ord where tag = 'a1'));
insert into res select 'go_a2', api.get_my_order((select id from ord where tag = 'a2'));
select throws_ok(format($$select api.get_my_order(%L)$$, (select id from ord where tag = 'b1')), 'P0001', 'not_found', 'F. CA cannot read CB''s order: not_found');
select throws_ok($$select api.get_my_order('99360000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'F. an unknown order id: not_found');
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-000000000002","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.get_my_order(%L)$$, (select id from ord where tag = 'a1')), 'P0001', 'not_found', 'F. CB cannot read CA''s order: not_found');
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.get_my_order(%L)$$, (select id from ord where tag = 'a1')), 'P0001', 'not_found', 'F. seller staff cannot read a customer order via the customer RPC');
reset role;

select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'go_a1')) k),
          array['can_cancel', 'invoices', 'items', 'order_id', 'order_no', 'payment_method', 'placed_at', 'refunds', 'shipments', 'status', 'tax_mode', 'totals'],
          'F. get_my_order top-level keys are exactly the contract keys');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'totals' from res where tag = 'go_a1')) k),
          array['cod_fee_paise', 'coupon_code', 'delivery_fee_paise', 'discount_paise', 'grand_total_paise', 'items_paise', 'round_off_paise'], 'F. totals keys are exactly the contract keys');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'items' -> 0 from res where tag = 'go_a1')) k),
          array['customisation', 'discount_paise', 'line_total_paise', 'qty', 'sku_id', 'title', 'unit_price_paise', 'variant'], 'F. item keys are exactly the contract keys (0065 adds sku_id)');
select is((select (r -> 'items' -> 0 ->> 'sku_id')::uuid from res where tag = 'go_a1'), 'a1360000-0000-7000-8000-000000000001'::uuid, 'F. the first line carries the sku it was bought as (0065)');
select is((select (r -> 'items' -> 1 ->> 'sku_id')::uuid from res where tag = 'go_a1'), 'a1360000-0000-7000-8000-000000000002'::uuid, 'F. the second line carries its sku (0065)');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'shipments' -> 0 from res where tag = 'go_a1')) k),
          array['delivery_fee_paise', 'delivery_mode', 'seller_name', 'shipment_id', 'slot', 'status'], 'F. shipment keys are exactly the contract keys');
select is((select concat_ws('|', r ->> 'order_id', r ->> 'order_no', r ->> 'status', r ->> 'payment_method', r ->> 'tax_mode') from res where tag = 'go_a1'),
          (select id::text from ord where tag = 'a1') || '|' || (select r ->> 'order_no' from res where tag = 'a1') || '|confirmed|cod|placeholder_no_gst',
          'F. header values and the GST placeholder tax_mode');
select is((select concat_ws('|', r -> 'totals' ->> 'items_paise', r -> 'totals' ->> 'delivery_fee_paise', r -> 'totals' ->> 'cod_fee_paise',
                            r -> 'totals' ->> 'round_off_paise', r -> 'totals' ->> 'grand_total_paise') from res where tag = 'go_a1'),
          '130000|0|0|0|130000', 'F. totals');
select is((select jsonb_array_length(r -> 'items') from res where tag = 'go_a1'), 2, 'F. A1 has two lines');
select is((select r -> 'items' -> 0 ->> 'title' || '|' || (r -> 'items' -> 0 ->> 'qty') || '|' || (r -> 'items' -> 0 ->> 'unit_price_paise') || '|' || (r -> 'items' -> 0 ->> 'line_total_paise')
             from res where tag = 'go_a1'), 'Blue vase|2|50000|100000', 'F. first line (line_no order): title, qty, unit price, line total');
select is((select r -> 'items' -> 1 ->> 'title' || '|' || (r -> 'items' -> 1 ->> 'line_total_paise') from res where tag = 'go_a1'), 'Brass lamp|30000', 'F. second line');
select is((select jsonb_typeof(r -> 'items' -> 0 -> 'variant') from res where tag = 'go_a1'), 'object', 'F. variant is a JSON object');
select is((select jsonb_array_length(r -> 'shipments') from res where tag = 'go_a1'), 1, 'F. A1 has one shipment');
select is((select r -> 'shipments' -> 0 ->> 'seller_name' || '|' || (r -> 'shipments' -> 0 ->> 'status') || '|' || (r -> 'shipments' -> 0 ->> 'delivery_mode')
             from res where tag = 'go_a1'), 'Shop One|confirmed|SELF', 'F. shipment: seller display name, status, delivery mode');
select is((select jsonb_array_length(r -> 'shipments') from res where tag = 'go_a2'), 2, 'F. A2 has two shipments (two sellers)');
select is((select array_agg(e ->> 'seller_name' order by e ->> 'seller_name') from res, jsonb_array_elements(r -> 'shipments') e where tag = 'go_a2'),
          array['Shop One', 'Shop Two'], 'F. A2 shipments name both sellers');
select is((select r -> 'invoices' from res where tag = 'go_a1'), '[]'::jsonb, 'F. invoices is [] while none are issued');

-- invoices appear once issued: a sale invoice shows, a FEE invoice for the same order does not
insert into tax.invoice (id, issuer_id, issuer_type, seller_id, doc_type, fy, number, order_id, shipment_id, place_of_supply_state,
                         taxable_paise, total_paise) values
  ('1d360000-0000-7000-8000-000000000001', '08AAAAA3601A1Z5', 'seller', '51360000-0000-7000-8000-000000000001', 'INV', '2026-27', 'PGT-INV-1',
   (select id from ord where tag = 'a1'), (select id from ship where tag = 'a1_s1'), '08', 130000, 130000),
  ('1d360000-0000-7000-8000-000000000002', 'PLATFORM-GSTIN', 'platform', '51360000-0000-7000-8000-000000000001', 'FEE', '2026-27', 'PGT-FEE-1',
   (select id from ord where tag = 'a1'), null, '08', 100, 100);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
insert into res select 'go_a1_inv', api.get_my_order((select id from ord where tag = 'a1'));
reset role;
select is((select r -> 'invoices' from res where tag = 'go_a1_inv'), '[{"number": "PGT-INV-1", "status": "issued"}]'::jsonb,
          'F. an issued sale invoice is listed with exactly number and status; the FEE invoice is not');

-- ============================================================================
-- G. api.seller_orders
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
insert into res select 'so_s1', api.seller_orders();
insert into res select 'so_s1_p1', api.seller_orders(1, 0);
insert into res select 'so_s1_p2', api.seller_orders(1, 1);
insert into res select 'so_s1_conf', api.seller_orders(20, 0, 'confirmed');
insert into res select 'so_s1_pend', api.seller_orders(20, 0, 'pending_payment');
insert into res select 'so_s1_none', api.seller_orders(20, 0, 'delivered');
insert into res select 'so_s1_big', api.seller_orders(999);
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e2","role":"authenticated","aal":"aal2"}', true);
insert into res select 'so_s2', api.seller_orders();
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e5","role":"authenticated","aal":"aal2"}', true);
insert into res select 'so_nomem', api.seller_orders();
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
insert into res select 'so_cust', api.seller_orders();
reset role;

select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'so_s1')) k),
          array['items', 'limit', 'offset', 'total'], 'G. seller_orders top-level keys are exactly total, limit, offset, items');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'items' -> 0 from res where tag = 'so_s1')) k),
          array['cod_amount_paise', 'delivery_mode', 'item_count', 'order_no', 'payment_method', 'placed_at', 'shipment_id', 'status', 'total_paise'],
          'G. seller_orders item keys are exactly the contract keys');
select is((select concat_ws('|', r ->> 'total', r ->> 'limit', r ->> 'offset', jsonb_array_length(r -> 'items')) from res where tag = 'so_s1'),
          '2|20|0|2', 'G. S1 has 2 shipments (A1, A2)');
select is((select array_agg((e ->> 'shipment_id')::uuid order by n_) from res, jsonb_array_elements(r -> 'items') with ordinality t(e, n_) where tag = 'so_s1'),
          array[(select id from ship where tag = 'a2_s1'), (select id from ship where tag = 'a1_s1')], 'G. newest first (A2 shipment before A1 shipment)');
select is((select concat_ws('|', e ->> 'order_no', e ->> 'status', e ->> 'delivery_mode', e ->> 'payment_method', e ->> 'cod_amount_paise', e ->> 'total_paise', e ->> 'item_count')
             from res, jsonb_array_elements(r -> 'items') e where tag = 'so_s1' and e ->> 'shipment_id' = (select id::text from ship where tag = 'a1_s1')),
          (select r ->> 'order_no' from res where tag = 'a1') || '|confirmed|SELF|cod|130000|130000|3', 'G. A1 shipment row: values, COD amount, total, 3 units');
select is((select concat_ws('|', e ->> 'total_paise', e ->> 'item_count') from res, jsonb_array_elements(r -> 'items') e
            where tag = 'so_s1' and e ->> 'shipment_id' = (select id::text from ship where tag = 'a2_s1')),
          '50000|1', 'G. A2 shipment of S1 totals only S1''s line (50000, 1 unit), not the other seller''s');
select is((select (r -> 'items' -> 0 ->> 'shipment_id')::uuid from res where tag = 'so_s1_p1'), (select id from ship where tag = 'a2_s1'), 'G. limit 1 offset 0 is the newest');
select is((select (r -> 'items' -> 0 ->> 'shipment_id')::uuid from res where tag = 'so_s1_p2'), (select id from ship where tag = 'a1_s1'), 'G. limit 1 offset 1 is the older');
select is((select concat_ws('|', r ->> 'total', jsonb_array_length(r -> 'items')) from res where tag = 'so_s1_p2'), '2|1', 'G. total is independent of the page size');
select is((select concat_ws('|', r ->> 'total', jsonb_array_length(r -> 'items'), r -> 'items' -> 0 ->> 'shipment_id') from res where tag = 'so_s1_conf'),
          '1|1|' || (select id::text from ship where tag = 'a1_s1'), 'G. status filter confirmed: only A1''s shipment');
select is((select concat_ws('|', r ->> 'total', r -> 'items' -> 0 ->> 'shipment_id') from res where tag = 'so_s1_pend'),
          '1|' || (select id::text from ship where tag = 'a2_s1'), 'G. status filter pending_payment: only A2''s shipment');
select is((select concat_ws('|', r ->> 'total', jsonb_array_length(r -> 'items')) from res where tag = 'so_s1_none'), '0|0', 'G. a status with no rows gives an empty page');
select is((select r ->> 'limit' from res where tag = 'so_s1_big'), '50', 'G. limit 999 is clamped to 50');
select is((select array_agg((e ->> 'shipment_id')::uuid order by e ->> 'shipment_id') from res, jsonb_array_elements(r -> 'items') e where tag = 'so_s2'),
          (select array_agg(id order by id::text) from ship where tag in ('a2_s2', 'b1_s2')), 'G. S2 staff sees only S2 shipments (A2 part and B1)');
select is((select r ->> 'total' from res where tag = 'so_s2'), '2', 'G. S2 total is 2');
select is((select concat_ws('|', r ->> 'total', jsonb_array_length(r -> 'items')) from res where tag = 'so_nomem'), '0|0',
          'G. a user without staff membership gets an empty list (not an error)');
select is((select r -> 'items' from res where tag = 'so_nomem'), '[]'::jsonb, 'G. empty seller list is [] (not null)');
select is((select r ->> 'total' from res where tag = 'so_cust'), '0', 'G. a plain customer sees no seller orders');
-- no customer personal data
select is((select count(*)::int from res where tag in ('so_s1', 'so_s2', 'so_s1_conf')
              and (r::text ~* 'Zed Customer|Secret Lane|9936000|ship_to|customer_id|phone|address|c1360000-0000-7000-8000-00000000000[12]')), 0,
          'G. no customer name, phone, address or customer id anywhere in seller_orders output');

-- ============================================================================
-- H. api.get_seller_order
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
insert into res select 'gs_a2_s1', api.get_seller_order((select id from ship where tag = 'a2_s1'));
insert into res select 'gs_a1_s1', api.get_seller_order((select id from ship where tag = 'a1_s1'));
select throws_ok(format($$select api.get_seller_order(%L)$$, (select id from ship where tag = 'a2_s2')), 'P0001', 'not_found',
                 'H. S1 staff cannot read S2''s shipment of the same order: not_found');
select throws_ok(format($$select api.get_seller_order(%L)$$, (select id from ship where tag = 'b1_s2')), 'P0001', 'not_found', 'H. S1 staff cannot read another order''s S2 shipment');
select throws_ok($$select api.get_seller_order('99360000-0000-7000-8000-000000000002')$$, 'P0001', 'not_found', 'H. an unknown shipment: not_found');
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e2","role":"authenticated","aal":"aal2"}', true);
insert into res select 'gs_a2_s2', api.get_seller_order((select id from ship where tag = 'a2_s2'));
select throws_ok(format($$select api.get_seller_order(%L)$$, (select id from ship where tag = 'a2_s1')), 'P0001', 'not_found', 'H. S2 staff cannot read S1''s shipment');
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e5","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.get_seller_order(%L)$$, (select id from ship where tag = 'a1_s1')), 'P0001', 'not_found', 'H. a user with no membership gets not_found');
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.get_seller_order(%L)$$, (select id from ship where tag = 'a1_s1')), 'P0001', 'not_found', 'H. the customer who placed the order gets not_found on the seller RPC');
reset role;

select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'gs_a2_s1')) k),
          array['cod_amount_paise', 'delivery_fee_paise', 'delivery_mode', 'item_count', 'items', 'order_no', 'payment_method', 'placed_at', 'promise_at', 'shipment_id', 'slot', 'status', 'total_paise'],
          'H. get_seller_order keys: the seller_orders item keys plus promise_at and items');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'items' -> 0 from res where tag = 'gs_a2_s1')) k),
          array['customisation', 'discount_paise', 'discount_seller_paise', 'line_total_paise', 'qty', 'title', 'unit_price_paise', 'variant'], 'H. seller order item keys are exactly the contract keys');
select is((select jsonb_array_length(r -> 'items') from res where tag = 'gs_a2_s1'), 1, 'H. S1''s part of A2 has exactly one item (the other seller''s line is excluded)');
select is((select r -> 'items' -> 0 ->> 'title' || '|' || (r -> 'items' -> 0 ->> 'qty') || '|' || (r -> 'items' -> 0 ->> 'unit_price_paise') || '|' || (r -> 'items' -> 0 ->> 'line_total_paise')
             from res where tag = 'gs_a2_s1'), 'Blue vase|1|50000|50000', 'H. S1 item values');
select is((select r -> 'items' -> 0 ->> 'title' || '|' || (r ->> 'total_paise') || '|' || (r ->> 'item_count') from res where tag = 'gs_a2_s2'),
          'Clay pot|20000|1', 'H. S2 sees only its own line, with its own total');
select is((select jsonb_array_length(r -> 'items') || '|' || (r ->> 'total_paise') || '|' || (r ->> 'item_count') || '|' || (r ->> 'cod_amount_paise') from res where tag = 'gs_a1_s1'),
          '2|130000|3|130000', 'H. A1 shipment: 2 items, total 130000, 3 units, COD amount');
select is((select r ->> 'order_no' || '|' || (r ->> 'status') from res where tag = 'gs_a1_s1'),
          (select r ->> 'order_no' from res where tag = 'a1') || '|confirmed', 'H. header order_no and status');
select is((select count(*)::int from res where tag in ('gs_a2_s1', 'gs_a1_s1', 'gs_a2_s2')
              and (r::text ~* 'Zed Customer|Secret Lane|9936000|ship_to|customer_id|phone|address|c1360000-0000-7000-8000-00000000000[12]')), 0,
          'H. no customer personal data in get_seller_order output');

-- ============================================================================
-- I. api.admin_orders
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
insert into res select 'ad_all', api.admin_orders(50, 0);
insert into res select 'ad_conf', api.admin_orders(50, 0, 'confirmed');
insert into res select 'ad_p1', api.admin_orders(1, 0);
insert into res select 'ad_def', api.admin_orders();
insert into res select 'ad_big', api.admin_orders(1000);
select throws_ok($$select api.admin_orders(0)$$, 'P0001', 'invalid_input', 'I. admin_orders limit 0 is invalid_input');
select throws_ok($$select api.admin_orders(10, -1)$$, 'P0001', 'invalid_input', 'I. admin_orders negative offset is invalid_input');
select throws_ok($$select api.admin_orders(10, 0, '')$$, 'P0001', 'invalid_input', 'I. admin_orders empty status is invalid_input');
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e4","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_orders()$$, 'P0001', 'forbidden', 'I. platform staff without orders.view: forbidden');
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_orders()$$, 'P0001', 'forbidden', 'I. seller staff: forbidden');
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_orders()$$, 'P0001', 'forbidden', 'I. a customer: forbidden');
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e5","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_orders()$$, 'P0001', 'forbidden', 'I. a user with no roles: forbidden');
reset role;

select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'ad_all')) k),
          array['items', 'limit', 'offset', 'total'], 'I. admin_orders top-level keys are exactly total, limit, offset, items');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'items' -> 0 from res where tag = 'ad_all')) k),
          array['grand_total_paise', 'order_id', 'order_no', 'payment_method', 'placed_at', 'seller_count', 'seller_name', 'shipment_count', 'status'],
          'I. admin_orders item keys are exactly the contract keys');
select is((select (r ->> 'total')::bigint from res where tag = 'ad_all'), (select count(*) from oms."order"), 'I. total counts every order');
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') e where tag = 'ad_all' and (e ->> 'order_id')::uuid in (select id from ord)),
          3, 'I. admin sees all three fixture orders (both customers)');
select is((select e ->> 'shipment_count' || '|' || (e ->> 'seller_count') || '|' || (e ->> 'grand_total_paise') || '|' || (e ->> 'status')
             from res, jsonb_array_elements(r -> 'items') e where tag = 'ad_all' and e ->> 'order_id' = (select id::text from ord where tag = 'a2')),
          '2|2|70000|pending_payment', 'I. A2: 2 shipments, 2 sellers, 70000');
select is((select e ->> 'shipment_count' || '|' || (e ->> 'seller_count') || '|' || (e ->> 'grand_total_paise') || '|' || (e ->> 'status')
             from res, jsonb_array_elements(r -> 'items') e where tag = 'ad_all' and e ->> 'order_id' = (select id::text from ord where tag = 'a1')),
          '1|1|130000|confirmed', 'I. A1: 1 shipment, 1 seller, 130000, confirmed');
select is((select array_agg((e ->> 'order_id')::uuid order by n_) from res, jsonb_array_elements(r -> 'items') with ordinality t(e, n_)
            where tag = 'ad_all' and (e ->> 'order_id')::uuid in (select id from ord)),
          array[(select id from ord where tag = 'b1'), (select id from ord where tag = 'a2'), (select id from ord where tag = 'a1')],
          'I. newest first across customers (B1, A2, A1)');
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') e where tag = 'ad_conf' and (e ->> 'order_id')::uuid in (select id from ord)),
          1, 'I. status filter confirmed returns only A1 among the fixtures');
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') e where tag = 'ad_conf' and e ->> 'status' <> 'confirmed'), 0,
          'I. every row of the status-filtered page has that status');
select is((select (r ->> 'total')::bigint from res where tag = 'ad_conf'), (select count(*) from oms."order" where status = 'confirmed'), 'I. filtered total counts only that status');
select is((select concat_ws('|', r ->> 'limit', jsonb_array_length(r -> 'items')) from res where tag = 'ad_p1'), '1|1', 'I. limit 1 returns one row');
select is((select r ->> 'limit' from res where tag = 'ad_def'), '20', 'I. default limit is 20');
select is((select r ->> 'limit' from res where tag = 'ad_big'), '50', 'I. limit 1000 is clamped to 50');
select is((select count(*)::int from res where tag in ('ad_all', 'ad_conf')
              and (r::text ~* 'Zed Customer|Secret Lane|9936000|ship_to|customer_id|phone|address|c1360000-0000-7000-8000-00000000000[12]')), 0,
          'I. no customer personal data in admin_orders output');

-- ============================================================================
-- I2. api.admin_orders seller filter and seller_name (0208), api.admin_order_seller_options
--     Fixtures: A1 = Shop One only, A2 = Shop One + Shop Two, B1 = Shop Two only.
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
insert into res select 's1', api.admin_orders(50, 0, null, '51360000-0000-7000-8000-000000000001');
insert into res select 's2', api.admin_orders(50, 0, null, '51360000-0000-7000-8000-000000000002');
insert into res select 's1_conf', api.admin_orders(50, 0, 'confirmed', '51360000-0000-7000-8000-000000000001');
insert into res select 's_none', api.admin_orders(50, 0, null, '99360000-0000-7000-8000-000000000009');
insert into res select 'opts', api.admin_order_seller_options();
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e4","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_order_seller_options()$$, 'P0001', 'forbidden', 'I2. options: platform staff without orders.view: forbidden');
select throws_ok($$select api.admin_orders(10, 0, null, '51360000-0000-7000-8000-000000000001')$$, 'P0001', 'forbidden', 'I2. the filter does not bypass the permission');
select set_config('request.jwt.claims', '{"sub":"c1360000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_order_seller_options()$$, 'P0001', 'forbidden', 'I2. options: seller staff: forbidden');
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_order_seller_options()$$, 'P0001', 'not_authenticated', 'I2. options: without a subject: not_authenticated');
reset role;
set local role anon;
select throws_ok($$select api.admin_order_seller_options()$$, '42501', null, 'I2. options: anon cannot call it');
reset role;

select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') e where tag = 's1' and (e ->> 'order_id')::uuid in (select id from ord)),
          2, 'I2. Shop One filter returns A1 and A2 among the fixtures');
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') e where tag = 's1' and (e ->> 'order_id')::uuid in (select id from ord where tag = 'b1')),
          0, 'I2. Shop One filter does not return B1');
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') e where tag = 's2' and (e ->> 'order_id')::uuid in (select id from ord)),
          2, 'I2. Shop Two filter returns A2 and B1 among the fixtures');
select is((select (r ->> 'total')::bigint from res where tag = 's1'),
          (select count(distinct s.order_id) from oms.shipment s where s.seller_id = '51360000-0000-7000-8000-000000000001'),
          'I2. filtered total counts the orders that have a shipment of that shop');
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') e where tag = 's1' and (e ->> 'seller_count')::int = 2), 1,
          'I2. an order with another shop too still appears under the filter (A2), with its real seller_count 2');
select is((select e ->> 'seller_name' from res, jsonb_array_elements(r -> 'items') e where tag = 's1' and e ->> 'order_id' = (select id::text from ord where tag = 'a1')),
          'Shop One', 'I2. a one-shop order carries the shop name');
select ok((select e -> 'seller_name' from res, jsonb_array_elements(r -> 'items') e where tag = 's1' and e ->> 'order_id' = (select id::text from ord where tag = 'a2')) = 'null'::jsonb,
          'I2. a two-shop order has seller_name null');
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') e where tag = 's1_conf' and (e ->> 'order_id')::uuid in (select id from ord)),
          1, 'I2. seller and status filters combine (Shop One + confirmed = A1 only)');
select is((select r -> 'items' from res where tag = 's_none'), '[]'::jsonb, 'I2. an unknown seller id gives an empty page, not an error');
select is((select (r ->> 'total')::bigint from res where tag = 's_none'), 0::bigint, 'I2. an unknown seller id gives total 0');
select is((select (r ->> 'total')::bigint from res where tag = 'ad_all'), (select count(*) from oms."order"), 'I2. no seller filter still counts every order');
select ok((select r @> '[{"display_name":"Shop One"}]'::jsonb and r @> '[{"display_name":"Shop Two"}]'::jsonb from res where tag = 'opts'),
          'I2. options list both shops that have shipments');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 0 from res where tag = 'opts')) k),
          array['display_name', 'seller_id'], 'I2. option keys are exactly seller_id and display_name');
select ok(not exists (select 1 from jsonb_array_elements((select r from res where tag = 'opts')) e
                       where not exists (select 1 from oms.shipment s where s.seller_id = (e ->> 'seller_id')::uuid)),
          'I2. every listed shop has at least one shipment');

select * from finish();
rollback;
