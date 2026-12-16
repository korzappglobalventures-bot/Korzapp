-- pgTAP: api.admin_order_detail (migration 0103). A self-contained fixture (own ids, prefix 0103), not shared with 006:
-- orders are created through the real api.place_order (COD, GST placeholder) as authenticated callers, then read back
-- as real callers. Results are stored in a temp table (tag -> jsonb) so assertions run as the migrating role. Fixtures
-- are rolled back. Unlike 006's list RPCs, this RPC is EXPECTED to carry customer PII (DBSCHEMA C-107): the assertions
-- below check that the PII IS present and correct, the mirror image of 006's "no PII leaks" checks.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_function('api'::name, 'admin_order_detail'::name, array['uuid'], 'api.admin_order_detail exists');
select is(pg_get_userbyid(p.proowner)::text, 'postgres', 'api.admin_order_detail is owned by the migrating role')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'admin_order_detail';
select ok(p.prosecdef and p.provolatile = 's' and coalesce(p.proconfig @> array['search_path=""'], false),
          'api.admin_order_detail is STABLE SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'admin_order_detail';
select is(has_function_privilege(r.rname, 'api.admin_order_detail(uuid)', 'EXECUTE'), r.expected, r.rname || ' EXECUTE on api.admin_order_detail')
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0 and p.proname = 'admin_order_detail'),
          0, 'api.admin_order_detail is not executable by PUBLIC');

-- ============================================================================
-- B. Fixtures (as the migrating role)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- seller S1 (segment A, SELF, COD enabled)
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('51030000-0000-7000-8000-000000000001', '0a030000-0000-7000-8000-0000000000a1', 'Order Detail Shop', 'Order Detail Shop Pvt Ltd', 'aod-s1', 'A', '08AAAAA0301A1Z5', '08', 'approved', 'enabled', now(), '0a030000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('61030000-0000-7000-8000-000000000001', '51030000-0000-7000-8000-000000000001', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('51030000-0000-7000-8000-000000000001', '{SELF}');

insert into catalog.category (id, slug, name, path) values ('71030000-0000-7000-8000-000000000001', 'aod-cat', 'Admin Order Detail Test Category', 'aod-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d1030000-0000-7000-8000-000000000001', '51030000-0000-7000-8000-000000000001', '71030000-0000-7000-8000-000000000001', 'Teak stool', '9403', 'published');
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, mrp_paise) values
  ('a1030000-0000-7000-8000-000000000001', 'd1030000-0000-7000-8000-000000000001', 'TS', '{"finish":"natural"}', 'ready', 90000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e1030000-0000-7000-8000-000000000001', 'd1030000-0000-7000-8000-000000000001', '51030000-0000-7000-8000-000000000001', 'aod-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a1030000-0000-7000-8000-000000000001', 80000, 90000, tstzrange(now() - interval '1 day', null, '[)'), '0a030000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a1030000-0000-7000-8000-000000000001', '61030000-0000-7000-8000-000000000001', '51030000-0000-7000-8000-000000000001', 50, '0a030000-0000-7000-8000-0000000000a2');

-- customer: a distinctive profile and address so the PII-presence checks below are unambiguous
insert into auth.users (id, email) values ('c1030000-0000-7000-8000-000000000001', 'pgt-aod-01@korza.internal');
insert into identity.user_profile (user_id, display_name, phone_e164) values
  ('c1030000-0000-7000-8000-000000000001', 'Omar Order Customer', '+919903000001');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad030000-0000-7000-8000-000000000001', 'c1030000-0000-7000-8000-000000000001', 'Omar Order Customer', '+919903000001', '103 Aadi Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values ('ca030000-0000-7000-8000-000000000001', 'c1030000-0000-7000-8000-000000000001', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('cb030000-0000-7000-8000-000000000001', 'ca030000-0000-7000-8000-000000000001', 'a1030000-0000-7000-8000-000000000001', '51030000-0000-7000-8000-000000000001', 1, '{}', 80000);

-- identity fixtures: platform admin WITH orders.view (e3), a platform role WITHOUT it (e4), seller staff of S1 (e1), no membership (e5)
insert into identity.role (id, code, scope) values
  ('ae030000-0000-7000-8000-000000000001', 'pgt_aod_seller_staff', 'seller'),
  ('ae030000-0000-7000-8000-000000000002', 'pgt_aod_viewer',       'platform'),
  ('ae030000-0000-7000-8000-000000000003', 'pgt_aod_nothing',      'platform');
insert into identity.permission (role_id, code) values
  ('ae030000-0000-7000-8000-000000000002', 'orders.view');
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  ('5f030000-0000-7000-8000-000000000001', 'c1030000-0000-7000-8000-0000000000e1', 'seller', '51030000-0000-7000-8000-000000000001', 'ae030000-0000-7000-8000-000000000001', 'active', '0a030000-0000-7000-8000-0000000000a2');
insert into identity.user_role (user_id, role_id, granted_by) values
  ('c1030000-0000-7000-8000-0000000000e3', 'ae030000-0000-7000-8000-000000000002', '0a030000-0000-7000-8000-0000000000a2'),
  ('c1030000-0000-7000-8000-0000000000e4', 'ae030000-0000-7000-8000-000000000003', '0a030000-0000-7000-8000-0000000000a2');

-- ============================================================================
-- C. Place one order through api.place_order as the real customer
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1030000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
insert into res select 'o1', api.place_order('aod-k-o1', 'cod', 'ad030000-0000-7000-8000-000000000001');
reset role;
update oms."order" set status = 'confirmed' where id = (select (r ->> 'order_id')::uuid from res where tag = 'o1');
update oms.shipment set status = 'confirmed' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'o1');

create temp table ord (tag text primary key, id uuid);
insert into ord select 'o1', (r ->> 'order_id')::uuid from res where tag = 'o1';
grant all on ord to authenticated;

-- ============================================================================
-- D. Authentication, input and permission
-- ============================================================================
set local role anon;
select throws_ok($$select api.admin_order_detail('00000000-0000-7000-8000-000000000001')$$, '42501', null, 'D. anon cannot call admin_order_detail');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_order_detail('00000000-0000-7000-8000-000000000001')$$, 'P0001', 'not_authenticated', 'D. without a subject: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"c1030000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_order_detail(null)$$, 'P0001', 'invalid_input', 'D. null order id is invalid_input');
select throws_ok($$select api.admin_order_detail('99030000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'D. an unknown order id: not_found even with the permission');
select set_config('request.jwt.claims', '{"sub":"c1030000-0000-7000-8000-0000000000e4","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_order_detail(%L)$$, (select id from ord where tag = 'o1')), 'P0001', 'forbidden', 'D. platform staff without orders.view: forbidden');
select set_config('request.jwt.claims', '{"sub":"c1030000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_order_detail(%L)$$, (select id from ord where tag = 'o1')), 'P0001', 'forbidden', 'D. seller staff (not platform staff): forbidden');
select set_config('request.jwt.claims', '{"sub":"c1030000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_order_detail(%L)$$, (select id from ord where tag = 'o1')), 'P0001', 'forbidden', 'D. the order''s own customer, without orders.view: forbidden');
select set_config('request.jwt.claims', '{"sub":"c1030000-0000-7000-8000-0000000000e5","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_order_detail(%L)$$, (select id from ord where tag = 'o1')), 'P0001', 'forbidden', 'D. a user with no roles: forbidden');
reset role;

-- ============================================================================
-- E. api.admin_order_detail, as platform staff with orders.view
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1030000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
insert into res select 'ad1', api.admin_order_detail((select id from ord where tag = 'o1'));
reset role;

select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'ad1')) k),
          array['customer', 'invoices', 'items', 'order_id', 'order_no', 'payment_method', 'placed_at', 'ship_to', 'shipments', 'status', 'tax_mode', 'totals'],
          'E. admin_order_detail top-level keys are exactly the contract keys');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'totals' from res where tag = 'ad1')) k),
          array['cod_fee_paise', 'coupon_code', 'delivery_fee_paise', 'discount_paise', 'grand_total_paise', 'items_paise', 'round_off_paise'],
          'E. totals keys are exactly the contract keys (the coupon discount since 0162, no gst)');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'customer' from res where tag = 'ad1')) k),
          array['name', 'phone_e164'], 'E. customer keys are exactly name and phone_e164');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'items' -> 0 from res where tag = 'ad1')) k),
          array['discount_paise', 'discount_platform_paise', 'discount_seller_paise', 'line_total_paise', 'qty', 'seller_id', 'seller_name', 'title', 'unit_price_paise', 'variant'],
          'E. item keys are exactly the contract keys');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'shipments' -> 0 from res where tag = 'ad1')) k),
          array['cod_amount_paise', 'created_at', 'delivered_at', 'delivery_fee_paise', 'delivery_mode', 'payment_method', 'promise_at', 'seller_id', 'seller_name', 'shipment_id', 'slot', 'status'],
          'E. shipment keys are exactly the contract keys');
select is((select concat_ws('|', r ->> 'order_id', r ->> 'order_no', r ->> 'status', r ->> 'payment_method', r ->> 'tax_mode') from res where tag = 'ad1'),
          (select id::text from ord where tag = 'o1') || '|' || (select r ->> 'order_no' from res where tag = 'o1') || '|confirmed|cod|placeholder_no_gst',
          'E. header values and the GST placeholder tax_mode');
select is((select concat_ws('|', r -> 'totals' ->> 'items_paise', r -> 'totals' ->> 'grand_total_paise') from res where tag = 'ad1'),
          '80000|80000', 'E. totals: one unit at 80000, no fees');
select is((select r -> 'customer' ->> 'name' || '|' || (r -> 'customer' ->> 'phone_e164') from res where tag = 'ad1'),
          'Omar Order Customer|+919903000001', 'E. the customer''s real name and phone ARE in the output (C-107, deliberate)');
select is((select r -> 'ship_to' ->> 'name' || '|' || (r -> 'ship_to' ->> 'line1') from res where tag = 'ad1'),
          'Omar Order Customer|103 Aadi Road', 'E. ship_to carries the real shipping address (C-107, deliberate)');
select is((select jsonb_array_length(r -> 'items') from res where tag = 'ad1'), 1, 'E. one order line');
select is((select r -> 'items' -> 0 ->> 'title' || '|' || (r -> 'items' -> 0 ->> 'qty') || '|' || (r -> 'items' -> 0 ->> 'seller_name')
             from res where tag = 'ad1'), 'Teak stool|1|Order Detail Shop', 'E. item: title, qty, seller name');
select is((select jsonb_array_length(r -> 'shipments') from res where tag = 'ad1'), 1, 'E. one shipment');
select is((select r -> 'shipments' -> 0 ->> 'seller_name' || '|' || (r -> 'shipments' -> 0 ->> 'status') || '|' || (r -> 'shipments' -> 0 ->> 'delivery_mode')
             from res where tag = 'ad1'), 'Order Detail Shop|confirmed|SELF', 'E. shipment: seller name, status, delivery mode');
select is((select r -> 'invoices' from res where tag = 'ad1'), '[]'::jsonb, 'E. invoices is [] while none are issued');

-- 0113: the chosen delivery slot shows to staff. No choice: both keys are null. With a choice: the stored day, label and range.
select is((select r -> 'shipments' -> 0 -> 'slot' from res where tag = 'ad1'), 'null'::jsonb, 'E. no slot chosen: slot is null');
update oms.shipment set slot = tstzrange('2027-01-05 09:00+05:30', '2027-01-05 12:00+05:30'),
                        slot_label = 'Morning' where order_id = (select id from ord where tag = 'o1');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1030000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
insert into res select 'ad2', api.admin_order_detail((select id from ord where tag = 'o1'));
reset role;
select is((select r -> 'shipments' -> 0 -> 'slot' ->> 'day' from res where tag = 'ad2'), '2027-01-05', 'E. a chosen slot shows its day');
select is((select r -> 'shipments' -> 0 -> 'slot' ->> 'label' || '|' || (r -> 'shipments' -> 0 -> 'slot' ->> 'from') || '-' || (r -> 'shipments' -> 0 -> 'slot' ->> 'to') from res where tag = 'ad2'), 'Morning|09:00-12:00', 'E. and its label and IST times');
select is((select (r - 'shipments') from res where tag = 'ad2'), (select (r - 'shipments') from res where tag = 'ad1'), 'E. every other key of the detail is unchanged by the slot');

select * from finish();
rollback;
