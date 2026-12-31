-- pgTAP: address change while a shipment is in production (migrations 0292 and 0293, C-292, C-293).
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
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active, fee_paise) values
  ('b4400000-0000-7000-8000-000000000001', '54400000-0000-7000-8000-000000000001', 'Z1', '{324001}', true, 1000),
  ('b4400000-0000-7000-8000-000000000002', '54400000-0000-7000-8000-000000000001', 'Z2', '{324002}', true, 4000);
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

-- nine customers n=1..9. Address 1 = the order's address (324001); 2 = near (about 220 m, 324001); 3 = far (about 5.5 km; 324002, but 324003 for n=7 and 324001 for n=9);
-- 4 = no pin. Every address 1 has a pin except n=5's. Zones: 324001 fee 1000, 324002 fee 4000, 324003 in no zone (so the shop does not deliver there).
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad4400' || n || a || '-0000-7000-8000-000000000001')::uuid, ('c4400000-0000-7000-8000-00000000000' || n)::uuid,
       'C' || n, '+91994400000' || n, n || '-' || a || ' Road', 'Kota', '08',
       case when a = 3 and n = 7 then '324003' when a = 3 and n <> 9 then '324002' else '324001' end
  from generate_series(1, 9) n cross join generate_series(1, 4) a;
update parties.customer_address set geo = st_setsrid(st_makepoint(75.83, 25.18), 4326)::geography, geo_accuracy_m = 10, geo_captured_at = now(), geo_source = 'browser_geolocation'
 where user_id::text like 'c4400000-%' and line1 like '_-1 Road' and user_id <> 'c4400000-0000-7000-8000-000000000005';
update parties.customer_address set geo = st_setsrid(st_makepoint(75.83, 25.182), 4326)::geography, geo_accuracy_m = 10, geo_captured_at = now(), geo_source = 'browser_geolocation'
 where user_id::text like 'c4400000-%' and line1 like '_-2 Road';
update parties.customer_address set geo = st_setsrid(st_makepoint(75.83, 25.23), 4326)::geography, geo_accuracy_m = 10, geo_captured_at = now(), geo_source = 'browser_geolocation'
 where user_id::text like 'c4400000-%' and line1 like '_-3 Road';

insert into cart.cart (id, user_id, pincode)
select ('ca44000' || n || '-0000-7000-8000-000000000001')::uuid, ('c4400000-0000-7000-8000-00000000000' || n)::uuid, '324001' from generate_series(1, 9) n;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb44000' || n || '-0000-7000-8000-000000000001')::uuid, ('ca44000' || n || '-0000-7000-8000-000000000001')::uuid,
       'a4400000-0000-7000-8000-000000000001', '54400000-0000-7000-8000-000000000001', 1, '{}', 50000 from generate_series(1, 9) n;

create temp table res (tag text primary key, r jsonb);
create temp table ord (n int primary key, id uuid);
grant all on res, ord to authenticated;

set local role authenticated;
do $$
declare n int;
begin
  for n in 1..9 loop
    perform set_config('request.jwt.claims', format('{"sub":"c4400000-0000-7000-8000-00000000000%s","role":"authenticated"}', n), true);
    insert into res select 'p' || n, api.place_order('k-ap-' || n, 'cod', format('ad4400%s1-0000-7000-8000-000000000001', n)::uuid);
    insert into res select 'c' || n, api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p' || n));
  end loop;
end $$;
reset role;
insert into ord select substr(tag, 2)::int, (r ->> 'order_id')::uuid from res where tag like 'p%';

-- in production: 1, 2, 3, 5, 7, 8, 9. Order 4 stays confirmed, order 6 is ready, order 8 is prepaid (fixture).
update oms.shipment set status = 'in_production' where order_id in (select id from ord where n in (1, 2, 3, 5, 7, 8, 9));
update oms.shipment set status = 'ready' where order_id = (select id from ord where n = 6);
update oms.shipment set payment_method = 'prepaid', cod_amount_paise = 0 where order_id = (select id from ord where n = 8);

select is((select count(*)::int from oms.order_dropoff_point where order_id in (select id from ord)), 8, 'B. eight orders have a drop-off point (order 5 has none)');
select is((select delivery_fee_paise from oms.shipment where order_id = (select id from ord where n = 2)), 1000::bigint, 'B. the order was placed with the 324001 zone fee (1000)');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select lives_ok(format($q$select api.change_my_order_address(%L, 'ad440012-0000-7000-8000-000000000001')$q$, (select id from ord where n = 1)),
                'C. in production, 220 m away: allowed, no charge');

-- 2: far, 324002 (fee 4000, was 1000): extra 3000 on a COD shipment
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is((api.preview_my_order_address_change((select id from ord where n = 2), 'ad440023-0000-7000-8000-000000000001') ->> 'extra_paise')::bigint, 3000::bigint,
          'D. preview: the extra charge is the fee difference (4000 - 1000)');
select is((api.preview_my_order_address_change((select id from ord where n = 2), 'ad440023-0000-7000-8000-000000000001') ->> 'far')::boolean, true, 'D. preview: far');
select throws_ok(format($q$select api.change_my_order_address(%L, 'ad440023-0000-7000-8000-000000000001')$q$, (select id from ord where n = 2)),
                 'P0001', 'extra_charge_not_accepted', 'D. the two-argument change does not accept an extra charge');
select throws_ok(format($q$select api.change_my_order_address(%L, 'ad440023-0000-7000-8000-000000000001', 100)$q$, (select id from ord where n = 2)),
                 'P0001', 'extra_charge_not_accepted', 'D. a wrong accepted amount is refused');
select lives_ok(format($q$select api.change_my_order_address(%L, 'ad440023-0000-7000-8000-000000000001', 3000)$q$, (select id from ord where n = 2)),
                'D. the exact accepted amount applies the change');

-- 3, 5, 7, 8, 9 and the state cases
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, 'ad440034-0000-7000-8000-000000000001')$q$, (select id from ord where n = 3)),
                 'P0001', 'address_pin_needed', 'E. new address has no pin: address_pin_needed');
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select lives_ok(format($q$select api.change_my_order_address(%L, 'ad440043-0000-7000-8000-000000000001')$q$, (select id from ord where n = 4)),
                'E. confirmed (not in production), far address: allowed, no charge, as before');
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, 'ad440052-0000-7000-8000-000000000001')$q$, (select id from ord where n = 5)),
                 'P0001', 'address_pin_needed', 'E. current address has no pin: address_pin_needed');
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, 'ad440062-0000-7000-8000-000000000001')$q$, (select id from ord where n = 6)),
                 'P0001', 'invalid_state', 'E. ready: invalid_state');
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000007","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, 'ad440073-0000-7000-8000-000000000001', 0)$q$, (select id from ord where n = 7)),
                 'P0001', 'address_not_served', 'F. far address the shop does not deliver to: address_not_served');
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000008","role":"authenticated"}', true);
select throws_ok(format($q$select api.change_my_order_address(%L, 'ad440083-0000-7000-8000-000000000001', 3000)$q$, (select id from ord where n = 8)),
                 'P0001', 'address_extra_prepaid', 'F. extra charge on a prepaid shipment: address_extra_prepaid');
select set_config('request.jwt.claims', '{"sub":"c4400000-0000-7000-8000-000000000009","role":"authenticated"}', true);
select lives_ok(format($q$select api.change_my_order_address(%L, 'ad440093-0000-7000-8000-000000000001')$q$, (select id from ord where n = 9)),
                'F. far address in the same fee zone: no extra charge, allowed');
-- another customer cannot preview someone else's order
select throws_ok(format($q$select api.preview_my_order_address_change(%L, 'ad440093-0000-7000-8000-000000000001')$q$, (select id from ord where n = 2)),
                 'P0001', 'not_found', 'G. another customer''s order is not found');
reset role;

select is((select cod_amount_paise from oms.shipment where order_id = (select id from ord where n = 2)), 54000::bigint, 'H. order 2: cash to collect rose by 3000 (50000 + 1000 fee + 3000)');
select is((select address_extra_paise from oms.shipment where order_id = (select id from ord where n = 2)), 3000::bigint, 'H. order 2: address_extra_paise is 3000');
select is((select delivery_fee_paise from oms.shipment where order_id = (select id from ord where n = 2)), 1000::bigint, 'H. the delivery fee and the order total are untouched (the invoice stays as issued)');
select is((select address_changed_at is null from oms."order" where id = (select id from ord where n = 3)), true, 'H. a refused change consumed nothing');
select is((select address_extra_paise from oms.shipment where order_id = (select id from ord where n = 9)), 0::bigint, 'H. order 9: no extra recorded');
select is((select ship_to ->> 'line1' from oms."order" where id = (select id from ord where n = 1)), '1-2 Road', 'H. order 1 now ships to the new address');

select * from finish();
rollback;
