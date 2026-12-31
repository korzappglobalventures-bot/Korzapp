-- pgTAP: cancel after the seller accepted, with the repeat-cancellation fee (migration 0294, C-294).
-- Customers place COD orders with the real api.place_order / confirm_cod_order, cancel with the real api.cancel_my_order, the seller accepts with the real
-- api.seller_accept_shipment. Ids are hex uuids prefixed 45. Rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api', 'my_order_cancel_options', array['uuid']::name[], 'A. api.my_order_cancel_options exists');
select has_function('api', 'cancel_my_order_after_accept', array['uuid', 'text', 'bigint']::name[], 'A. api.cancel_my_order_after_accept exists');
select is(has_function_privilege('anon', 'api.cancel_my_order_after_accept(uuid,text,bigint)', 'EXECUTE'), false, 'A. anon cannot cancel');
select is(has_function_privilege('authenticated', 'api.cancel_my_order_after_accept(uuid,text,bigint)', 'EXECUTE'), true, 'A. authenticated can');
select is(has_table_privilege('authenticated', 'oms.cancellation_fee', 'SELECT'), false, 'A. the fee table has no client grant');

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('54500000-0000-7000-8000-000000000001', '0a450000-0000-7000-8000-0000000000a1', 'Shop Fee', 'Shop Fee Pvt Ltd', 'cf-s1', 'A', '08AAAAA4501A1Z5', '08', 'approved', 'enabled', now(), '0a450000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values ('64500000-0000-7000-8000-000000000001', '54500000-0000-7000-8000-000000000001', 'W1', '{}', '324001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('54500000-0000-7000-8000-000000000001', '{SELF}');
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active, fee_paise) values ('b4500000-0000-7000-8000-000000000001', '54500000-0000-7000-8000-000000000001', 'Z1', '{324001}', true, 1000);
insert into catalog.category (id, slug, name, path) values ('74500000-0000-7000-8000-000000000001', 'cf-cat', 'Cancel Fee Category', 'cf-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values ('d4500000-0000-7000-8000-000000000001', '54500000-0000-7000-8000-000000000001', '74500000-0000-7000-8000-000000000001', 'Clay pot', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('a4500000-0000-7000-8000-000000000001', 'd4500000-0000-7000-8000-000000000001', 'CF', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values ('e4500000-0000-7000-8000-000000000001', 'd4500000-0000-7000-8000-000000000001', '54500000-0000-7000-8000-000000000001', 'cf-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values ('a4500000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a450000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4500000-0000-7000-8000-000000000001', '64500000-0000-7000-8000-000000000001', '54500000-0000-7000-8000-000000000001', 100, '0a450000-0000-7000-8000-0000000000a2');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad4500' || n || '1-0000-7000-8000-000000000001')::uuid, ('c4500000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91994500000' || n, n || ' Road', 'Kota', '08', '324001' from generate_series(1, 5) n;
insert into identity.role (id, code, scope) values ('ae450000-0000-7000-8000-000000000001', 'pgt_cf_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f450000-0000-7000-8000-000000000001', 'c4500000-0000-7000-8000-0000000000e1', 'seller', '54500000-0000-7000-8000-000000000001', 'ae450000-0000-7000-8000-000000000001', 'active', '0a450000-0000-7000-8000-0000000000a2');

create temp table res (tag text primary key, r jsonb);
create temp table ord (tag text primary key, id uuid);
grant all on res, ord to authenticated;

-- orders: customer n, round k (1,1)(1,2)(1,3) (2,1)(2,2) (3,1)(3,2)(3,3) (4,1) (5,1); each is placed and confirmed as the customer
do $$
declare r record; v_cart uuid;
begin
  for r in select * from (values (1,1),(1,2),(1,3),(2,1),(2,2),(3,1),(3,2),(3,3),(4,1),(5,1)) v(n, k) loop
    select id into v_cart from cart.cart where user_id = ('c4500000-0000-7000-8000-00000000000' || r.n)::uuid and status = 'active';
    if v_cart is null then
      v_cart := gen_random_uuid();
      insert into cart.cart (id, user_id, pincode) values (v_cart, ('c4500000-0000-7000-8000-00000000000' || r.n)::uuid, '324001');
    end if;
    delete from cart.cart_item where cart_id = v_cart;
    insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
    values (gen_random_uuid(), v_cart, 'a4500000-0000-7000-8000-000000000001', '54500000-0000-7000-8000-000000000001', 1, '{}', 50000);
    execute 'set local role authenticated';
    perform set_config('request.jwt.claims', format('{"sub":"c4500000-0000-7000-8000-00000000000%s","role":"authenticated"}', r.n), true);
    insert into res select 'p' || r.n || r.k, api.place_order('k-cf-' || r.n || r.k, 'cod', format('ad4500%s1-0000-7000-8000-000000000001', r.n)::uuid);
    insert into res select 'c' || r.n || r.k, api.confirm_cod_order((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || r.n || r.k));
    execute 'reset role';
  end loop;
end $$;
insert into ord select substr(tag, 2), (r ->> 'order_id')::uuid from res where tag ~ '^p[0-9]{2}$';

create temp table sh as select s.id from oms.shipment s where s.order_id in (select id from ord where tag in ('13', '22', '33', '41', '51'));
grant select on sh to authenticated;

-- free cancels before acceptance: (1,1) (1,2) (2,1) (3,1) (3,2)
set local role authenticated;
do $$
declare t text;
begin
  foreach t in array array['11','12','21','31','32'] loop
    perform set_config('request.jwt.claims', format('{"sub":"c4500000-0000-7000-8000-00000000000%s","role":"authenticated"}', left(t, 1)), true);
    perform api.cancel_my_order((select id from ord where tag = t), 'free');
  end loop;
end $$;
-- the seller accepts (1,3) (2,2) (3,3) (4,1) (5,1)
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment(id) from sh;
reset role;

update oms."order" set payment_method = 'prepaid' where id = (select id from ord where tag = '41');
-- customer 3's two cancels are 40 days old; order 41 is turned into a prepaid order (fixture; made-to-order items are prepaid only anyway, PRD 5.3); order 51 is already in production
update oms.cancellation set created_at = now() - interval '40 days'
 where shipment_id in (select s.id from oms.shipment s where s.order_id in (select id from ord where tag in ('31', '32')));
update oms.shipment set status = 'in_production' where order_id = (select id from ord where tag = '51');

select is((select count(*)::int from oms.shipment where order_id in (select id from ord where tag in ('13', '22', '33', '41')) and status = 'seller_accepted'), 4, 'B. four shipments are seller_accepted');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.my_order_cancel_options((select id from ord where tag = '13')) ->> 'fee_paise')::bigint, 1000::bigint, 'C. customer 1: two free cancels used, the fee is the delivery fee (1000)');
select is((api.my_order_cancel_options((select id from ord where tag = '13')) ->> 'prior_cancels')::int, 2, 'C. customer 1: two earlier cancels counted');
select throws_ok(format($q$select api.cancel_my_order(%L)$q$, (select id from ord where tag = '13')), 'P0001', 'invalid_state', 'C. the old cancel is still refused after acceptance');
select throws_ok(format($q$select api.cancel_my_order_after_accept(%L)$q$, (select id from ord where tag = '13')), 'P0001', 'cancel_fee_not_accepted', 'C. no accepted fee: refused');
select throws_ok(format($q$select api.cancel_my_order_after_accept(%L, null, 500)$q$, (select id from ord where tag = '13')), 'P0001', 'cancel_fee_not_accepted', 'C. a wrong fee: refused');
select is((api.cancel_my_order_after_accept((select id from ord where tag = '13'), 'changed my mind', 1000) ->> 'status'), 'cancelled', 'C. the exact fee: cancelled');
select is((api.cancel_my_order_after_accept((select id from ord where tag = '13'), null, 1000) ->> 'status'), 'cancelled', 'C. a replay returns the same answer');

select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is((api.my_order_cancel_options((select id from ord where tag = '22')) ->> 'fee_paise')::bigint, 0::bigint, 'D. customer 2: one earlier cancel, no fee');
select is((api.cancel_my_order_after_accept((select id from ord where tag = '22')) ->> 'status'), 'cancelled', 'D. cancel with no fee needs no acceptance');

select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is((api.my_order_cancel_options((select id from ord where tag = '33')) ->> 'fee_paise')::bigint, 0::bigint, 'E. customer 3: the two cancels are older than 30 days, no fee');
select is((api.my_order_cancel_options((select id from ord where tag = '33')) ->> 'prior_cancels')::int, 0, 'E. old cancels are not counted');

select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select is((api.my_order_cancel_options((select id from ord where tag = '41')) ->> 'can_cancel_after_accept')::boolean, false, 'F. a prepaid order: not allowed (slice 2)');
select throws_ok(format($q$select api.cancel_my_order_after_accept(%L)$q$, (select id from ord where tag = '41')), 'P0001', 'invalid_state', 'F. prepaid: invalid_state');
select set_config('request.jwt.claims', '{"sub":"c4500000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select is((api.my_order_cancel_options((select id from ord where tag = '51')) ->> 'can_cancel_after_accept')::boolean, false, 'F. already in production: not allowed');
select throws_ok(format($q$select api.cancel_my_order_after_accept(%L)$q$, (select id from ord where tag = '13')), 'P0001', 'not_found', 'G. another customer''s order is not found');
reset role;

select is((select amount_paise from oms.cancellation_fee where order_id = (select id from ord where tag = '13')), 1000::bigint, 'H. a fee row of 1000 was written for order 13');
select is((select status from oms.cancellation_fee where order_id = (select id from ord where tag = '13')), 'owed', 'H. it is owed (nothing collects it yet)');
select is((select count(*)::int from oms.cancellation_fee where order_id in (select id from ord where tag in ('22', '33', '41', '51'))), 0, 'H. no other order has a fee row');
select is((select status from oms."order" where id = (select id from ord where tag = '13')), 'cancelled', 'H. order 13 is cancelled');
select is((select status from oms.shipment where order_id = (select id from ord where tag = '13')), 'cancelled', 'H. its shipment is cancelled');
select is((select status from oms.shipment where order_id = (select id from ord where tag = '41')), 'seller_accepted', 'H. the refused order is untouched');

select * from finish();
rollback;
