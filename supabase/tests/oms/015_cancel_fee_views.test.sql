-- pgTAP: seller and admin views of the repeat-cancellation fee (migration 0298, C-298). Ids are hex uuids prefixed 48. Rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('54800000-0000-7000-8000-000000000001', '0a480000-0000-7000-8000-0000000000a1', 'Shop Cd', 'Shop Cd Pvt Ltd', 'cd-s1', 'A', '08AAAAA4801A1Z5', '08', 'approved', 'enabled', now(), '0a480000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values ('64800000-0000-7000-8000-000000000001', '54800000-0000-7000-8000-000000000001', 'W1', '{}', '324001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('54800000-0000-7000-8000-000000000001', '{SELF}');
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active, fee_paise) values ('b4800000-0000-7000-8000-000000000001', '54800000-0000-7000-8000-000000000001', 'Z1', '{324001}', true, 1000);
insert into catalog.category (id, slug, name, path) values ('74800000-0000-7000-8000-000000000001', 'cd-cat', 'Cod Debt Category', 'cd-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values ('d4800000-0000-7000-8000-000000000001', '54800000-0000-7000-8000-000000000001', '74800000-0000-7000-8000-000000000001', 'Clay jug', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('a4800000-0000-7000-8000-000000000001', 'd4800000-0000-7000-8000-000000000001', 'CD', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values ('e4800000-0000-7000-8000-000000000001', 'd4800000-0000-7000-8000-000000000001', '54800000-0000-7000-8000-000000000001', 'cd-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values ('a4800000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a480000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4800000-0000-7000-8000-000000000001', '64800000-0000-7000-8000-000000000001', '54800000-0000-7000-8000-000000000001', 100, '0a480000-0000-7000-8000-0000000000a2');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad4800' || n || '1-0000-7000-8000-000000000001')::uuid, ('c4800000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91994800000' || n, n || ' Road', 'Kota', '08', '324001' from generate_series(1, 2) n;
insert into identity.role (id, code, scope) values ('ae480000-0000-7000-8000-000000000001', 'pgt_cd_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f480000-0000-7000-8000-000000000001', 'c4800000-0000-7000-8000-0000000000e1', 'seller', '54800000-0000-7000-8000-000000000001', 'ae480000-0000-7000-8000-000000000001', 'active', '0a480000-0000-7000-8000-0000000000a2');

create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- customer 1: two free cancels, then a third COD order the shop accepts; customer 2: one accepted order only (no earlier cancel)
create function pg_temp.place(p_n int, p_tag text, p_method text) returns void language plpgsql as $f$
declare v_cart uuid;
begin
  select id into v_cart from cart.cart where user_id = ('c4800000-0000-7000-8000-00000000000' || p_n)::uuid and status = 'active';
  if v_cart is null then
    v_cart := gen_random_uuid();
    insert into cart.cart (id, user_id, pincode) values (v_cart, ('c4800000-0000-7000-8000-00000000000' || p_n)::uuid, '324001');
  end if;
  delete from cart.cart_item where cart_id = v_cart;
  insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
  values (gen_random_uuid(), v_cart, 'a4800000-0000-7000-8000-000000000001', '54800000-0000-7000-8000-000000000001', 1, '{}', 50000);
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', format('{"sub":"c4800000-0000-7000-8000-00000000000%s","role":"authenticated"}', p_n), true);
  insert into res select 'p' || p_tag, api.place_order('k-cd-' || p_tag, p_method, format('ad4800%s1-0000-7000-8000-000000000001', p_n)::uuid);
  if p_method = 'cod' then
    insert into res select 'c' || p_tag, api.confirm_cod_order((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || p_tag));
  end if;
  execute 'reset role';
end $f$;
grant execute on function pg_temp.place(int, text, text) to public;

-- admin with orders.view (e3), and a delivery agent of the shop (e2)
insert into identity.role (id, code, scope) values
  ('ae480000-0000-7000-8000-000000000002', 'pgt_cfv_viewer', 'platform');
insert into identity.permission (role_id, code) values ('ae480000-0000-7000-8000-000000000002', 'orders.view');
insert into identity.user_role (user_id, role_id, granted_by) values ('c4800000-0000-7000-8000-0000000000e3', 'ae480000-0000-7000-8000-000000000002', '0a480000-0000-7000-8000-0000000000a2');

-- c1: two free cancels, order 13 accepted and cancelled with a fee, then order 15 (COD) carries it, order 21 is another customer's accepted order
select pg_temp.place(1, '11', 'cod');
select pg_temp.place(1, '12', 'cod');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4800000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p11'), 'free');
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p12'), 'free');
reset role;
select pg_temp.place(1, '13', 'cod');
select pg_temp.place(2, '21', 'cod');
create temp table sh as select s.id from oms.shipment s where s.order_id in ((select (r ->> 'order_id')::uuid from res where tag = 'p13'), (select (r ->> 'order_id')::uuid from res where tag = 'p21'));
grant select on sh to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4800000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment(id) from sh;
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4800000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order_after_accept((select (r ->> 'order_id')::uuid from res where tag = 'p13'), 'changed my mind', 1000);
reset role;
select pg_temp.place(1, '15', 'cod');

create temp table s13 as select s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13');
create temp table s15 as select s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p15');
create temp table s21 as select s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p21');
grant select on s13, s15, s21 to authenticated;

-- seller views
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4800000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is((api.get_seller_order((select id from s15)) ->> 'cancel_fee_cash_paise')::bigint, 1000::bigint, 'A. the carrying shipment shows 1000 of fee cash');
select is((api.get_seller_order((select id from s15)) ->> 'cod_amount_paise')::bigint, 52000::bigint, 'A. its cash is 52000');
select is((api.get_seller_order((select id from s15)) ->> 'cancel_fee_paise'), null, 'A. it caused no fee itself');
select is((api.get_seller_order((select id from s13)) ->> 'cancel_fee_paise')::bigint, 1000::bigint, 'B. the cancelled shipment shows the fee it caused');
select is((api.get_seller_order((select id from s13)) ->> 'cancel_fee_cash_paise')::bigint, 0::bigint, 'B. and carries no cash');
select is((api.get_seller_order((select id from s21)) ->> 'cancel_fee_cash_paise')::bigint, 0::bigint, 'C. another customer shipment carries none');
reset role;

-- admin view
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4800000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
select is(jsonb_array_length(api.admin_order_detail((select (r ->> 'order_id')::uuid from res where tag = 'p13')) -> 'cancellation_fees'), 1, 'D. the cancelled order lists one fee');
select is(api.admin_order_detail((select (r ->> 'order_id')::uuid from res where tag = 'p13')) -> 'cancellation_fees' -> 0 ->> 'kind', 'charged', 'D. it is a charged fee');
select is(api.admin_order_detail((select (r ->> 'order_id')::uuid from res where tag = 'p13')) -> 'cancellation_fees' -> 0 ->> 'status', 'applied', 'D. now applied');
select is(api.admin_order_detail((select (r ->> 'order_id')::uuid from res where tag = 'p13')) -> 'cancellation_fees' -> 0 ->> 'other_order_no', (select r ->> 'order_no' from res where tag = 'p15'), 'D. it names the order that carries it');
select is(api.admin_order_detail((select (r ->> 'order_id')::uuid from res where tag = 'p15')) -> 'cancellation_fees' -> 0 ->> 'kind', 'carried', 'E. the carrying order lists it as carried');
select is(api.admin_order_detail((select (r ->> 'order_id')::uuid from res where tag = 'p15')) -> 'cancellation_fees' -> 0 ->> 'other_order_no', (select r ->> 'order_no' from res where tag = 'p13'), 'E. and names the cancelled order');
select is(jsonb_array_length(api.admin_order_detail((select (r ->> 'order_id')::uuid from res where tag = 'p21')) -> 'cancellation_fees'), 0, 'F. an unrelated order lists none');
reset role;

select * from finish();
rollback;
