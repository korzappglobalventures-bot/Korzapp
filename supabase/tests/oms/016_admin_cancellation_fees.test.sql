-- pgTAP: the admin list and summary of repeat-cancellation fees (migration 0299, C-299). Ids are hex uuids prefixed 49. Rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('54900000-0000-7000-8000-000000000001', '0a490000-0000-7000-8000-0000000000a1', 'Shop Cd', 'Shop Cd Pvt Ltd', 'cd-s1', 'A', '08AAAAA4901A1Z5', '08', 'approved', 'enabled', now(), '0a490000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values ('64900000-0000-7000-8000-000000000001', '54900000-0000-7000-8000-000000000001', 'W1', '{}', '324001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('54900000-0000-7000-8000-000000000001', '{SELF}');
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active, fee_paise) values ('b4900000-0000-7000-8000-000000000001', '54900000-0000-7000-8000-000000000001', 'Z1', '{324001}', true, 1000);
insert into catalog.category (id, slug, name, path) values ('74900000-0000-7000-8000-000000000001', 'cd-cat', 'Cod Debt Category', 'cd-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values ('d4900000-0000-7000-8000-000000000001', '54900000-0000-7000-8000-000000000001', '74900000-0000-7000-8000-000000000001', 'Clay jug', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('a4900000-0000-7000-8000-000000000001', 'd4900000-0000-7000-8000-000000000001', 'CD', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values ('e4900000-0000-7000-8000-000000000001', 'd4900000-0000-7000-8000-000000000001', '54900000-0000-7000-8000-000000000001', 'cd-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values ('a4900000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a490000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4900000-0000-7000-8000-000000000001', '64900000-0000-7000-8000-000000000001', '54900000-0000-7000-8000-000000000001', 100, '0a490000-0000-7000-8000-0000000000a2');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad4900' || n || '1-0000-7000-8000-000000000001')::uuid, ('c4900000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91994900000' || n, n || ' Road', 'Kota', '08', '324001' from generate_series(1, 2) n;
insert into identity.role (id, code, scope) values ('ae490000-0000-7000-8000-000000000001', 'pgt_cd_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f490000-0000-7000-8000-000000000001', 'c4900000-0000-7000-8000-0000000000e1', 'seller', '54900000-0000-7000-8000-000000000001', 'ae490000-0000-7000-8000-000000000001', 'active', '0a490000-0000-7000-8000-0000000000a2');

create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- customer 1: two free cancels, then a third COD order the shop accepts; customer 2: one accepted order only (no earlier cancel)
create function pg_temp.place(p_n int, p_tag text, p_method text) returns void language plpgsql as $f$
declare v_cart uuid;
begin
  select id into v_cart from cart.cart where user_id = ('c4900000-0000-7000-8000-00000000000' || p_n)::uuid and status = 'active';
  if v_cart is null then
    v_cart := gen_random_uuid();
    insert into cart.cart (id, user_id, pincode) values (v_cart, ('c4900000-0000-7000-8000-00000000000' || p_n)::uuid, '324001');
  end if;
  delete from cart.cart_item where cart_id = v_cart;
  insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
  values (gen_random_uuid(), v_cart, 'a4900000-0000-7000-8000-000000000001', '54900000-0000-7000-8000-000000000001', 1, '{}', 50000);
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', format('{"sub":"c4900000-0000-7000-8000-00000000000%s","role":"authenticated"}', p_n), true);
  insert into res select 'p' || p_tag, api.place_order('k-cd-' || p_tag, p_method, format('ad4900%s1-0000-7000-8000-000000000001', p_n)::uuid);
  if p_method = 'cod' then
    insert into res select 'c' || p_tag, api.confirm_cod_order((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || p_tag));
  end if;
  execute 'reset role';
end $f$;
grant execute on function pg_temp.place(int, text, text) to public;

-- admin with orders.view (e3); a platform role without it (e4)
insert into identity.role (id, code, scope) values
  ('ae490000-0000-7000-8000-000000000002', 'pgt_acf_viewer', 'platform'),
  ('ae490000-0000-7000-8000-000000000003', 'pgt_acf_nothing', 'platform');
insert into identity.permission (role_id, code) values ('ae490000-0000-7000-8000-000000000002', 'orders.view');
insert into identity.user_role (user_id, role_id, granted_by) values
  ('c4900000-0000-7000-8000-0000000000e3', 'ae490000-0000-7000-8000-000000000002', '0a490000-0000-7000-8000-0000000000a2'),
  ('c4900000-0000-7000-8000-0000000000e4', 'ae490000-0000-7000-8000-000000000003', '0a490000-0000-7000-8000-0000000000a2');

-- the database may already hold fee rows: remember the summary before this test adds its own
create temp table base (j jsonb);
grant all on base to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4900000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
insert into base select api.admin_cancellation_fees() -> 'summary';
reset role;

-- c1: two free cancels, order 13 accepted and cancelled with a fee (owed), c2 untouched
select pg_temp.place(1, '11', 'cod');
select pg_temp.place(1, '12', 'cod');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4900000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p11'), 'free');
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p12'), 'free');
reset role;
select pg_temp.place(1, '13', 'cod');
create temp table sh as select s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13');
grant select on sh to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4900000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment(id) from sh;
select set_config('request.jwt.claims', '{"sub":"c4900000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order_after_accept((select (r ->> 'order_id')::uuid from res where tag = 'p13'), 'changed my mind', 1000);
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4900000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
select is((api.admin_cancellation_fees() -> 'summary' -> 'owed' ->> 'count')::int - (select (j -> 'owed' ->> 'count')::int from base), 1, 'A. one more owed row');
select is((api.admin_cancellation_fees() -> 'summary' -> 'owed' ->> 'paise')::bigint - (select (j -> 'owed' ->> 'paise')::bigint from base), 1000::bigint, 'A. owed money up by 1000');
select ok((api.admin_cancellation_fees() -> 'summary' ->> 'oldest_owed_at') is not null, 'A. the oldest owed time is there');
select is(api.admin_cancellation_fees('owed', 1) -> 'items' -> 0 ->> 'order_no', (select r ->> 'order_no' from res where tag = 'p13'), 'B. the newest owed row is the cancelled order');
select is((api.admin_cancellation_fees('owed', 1) -> 'items' -> 0 ->> 'amount_paise')::bigint, 1000::bigint, 'B. amount 1000');
select is(api.admin_cancellation_fees('owed', 1) -> 'items' -> 0 ->> 'seller_name', 'Shop Cd', 'B. it names the shop');
select is(api.admin_cancellation_fees('owed', 1) -> 'items' -> 0 ->> 'carried_by_order_no', null, 'B. nothing carries it yet');
select is((api.admin_cancellation_fees('owed', 1) -> 'items' -> 0) ? 'customer_id', false, 'B. no customer id in the row');
select is(jsonb_array_length(api.admin_cancellation_fees('collected', 5) -> 'items') >= 0, true, 'C. the collected filter works');
select throws_ok($q$select api.admin_cancellation_fees('bogus')$q$, 'P0001', 'invalid_input', 'D. an unknown status is refused');
select throws_ok($q$select api.admin_cancellation_fees(null, 5, '{"created_at":"x"}'::jsonb)$q$, 'P0001', 'invalid_input', 'D. a broken cursor is refused');
reset role;

-- the next COD order carries it
select pg_temp.place(1, '15', 'cod');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4900000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_cancellation_fees('applied', 1) -> 'items' -> 0 ->> 'carried_by_order_no', (select r ->> 'order_no' from res where tag = 'p15'), 'E. the carrying order is named');
select is((api.admin_cancellation_fees() -> 'summary' -> 'applied' ->> 'paise')::bigint - (select (j -> 'applied' ->> 'paise')::bigint from base), 1000::bigint, 'E. applied money up by 1000');
select is((api.admin_cancellation_fees() -> 'summary' -> 'owed' ->> 'paise')::bigint - (select (j -> 'owed' ->> 'paise')::bigint from base), 0::bigint, 'E. owed back to the start');
-- paging: a page of one, then the cursor
select is(api.admin_cancellation_fees(null, 1) ->> 'has_more', 'true', 'F. more than one row in all');
select ok(api.admin_cancellation_fees(null, 1, jsonb_build_object('created_at', (api.admin_cancellation_fees(null, 1) -> 'items' -> 0 ->> 'created_at'), 'id', (api.admin_cancellation_fees(null, 1) -> 'items' -> 0 ->> 'id'))) is not null, 'F. the cursor from a page works');

select set_config('request.jwt.claims', '{"sub":"c4900000-0000-7000-8000-0000000000e4","role":"authenticated","aal":"aal2"}', true);
select throws_ok($q$select api.admin_cancellation_fees()$q$, 'P0001', 'forbidden', 'G. staff without orders.view: forbidden');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($q$select api.admin_cancellation_fees()$q$, 'P0001', 'not_authenticated', 'G. signed out is refused');
reset role;

select * from finish();
rollback;
