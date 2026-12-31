-- pgTAP: the collected COD cancellation fee becomes something the shop owes Korza (migration 0302, C-302). Ids are hex uuids prefixed 4c. Rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('54c00000-0000-7000-8000-000000000001', '0a4c0000-0000-7000-8000-0000000000a1', 'Shop Cd', 'Shop Cd Pvt Ltd', 'cd-s1', 'A', '08AAAAA0402A1Z5', '08', 'approved', 'enabled', now(), '0a4c0000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values ('64c00000-0000-7000-8000-000000000001', '54c00000-0000-7000-8000-000000000001', 'W1', '{}', '324001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('54c00000-0000-7000-8000-000000000001', '{SELF}');
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active, fee_paise) values ('b4c00000-0000-7000-8000-000000000001', '54c00000-0000-7000-8000-000000000001', 'Z1', '{324001}', true, 1000);
insert into catalog.category (id, slug, name, path) values ('74c00000-0000-7000-8000-000000000001', 'cd-cat', 'Cod Debt Category', 'cd-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values ('d4c00000-0000-7000-8000-000000000001', '54c00000-0000-7000-8000-000000000001', '74c00000-0000-7000-8000-000000000001', 'Clay jug', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('a4c00000-0000-7000-8000-000000000001', 'd4c00000-0000-7000-8000-000000000001', 'CD', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values ('e4c00000-0000-7000-8000-000000000001', 'd4c00000-0000-7000-8000-000000000001', '54c00000-0000-7000-8000-000000000001', 'cd-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values ('a4c00000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a4c0000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4c00000-0000-7000-8000-000000000001', '64c00000-0000-7000-8000-000000000001', '54c00000-0000-7000-8000-000000000001', 100, '0a4c0000-0000-7000-8000-0000000000a2');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad4c00' || n || '1-0000-7000-8000-000000000001')::uuid, ('c4c00000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91994c00000' || n, n || ' Road', 'Kota', '08', '324001' from generate_series(1, 2) n;
insert into identity.role (id, code, scope) values ('ae4c0000-0000-7000-8000-000000000001', 'pgt_cd_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f4c0000-0000-7000-8000-000000000001', 'c4c00000-0000-7000-8000-0000000000e1', 'seller', '54c00000-0000-7000-8000-000000000001', 'ae4c0000-0000-7000-8000-000000000001', 'active', '0a4c0000-0000-7000-8000-0000000000a2');

create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- customer 1: two free cancels, then a third COD order the shop accepts; customer 2: one accepted order only (no earlier cancel)
create function pg_temp.place(p_n int, p_tag text, p_method text) returns void language plpgsql as $f$
declare v_cart uuid;
begin
  select id into v_cart from cart.cart where user_id = ('c4c00000-0000-7000-8000-00000000000' || p_n)::uuid and status = 'active';
  if v_cart is null then
    v_cart := gen_random_uuid();
    insert into cart.cart (id, user_id, pincode) values (v_cart, ('c4c00000-0000-7000-8000-00000000000' || p_n)::uuid, '324001');
  end if;
  delete from cart.cart_item where cart_id = v_cart;
  insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
  values (gen_random_uuid(), v_cart, 'a4c00000-0000-7000-8000-000000000001', '54c00000-0000-7000-8000-000000000001', 1, '{}', 50000);
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', format('{"sub":"c4c00000-0000-7000-8000-00000000000%s","role":"authenticated"}', p_n), true);
  insert into res select 'p' || p_tag, api.place_order('k-cd-' || p_tag, p_method, format('ad4c00%s1-0000-7000-8000-000000000001', p_n)::uuid);
  if p_method = 'cod' then
    insert into res select 'c' || p_tag, api.confirm_cod_order((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || p_tag));
  end if;
  execute 'reset role';
end $f$;
grant execute on function pg_temp.place(int, text, text) to public;

-- c1: two free cancels, order 13 accepted and cancelled with a fee, order 15 carries it; c2 has an ordinary order 21
select pg_temp.place(1, '11', 'cod');
select pg_temp.place(1, '12', 'cod');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4c00000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p11'), 'free');
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p12'), 'free');
reset role;
select pg_temp.place(1, '13', 'cod');
create temp table sh as select s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13');
grant select on sh to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4c00000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment(id) from sh;
select set_config('request.jwt.claims', '{"sub":"c4c00000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order_after_accept((select (r ->> 'order_id')::uuid from res where tag = 'p13'), 'changed my mind', 1000);
reset role;
select pg_temp.place(1, '15', 'cod');
select pg_temp.place(2, '21', 'cod');
create temp table s15 as select s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p15');
create temp table s21 as select s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p21');

select is((select cod_amount_paise from oms.shipment where id = (select id from s15)), 52000::bigint, 'A. order 15 asks 52000 in cash (51000 + the 1000 fee)');
select is((select status from oms.cancellation_fee where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13')), 'applied', 'A. the fee is applied');

-- deliver 15 and 21 (a recorded delivered event is what the books read)
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, source) select id, 'out_for_delivery', 'delivered', null, 'system', 'worker' from s15;
update oms.shipment set status = 'delivered', delivered_at = now() where id = (select id from s15);
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, source) select id, 'out_for_delivery', 'delivered', null, 'system', 'worker' from s21;
update oms.shipment set status = 'delivered', delivered_at = now() where id = (select id from s21);

select is((select status from oms.cancellation_fee where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13')), 'collected', 'B. delivery collects the fee');
select is((select cancel_fee_paise from ledger.seller_receivable where shipment_id = (select id from s15)), 1000::bigint, 'C. the receivable carries the 1000 fee');
select is((select commission_paise from ledger.seller_receivable where shipment_id = (select id from s15)), 500::bigint, 'C. and the commission of 500 (1 percent of 50000)');
select is((select amount_paise from ledger.seller_receivable where shipment_id = (select id from s15)), 1500::bigint, 'C. the shop owes 1500 in all');
select is((select outstanding_paise from ledger.seller_receivable where shipment_id = (select id from s15)), 1500::bigint, 'C. all of it outstanding');
select is((select e.status from ledger.journal_entry e where e.idempotency_key = 'cancelfee_cod:' || (select id from s15)::text), 'posted', 'D. a posted entry books the fee');
select is((select coalesce(sum(l.amount_paise), 0)::bigint from ledger.journal_entry e join ledger.journal_line l on l.entry_id = e.id and l.entry_created_at = e.created_at
            join ledger.account a on a.id = l.account_id where e.idempotency_key = 'cancelfee_cod:' || (select id from s15)::text and a.code = 'cancellation_fee_revenue' and l.direction = 'C'), 1000::bigint, 'D. 1000 credited to cancellation_fee_revenue');
select is((select coalesce(sum(l.amount_paise), 0)::bigint from ledger.journal_entry e join ledger.journal_line l on l.entry_id = e.id and l.entry_created_at = e.created_at
            join ledger.account a on a.id = l.account_id where e.idempotency_key = 'cancelfee_cod:' || (select id from s15)::text and a.code = 'seller_receivable' and l.direction = 'D'), 1000::bigint, 'D. 1000 debited to the shop receivable');

-- a second delivered event changes nothing
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, source) select id, 'delivered', 'delivered', null, 'system', 'worker' from s15;
select is((select cancel_fee_paise from ledger.seller_receivable where shipment_id = (select id from s15)), 1000::bigint, 'E. a repeated event does not add the fee twice');
select is((select count(*)::int from ledger.journal_entry where idempotency_key = 'cancelfee_cod:' || (select id from s15)::text), 1, 'E. nor post it twice');

-- an ordinary order is untouched
select is((select cancel_fee_paise from ledger.seller_receivable where shipment_id = (select id from s21)), 0::bigint, 'F. an order with no fee has no fee in its receivable');
select is((select amount_paise from ledger.seller_receivable where shipment_id = (select id from s21)), 500::bigint, 'F. only the commission');
select is((select count(*)::int from ledger.journal_entry where idempotency_key = 'cancelfee_cod:' || (select id from s21)::text), 0, 'F. no fee entry');

-- the whole receivable of the shop includes the fee
select is((select coalesce(sum(outstanding_paise), 0)::bigint from ledger.seller_receivable where seller_id = '54c00000-0000-7000-8000-000000000001'), 2000::bigint, 'G. the shop owes 1500 + 500 in all');

select * from finish();
rollback;
