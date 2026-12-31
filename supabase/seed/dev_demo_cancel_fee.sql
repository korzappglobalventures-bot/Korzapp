-- DEV ONLY. Makes the situation for the repeat-cancellation fee (migration 0294) for demo customer 9999900002: two orders the customer has already
-- cancelled (free, before the shop accepted) and ONE cash-on-delivery order the shop has accepted, so the cancel form on that order shows the fee.
-- NEVER run in production (it refuses without the env.name=dev marker). Needs migration 0294, and 9999900002 must have signed in once in the storefront.
-- It uses the same "Address Demo Shop" as supabase/seed/dev_demo_address_change.sql (fixed ids dede0004-..., created here if missing): zone 324001, delivery fee Rs 10.
-- Try it as the customer: storefront > My orders > the newest order > "Cancel order". The form says cancelling now costs Rs 10 (the delivery charge) because
-- two orders were cancelled in the last 30 days; "Cancel and accept Rs 10 fee" cancels and writes a row in oms.cancellation_fee (status owed; nothing collects it yet).
-- Each run makes three more orders (two cancelled, one accepted), so a second run is only useful once the accepted one has been cancelled. The cart is emptied.
-- The accept is a fixture update (status seller_accepted plus its event) because the demo shop has no login.
begin;
select 1 / (case when exists (select 1 from platform.config_value c where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()) then 1 else 0 end) as dev_marker_missing;

do $$
begin
  if not exists (select 1 from auth.users where phone = '919999900002') then raise exception 'test customer 9999900002 has never signed in: sign in once in the storefront first'; end if;
  if to_regprocedure('api.cancel_my_order_after_accept(uuid,text,bigint)') is null then raise exception 'apply migration 0294 first'; end if;
end $$;

create temp table fx as
select u.id as customer_id, to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS') as run_key,
       (select c.id from catalog.category c order by c.id limit 1) as category_id
  from auth.users u where u.phone = '919999900002';
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
grant select on fx to authenticated;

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
select inventory.receive_stock('dede0004-0000-7000-8000-000000000041', 'dede0004-0000-7000-8000-000000000011', 'dede0004-0000-7000-8000-000000000001', 5, '00000000-0000-7000-8000-0000000000ff');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select 'dede0004-0000-7000-8000-0000000000b1', fx.customer_id, 'Demo Home', '+919999900002', '10 Demo Road', 'Kota', '08', '324001' from fx
on conflict (id) do nothing;

-- three orders: placed and confirmed as the customer; the first two are cancelled by the customer (free, before acceptance)
do $$
declare k int; v_cart uuid; v_uid uuid := (select customer_id from fx); v_key text := (select run_key from fx);
begin
  for k in 1..3 loop
    select id into v_cart from cart.cart where user_id = v_uid and status = 'active';
    if v_cart is null then
      v_cart := gen_random_uuid();
      insert into cart.cart (id, user_id, pincode) values (v_cart, v_uid, '324001');
    else
      update cart.cart set pincode = '324001' where id = v_cart;
    end if;
    delete from cart.cart_item where cart_id = v_cart;
    insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
    values (gen_random_uuid(), v_cart, 'dede0004-0000-7000-8000-000000000041', 'dede0004-0000-7000-8000-000000000001', 1, '{}', 50000);
    execute 'set local role authenticated';
    perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
    insert into res select 'p' || k, api.place_order('devcf-' || v_key || '-' || k, 'cod', 'dede0004-0000-7000-8000-0000000000b1');
    insert into res select 'c' || k, api.confirm_cod_order((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || k));
    if k < 3 then
      perform api.cancel_my_order((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || k), 'Dev seed: earlier cancel ' || k);
    end if;
    execute 'reset role';
  end loop;
end $$;

-- the shop accepts the third order (fixture update, as the seed has no shop login)
update oms.shipment set status = 'seller_accepted' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p3');
insert into oms.shipment_event (shipment_id, from_status, to_status, source)
select s.id, 'confirmed', 'seller_accepted', 'rpc' from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p3');

select (select r ->> 'order_no' from res where tag = 'p3') as order_no, s.status, s.delivery_fee_paise as fee_paise,
       (select count(distinct sh.order_id) from oms.cancellation c join oms.shipment sh on sh.id = c.shipment_id join oms."order" o on o.id = sh.order_id
         where o.customer_id = (select customer_id from fx) and c.cancelled_by = 'customer' and c.created_at > now() - interval '30 days') as cancelled_last_30_days
  from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p3');
commit;
