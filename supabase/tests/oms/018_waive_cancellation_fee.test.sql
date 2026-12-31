-- pgTAP: staff forgive an owed repeat-cancellation fee (migration 0300, C-300). Ids are hex uuids prefixed 4a. Rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('54a00000-0000-7000-8000-000000000001', '0a4a0000-0000-7000-8000-0000000000a1', 'Shop Cd', 'Shop Cd Pvt Ltd', 'cd-s1', 'A', '08AAAAA0401A1Z5', '08', 'approved', 'enabled', now(), '0a4a0000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values ('64a00000-0000-7000-8000-000000000001', '54a00000-0000-7000-8000-000000000001', 'W1', '{}', '324001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('54a00000-0000-7000-8000-000000000001', '{SELF}');
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active, fee_paise) values ('b4a00000-0000-7000-8000-000000000001', '54a00000-0000-7000-8000-000000000001', 'Z1', '{324001}', true, 1000);
insert into catalog.category (id, slug, name, path) values ('74a00000-0000-7000-8000-000000000001', 'cd-cat', 'Cod Debt Category', 'cd-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values ('d4a00000-0000-7000-8000-000000000001', '54a00000-0000-7000-8000-000000000001', '74a00000-0000-7000-8000-000000000001', 'Clay jug', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('a4a00000-0000-7000-8000-000000000001', 'd4a00000-0000-7000-8000-000000000001', 'CD', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values ('e4a00000-0000-7000-8000-000000000001', 'd4a00000-0000-7000-8000-000000000001', '54a00000-0000-7000-8000-000000000001', 'cd-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values ('a4a00000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a4a0000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4a00000-0000-7000-8000-000000000001', '64a00000-0000-7000-8000-000000000001', '54a00000-0000-7000-8000-000000000001', 100, '0a4a0000-0000-7000-8000-0000000000a2');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad4a00' || n || '1-0000-7000-8000-000000000001')::uuid, ('c4a00000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91994a00000' || n, n || ' Road', 'Kota', '08', '324001' from generate_series(1, 2) n;
insert into identity.role (id, code, scope) values ('ae4a0000-0000-7000-8000-000000000001', 'pgt_cd_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f4a0000-0000-7000-8000-000000000001', 'c4a00000-0000-7000-8000-0000000000e1', 'seller', '54a00000-0000-7000-8000-000000000001', 'ae4a0000-0000-7000-8000-000000000001', 'active', '0a4a0000-0000-7000-8000-0000000000a2');

create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- customer 1: two free cancels, then a third COD order the shop accepts; customer 2: one accepted order only (no earlier cancel)
create function pg_temp.place(p_n int, p_tag text, p_method text) returns void language plpgsql as $f$
declare v_cart uuid;
begin
  select id into v_cart from cart.cart where user_id = ('c4a00000-0000-7000-8000-00000000000' || p_n)::uuid and status = 'active';
  if v_cart is null then
    v_cart := gen_random_uuid();
    insert into cart.cart (id, user_id, pincode) values (v_cart, ('c4a00000-0000-7000-8000-00000000000' || p_n)::uuid, '324001');
  end if;
  delete from cart.cart_item where cart_id = v_cart;
  insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
  values (gen_random_uuid(), v_cart, 'a4a00000-0000-7000-8000-000000000001', '54a00000-0000-7000-8000-000000000001', 1, '{}', 50000);
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', format('{"sub":"c4a00000-0000-7000-8000-00000000000%s","role":"authenticated"}', p_n), true);
  insert into res select 'p' || p_tag, api.place_order('k-cd-' || p_tag, p_method, format('ad4a00%s1-0000-7000-8000-000000000001', p_n)::uuid);
  if p_method = 'cod' then
    insert into res select 'c' || p_tag, api.confirm_cod_order((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || p_tag));
  end if;
  execute 'reset role';
end $f$;
grant execute on function pg_temp.place(int, text, text) to public;

-- staff: e3 holds orders.override, e4 holds only orders.view
insert into identity.role (id, code, scope) values
  ('ae4a0000-0000-7000-8000-000000000002', 'pgt_wf_override', 'platform'),
  ('ae4a0000-0000-7000-8000-000000000003', 'pgt_wf_viewer', 'platform');
insert into identity.permission (role_id, code) values
  ('ae4a0000-0000-7000-8000-000000000002', 'orders.override'), ('ae4a0000-0000-7000-8000-000000000002', 'orders.view'),
  ('ae4a0000-0000-7000-8000-000000000003', 'orders.view');
insert into identity.user_role (user_id, role_id, granted_by) values
  ('c4a00000-0000-7000-8000-0000000000e3', 'ae4a0000-0000-7000-8000-000000000002', '0a4a0000-0000-7000-8000-0000000000a2'),
  ('c4a00000-0000-7000-8000-0000000000e4', 'ae4a0000-0000-7000-8000-000000000003', '0a4a0000-0000-7000-8000-0000000000a2');

-- c1: two free cancels, then order 13 accepted and cancelled with a fee (owed)
select pg_temp.place(1, '11', 'cod');
select pg_temp.place(1, '12', 'cod');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4a00000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p11'), 'free');
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p12'), 'free');
reset role;
select pg_temp.place(1, '13', 'cod');
create temp table sh as select s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13');
grant select on sh to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4a00000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment(id) from sh;
select set_config('request.jwt.claims', '{"sub":"c4a00000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order_after_accept((select (r ->> 'order_id')::uuid from res where tag = 'p13'), 'changed my mind', 1000);
reset role;
create temp table fee as select id from oms.cancellation_fee where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13');
grant select on fee to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4a00000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.my_cancel_fee_debt() ->> 'owed_paise')::bigint, 1000::bigint, 'A. the customer owes 1000');

-- refusals
select set_config('request.jwt.claims', '{"sub":"c4a00000-0000-7000-8000-0000000000e4","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($q$select api.admin_waive_cancellation_fee(%L, 'goodwill', 'k1')$q$, (select id from fee)), 'P0001', 'forbidden', 'B. orders.view alone cannot waive');
select is((api.admin_cancellation_fees() ->> 'can_waive')::boolean, false, 'B. the list says can_waive false');
select set_config('request.jwt.claims', '{"sub":"c4a00000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
select is((api.admin_cancellation_fees() ->> 'can_waive')::boolean, true, 'C. orders.override: can_waive true');
select throws_ok(format($q$select api.admin_waive_cancellation_fee(%L, 'x', 'k2')$q$, (select id from fee)), 'P0001', 'invalid_input', 'C. a reason under 3 characters is refused');
select throws_ok($q$select api.admin_waive_cancellation_fee('00000000-0000-0000-0000-000000000000', 'goodwill', 'k3')$q$, 'P0001', 'not_found', 'C. an unknown fee is not_found');
select throws_ok(format($q$select api.admin_waive_cancellation_fee(%L, 'goodwill', null)$q$, (select id from fee)), 'P0001', 'invalid_input', 'C. a missing key is refused');

-- the waiver
select is(api.admin_waive_cancellation_fee((select id from fee), 'goodwill after a call', 'k4') ->> 'status', 'waived', 'D. the fee is waived');
select is(api.admin_waive_cancellation_fee((select id from fee), 'goodwill after a call', 'k4') ->> 'status', 'waived', 'D. the same key replays the answer');
select throws_ok(format($q$select api.admin_waive_cancellation_fee(%L, 'again', 'k5')$q$, (select id from fee)), 'P0001', 'invalid_state', 'D. a second waiver with a new key is invalid_state');
select is((api.admin_cancellation_fees('waived', 5) -> 'items' -> 0 ->> 'waive_reason'), 'goodwill after a call', 'D. the list shows the reason');
reset role;
select is((select status from oms.cancellation_fee where id = (select id from fee)), 'waived', 'E. the row is waived');
select is((select waived_by from oms.cancellation_fee where id = (select id from fee)), 'c4a00000-0000-7000-8000-0000000000e3'::uuid, 'E. by the staff member');
select is((select count(*)::int from audit.audit_log where action = 'cancellation_fee.waive' and target_id = (select id::text from fee)), 1, 'E. one audit row');
select is((select count(*)::int from platform.outbox_event where event_type = 'cancellation_fee.waived' and aggregate_id = (select (r ->> 'order_id') from res where tag = 'p13')), 1, 'E. one outbox event');

-- the customer owes nothing, and the next COD order carries nothing
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4a00000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.my_cancel_fee_debt() ->> 'owed_paise')::bigint, 0::bigint, 'F. the customer owes nothing now');
reset role;
select pg_temp.place(1, '15', 'cod');
select is((select cod_amount_paise from oms.shipment where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p15')), 51000::bigint, 'F. the next COD order asks only 51000');
select is((select status from oms.cancellation_fee where id = (select id from fee)), 'waived', 'F. still waived');

-- an applied fee cannot be waived: cancel again to make a new owed fee, carry it, then try
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4a00000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p15'), 'free');
reset role;
select pg_temp.place(1, '16', 'cod');
create temp table sh2 as select s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p16');
grant select on sh2 to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4a00000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment(id) from sh2;
select set_config('request.jwt.claims', '{"sub":"c4a00000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order_after_accept((select (r ->> 'order_id')::uuid from res where tag = 'p16'), 'again', 1000);
reset role;
select pg_temp.place(1, '17', 'cod');
create temp table fee2 as select id from oms.cancellation_fee where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p16');
grant select on fee2 to authenticated;
select is((select status from oms.cancellation_fee where id = (select id from fee2)), 'applied', 'G. the new fee is carried by order 17');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4a00000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($q$select api.admin_waive_cancellation_fee(%L, 'goodwill', 'k6')$q$, (select id from fee2)), 'P0001', 'invalid_state', 'G. an applied fee cannot be waived');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok(format($q$select api.admin_waive_cancellation_fee(%L, 'goodwill', 'k7')$q$, (select id from fee2)), 'P0001', 'not_authenticated', 'H. signed out is refused');
reset role;

select * from finish();
rollback;
