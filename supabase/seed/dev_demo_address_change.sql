-- DEV ONLY. Makes ONE cash-on-delivery order that is "in production" for demo customer 9999900002, so the address change with an extra delivery
-- charge (migrations 0292 and 0293) can be tried in the storefront. NEVER run in production (it refuses without the env.name=dev marker).
-- Needs first: migrations 0292 and 0293, and test customer 9999900002 must have signed in once in the storefront (dev_demo.sql links the phone).
-- What it creates
--   * a separate demo shop "Address Demo Shop" (fixed ids dede0004-..., owner = a fake user, so nobody logs in as it; SELF delivery only),
--     one product "Address demo clay lamp" at Rs 500 with 100 in stock, and two delivery zones: pincode 324001 fee Rs 10, pincode 324002 fee Rs 40;
--   * three pinned addresses on the customer: "Demo Home" (324001, the order's address), "Demo Near" (324001, about 220 m away), "Demo Far zone 2" (324002, about 5.5 km away);
--   * one confirmed COD order to "Demo Home", the shipment set to in_production (a fixture update, as supabase/tests/oms/011 does).
-- Try it as the customer (storefront, order page, Change delivery address):
--   "Demo Near"       -> free (within 1 km).
--   "Demo Far zone 2" -> asks you to accept Rs 30 more (Rs 40 - Rs 10), added to the cash to collect; the cash to collect goes from Rs 510 (Rs 500 + Rs 10 fee) to Rs 540.
-- The shop's other addresses and the customer's cart are touched: the cart is emptied and refilled with the one item. Each run makes one more order
-- (and the same shop, zones and addresses are reused). Not for production data. Remove the demo shop and orders only by hand.
begin;
select 1 / (case when exists (select 1 from platform.config_value c where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()) then 1 else 0 end) as dev_marker_missing;

do $$
begin
  if not exists (select 1 from auth.users where phone = '919999900002') then raise exception 'test customer 9999900002 has never signed in: sign in once in the storefront first'; end if;
  if to_regprocedure('api.preview_my_order_address_change(uuid,uuid)') is null then raise exception 'apply migration 0293 first'; end if;
end $$;

create temp table fx as
select u.id as customer_id, to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS') as run_key,
       (select c.id from catalog.category c order by c.id limit 1) as category_id
  from auth.users u where u.phone = '919999900002';
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
grant select on fx to authenticated;

-- the shop, product, price, stock, zones (fixed ids: a second run reuses them)
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('dede0004-0000-7000-8000-000000000001', 'dede0004-0000-7000-8000-0000000000a1', 'Address Demo Shop', 'Address Demo Shop', 'address-demo-shop', 'A', '08AAAAA0004A1Z5', '08', 'approved', 'enabled', now(), 'dede0004-0000-7000-8000-0000000000a2')
on conflict (id) do nothing;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
values ('dede0004-0000-7000-8000-000000000011', 'dede0004-0000-7000-8000-000000000001', 'W1', '{}', '324001') on conflict (id) do nothing;
insert into parties.seller_delivery_settings (seller_id, modes) values ('dede0004-0000-7000-8000-000000000001', '{SELF}') on conflict (seller_id) do nothing;
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active, fee_paise) values
  ('dede0004-0000-7000-8000-000000000021', 'dede0004-0000-7000-8000-000000000001', 'Zone 1 (324001)', '{324001}', true, 1000),
  ('dede0004-0000-7000-8000-000000000022', 'dede0004-0000-7000-8000-000000000001', 'Zone 2 (324002)', '{324002}', true, 4000)
on conflict (id) do nothing;
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select 'dede0004-0000-7000-8000-000000000031', 'dede0004-0000-7000-8000-000000000001', fx.category_id, 'Address demo clay lamp', '6913', 'published' from fx
on conflict (id) do nothing;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
values ('dede0004-0000-7000-8000-000000000041', 'dede0004-0000-7000-8000-000000000031', 'ADDR-DEMO', 'ready', 60000) on conflict (id) do nothing;
insert into catalog.listing (id, product_id, seller_id, slug, status)
values ('dede0004-0000-7000-8000-000000000051', 'dede0004-0000-7000-8000-000000000031', 'dede0004-0000-7000-8000-000000000001', 'address-demo-clay-lamp', 'live') on conflict (id) do nothing;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select 'dede0004-0000-7000-8000-000000000041', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), 'dede0004-0000-7000-8000-0000000000a2'
 where not exists (select 1 from pricing.price p where p.sku_id = 'dede0004-0000-7000-8000-000000000041' and p.valid @> now());
select inventory.receive_stock('dede0004-0000-7000-8000-000000000041', 'dede0004-0000-7000-8000-000000000011', 'dede0004-0000-7000-8000-000000000001', 100, '00000000-0000-7000-8000-0000000000ff');

-- the three pinned addresses
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode, geo, geo_accuracy_m, geo_captured_at, geo_source)
select a.id, fx.customer_id, a.name, '+919999900002', a.line1, 'Kota', '08', a.pin,
       st_setsrid(st_makepoint(75.83, a.lat), 4326)::geography, 10, now(), 'browser_geolocation'
  from fx, (values ('dede0004-0000-7000-8000-0000000000b1'::uuid, 'Demo Home', '10 Demo Road', '324001', 25.18::float8),
                   ('dede0004-0000-7000-8000-0000000000b2'::uuid, 'Demo Near', '12 Demo Road', '324001', 25.182::float8),
                   ('dede0004-0000-7000-8000-0000000000b3'::uuid, 'Demo Far zone 2', '99 Far Lane', '324002', 25.23::float8)) as a(id, name, line1, pin, lat)
on conflict (id) do nothing;

-- the customer's cart: only the demo lamp
insert into cart.cart (id, user_id, pincode) select gen_random_uuid(), fx.customer_id, '324001' from fx
 where not exists (select 1 from cart.cart c where c.user_id = fx.customer_id and c.status = 'active');
update cart.cart set pincode = '324001' where user_id = (select customer_id from fx) and status = 'active';
delete from cart.cart_item where cart_id in (select c.id from cart.cart c, fx where c.user_id = fx.customer_id and c.status = 'active');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select gen_random_uuid(), c.id, 'dede0004-0000-7000-8000-000000000041', 'dede0004-0000-7000-8000-000000000001', 1, '{}', 50000
  from fx, cart.cart c where c.user_id = fx.customer_id and c.status = 'active';

-- place and confirm as the customer
select set_config('request.jwt.claims', json_build_object('sub', (select customer_id from fx), 'role', 'authenticated')::text, true);
set local role authenticated;
insert into res select 'p', api.place_order('devaddr-' || (select run_key from fx), 'cod', 'dede0004-0000-7000-8000-0000000000b1');
insert into res select 'c', api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p'));
reset role;

-- the shipment is now being made
update oms.shipment set status = 'in_production' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p');
insert into oms.shipment_event (shipment_id, from_status, to_status, source)
select s.id, 'confirmed', 'in_production', 'rpc' from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p');

select (select r ->> 'order_no' from res where tag = 'p') as order_no, s.status, s.delivery_fee_paise as fee_paise, s.cod_amount_paise as cash_to_collect_paise,
       (select count(*) from oms.order_dropoff_point d where d.order_id = s.order_id) as has_pin
  from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p');
commit;
