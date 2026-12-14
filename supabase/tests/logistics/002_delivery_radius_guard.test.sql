-- pgTAP: the delivery radius guard (migration 0091, DBSCHEMA C-92): the optional drop-off pin on a saved address (api.save_address / list_my_addresses),
-- the order's own copy (oms.order_dropoff_point, kept by a trigger on oms."order"), the verdict recorded by api.seller_confirm_delivery, and the privacy hooks.
-- The check is evidence only: every confirmation below succeeds. Orders are placed with the real api.place_order; fixtures are rolled back.
-- Ids are hex uuids prefixed 91. Seller 1 is SELF (staff e1), seller 2 PICKUP (staff e2). Customers c1..c7 placed orders 1..7. Fake low-entropy values.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- A. structure ----------
select has_table('oms', 'order_dropoff_point', 'A. oms.order_dropoff_point exists');
select ok(c.relrowsecurity and not has_table_privilege('authenticated', c.oid, 'SELECT') and not has_table_privilege('anon', c.oid, 'SELECT')
          and not has_table_privilege('service_role', c.oid, 'SELECT'), 'A. RLS on and no client can read order_dropoff_point')
  from pg_class c where c.oid = 'oms.order_dropoff_point'::regclass;
select has_function('api', 'save_address', array['text','text','text','text','text','text','text','text','boolean','uuid','double precision','double precision','double precision','boolean']::name[], 'A. api.save_address has the pin arguments');
select is(has_function_privilege(r, 'api.save_address(text,text,text,text,text,text,text,text,boolean,uuid,double precision,double precision,double precision,boolean)', 'EXECUTE'), e, 'A. ' || r || ' EXECUTE save_address = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select ok(exists (select 1 from pg_trigger t where t.tgrelid = 'oms."order"'::regclass and t.tgname = 'sync_order_dropoff'), 'A. the order trigger exists');
select is((select count(*)::int from pg_proc where proname = 'save_address' and pronamespace = 'api'::regnamespace), 1, 'A. the old save_address signature is gone');
select is(has_function_privilege('authenticated', 'logistics.config_int_opt(text,int,int)', 'EXECUTE'), false, 'A. the config reader is not callable by clients');

-- ---------- fixtures ----------
create temp table res (tag text primary key, r jsonb);
create temp table sh  (tag text primary key, id uuid);
create temp table cd  (tag text primary key, code text);
grant all on res, sh, cd to anon, authenticated, r_worker;

insert into auth.users (id, phone, email) values ('c9100000-0000-7000-8000-000000000001', '919910000001', 'c1.pgtap91@example.invalid');
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('59100000-0000-7000-8000-00000000000' || n)::uuid, '0a910000-0000-7000-8000-0000000000a1', 'Rg ' || n, 'Rg ' || n || ' Pvt Ltd', 'rg-s' || n, 'A',
       '08AAAAA910' || n || 'A1Z5', '08', 'approved', 'enabled', now(), '0a910000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('69100000-0000-7000-8000-00000000000' || n)::uuid, ('59100000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '302001' from generate_series(1, 2) n;
insert into parties.seller_delivery_settings (seller_id, modes) values ('59100000-0000-7000-8000-000000000001', '{SELF}'), ('59100000-0000-7000-8000-000000000002', '{PICKUP}');
insert into catalog.category (id, slug, name, path) values ('79100000-0000-7000-8000-000000000001', 'rg-cat', 'Rg Category', 'rg-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('d9100000-0000-7000-8000-00000000000' || n)::uuid, ('59100000-0000-7000-8000-00000000000' || n)::uuid, '79100000-0000-7000-8000-000000000001', 'Rg product ' || n, '6913', 'published' from generate_series(1, 2) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('a9100000-0000-7000-8000-00000000000' || n)::uuid, ('d9100000-0000-7000-8000-00000000000' || n)::uuid, 'R' || n, 'ready', 50000 from generate_series(1, 2) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('e9100000-0000-7000-8000-00000000000' || n)::uuid, ('d9100000-0000-7000-8000-00000000000' || n)::uuid, ('59100000-0000-7000-8000-00000000000' || n)::uuid, 'rg-l' || n, 'live' from generate_series(1, 2) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a9100000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a910000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;
select inventory.receive_stock(('a9100000-0000-7000-8000-00000000000' || n)::uuid, ('69100000-0000-7000-8000-00000000000' || n)::uuid,
       ('59100000-0000-7000-8000-00000000000' || n)::uuid, 50, '0a910000-0000-7000-8000-0000000000a2') from generate_series(1, 2) n;
-- customers 1..7 and their carts; order n buys from seller 1 (SELF) except order 7 (seller 2, PICKUP)
insert into cart.cart (id, user_id, pincode)
select ('ca910000-0000-7000-8000-00000000000' || n)::uuid, ('c9100000-0000-7000-8000-00000000000' || n)::uuid, '302001' from generate_series(1, 7) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb910000-0000-7000-8000-00000000000' || n)::uuid, ('ca910000-0000-7000-8000-00000000000' || n)::uuid,
       ('a9100000-0000-7000-8000-00000000000' || case when n = 7 then 2 else 1 end)::uuid, ('59100000-0000-7000-8000-00000000000' || case when n = 7 then 2 else 1 end)::uuid, 1, '{}'::jsonb, 40000
  from generate_series(1, 7) n;
-- addresses: ad1..ad7 (the order's address), ad5b = a second pinned address of customer 5, ad6b = an address of customer 6 with no pin
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad910000-0000-7000-8000-00000000000' || n)::uuid, ('c9100000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91993910000' || n, n || ' Main Road', 'Jaipur', '08', '302001' from generate_series(1, 7) n;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad910000-0000-7000-8000-0000000000b5', 'c9100000-0000-7000-8000-000000000005', 'C5b', '+919939100005', '55 Side Road', 'Jaipur', '08', '302001'),
  ('ad910000-0000-7000-8000-0000000000b6', 'c9100000-0000-7000-8000-000000000006', 'C6b', '+919939100006', '66 Side Road', 'Jaipur', '08', '302001');
-- pins: base point 26.9130, 75.7873. ad1, ad4, ad5, ad6, ad7 at the base; ad2 about 2.2 km north; ad5b about 1 km east; ad3 and ad6b have none
update parties.customer_address set geo = extensions.st_setsrid(extensions.st_makepoint(75.7873, 26.9130), 4326)::extensions.geography,
       geo_accuracy_m = 20, geo_captured_at = now(), geo_source = 'browser_geolocation'
 where id in ('ad910000-0000-7000-8000-000000000001', 'ad910000-0000-7000-8000-000000000004', 'ad910000-0000-7000-8000-000000000005',
              'ad910000-0000-7000-8000-000000000006', 'ad910000-0000-7000-8000-000000000007');
update parties.customer_address set geo = extensions.st_setsrid(extensions.st_makepoint(75.7873, 26.9330), 4326)::extensions.geography,
       geo_accuracy_m = 20, geo_captured_at = now(), geo_source = 'browser_geolocation' where id = 'ad910000-0000-7000-8000-000000000002';
update parties.customer_address set geo = extensions.st_setsrid(extensions.st_makepoint(75.7973, 26.9130), 4326)::extensions.geography,
       geo_accuracy_m = 35, geo_captured_at = now(), geo_source = 'browser_geolocation' where id = 'ad910000-0000-7000-8000-0000000000b5';
insert into identity.role (id, code, scope) values ('ae910000-0000-7000-8000-000000000001', 'pgt_rg_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by)
select ('5f910000-0000-7000-8000-00000000000' || n)::uuid, ('c9100000-0000-7000-8000-0000000000e' || n)::uuid, 'seller', ('59100000-0000-7000-8000-00000000000' || n)::uuid,
       'ae910000-0000-7000-8000-000000000001', 'active', '0a910000-0000-7000-8000-0000000000a2' from generate_series(1, 2) n;

-- ---------- B. api.save_address with a pin (customer 8 has no orders) ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000008","role":"authenticated"}', true);
insert into res select 'sv1', api.save_address('P8', '+919939100008', '8 Pin Road', null, null, 'Jaipur', '08', '302001', true, null, 26.9130, 75.7873, 18.4);
select ok((select (r ->> 'address_id') is not null from res where tag = 'sv1'), 'B. an address is saved with a pin');
reset role;
select ok((select geo is not null and geo_accuracy_m = 18 and geo_source = 'browser_geolocation' and geo_captured_at > now() - interval '1 minute'
             and abs(extensions.st_y(geo::extensions.geometry) - 26.9130) < 1e-9 and abs(extensions.st_x(geo::extensions.geometry) - 75.7873) < 1e-9
             from parties.customer_address where id = (select (r ->> 'address_id')::uuid from res where tag = 'sv1')),
          'B. point, rounded accuracy, source and a SERVER capture time are stored');
set local role authenticated;
select is((api.list_my_addresses() -> 'items' -> 0 ->> 'has_geo'), 'true', 'B. the list says has_geo');
select is(api.list_my_addresses()::text ~ '("lat"|"lng"|26\.9|75\.78)', false, 'B. and never returns a coordinate');
-- rejected pins: each is invalid_input and nothing is written
select throws_ok(format($q$select api.save_address('P', '+919939100008', '9 Bad Road', null, null, 'Jaipur', '08', '302001', false, null, %s, %s, null)$q$, a, b),
                 'P0001', 'invalid_input', 'B. rejected pin ' || a || ' , ' || b)
  from (values ('0', '0'), ('''NaN''::float8', '75.7'), ('26.9', '''NaN''::float8'), ('''Infinity''::float8', '75.7'), ('26.9', '''-Infinity''::float8'),
               ('40', '75.7'), ('26.9', '60'), ('-26.9', '75.7'), ('26.9', 'null'), ('null', '75.7')) as v(a, b);
select throws_ok($$select api.save_address('P', '+919939100008', '9 Bad Road', null, null, 'Jaipur', '08', '302001', false, null, 26.9, 75.7, -5)$$, 'P0001', 'invalid_input', 'B. a negative accuracy is refused');
select throws_ok($$select api.save_address('P', '+919939100008', '9 Bad Road', null, null, 'Jaipur', '08', '302001', false, null, 26.9, 75.7, null, true)$$, 'P0001', 'invalid_input', 'B. a pin together with clear is refused');
reset role;
select is((select count(*)::int from parties.customer_address where user_id = 'c9100000-0000-7000-8000-000000000008'), 1, 'B. no rejected call wrote an address');
set local role authenticated;
-- editing: no pin sent keeps it; a new pin replaces it; a changed place drops it; clear removes it
select api.save_address('P8 renamed', '+919939100008', '8 Pin Road', null, 'near the gate', 'Jaipur', '08', '302001', true, (select (r ->> 'address_id')::uuid from res where tag = 'sv1')) is not null as e1;
select is((api.list_my_addresses() -> 'items' -> 0 ->> 'has_geo'), 'true', 'B. an edit that sends no pin and keeps the place keeps the pin');
select api.save_address('P8 renamed', '+919939100008', '8 Pin Road', null, null, 'Jaipur', '08', '302001', true, (select (r ->> 'address_id')::uuid from res where tag = 'sv1'), 26.9140, 75.7880, 9) is not null as e2;
reset role;
select ok((select abs(extensions.st_y(geo::extensions.geometry) - 26.9140) < 1e-9 and geo_accuracy_m = 9 from parties.customer_address where user_id = 'c9100000-0000-7000-8000-000000000008'), 'B. a new pin replaces the old');
set local role authenticated;
select api.save_address('P8 renamed', '+919939100008', '88 Other Road', null, null, 'Jaipur', '08', '302001', true, (select (r ->> 'address_id')::uuid from res where tag = 'sv1')) is not null as e3;
select is((api.list_my_addresses() -> 'items' -> 0 ->> 'has_geo'), 'false', 'B. changing the place drops the old pin');
select api.save_address('P8 renamed', '+919939100008', '88 Other Road', null, null, 'Jaipur', '08', '302001', true, (select (r ->> 'address_id')::uuid from res where tag = 'sv1'), 26.9150, 75.7890, 9) is not null as e4;
select api.save_address('P8 renamed', '+919939100008', '88 Other Road', null, null, 'Jaipur', '08', '302001', true, (select (r ->> 'address_id')::uuid from res where tag = 'sv1'), null, null, null, true) is not null as e5;
reset role;
select ok((select geo is null and geo_accuracy_m is null and geo_captured_at is null and geo_source is null from parties.customer_address where user_id = 'c9100000-0000-7000-8000-000000000008'), 'B. clear removes the pin and its metadata');

-- ---------- C. orders placed; the trigger copies the pin ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-rg-1', 'cod', 'ad910000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-rg-2', 'cod', 'ad910000-0000-7000-8000-000000000002');
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-rg-3', 'cod', 'ad910000-0000-7000-8000-000000000003');
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-rg-4', 'cod', 'ad910000-0000-7000-8000-000000000004');
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'p5', api.place_order('k-rg-5', 'cod', 'ad910000-0000-7000-8000-000000000005');
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000006","role":"authenticated"}', true);
insert into res select 'p6', api.place_order('k-rg-6', 'cod', 'ad910000-0000-7000-8000-000000000006');
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000007","role":"authenticated"}', true);
insert into res select 'p7', api.place_order('k-rg-7', 'cod', 'ad910000-0000-7000-8000-000000000007');
reset role;
insert into sh select 's' || right(tag, 1), s.id from res r join oms.shipment s on s.order_id = (r.r ->> 'order_id')::uuid where r.tag like 'p_';
create function pg_temp.ord(t text) returns uuid language sql as $$ select (r ->> 'order_id')::uuid from res where tag = t $$;
grant execute on function pg_temp.ord(text) to public;

select is((select count(*)::int from oms.order_dropoff_point where order_id in (select (r ->> 'order_id')::uuid from res where tag like 'p_')), 6, 'C. a pinned address gives the order a pin (6 of 7: customer 3 has none)');
select is((select count(*)::int from oms.order_dropoff_point where order_id = pg_temp.ord('p3')), 0, 'C. an address without a pin gives no pin');
select ok((select abs(extensions.st_y(geo::extensions.geometry) - 26.9130) < 1e-9 and accuracy_m = 20 and source = 'browser_geolocation' from oms.order_dropoff_point where order_id = pg_temp.ord('p1')), 'C. the order keeps point, accuracy and source');
select ok((select not (o.ship_to::text ~ '(26\.9|75\.78|"lat"|"lng")') from oms."order" o where o.id = pg_temp.ord('p1')), 'C. the ship_to snapshot carries no coordinate');
-- editing the saved address afterwards does not move the order's pin
update parties.customer_address set geo = extensions.st_setsrid(extensions.st_makepoint(77.2, 28.6), 4326)::extensions.geography where id = 'ad910000-0000-7000-8000-000000000001';
select ok((select abs(extensions.st_y(geo::extensions.geometry) - 26.9130) < 1e-9 from oms.order_dropoff_point where order_id = pg_temp.ord('p1')), 'C. a later edit of the saved address does not move the order''s pin');
update oms."order" set version = version + 1 where id = pg_temp.ord('p1');
select ok((select abs(extensions.st_y(geo::extensions.geometry) - 26.9130) < 1e-9 from oms.order_dropoff_point where order_id = pg_temp.ord('p1')), 'C. nor does an unrelated order update');

-- orders are confirmed (COD)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.confirm_cod_order(pg_temp.ord('p1')) is not null as c1;
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select api.confirm_cod_order(pg_temp.ord('p2')) is not null as c2;
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select api.confirm_cod_order(pg_temp.ord('p3')) is not null as c3;
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select api.confirm_cod_order(pg_temp.ord('p4')) is not null as c4;
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select api.confirm_cod_order(pg_temp.ord('p5')) is not null as c5;
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select api.confirm_cod_order(pg_temp.ord('p6')) is not null as c6;
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000007","role":"authenticated"}', true);
select api.confirm_cod_order(pg_temp.ord('p7')) is not null as c7;

-- ---------- D. an address change refreshes or deletes the pin (never leaves the old one) ----------
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select is(api.change_my_order_address(pg_temp.ord('p5'), 'ad910000-0000-7000-8000-0000000000b5') ->> 'address_id', 'ad910000-0000-7000-8000-0000000000b5', 'D. customer 5 moves the order to another pinned address');
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select is(api.change_my_order_address(pg_temp.ord('p6'), 'ad910000-0000-7000-8000-0000000000b6') ->> 'address_id', 'ad910000-0000-7000-8000-0000000000b6', 'D. customer 6 moves the order to an address with no pin');
reset role;
select ok((select abs(extensions.st_x(geo::extensions.geometry) - 75.7973) < 1e-9 and accuracy_m = 35 from oms.order_dropoff_point where order_id = pg_temp.ord('p5')), 'D. the pin is refreshed from the new address');
select is((select count(*)::int from oms.order_dropoff_point where order_id = pg_temp.ord('p6')), 0, 'D. the old address''s pin is deleted when the new address has none');

-- ---------- E. the seller side: accept, pack proof, pack, dispatch ----------
insert into storage.objects (bucket_id, name)
select 'pack-proof', 'sellers/59100000-0000-7000-8000-00000000000' || case when tag = 's7' then 2 else 1 end || '/shipments/' || id || '/' || md5(id::text)::uuid || '.webp' from sh;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment(id) is not null as a1 from sh where tag <> 's7';
select api.seller_add_pack_proof(id, 'sellers/59100000-0000-7000-8000-000000000001/shipments/' || id || '/' || md5(id::text)::uuid || '.webp') is not null as f1 from sh where tag <> 's7';
select api.seller_mark_packed(id) is not null as k1 from sh where tag <> 's7';
select api.seller_dispatch(id) ->> 'status' as dispatched from sh where tag <> 's7';
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
select api.seller_accept_shipment(id) is not null as a2 from sh where tag = 's7';
select api.seller_add_pack_proof(id, 'sellers/59100000-0000-7000-8000-000000000002/shipments/' || id || '/' || md5(id::text)::uuid || '.webp') is not null as f2 from sh where tag = 's7';
select api.seller_mark_packed(id) is not null as k2 from sh where tag = 's7';
select is(api.seller_dispatch((select id from sh where tag = 's7')) ->> 'status', 'ready_for_pickup', 'E. the pickup shipment is dispatched');
reset role;
insert into cd select sh.tag, c.code from logistics.delivery_code c join sh on sh.id = c.shipment_id;
select is((select count(*)::int from cd), 7, 'E. seven codes issued');
select is((select count(*)::int from logistics.delivery_proof where shipment_id in (select id from sh)), 0, 'E. no proof yet');
select is(logistics.config_int_opt('delivery.proof_radius_m', 1, 100000), null, 'E. no config row: no radius, and no default invented');

-- ---------- F. no config row: the distance is still measured, the verdict is not_configured; the delivery succeeds ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
insert into res select 'd5', api.seller_confirm_delivery((select id from sh where tag = 's5'), (select code from cd where tag = 's5'), '{"lat":26.9130,"lng":75.7873,"accuracy_m":10}');
reset role;
select is((select r ->> 'ok' from res where tag = 'd5'), 'true', 'F. delivered with no radius configured');
select ok((select radius_check = 'not_configured' and radius_m_applied is null and distance_to_dropoff_m between 900 and 1100 from logistics.delivery_proof where shipment_id = (select id from sh where tag = 's5')),
          'F. not_configured, no radius recorded, distance measured against the refreshed pin (about 1 km)');

-- ---------- G. with a radius of 200 m ----------
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('delivery.proof_radius_m', 'global', '200'::jsonb, 'int', tstzrange('2026-01-01+00', null), '0a910000-0000-7000-8000-0000000000a1', '0a910000-0000-7000-8000-0000000000a2', 'pgTAP: radius');
select is(logistics.config_int_opt('delivery.proof_radius_m', 1, 100000), 200, 'G. the radius is read from config');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
-- a wrong code writes nothing (no proof, no verdict) and the delivery stays open
select is(api.seller_confirm_delivery((select id from sh where tag = 's3'), (select case when code = '000000' then '000001' else '000000' end from cd where tag = 's3'), '{"lat":26.9130,"lng":75.7873}') ->> 'error', 'code_invalid', 'G. a wrong code is refused');
reset role;
select is((select count(*)::int from logistics.delivery_proof where shipment_id = (select id from sh where tag = 's3')), 0, 'G. and writes no proof row');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
insert into res select 'd1', api.seller_confirm_delivery((select id from sh where tag = 's1'), (select code from cd where tag = 's1'), '{"lat":26.9124,"lng":75.7873,"accuracy_m":12.6}', 'Ramesh');
insert into res select 'd2', api.seller_confirm_delivery((select id from sh where tag = 's2'), (select code from cd where tag = 's2'), '{"lat":26.9124,"lng":75.7873,"accuracy_m":12.6}');
insert into res select 'd3', api.seller_confirm_delivery((select id from sh where tag = 's3'), (select code from cd where tag = 's3'), '{"lat":26.9124,"lng":75.7873}');
insert into res select 'd4', api.seller_confirm_delivery((select id from sh where tag = 's4'), (select code from cd where tag = 's4'));
insert into res select 'd6', api.seller_confirm_delivery((select id from sh where tag = 's6'), (select code from cd where tag = 's6'), '{"lat":26.9124,"lng":75.7873}');
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-0000000000e2","role":"authenticated"}', true);
insert into res select 'd7', api.seller_confirm_delivery((select id from sh where tag = 's7'), (select code from cd where tag = 's7'), '{"lat":26.9124,"lng":75.7873}');
reset role;
select is((select r ->> 'ok' from res where tag = t), 'true', 'G. ' || t || ' is delivered whatever the verdict') from (values ('d1'), ('d2'), ('d3'), ('d4'), ('d6'), ('d7')) v(t);
select is((select radius_check from logistics.delivery_proof where shipment_id = (select id from sh where tag = s)), e, 'G. verdict of ' || s || ' = ' || coalesce(e, 'null'))
  from (values ('s1', 'within'), ('s2', 'outside'), ('s3', 'no_dropoff'), ('s4', 'no_gps'), ('s6', 'no_dropoff'), ('s7', null)) v(s, e);
select ok((select distance_to_dropoff_m between 55 and 80 and radius_m_applied = 200 from logistics.delivery_proof where shipment_id = (select id from sh where tag = 's1')), 'G. within: about 67 m, and the radius that applied is recorded');
select ok((select distance_to_dropoff_m between 2200 and 2400 and radius_m_applied = 200 from logistics.delivery_proof where shipment_id = (select id from sh where tag = 's2')), 'G. outside: about 2.3 km');
select is((select count(*)::int from logistics.delivery_proof where shipment_id in (select id from sh where tag in ('s3', 's4', 's6', 's7')) and (distance_to_dropoff_m is not null or radius_m_applied is not null)), 0,
          'G. no distance and no radius when a point is missing or the shipment is a pickup');
select is((select count(*)::int from oms.shipment where id in (select id from sh) and status in ('delivered', 'picked_up_by_customer')), 7, 'G. all seven shipments are delivered / picked up');

-- ---------- H. the seller never learns the verdict, the distance or a coordinate ----------
select is((select count(*)::int from res where tag in ('d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7') and r::text ~* '(radius|distance|dropoff|within|outside|26\.913|75\.787)'), 0, 'H. no confirm answer carries a verdict, a distance or the customer''s point');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c9100000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is((api.seller_shipment_actions((select id from sh where tag = 's2')) -> 'delivery')::text ~* '(radius|distance|dropoff|within|outside)', false, 'H. the shipment view carries none either');
select is((api.seller_shipment_actions((select id from sh where tag = 's2')) -> 'delivery' ->> 'gps_recorded'), 'true', 'H. only gps_recorded, as before');
select is(has_table_privilege('authenticated', 'logistics.delivery_proof', 'SELECT'), false, 'H. and a seller cannot read the proof table');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'logistics.delivery.confirmed' and target_id = (select id::text from sh where tag = 's1')
             and after ->> 'radius_check' = 'within' and (after ->> 'distance_m')::int between 55 and 80), 1, 'H. the audit row has the verdict and the distance');
select is((select count(*)::int from audit.audit_log where action = 'logistics.delivery.confirmed' and target_id in (select id::text from sh) and after::text ~ '(26\.9|75\.78|"lat"|"lng")'), 0, 'H. and never a coordinate');
select throws_ok($$update logistics.delivery_proof set radius_check = 'within'$$, 'P0001', 'logistics.delivery_proof is insert-only', 'H. the verdict cannot be edited afterwards');

-- ---------- I. privacy centre: the export includes the pins, erasure removes the order's pin ----------
insert into compliance.data_export_request (id, user_id, status) values ('e9100000-0000-7000-8000-0000000000e1', 'c9100000-0000-7000-8000-000000000001', 'building');
create temp table built (j jsonb);
insert into built select compliance.build_export('e9100000-0000-7000-8000-0000000000e1');
select ok((select abs((j -> 'orders' -> 0 -> 'delivery_pin' ->> 'lat')::float8 - 26.9130) < 1e-9 and (j -> 'orders' -> 0 -> 'delivery_pin' ->> 'source') = 'browser_geolocation' from built), 'I. the export has the order''s pin');
select ok((select (j -> 'addresses' -> 0 -> 'delivery_pin' ->> 'lat') is not null from built), 'I. and the saved address''s pin');
select is((select (j -> 'orders' -> 0 -> 'ship_to')::text ~ '(26\.9|75\.78)' from built), false, 'I. ship_to inside the export still holds no coordinate');
insert into compliance.erasure_request (id, user_id, due_at) values ('e9100000-0000-7000-8000-0000000000e2', 'c9100000-0000-7000-8000-000000000001', now() - interval '1 minute');
select is(compliance.erase_user('e9100000-0000-7000-8000-0000000000e2'), true, 'I. the erasure completes (the order is delivered)');
select is((select count(*)::int from oms.order_dropoff_point where order_id = pg_temp.ord('p1')), 0, 'I. the order''s pin is deleted');
select is((select count(*)::int from parties.customer_address where user_id = 'c9100000-0000-7000-8000-000000000001' and (geo is not null or geo_accuracy_m is not null)), 0, 'I. the saved address and its pin are gone');
select is((select count(*)::int from oms."order" where id = pg_temp.ord('p1')), 1, 'I. the order itself is kept');
select is((select count(*)::int from oms.order_dropoff_point where order_id = pg_temp.ord('p2')), 1, 'I. another customer''s pin is untouched');

select * from finish();
rollback;
