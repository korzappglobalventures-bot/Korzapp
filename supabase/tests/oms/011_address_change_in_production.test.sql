-- pgTAP: address change while a shipment is in production (migration 0292, C-292).
-- Rule: before production nothing new; in production both addresses need a pin and the new one must be within 1 km (config orders.address_change_free_radius_m).
-- Orders are placed with the real api.place_order; production / ready are fixture updates. Ids are hex uuids prefixed 44. Everything is rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

select is(oms.address_change_states(), array['confirmed', 'seller_accepted', 'in_production']::text[], 'A. in_production is an allowed state');

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('54400000-0000-7000-8000-000000000001', '0a440000-0000-7000-8000-0000000000a1', 'Shop Mto', 'Shop Mto Pvt Ltd', 'ap-s1', 'A', '08AAAAA4401A1Z5', '08', 'approved', 'enabled', now(), '0a440000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('64400000-0000-7000-8000-000000000001', '54400000-0000-7000-8000-000000000001', 'W1', '{}', '324001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('54400000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('74400000-0000-7000-8000-000000000001', 'ap-cat', 'Address Test Category', 'ap-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d4400000-0000-7000-8000-000000000001', '54400000-0000-7000-8000-000000000001', '74400000-0000-7000-8000-000000000001', 'Clay lamp', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a4400000-0000-7000-8000-000000000001', 'd4400000-0000-7000-8000-000000000001', 'AP', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e4400000-0000-7000-8000-000000000001', 'd4400000-0000-7000-8000-000000000001', '54400000-0000-7000-8000-000000000001', 'ap-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a4400000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a440000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4400000-0000-7000-8000-000000000001', '64400000-0000-7000-8000-000000000001', '54400000-0000-7000-8000-000000000001', 100, '0a440000-0000-7000-8000-0000000000a2');

-- six customers n=1..6. Address 1 = the order's address; 2 = near (about 220 m); 3 = far (about 5.5 km); 4 = no pin.
-- Pins: n=1..5 have a pin on address 1; n=5's address 1 is NOT pinned (order has no drop-off point).
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad4400' || n || a || '-0000-7000-8000-000000000001')::uuid, ('c4400000-0000-7000-8000-00000000000' || n)::uuid,
       'C' || n, '+91994400000' || n, n || '-' || a || ' Road', 'Kota', '08', '324001'
  from generate_series(1, 6) n cross join generate_series(1, 4) a;
update parties.customer_address set geo = st_setsrid(st_makepoint(75.83, 25.18), 4326)::geography, geo_accuracy_m = 10, geo_captured_at = now(), geo_source = 'browser_geolocation'
 where user_id::text like 'c4400000-%' and line1 like '_-1 Road' and user_id <> 'c4400000-0000-7000-8000-000000000005';
update parties.customer_address set geo = st_setsrid(st_makepoint(75.83, 25.182), 4326)::geography, geo_accuracy_m = 10, geo_captured_at = now(), geo_source = 'browser_geolocation'
 where user_id::text like 'c4400000-%' and line1 like '_-2 Road';
update parties.customer_address set geo = st_setsrid(st_makepoint(75.83, 25.23), 4326)::geography, geo_accuracy_m = 10, geo_captured_at = now(), geo_source = 'browser_geolocation'
 where user_id::text like 'c4400000-%' and line1 like '_-3 Road';

insert into cart.cart (id, user_id, pincode)
select ('ca44000' || n || '-0000-7000-8000-000000000001')::uuid, ('c4400000-0000-7000-8000-00000000000' || n)::uuid, '324001' from generate_series(1, 6) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb44000' || n || '-0000-7000-8000-000000000001')::uuid, ('ca44000' || n || '-0000-7000-8000-000000000001')::uuid,
       'a4400000-0000-7000-8000-000000000001', '54400000-0000-7000-8000-000000000001', 1, '{}', 50000 from generate_series(1, 6) n;

create temp table res (tag text primary key, r jsonb);
create temp table ord (n int primary key, id uuid);
grant all on res, ord to authenticated;

set local role authenticated;
do $$
declare n int;
begin
  for n in 1..6 loop
    perform set_config('request.jwt.claims', format('{"sub":"c4400000-0000-7000-8000-00000000000%s","role":"authenticated"}', n), true);
    insert into res select 'p' || n, api.place_order('k-ap-' || n, 'cod', format('ad4400%s1-0000-7000-8000-000000000001', n)::uuid);
    insert into res select 'c' || n, api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p' || n));
  end loop;
end $$;
reset role;
insert into ord select substr(tag, 2)::int, (r ->> 'order_id')::uuid from res where tag like 'p%';

-- orders 1..5 and 6: shipments in production, except order 4 (stays confirmed) and order 6 (ready)
update oms.shipment set status = 'in_production' where order_id in (select id from ord where n in (1, 2, 3, 5));
update oms.shipment set status = 'ready' where order_id = (select id from ord where n = 6);

select is((select count(*)::int from oms.order_dropoff_point where order_id in (select id from ord)), 5, 'B. five orders have a drop-off point (order 5 has none)');

set local role authenticated;
-- 1: in production, pinned, near new address -> allowed
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select lives_ok(format($q$select api.change_my_order_address(%L, 'ad440012-0000-7000-8000-000000000001')$q$, (select id from ord where n = 1)),
                'C. in production, new address 220 m away: allowed');
-- 2: in production, far -> refused
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, 'ad440023-0000-7000-8000-000000000001')$q$, (select id from ord where n = 2)),
                 'P0001', 'address_too_far', 'C. in production, new address 5.5 km away: address_too_far');
-- 3: in production, new address has no pin -> refused
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, 'ad440034-0000-7000-8000-000000000001')$q$, (select id from ord where n = 3)),
                 'P0001', 'address_pin_needed', 'C. in production, new address has no pin: address_pin_needed');
-- 4: not in production (confirmed), far address -> allowed (no distance rule before production)
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select lives_ok(format($q$select api.change_my_order_address(%L, 'ad440043-0000-7000-8000-000000000001')$q$, (select id from ord where n = 4)),
                'C. confirmed (not in production), far address: allowed as before');
-- 5: in production, the order has no drop-off point -> refused
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, 'ad440052-0000-7000-8000-000000000001')$q$, (select id from ord where n = 5)),
                 'P0001', 'address_pin_needed', 'C. in production, current address has no pin: address_pin_needed');
-- 6: ready -> refused
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, 'ad440062-0000-7000-8000-000000000001')$q$, (select id from ord where n = 6)),
                 'P0001', 'invalid_state', 'C. ready: invalid_state');
reset role;

select is((select address_changed_at is not null from oms."order" where id = (select id from ord where n = 1)), true, 'D. the allowed change consumed the one change');
select is((select address_changed_at is null from oms."order" where id = (select id from ord where n = 2)), true, 'D. a refused change consumed nothing');
select is((select ship_to ->> 'line1' from oms."order" where id = (select id from ord where n = 1)), '1-2 Road', 'D. the order now ships to the new address');

select * from finish();
rollback;
