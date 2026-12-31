-- pgTAP: privacy export and erasure of repeat-cancellation fees (migration 0301, C-301). Ids are hex uuids prefixed 4b. Rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('54b00000-0000-7000-8000-000000000001', '0a4b0000-0000-7000-8000-0000000000a1', 'Shop Cd', 'Shop Cd Pvt Ltd', 'cd-s1', 'A', '08AAAAA0401A1Z5', '08', 'approved', 'enabled', now(), '0a4b0000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values ('64b00000-0000-7000-8000-000000000001', '54b00000-0000-7000-8000-000000000001', 'W1', '{}', '324001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('54b00000-0000-7000-8000-000000000001', '{SELF}');
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active, fee_paise) values ('b4b00000-0000-7000-8000-000000000001', '54b00000-0000-7000-8000-000000000001', 'Z1', '{324001}', true, 1000);
insert into catalog.category (id, slug, name, path) values ('74b00000-0000-7000-8000-000000000001', 'cd-cat', 'Cod Debt Category', 'cd-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values ('d4b00000-0000-7000-8000-000000000001', '54b00000-0000-7000-8000-000000000001', '74b00000-0000-7000-8000-000000000001', 'Clay jug', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('a4b00000-0000-7000-8000-000000000001', 'd4b00000-0000-7000-8000-000000000001', 'CD', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values ('e4b00000-0000-7000-8000-000000000001', 'd4b00000-0000-7000-8000-000000000001', '54b00000-0000-7000-8000-000000000001', 'cd-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values ('a4b00000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a4b0000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a4b00000-0000-7000-8000-000000000001', '64b00000-0000-7000-8000-000000000001', '54b00000-0000-7000-8000-000000000001', 100, '0a4b0000-0000-7000-8000-0000000000a2');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad4b00' || n || '1-0000-7000-8000-000000000001')::uuid, ('c4b00000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91994b00000' || n, n || ' Road', 'Kota', '08', '324001' from generate_series(1, 2) n;
insert into identity.role (id, code, scope) values ('ae4b0000-0000-7000-8000-000000000001', 'pgt_cd_seller_staff', 'seller');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f4b0000-0000-7000-8000-000000000001', 'c4b00000-0000-7000-8000-0000000000e1', 'seller', '54b00000-0000-7000-8000-000000000001', 'ae4b0000-0000-7000-8000-000000000001', 'active', '0a4b0000-0000-7000-8000-0000000000a2');

create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- customer 1: two free cancels, then a third COD order the shop accepts; customer 2: one accepted order only (no earlier cancel)
create function pg_temp.place(p_n int, p_tag text, p_method text) returns void language plpgsql as $f$
declare v_cart uuid;
begin
  select id into v_cart from cart.cart where user_id = ('c4b00000-0000-7000-8000-00000000000' || p_n)::uuid and status = 'active';
  if v_cart is null then
    v_cart := gen_random_uuid();
    insert into cart.cart (id, user_id, pincode) values (v_cart, ('c4b00000-0000-7000-8000-00000000000' || p_n)::uuid, '324001');
  end if;
  delete from cart.cart_item where cart_id = v_cart;
  insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
  values (gen_random_uuid(), v_cart, 'a4b00000-0000-7000-8000-000000000001', '54b00000-0000-7000-8000-000000000001', 1, '{}', 50000);
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', format('{"sub":"c4b00000-0000-7000-8000-00000000000%s","role":"authenticated"}', p_n), true);
  insert into res select 'p' || p_tag, api.place_order('k-cd-' || p_tag, p_method, format('ad4b00%s1-0000-7000-8000-000000000001', p_n)::uuid);
  if p_method = 'cod' then
    insert into res select 'c' || p_tag, api.confirm_cod_order((select (x.r ->> 'order_id')::uuid from res x where x.tag = 'p' || p_tag));
  end if;
  execute 'reset role';
end $f$;
grant execute on function pg_temp.place(int, text, text) to public;

-- c1: two free cancels, then order 13 accepted and cancelled with a fee, carried by order 15; c2 has a placed order and a waived fee row of their own
select pg_temp.place(1, '11', 'cod');
select pg_temp.place(1, '12', 'cod');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4b00000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p11'), 'free');
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p12'), 'free');
reset role;
select pg_temp.place(1, '13', 'cod');
select pg_temp.place(2, '21', 'cod');
create temp table sh as select s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p13');
grant select on sh to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4b00000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select api.seller_accept_shipment(id) from sh;
select set_config('request.jwt.claims', '{"sub":"c4b00000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.cancel_my_order_after_accept((select (r ->> 'order_id')::uuid from res where tag = 'p13'), 'changed my mind', 1000);
reset role;
select pg_temp.place(1, '15', 'cod');
-- c2's own waived fee (a fixture row: staff text that names the person)
insert into oms.cancellation_fee (order_id, shipment_id, customer_id, amount_paise, status, waived_by, waived_at, waive_reason)
select s.order_id, s.id, 'c4b00000-0000-7000-8000-000000000002', 700, 'waived', 'c4b00000-0000-7000-8000-0000000000e3', now(), 'goodwill, they rang us on 9999'
  from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p21');
-- c1's fee is carried (applied); give it a waiver text of its own on a second, waived row is not possible (one per shipment), so test the text on c2 and the keys on c1
insert into compliance.data_export_request (id, user_id, status) values
  ('e4b000a1-0000-7000-8000-000000000001', 'c4b00000-0000-7000-8000-000000000001', 'building'),
  ('e4b000a1-0000-7000-8000-000000000002', 'c4b00000-0000-7000-8000-000000000002', 'building');

-- export
select is(jsonb_array_length(compliance.build_export('e4b000a1-0000-7000-8000-000000000001') -> 'cancellation_fees'), 1, 'A. c1 sees one fee in the export');
select is(compliance.build_export('e4b000a1-0000-7000-8000-000000000002') -> 'cancellation_fees' -> 0 ->> 'status', 'waived', 'A. c2 sees their waived fee');
select is((select array_agg(k order by k) from jsonb_object_keys((select oms.cancellation_fee_export_json('c4b00000-0000-7000-8000-000000000001') -> 0)) k),
          array['added_to_order_at', 'added_to_order_no', 'amount_paise', 'charged_at', 'order_no', 'status', 'waived_at'], 'B. a fee carries exactly these keys');
select is(oms.cancellation_fee_export_json('c4b00000-0000-7000-8000-000000000001') -> 0 ->> 'added_to_order_no', (select r ->> 'order_no' from res where tag = 'p15'), 'B. it names the order that carries it');
select is(oms.cancellation_fee_export_json('c4b00000-0000-7000-8000-000000000001') -> 0 ->> 'status', 'applied', 'B. applied');
select is(position('goodwill' in (compliance.build_export('e4b000a1-0000-7000-8000-000000000002') -> 'cancellation_fees')::text), 0, 'C. the staff waiver text is not in the export');
select is(position('c4b00000-0000-7000-8000-0000000000e3' in (compliance.build_export('e4b000a1-0000-7000-8000-000000000002') -> 'cancellation_fees')::text), 0, 'C. neither is the staff member id');
select is(oms.cancellation_fee_export_json('c4b00000-0000-7000-8000-000000000003'), '[]'::jsonb, 'D. a person with no fee gets an empty list');
select is(has_function_privilege('authenticated', 'oms.cancellation_fee_export_json(uuid)', 'execute'), false, 'E. no client can call the export helper');
select is(has_function_privilege('authenticated', 'oms.strip_cancellation_fee_personal_data(uuid)', 'execute'), false, 'E. nor the strip helper');

-- erasure of c2: the text goes, amount, status and times stay; c1 untouched
select oms.strip_cancellation_fee_personal_data('c4b00000-0000-7000-8000-000000000003');
select is((select waive_reason from oms.cancellation_fee where customer_id = 'c4b00000-0000-7000-8000-000000000002'), 'goodwill, they rang us on 9999', 'F. a stranger strip leaves c2 alone');
insert into auth.users (id, email) values ('c4b00000-0000-7000-8000-000000000002', 'pgt-cfp-2@korza.internal');
-- an open order blocks erasure: c2 cancels theirs first (free, before the shop accepts)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c4b00000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select api.cancel_my_order((select (r ->> 'order_id')::uuid from res where tag = 'p21'), 'free');
reset role;
insert into compliance.erasure_request (id, user_id, due_at) values ('e4b000b1-0000-7000-8000-000000000002', 'c4b00000-0000-7000-8000-000000000002', now() - interval '1 minute');
select is(compliance.erase_user('e4b000b1-0000-7000-8000-000000000002'), true, 'G. c2 is erased end to end');
select is((select waive_reason from oms.cancellation_fee where customer_id = 'c4b00000-0000-7000-8000-000000000002'), null, 'G. the waiver text is gone');
select is((select amount_paise from oms.cancellation_fee where customer_id = 'c4b00000-0000-7000-8000-000000000002'), 700::bigint, 'G. the amount stays');
select is((select status from oms.cancellation_fee where customer_id = 'c4b00000-0000-7000-8000-000000000002'), 'waived', 'G. the status stays');
select is((select count(*)::int from oms.cancellation_fee where customer_id = 'c4b00000-0000-7000-8000-000000000001' and status = 'applied'), 1, 'G. c1''s fee is untouched');

select * from finish();
rollback;
