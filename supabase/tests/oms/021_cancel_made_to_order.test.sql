-- pgTAP: a made-to-order item can be cancelled after the shop accepted and before production, under the repeat-cancellation rule (migration 0303, C-303). Ids are hex uuids prefixed 4d. Rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('54d00000-0000-7000-8000-000000000001', '0a4d0000-0000-7000-8000-0000000000a1', 'Shop Cd', 'Shop Cd Pvt Ltd', 'cd-s1', 'A', '08AAAAA0403A1Z5', '08', 'approved', 'enabled', now(), '0a4d0000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values ('64d00000-0000-7000-8000-000000000001', '54d00000-0000-7000-8000-000000000001', 'W1', '{}', '324001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('54d00000-0000-7000-8000-000000000001', '{SELF}');
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active, fee_paise) values ('b4d00000-0000-7000-8000-000000000001', '54d00000-0000-7000-8000-000000000001', 'Z1', '{324001}', true, 1000);
insert into catalog.category (id, slug, name, path) values ('74d00000-0000-7000-8000-000000000001', 'cd-cat', 'Cod Debt Category', 'cd-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values ('d4d00000-0000-7000-8000-000000000001', '54d00000-0000-7000-8000-000000000001', '74d00000-0000-7000-8000-000000000001', 'Clay jug', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('a4d00000-0000-7000-8000-000000000001', 'd4d00000-0000-7000-8000-000000000001', 'CD', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values ('e4d00000-0000-7000-8000-000000000001', 'd4d00000-0000-7000-8000-000000000001', '54d00000-0000-7000-8000-000000000001', 'cd-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values ('a4d00000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a4d0000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4d00000-0000-7000-8000-000000000001', '64d00000-0000-7000-8000-000000000001', '54d00000-0000-7000-8000-000000000001', 100, '0a4d0000-0000-7000-8000-0000000000a2');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad4d00' || n || '1-0000-7000-8000-000000000001')::uuid, ('c4d00000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91994d00000' || n, n || ' Road', 'Kota', '08', '324001' from generate_series(1, 3) n;
insert into identity.role (id, code, scope) values ('ae4d0000-0000-7000-8000-000000000001', 'pgt_cd_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f4d0000-0000-7000-8000-000000000001', 'c4d00000-0000-7000-8000-0000000000e1', 'seller', '54d00000-0000-7000-8000-000000000001', 'ae4d0000-0000-7000-8000-000000000001', 'active', '0a4d0000-0000-7000-8000-0000000000a2');

create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- customer 1: two free cancels, then a third COD order the shop accepts; customer 2: one accepted order only (no earlier cancel)
create function pg_temp.place(p_n int, p_tag text, p_method text) returns void language plpgsql as $f$
declare v_cart uuid;
begin
  select id into v_cart from cart.cart where user_id = ('c4d00000-0000-7000-8000-00000000000' || p_n)::uuid and status = 'active';
  if v_cart is null then
    v_cart := gen_random_uuid();
    insert into cart.cart (id, user_id, pincode) values (v_cart, ('c4d00000-0000-7000-8000-00000000000' || p_n)::uuid, '324001');
  end if;
  delete from cart.cart_item where cart_id = v_cart;
  insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
  values (gen_random_uuid(), v_cart, 'a4d00000-0000-7000-8000-000000000001', '54d00000-0000-7000-8000-000000000001', 1, '{}', 50000);
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', format('{"sub":"c4d00000-0000-7000-8000-00000000000%s","role":"authenticated"}', p_n), true);
  insert into res select 'p' || p_tag, api.place_order('k-cd-' || p_tag, p_method, format('ad4d00%s1-0000-7000-8000-000000000001', p_n)::uuid);
  if p_method = 'cod' then
    insert into res select 'c' || p_tag, api.confirm_cod_order((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || p_tag));
  end if;
  execute 'reset role';
end $f$;
grant execute on function pg_temp.place(int, text, text) to public;

-- a made-to-order product of the same shop (prepaid only), 5 days lead time
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values ('d4d00000-0000-7000-8000-000000000002', '54d00000-0000-7000-8000-000000000001', '74d00000-0000-7000-8000-000000000001', 'Made jug', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, lead_time_days, mrp_paise) values ('a4d00000-0000-7000-8000-000000000002', 'd4d00000-0000-7000-8000-000000000002', 'MTO', 'made_to_order', 5, 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values ('e4d00000-0000-7000-8000-000000000002', 'd4d00000-0000-7000-8000-000000000002', '54d00000-0000-7000-8000-000000000001', 'cd-l2', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values ('a4d00000-0000-7000-8000-000000000002', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a4d0000-0000-7000-8000-0000000000a2');

select inventory.receive_stock('a4d00000-0000-7000-8000-000000000002', '64d00000-0000-7000-8000-000000000001', '54d00000-0000-7000-8000-000000000001', 100, '0a4d0000-0000-7000-8000-0000000000a2');

create function pg_temp.place_mto(p_n int, p_tag text) returns void language plpgsql as $f$
declare v_cart uuid;
begin
  select id into v_cart from cart.cart where user_id = ('c4d00000-0000-7000-8000-00000000000' || p_n)::uuid and status = 'active';
  if v_cart is null then
    v_cart := gen_random_uuid();
    insert into cart.cart (id, user_id, pincode) values (v_cart, ('c4d00000-0000-7000-8000-00000000000' || p_n)::uuid, '324001');
  end if;
  delete from cart.cart_item where cart_id = v_cart;
  insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
  values (gen_random_uuid(), v_cart, 'a4d00000-0000-7000-8000-000000000002', '54d00000-0000-7000-8000-000000000001', 1, '{}', 50000);
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', format('{"sub":"c4d00000-0000-7000-8000-00000000000%s","role":"authenticated"}', p_n), true);
  insert into res select 'p' || p_tag, api.place_order('k-mto-' || p_tag, 'prepaid', format('ad4d00%s1-0000-7000-8000-000000000001', p_n)::uuid);
  insert into res select 'i' || p_tag, api.create_payment_intent((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || p_tag), 'k-mto-pi-' || p_tag);
  insert into res select 'c' || p_tag, api.dev_simulate_payment((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || p_tag), 'captured');
  execute 'reset role';
end $f$;
grant execute on function pg_temp.place_mto(int, text) to public;

-- c1: two free COD cancels first
select pg_temp.place(1, '11', 'cod');
select pg_temp.place(1, '12', 'cod');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4d00000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p11'), 'free');
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p12'), 'free');
reset role;
-- made-to-order orders: c1 (m1, will pay the fee), c2 (m2, no fee, goes into production), c3 (m3, no earlier cancels, cancels free)
select pg_temp.place_mto(1, 'm1');
select pg_temp.place_mto(2, 'm2');
select pg_temp.place_mto(3, 'm3');
create temp table sh as select s.id, o.tag from oms.shipment s join (select 'm1' tag, (r ->> 'order_id')::uuid oid from res where tag = 'pm1'
  union all select 'm2', (r ->> 'order_id')::uuid from res where tag = 'pm2' union all select 'm3', (r ->> 'order_id')::uuid from res where tag = 'pm3') o on o.oid = s.order_id;
grant select on sh to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4d00000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment(id) from sh;
reset role;
select is((select count(*)::int from oms.shipment where id in (select id from sh) and status = 'seller_accepted'), 3, 'A. the three made-to-order shipments are accepted');
select is((select count(*)::int from oms.order_item where stock_type = 'made_to_order' and order_id in (select (r ->> 'order_id')::uuid from res where tag in ('pm1', 'pm2', 'pm3'))), 3, 'A. they really are made-to-order items');

-- c2: the shop starts production: no cancel after that
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4d00000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_start_production((select id from sh where tag = 'm2'));
select set_config('request.jwt.claims', '{"sub":"c4d00000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is((api.my_order_cancel_options((select (r ->> 'order_id')::uuid from res where tag = 'pm2')) ->> 'can_cancel_after_accept')::boolean, false, 'B. in production: no cancel');
select throws_ok(format($q$select api.cancel_my_order_after_accept(%L)$q$, (select (r ->> 'order_id')::uuid from res where tag = 'pm2')), 'P0001', 'invalid_state', 'B. and the cancel call is refused');

-- c3: no earlier cancels: free, full refund
select set_config('request.jwt.claims', '{"sub":"c4d00000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is((api.my_order_cancel_options((select (r ->> 'order_id')::uuid from res where tag = 'pm3')) ->> 'can_cancel_after_accept')::boolean, true, 'C. before production: the cancel is open');
select is((api.my_order_cancel_options((select (r ->> 'order_id')::uuid from res where tag = 'pm3')) ->> 'fee_paise')::bigint, 0::bigint, 'C. no earlier cancels: no fee');
select is((api.cancel_my_order_after_accept((select (r ->> 'order_id')::uuid from res where tag = 'pm3')) ->> 'refund_paise')::bigint, 51000::bigint, 'C. the whole 51000 is refunded');

-- c1: two earlier cancels: the delivery fee comes out of the refund
select set_config('request.jwt.claims', '{"sub":"c4d00000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.my_order_cancel_options((select (r ->> 'order_id')::uuid from res where tag = 'pm1')) ->> 'fee_paise')::bigint, 1000::bigint, 'D. two earlier cancels: the fee is 1000');
select throws_ok(format($q$select api.cancel_my_order_after_accept(%L)$q$, (select (r ->> 'order_id')::uuid from res where tag = 'pm1')), 'P0001', 'cancel_fee_not_accepted', 'D. the fee must be accepted');
select is((api.cancel_my_order_after_accept((select (r ->> 'order_id')::uuid from res where tag = 'pm1'), 'changed my mind', 1000) ->> 'refund_paise')::bigint, 50000::bigint, 'D. the refund is 51000 - 1000');
reset role;
select is((select status from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'pm1')), 'cancelled', 'E. the order is cancelled');
select is((select status from oms.cancellation_fee where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'pm1')), 'collected', 'E. the fee is collected (kept out of the refund)');
select is((select status from oms.shipment where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'pm1')), 'cancelled', 'E. the shipment is cancelled');
select is((select count(*)::int from oms.cancellation_fee where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'pm3')), 0, 'E. no fee row for the free cancel');
select is((select coalesce(sum(reserved), 0)::int from inventory.stock where sku_id = 'a4d00000-0000-7000-8000-000000000002'), 1, 'F. only the order in production still holds its stock: the two cancels released theirs');

select * from finish();
rollback;
