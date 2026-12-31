-- pgTAP: the repeat-cancellation fee on a PREPAID order, taken out of the refund (migration 0295, C-295).
-- Orders are placed with the real api.place_order, paid with api.create_payment_intent + api.dev_simulate_payment (mock provider), earlier cancels are real
-- api.cancel_my_order calls on COD orders, the seller accepts with api.seller_accept_shipment. Ids are hex uuids prefixed 46. Rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

select is((select count(*)::int from ledger.account where code = 'cancellation_fee_revenue' and owner_type = 'platform' and normal_side = 'credit'), 1, 'A. the platform account cancellation_fee_revenue exists');

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('54600000-0000-7000-8000-000000000001', '0a460000-0000-7000-8000-0000000000a1', 'Shop Pf', 'Shop Pf Pvt Ltd', 'pf-s1', 'A', '08AAAAA4601A1Z5', '08', 'approved', 'enabled', now(), '0a460000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values ('64600000-0000-7000-8000-000000000001', '54600000-0000-7000-8000-000000000001', 'W1', '{}', '324001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('54600000-0000-7000-8000-000000000001', '{SELF}');
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active, fee_paise) values ('b4600000-0000-7000-8000-000000000001', '54600000-0000-7000-8000-000000000001', 'Z1', '{324001}', true, 1000);
insert into catalog.category (id, slug, name, path) values ('74600000-0000-7000-8000-000000000001', 'pf-cat', 'Prepaid Fee Category', 'pf-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values ('d4600000-0000-7000-8000-000000000001', '54600000-0000-7000-8000-000000000001', '74600000-0000-7000-8000-000000000001', 'Clay jug', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('a4600000-0000-7000-8000-000000000001', 'd4600000-0000-7000-8000-000000000001', 'PF', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values ('e4600000-0000-7000-8000-000000000001', 'd4600000-0000-7000-8000-000000000001', '54600000-0000-7000-8000-000000000001', 'pf-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values ('a4600000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a460000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4600000-0000-7000-8000-000000000001', '64600000-0000-7000-8000-000000000001', '54600000-0000-7000-8000-000000000001', 100, '0a460000-0000-7000-8000-0000000000a2');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad4600' || n || '1-0000-7000-8000-000000000001')::uuid, ('c4600000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91994600000' || n, n || ' Road', 'Kota', '08', '324001' from generate_series(1, 3) n;
insert into identity.role (id, code, scope) values ('ae460000-0000-7000-8000-000000000001', 'pgt_pf_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f460000-0000-7000-8000-000000000001', 'c4600000-0000-7000-8000-0000000000e1', 'seller', '54600000-0000-7000-8000-000000000001', 'ae460000-0000-7000-8000-000000000001', 'active', '0a460000-0000-7000-8000-0000000000a2');

create temp table res (tag text primary key, r jsonb);
create temp table ord (tag text primary key, id uuid);
grant all on res, ord to authenticated;

-- (customer, round, method): c1: two COD orders (cancelled free) then one prepaid; c2: one prepaid; c3: one prepaid never accepted
do $$
declare r record; v_cart uuid;
begin
  for r in select * from (values (1,1,'cod'),(1,2,'cod'),(1,3,'prepaid'),(2,1,'prepaid'),(3,1,'prepaid')) v(n, k, m) loop
    select id into v_cart from cart.cart where user_id = ('c4600000-0000-7000-8000-00000000000' || r.n)::uuid and status = 'active';
    if v_cart is null then
      v_cart := gen_random_uuid();
      insert into cart.cart (id, user_id, pincode) values (v_cart, ('c4600000-0000-7000-8000-00000000000' || r.n)::uuid, '324001');
    end if;
    delete from cart.cart_item where cart_id = v_cart;
    insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
    values (gen_random_uuid(), v_cart, 'a4600000-0000-7000-8000-000000000001', '54600000-0000-7000-8000-000000000001', 1, '{}', 50000);
    execute 'set local role authenticated';
    perform set_config('request.jwt.claims', format('{"sub":"c4600000-0000-7000-8000-00000000000%s","role":"authenticated"}', r.n), true);
    insert into res select 'p' || r.n || r.k, api.place_order('k-pf-' || r.n || r.k, r.m, format('ad4600%s1-0000-7000-8000-000000000001', r.n)::uuid);
    if r.m = 'cod' then
      insert into res select 'c' || r.n || r.k, api.confirm_cod_order((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || r.n || r.k));
      perform api.cancel_my_order((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || r.n || r.k), 'free');
    else
      insert into res select 'i' || r.n || r.k, api.create_payment_intent((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || r.n || r.k), 'k-pf-pi-' || r.n || r.k);
      insert into res select 'c' || r.n || r.k, api.dev_simulate_payment((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || r.n || r.k), 'captured');
    end if;
    execute 'reset role';
  end loop;
end $$;
insert into ord select substr(tag, 2), (r ->> 'order_id')::uuid from res where tag ~ '^p[0-9]{2}$';

create temp table sh as select s.id from oms.shipment s where s.order_id in (select id from ord where tag in ('13', '21'));
grant select on sh to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4600000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment(id) from sh;
reset role;

select is((select count(*)::int from oms.shipment where order_id in (select id from ord where tag in ('13', '21', '31')) and status = 'seller_accepted'), 2, 'B. orders 13 and 21 are accepted, 31 is not');
select is((select amount_paise from payments.payment_intent where order_id = (select id from ord where tag = '13') and status = 'captured'), 51000::bigint, 'B. order 13 was paid 51000 (50000 + 1000 delivery)');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4600000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.my_order_cancel_options((select id from ord where tag = '13')) ->> 'fee_paise')::bigint, 1000::bigint, 'C. customer 1 (two earlier cancels), prepaid: the fee is 1000');
select is(api.my_order_cancel_options((select id from ord where tag = '13')) ->> 'payment_method', 'prepaid', 'C. the options say prepaid');
select throws_ok(format($q$select api.cancel_my_order_after_accept(%L)$q$, (select id from ord where tag = '13')), 'P0001', 'cancel_fee_not_accepted', 'C. the fee must be accepted');
select is((api.cancel_my_order_after_accept((select id from ord where tag = '13'), 'changed my mind', 1000) ->> 'refund_paise')::bigint, 50000::bigint, 'C. refund = 51000 - 1000 fee = 50000');

select set_config('request.jwt.claims', '{"sub":"c4600000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is((api.my_order_cancel_options((select id from ord where tag = '21')) ->> 'fee_paise')::bigint, 0::bigint, 'D. customer 2 (no earlier cancel): no fee');
select is((api.cancel_my_order_after_accept((select id from ord where tag = '21')) ->> 'refund_paise')::bigint, 51000::bigint, 'D. the whole 51000 is refunded');

select set_config('request.jwt.claims', '{"sub":"c4600000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is((api.my_order_cancel_options((select id from ord where tag = '31')) ->> 'can_cancel_after_accept')::boolean, false, 'E. not accepted yet: the free path of 0045 applies, not this one');
reset role;

select is((select amount_paise from payments.refund where intent_id = (select id from payments.payment_intent where order_id = (select id from ord where tag = '13')) and reason = 'cancel'), 50000::bigint, 'F. order 13: the refund row is 50000');
select is((select amount_paise from payments.refund where intent_id = (select id from payments.payment_intent where order_id = (select id from ord where tag = '21')) and reason = 'cancel'), 51000::bigint, 'F. order 21: the refund row is 51000');
select is((select amount_paise from oms.cancellation_fee where order_id = (select id from ord where tag = '13')), 1000::bigint, 'F. a fee row of 1000 for order 13');
select is((select status from oms.cancellation_fee where order_id = (select id from ord where tag = '13')), 'collected', 'F. it is collected (kept out of the refund)');
select is((select count(*)::int from oms.cancellation_fee where order_id = (select id from ord where tag = '21')), 0, 'F. no fee row for order 21');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'cancelfee:' || (select id from ord where tag = '13')::text), 'posted', 'G. the retained fee is a posted ledger entry');
select is((select coalesce(sum(l.amount_paise), 0)::bigint from ledger.journal_entry e join ledger.journal_line l on l.entry_id = e.id and l.entry_created_at = e.created_at join ledger.account a on a.id = l.account_id
            where e.idempotency_key = 'cancelfee:' || (select id from ord where tag = '13')::text and a.code = 'cancellation_fee_revenue' and l.direction = 'C'), 1000::bigint,
          'G. credit of 1000 on cancellation_fee_revenue');
select is((select status from oms."order" where id = (select id from ord where tag = '13')), 'cancelled', 'H. order 13 is cancelled');

select * from finish();
rollback;
