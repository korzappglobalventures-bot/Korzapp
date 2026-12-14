-- pgTAP: dashboard windows (migration 0075, DBSCHEMA C-76): api.seller_sales_trend and api.admin_ops_trend.
-- Orders are placed with api.place_order and confirmed with api.confirm_cod_order; one shipment is then cancelled by the migrator to prove it is not counted.
-- Fixtures roll back. Ids are hex uuids prefixed 75. S1 owner o1 (and a delivery agent d1), S2 owner o2; super admin a3; customers c1..c3.
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api', f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('seller_sales_trend', array['integer','uuid']), ('admin_ops_trend', array['integer']), ('seller_reorder_product_images', array['uuid','uuid[]','text'])) as f(n, a);
select is(has_function_privilege(v.r, 'api.seller_sales_trend(integer,uuid)', 'EXECUTE'), v.e, v.r || ' EXECUTE seller_sales_trend = ' || v.e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);

create temp table res (tag text primary key, r jsonb);
create temp table sh  (tag text primary key, id uuid);
create temp table ex  (tag text primary key, v bigint);
grant all on res, sh, ex to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('56750000-0000-7000-8000-000000000001', '0a750000-0000-7000-8000-000000000001', 'Trend One', 'Trend One Pvt Ltd', 'trend-s1', 'A', '08AAAAA7501A1Z5', '08', 'approved', 'enabled', now(), '0a750000-0000-7000-8000-0000000000a9'),
  ('56750000-0000-7000-8000-000000000002', '0a750000-0000-7000-8000-000000000002', 'Trend Two', 'Trend Two Pvt Ltd', 'trend-s2', 'A', '08AAAAA7502A1Z5', '08', 'approved', 'enabled', now(), '0a750000-0000-7000-8000-0000000000a9');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('66750000-0000-7000-8000-00000000000' || n)::uuid, ('56750000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '302001' from generate_series(1, 2) n;
insert into parties.seller_delivery_settings (seller_id, modes) values ('56750000-0000-7000-8000-000000000001', '{SELF}'), ('56750000-0000-7000-8000-000000000002', '{SELF}');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a750000-0000-7000-8000-000000000001', '56750000-0000-7000-8000-000000000001', 'seller_owner'), ('0a750000-0000-7000-8000-000000000002', '56750000-0000-7000-8000-000000000002', 'seller_owner'),
               ('0a750000-0000-7000-8000-0000000000d1', '56750000-0000-7000-8000-000000000001', 'seller_delivery_agent')) as u(uid, sid, code)
  join identity.role r on r.code = u.code;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), '0a750000-0000-7000-8000-0000000000a3'::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'super_admin';
insert into catalog.category (id, slug, name, path) values ('76750000-0000-7000-8000-000000000001', 'trend-cat', 'Trend Category', 'trend-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('d6750000-0000-7000-8000-00000000000' || n)::uuid, ('56750000-0000-7000-8000-00000000000' || n)::uuid, '76750000-0000-7000-8000-000000000001', 'Trend product ' || n, '6913', 'published' from generate_series(1, 2) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('a6750000-0000-7000-8000-00000000000' || n)::uuid, ('d6750000-0000-7000-8000-00000000000' || n)::uuid, 'T' || n, 'ready', 50000 from generate_series(1, 2) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('e6750000-0000-7000-8000-00000000000' || n)::uuid, ('d6750000-0000-7000-8000-00000000000' || n)::uuid, ('56750000-0000-7000-8000-00000000000' || n)::uuid, 'trend-l' || n, 'live' from generate_series(1, 2) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a6750000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a750000-0000-7000-8000-0000000000a9' from generate_series(1, 2) n;
select inventory.receive_stock(('a6750000-0000-7000-8000-00000000000' || n)::uuid, ('66750000-0000-7000-8000-00000000000' || n)::uuid,
       ('56750000-0000-7000-8000-00000000000' || n)::uuid, 50, '0a750000-0000-7000-8000-0000000000a9') from generate_series(1, 2) n;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad750000-0000-7000-8000-00000000000' || n)::uuid, ('c6750000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91993750000' || n, n || ' Main Road', 'Jaipur', '08', '302001' from generate_series(1, 3) n;
insert into cart.cart (id, user_id, pincode)
select ('ca750000-0000-7000-8000-00000000000' || n)::uuid, ('c6750000-0000-7000-8000-00000000000' || n)::uuid, '302001' from generate_series(1, 3) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb750000-0000-7000-8000-00000000000' || n)::uuid, ('ca750000-0000-7000-8000-00000000000' || n)::uuid,
       ('a6750000-0000-7000-8000-00000000000' || case when n = 3 then 2 else 1 end)::uuid,
       ('56750000-0000-7000-8000-00000000000' || case when n = 3 then 2 else 1 end)::uuid, 1, '{}', 40000 from generate_series(1, 3) n;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6750000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-trd-1', 'cod', 'ad750000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6750000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-trd-2', 'cod', 'ad750000-0000-7000-8000-000000000002');
select set_config('request.jwt.claims', '{"sub":"c6750000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-trd-3', 'cod', 'ad750000-0000-7000-8000-000000000003');
reset role;
insert into sh select 's' || right(tag, 1), s.id from res r join oms.shipment s on s.order_id = (r.r ->> 'order_id')::uuid;
insert into ex select 'sales_' || sh.tag, (select sum(i.line_total_paise)::bigint from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id where si.shipment_id = sh.id) from sh;
-- confirm orders 1 and 3 so their shipments leave pending_payment (which the trend RPC excludes); order 2 is left
-- unconfirmed and forced straight to cancelled below, since the trend only needs its final status, not its path.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6750000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p1'));
select set_config('request.jwt.claims', '{"sub":"c6750000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p3'));
reset role;

-- shipment 2 is cancelled: it must not count as an order or as sales, but it shows in the status mix
update oms.shipment set status = 'cancelled' where id = (select id from sh where tag = 's2');

-- ---------- seller 1 ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a750000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(jsonb_array_length(api.seller_sales_trend(7) -> 'days'), 7, 'a 7 day window has 7 days');
select is(jsonb_array_length(api.seller_sales_trend(1) -> 'days'), 7, 'fewer than 7 days is raised to 7');
select is(jsonb_array_length(api.seller_sales_trend(500) -> 'days'), 90, 'more than 90 days is cut to 90');
select is((api.seller_sales_trend(7) ->> 'total_orders')::int, 1, 'one counted order (the cancelled one is not)');
select is((api.seller_sales_trend(7) ->> 'total_sales_paise')::bigint, (select v from ex where tag = 'sales_s1'), 'sales = the order lines of the counted shipment');
select is((api.seller_sales_trend(7) -> 'status' ->> 'cancelled')::int, 1, 'the status mix still shows the cancelled shipment');
select is((api.seller_sales_trend(7) -> 'status' ->> 'confirmed')::int, 1, 'and the confirmed one');
select is((api.seller_sales_trend(7) -> 'days' -> 6 ->> 'orders')::int, 1, 'today is the last day and holds the order');
select is((api.seller_sales_trend(7) -> 'days' -> 0 ->> 'orders')::int, 0, 'an empty day is zero, not missing');
select is(jsonb_array_length(api.seller_sales_trend(7) -> 'top_products'), 1, 'one product sold');
select is((api.seller_sales_trend(7) -> 'top_products' -> 0 ->> 'units')::int, 1, 'with its unit count');
select throws_ok($$select api.seller_sales_trend(7, '56750000-0000-7000-8000-000000000002')$$, 'P0001', 'invalid_input', 'another seller''s id is refused');
select set_config('request.jwt.claims', '{"sub":"0a750000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is((api.seller_sales_trend(7) ->> 'total_orders')::int, 1, 'seller 2 sees only their own order');
select is((api.seller_sales_trend(7) ->> 'total_sales_paise')::bigint, (select v from ex where tag = 'sales_s3'), 'and their own sales');
select set_config('request.jwt.claims', '{"sub":"0a750000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select throws_ok($$select api.seller_sales_trend(7)$$, 'P0001', 'forbidden', 'a delivery agent cannot read sales');

-- ---------- admin ----------
select set_config('request.jwt.claims', '{"sub":"c6750000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.admin_ops_trend(7)$$, 'P0001', 'forbidden', 'a customer cannot read the platform window');
select set_config('request.jwt.claims', '{"sub":"0a750000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.admin_ops_trend(7)$$, 'P0001', 'forbidden', 'nor a seller');
select set_config('request.jwt.claims', '{"sub":"0a750000-0000-7000-8000-0000000000a3","role":"authenticated"}', true);
select throws_ok($$select api.admin_ops_trend(7)$$, 'P0001', 'forbidden', 'a platform admin without AAL2 is refused');
select set_config('request.jwt.claims', '{"sub":"0a750000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select is((api.admin_ops_trend(7) ->> 'total_orders')::int >= 2, true, 'the platform window counts at least our two live shipments');
select is((api.admin_ops_trend(7) -> 'status' ->> 'cancelled')::int >= 1, true, 'and shows the cancelled one in the mix');
select ok(jsonb_array_length(api.admin_ops_trend(7) -> 'top_sellers') between 1 and 5, 'at most five top sellers');
select is(jsonb_array_length(api.admin_ops_trend(30) -> 'days'), 30, 'a 30 day window has 30 days');
reset role;
select is((select count(*)::int from pg_indexes where indexname = 'shipment_created_at_idx'), 1, 'the platform window has its index');

select * from finish();
rollback;
