-- pgTAP: the COD cancellation fee is added to the customer's next cash-on-delivery order (migration 0297, C-297). Ids are hex uuids prefixed 47. Rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('54700000-0000-7000-8000-000000000001', '0a470000-0000-7000-8000-0000000000a1', 'Shop Cd', 'Shop Cd Pvt Ltd', 'cd-s1', 'A', '08AAAAA4701A1Z5', '08', 'approved', 'enabled', now(), '0a470000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values ('64700000-0000-7000-8000-000000000001', '54700000-0000-7000-8000-000000000001', 'W1', '{}', '324001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('54700000-0000-7000-8000-000000000001', '{SELF}');
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active, fee_paise) values ('b4700000-0000-7000-8000-000000000001', '54700000-0000-7000-8000-000000000001', 'Z1', '{324001}', true, 1000);
insert into catalog.category (id, slug, name, path) values ('74700000-0000-7000-8000-000000000001', 'cd-cat', 'Cod Debt Category', 'cd-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values ('d4700000-0000-7000-8000-000000000001', '54700000-0000-7000-8000-000000000001', '74700000-0000-7000-8000-000000000001', 'Clay jug', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('a4700000-0000-7000-8000-000000000001', 'd4700000-0000-7000-8000-000000000001', 'CD', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values ('e4700000-0000-7000-8000-000000000001', 'd4700000-0000-7000-8000-000000000001', '54700000-0000-7000-8000-000000000001', 'cd-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values ('a4700000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a470000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4700000-0000-7000-8000-000000000001', '64700000-0000-7000-8000-000000000001', '54700000-0000-7000-8000-000000000001', 100, '0a470000-0000-7000-8000-0000000000a2');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad4700' || n || '1-0000-7000-8000-000000000001')::uuid, ('c4700000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91994700000' || n, n || ' Road', 'Kota', '08', '324001' from generate_series(1, 2) n;
insert into identity.role (id, code, scope) values ('ae470000-0000-7000-8000-000000000001', 'pgt_cd_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f470000-0000-7000-8000-000000000001', 'c4700000-0000-7000-8000-0000000000e1', 'seller', '54700000-0000-7000-8000-000000000001', 'ae470000-0000-7000-8000-000000000001', 'active', '0a470000-0000-7000-8000-0000000000a2');

create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- customer 1: two free cancels, then a third COD order the shop accepts; customer 2: one accepted order only (no earlier cancel)
create function pg_temp.place(p_n int, p_tag text, p_method text) returns void language plpgsql as $f$
declare v_cart uuid;
begin
  select id into v_cart from cart.cart where user_id = ('c4700000-0000-7000-8000-00000000000' || p_n)::uuid and status = 'active';
  if v_cart is null then
    v_cart := gen_random_uuid();
    insert into cart.cart (id, user_id, pincode) values (v_cart, ('c4700000-0000-7000-8000-00000000000' || p_n)::uuid, '324001');
  end if;
  delete from cart.cart_item where cart_id = v_cart;
  insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
  values (gen_random_uuid(), v_cart, 'a4700000-0000-7000-8000-000000000001', '54700000-0000-7000-8000-000000000001', 1, '{}', 50000);
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', format('{"sub":"c4700000-0000-7000-8000-00000000000%s","role":"authenticated"}', p_n), true);
  insert into res select 'p' || p_tag, api.place_order('k-cd-' || p_tag, p_method, format('ad4700%s1-0000-7000-8000-000000000001', p_n)::uuid);
  if p_method = 'cod' then
    insert into res select 'c' || p_tag, api.confirm_cod_order((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || p_tag));
  end if;
  execute 'reset role';
end $f$;
grant execute on function pg_temp.place(int, text, text) to public;

select pg_temp.place(1, '11', 'cod');
select pg_temp.place(1, '12', 'cod');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p11'), 'free');
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p12'), 'free');
reset role;
select pg_temp.place(1, '13', 'cod');
select pg_temp.place(2, '21', 'cod');

create temp table sh as select s.id from oms.shipment s where s.order_id in ((select (r ->> 'order_id')::uuid from res where tag = 'p13'), (select (r ->> 'order_id')::uuid from res where tag = 'p21'));
grant select on sh to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4700000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment(id) from sh;
reset role;

select is((select count(*)::int from oms.cancellation_fee), 0, 'A. no fee rows yet');
select is((select cod_amount_paise from oms.shipment where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13')), 51000::bigint, 'A. the accepted order asks 51000 in cash');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.my_cancel_fee_debt() ->> 'owed_paise')::bigint, 0::bigint, 'B. nothing owed before the cancel');
select api.cancel_my_order_after_accept((select (r ->> 'order_id')::uuid from res where tag = 'p13'), 'changed my mind', 1000);
select is((api.my_cancel_fee_debt() ->> 'owed_paise')::bigint, 1000::bigint, 'B. 1000 owed after the paid cancel');
reset role;
select is((select status from oms.cancellation_fee where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13')), 'owed', 'B. the row is owed');

-- a PREPAID order does not take the debt
select pg_temp.place(1, '14', 'prepaid');
select is((select count(*)::int from oms.cancellation_fee where status = 'applied'), 0, 'C. a prepaid order takes no debt');
select is((select cod_amount_paise from oms.shipment where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p14')), 0::bigint, 'C. prepaid asks no cash');

-- the next COD order takes it
select pg_temp.place(1, '15', 'cod');
select is((select cod_amount_paise from oms.shipment where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p15')), 52000::bigint, 'D. the next COD order asks 51000 + 1000 in cash');
select is((select status from oms.cancellation_fee where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13')), 'applied', 'D. the row is applied');
select is((select applied_shipment_id from oms.cancellation_fee where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13')), (select s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p15')), 'D. it points at the new shipment');
select is((select grand_total_paise from oms."order" where id = (select (r ->> 'order_id')::uuid from res where tag = 'p15')), 51000::bigint, 'D. the order total is unchanged');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.my_cancel_fee_debt() ->> 'owed_paise')::bigint, 0::bigint, 'D. nothing owed any more');
reset role;

-- a second COD order does not take it again
select pg_temp.place(1, '16', 'cod');
select is((select cod_amount_paise from oms.shipment where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p16')), 51000::bigint, 'E. a second COD order takes nothing');

-- cancelling the carrying order puts the fee back
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4700000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p15'), 'free');
reset role;
select is((select status from oms.cancellation_fee where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13')), 'owed', 'F. the carrying order was cancelled: owed again');
select is((select applied_shipment_id from oms.cancellation_fee where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13')), null::uuid, 'F. no link left');

-- the next one takes it again and delivery collects it
select pg_temp.place(1, '17', 'cod');
select is((select status from oms.cancellation_fee where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13')), 'applied', 'G. applied to order 17');
update oms.shipment set status = 'delivered' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p17');
select is((select status from oms.cancellation_fee where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13')), 'collected', 'G. delivery collects it');

-- another customer is not touched
select is((select cod_amount_paise from oms.shipment where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p21')), 51000::bigint, 'H. customer 2 is untouched');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4700000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is((api.my_cancel_fee_debt() ->> 'owed_paise')::bigint, 0::bigint, 'H. customer 2 owes nothing');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($q$select api.my_cancel_fee_debt()$q$, 'P0001', 'not_authenticated', 'I. signed out is refused');
reset role;

select * from finish();
rollback;
