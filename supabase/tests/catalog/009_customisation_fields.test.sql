-- pgTAP: product customisation fields (migration 0083, DBSCHEMA C-92): seller definition RPCs and their validation, the customer's
-- values checked in the cart, the delta in the price, the frozen snapshot on the order item, COD refused, privileges.
-- Users (hex uuids, rolled back): 0a..01 owner of S1 (approved), 0a..02 owner of S2, c1..01 / c1..03 customers.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the migrating role) ----------
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('5e790000-0000-7000-8000-000000000001', '0a790000-0000-7000-8000-000000000001', 'Custom One', 'Custom One Pvt Ltd', 'pgt-cust-one', 'A', '08AAAAA0079A1Z5', '08', 'approved', 'enabled', now(), '0a790000-0000-7000-8000-0000000000ff'),
  ('5e790000-0000-7000-8000-000000000002', '0a790000-0000-7000-8000-000000000002', 'Custom Two', 'Custom Two Pvt Ltd', 'pgt-cust-two', 'A', '08AAAAA0078A1Z5', '08', 'approved', 'enabled', now(), '0a790000-0000-7000-8000-0000000000ff');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('f5790000-0000-7000-8000-0000000000f1', '5e790000-0000-7000-8000-000000000001', 'Main', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('5e790000-0000-7000-8000-000000000001', '{SELF}');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a790000-0000-7000-8000-000000000001', '5e790000-0000-7000-8000-000000000001'),
               ('0a790000-0000-7000-8000-000000000002', '5e790000-0000-7000-8000-000000000002')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into catalog.category (id, slug, name, path) values ('ca790000-0000-7000-8000-000000000001', 'pgt-cust-cat', 'Cust Category', 'pgt-cust-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d0790000-0000-7000-8000-000000000001', '5e790000-0000-7000-8000-000000000001', 'ca790000-0000-7000-8000-000000000001', 'Name mug', '6912', 'draft'),
  ('d0790000-0000-7000-8000-000000000002', '5e790000-0000-7000-8000-000000000001', 'ca790000-0000-7000-8000-000000000001', 'Plain vase', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a1790000-0000-7000-8000-000000000001', 'd0790000-0000-7000-8000-000000000001', 'MUG', 'ready', 60000),
  ('a1790000-0000-7000-8000-000000000002', 'd0790000-0000-7000-8000-000000000002', 'VASE', 'ready', 30000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e0790000-0000-7000-8000-000000000001', 'd0790000-0000-7000-8000-000000000001', '5e790000-0000-7000-8000-000000000001', 'pgt-cust-l1', 'live'),
  ('e0790000-0000-7000-8000-000000000002', 'd0790000-0000-7000-8000-000000000002', '5e790000-0000-7000-8000-000000000001', 'pgt-cust-l2', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a1790000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a790000-0000-7000-8000-0000000000ff'),
  ('a1790000-0000-7000-8000-000000000002', 30000, 30000, tstzrange(now() - interval '1 day', null, '[)'), '0a790000-0000-7000-8000-0000000000ff');
select inventory.receive_stock('a1790000-0000-7000-8000-000000000001', 'f5790000-0000-7000-8000-0000000000f1', '5e790000-0000-7000-8000-000000000001', 100, '0a790000-0000-7000-8000-0000000000ff');
select inventory.receive_stock('a1790000-0000-7000-8000-000000000002', 'f5790000-0000-7000-8000-0000000000f1', '5e790000-0000-7000-8000-000000000001', 100, '0a790000-0000-7000-8000-0000000000ff');
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad790000-0000-7000-8000-000000000001', 'c1790000-0000-7000-8000-000000000001', 'C1 Home', '+919999900001', '1 Main Road', 'Jaipur', '08', '302001'),
  ('ad790000-0000-7000-8000-000000000003', 'c1790000-0000-7000-8000-000000000003', 'C3 Home', '+919999900003', '3 Main Road', 'Jaipur', '08', '302001');

-- ---------- structure and privileges ----------
select has_function('api', 'seller_save_customisation_field', array['uuid','jsonb','text']::name[], 'seller_save_customisation_field exists');
select has_function('api', 'seller_delete_customisation_field', array['uuid','text','text']::name[], 'seller_delete_customisation_field exists');
select is(has_function_privilege(r, 'api.seller_save_customisation_field(uuid,jsonb,text)', 'EXECUTE'), e, r || ' EXECUTE save field = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select is(has_function_privilege(r, 'api.add_item(uuid,int,jsonb)', 'EXECUTE'), e, r || ' EXECUTE add_item = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select is(has_function_privilege(r, 'api.guest_add_item(text,uuid,int,jsonb)', 'EXECUTE'), e, r || ' EXECUTE guest_add_item = ' || e)
  from (values ('anon', true), ('service_role', false), ('authenticated', true)) as v(r, e);
select is(has_function_privilege('authenticated', 'catalog.validate_customisation(uuid,jsonb)', 'EXECUTE'), false, 'the validator is not callable by clients');
select is(has_function_privilege('authenticated', 'catalog.customisation_check(uuid,jsonb)', 'EXECUTE'), false, 'the checker is not callable by clients');

set local role authenticated;

-- ============================================================================
-- A. seller defines fields
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(jsonb_array_length(api.seller_get_product('d0790000-0000-7000-8000-000000000001') -> 'customisation_fields'), 0, 'a new product has no fields');
select is(jsonb_array_length(api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001',
  '{"code":"engraving","label":"Name to engrave","type":"text","required":true,"max_len":10,"price_delta_paise":5000}', 'cf-1') -> 'customisation_fields'),
  1, 'text field created');
select is(jsonb_array_length(api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001',
  '{"code":"colour","label":"Colour","type":"choice","required":false,"options":[{"value":"red","label":"Red"},{"value":"gold","label":"Gold","price_delta_paise":10000}]}', 'cf-2') -> 'customisation_fields'),
  2, 'choice field created');
select is(api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001',
  '{"code":"engraving","label":"Name to engrave","type":"text","required":true,"max_len":10,"price_delta_paise":5000}', 'cf-1') ->> 'replayed', 'true', 'same key replays');
select is((select (e ->> 'max_len')::int from jsonb_array_elements(api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001',
  '{"code":"engraving","label":"Name to engrave","type":"text","required":true,"max_len":12,"price_delta_paise":5000}', 'cf-3') -> 'customisation_fields') e
  where e ->> 'code' = 'engraving'), 12, 'editing a field by code updates it');
select is((select jsonb_array_length(api.seller_get_product('d0790000-0000-7000-8000-000000000001') -> 'customisation_fields')), 2, 'edit did not add a row');

-- validation
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"photo","label":"Photo","type":"image"}', 'cf-v1')$$, 'P0001', 'customisation_type_unsupported', 'image is refused');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"when","label":"Date","type":"date"}', 'cf-v2')$$, 'P0001', 'customisation_type_unsupported', 'date is refused');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"x","label":"X","type":"number"}', 'cf-v3')$$, 'P0001', 'invalid_input', 'unknown type');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"Bad Code","label":"X","type":"text","max_len":5}', 'cf-v4')$$, 'P0001', 'invalid_input', 'bad code');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"t1","label":"","type":"text","max_len":5}', 'cf-v5')$$, 'P0001', 'invalid_input', 'empty label');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"t1","label":"T","type":"text"}', 'cf-v6')$$, 'P0001', 'invalid_input', 'text needs max_len');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"t1","label":"T","type":"text","max_len":0}', 'cf-v7')$$, 'P0001', 'invalid_input', 'max_len 0');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"t1","label":"T","type":"text","max_len":201}', 'cf-v8')$$, 'P0001', 'invalid_input', 'max_len above the default limit 200');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"t1","label":"T","type":"text","max_len":5,"price_delta_paise":-1}', 'cf-v9')$$, 'P0001', 'invalid_input', 'negative delta');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"t1","label":"T","type":"text","max_len":5,"price_delta_paise":500001}', 'cf-v10')$$, 'P0001', 'invalid_input', 'delta above the default limit');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"t1","label":"T","type":"text","max_len":5,"options":[{"value":"a","label":"A"}]}', 'cf-v11')$$, 'P0001', 'invalid_input', 'text has no options');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"c1","label":"C","type":"choice","options":[]}', 'cf-v12')$$, 'P0001', 'invalid_input', 'choice needs options');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"c1","label":"C","type":"choice"}', 'cf-v13')$$, 'P0001', 'invalid_input', 'choice without options key');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"c1","label":"C","type":"choice","options":[{"value":"a","label":"A"},{"value":"a","label":"B"}]}', 'cf-v14')$$, 'P0001', 'invalid_input', 'duplicate option value');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"c1","label":"C","type":"choice","options":[{"value":"a","label":"A","price_delta_paise":-5}]}', 'cf-v15')$$, 'P0001', 'invalid_input', 'negative option delta');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"c1","label":"C","type":"choice","price_delta_paise":100,"options":[{"value":"a","label":"A"}]}', 'cf-v16')$$, 'P0001', 'invalid_input', 'choice: field-level delta not allowed');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"c1","label":"C","type":"choice","options":[{"value":"a","label":"A","extra":1}]}', 'cf-v17')$$, 'P0001', 'invalid_input', 'unknown option key');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"t1","label":"T","type":"text","max_len":5,"bogus":1}', 'cf-v18')$$, 'P0001', 'invalid_input', 'unknown key');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"colour","label":"Colour","type":"text","max_len":5}', 'cf-v19')$$, 'P0001', 'invalid_input', 'type cannot change on an existing field');
-- field count cap (default 5): 2 exist, add 3 more, the 6th is refused
select lives_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"f3","label":"F3","type":"text","max_len":5}', 'cf-c3')$$, 'third field');
select lives_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"f4","label":"F4","type":"text","max_len":5}', 'cf-c4')$$, 'fourth field');
select lives_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"f5","label":"F5","type":"text","max_len":5}', 'cf-c5')$$, 'fifth field');
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"f6","label":"F6","type":"text","max_len":5}', 'cf-c6')$$, 'P0001', 'too_many_fields', 'the sixth field is refused');
select lives_ok($$select api.seller_delete_customisation_field('d0790000-0000-7000-8000-000000000001', 'f5', 'cf-d5')$$, 'delete a field');
select lives_ok($$select api.seller_delete_customisation_field('d0790000-0000-7000-8000-000000000001', 'f4', 'cf-d4')$$, 'delete another');
select lives_ok($$select api.seller_delete_customisation_field('d0790000-0000-7000-8000-000000000001', 'f3', 'cf-d3')$$, 'delete a third');
select throws_ok($$select api.seller_delete_customisation_field('d0790000-0000-7000-8000-000000000001', 'f3', 'cf-d3b')$$, 'P0001', 'not_found', 'deleting a missing field is not_found');
-- ownership and state
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000002', '{"code":"t1","label":"T","type":"text","max_len":5}', 'cf-p1')$$, 'P0001', 'not_editable', 'a published product cannot be edited');
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"t1","label":"T","type":"text","max_len":5}', 'cf-o1')$$, 'P0001', 'not_found', 'another seller cannot add a field');
select throws_ok($$select api.seller_delete_customisation_field('d0790000-0000-7000-8000-000000000001', 'engraving', 'cf-o2')$$, 'P0001', 'not_found', 'nor delete one');
select throws_ok($$select api.seller_get_product('d0790000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'nor read the product');
set local role anon;
select throws_ok($$select api.seller_save_customisation_field('d0790000-0000-7000-8000-000000000001', '{"code":"t1","label":"T","type":"text","max_len":5}', 'cf-a1')$$, '42501', null, 'anon cannot call it');
reset role;

-- the product goes live (as the migrating role) so customers can buy it
update catalog.product set status = 'published' where id = 'd0790000-0000-7000-8000-000000000001';

-- ============================================================================
-- B. the storefront read
-- ============================================================================
select is(jsonb_array_length(api.get_product('d0790000-0000-7000-8000-000000000001') -> 'customisation_fields'), 2, 'get_product returns the two fields');
select is(jsonb_array_length(api.get_product('d0790000-0000-7000-8000-000000000002') -> 'customisation_fields'), 0, 'a product without fields returns []');

-- ============================================================================
-- C. cart: validation and price
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1790000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.add_item('a1790000-0000-7000-8000-000000000001', 1)$$, 'P0001', 'customisation_required', 'a required field must be filled in');
select throws_ok($$select api.add_item('a1790000-0000-7000-8000-000000000001', 1, '{"engraving":"  "}')$$, 'P0001', 'customisation_required', 'whitespace is not a value');
select throws_ok($$select api.add_item('a1790000-0000-7000-8000-000000000001', 1, '{"engraving":"A very long name"}')$$, 'P0001', 'customisation_too_long', 'text above max_len (12)');
select throws_ok($$select api.add_item('a1790000-0000-7000-8000-000000000001', 1, '{"engraving":"Asha","colour":"blue"}')$$, 'P0001', 'customisation_invalid_choice', 'a choice not in the options');
select throws_ok($$select api.add_item('a1790000-0000-7000-8000-000000000001', 1, '{"engraving":"Asha","size":"L"}')$$, 'P0001', 'customisation_unknown_field', 'an unknown field');
select throws_ok($$select api.add_item('a1790000-0000-7000-8000-000000000001', 1, '{"engraving":5}')$$, 'P0001', 'customisation_invalid_value', 'a number is not a text value');
select throws_ok($$select api.add_item('a1790000-0000-7000-8000-000000000001', 1, '[]')$$, 'P0001', 'customisation_invalid_value', 'values must be an object');
select throws_ok($$select api.add_item('a1790000-0000-7000-8000-000000000002', 1, '{"engraving":"x"}')$$, 'P0001', 'customisation_unknown_field', 'a product without fields refuses values');
select lives_ok($$select api.add_item('a1790000-0000-7000-8000-000000000002', 1)$$, 'a product without fields still adds as before');
select is((select api.add_item('a1790000-0000-7000-8000-000000000001', 2, '{"engraving":"  Asha ","colour":"gold"}') ->> 'qty'), '2', 'valid values add the line');
select is((select api.add_item('a1790000-0000-7000-8000-000000000001', 1, '{"colour":"gold","engraving":"Asha"}') ->> 'qty'), '3', 'the same values (any order, trimmed) merge into one line');
select lives_ok($$select api.add_item('a1790000-0000-7000-8000-000000000001', 1, '{"engraving":"Asha"}')$$, 'different values make a separate line');
select is((select count(*)::int from jsonb_array_elements(api.get_cart() -> 'items')), 3, 'cart has 3 lines (plain vase + 2 customised)');
-- price: 50000 + 5000 (engraving) + 10000 (gold) = 65000; 50000 + 5000 = 55000
select is((select (i ->> 'current_price_paise')::bigint from jsonb_array_elements(api.get_cart() -> 'items') i
            where i -> 'customisation' -> 'colour' is not null), 65000::bigint, 'get_cart price includes both deltas');
select is((select (i ->> 'added_price_paise')::bigint from jsonb_array_elements(api.get_cart() -> 'items') i
            where i -> 'customisation' -> 'colour' is not null), 65000::bigint, 'stored added price includes the deltas');
select is((select i -> 'customisation' -> 'colour' ->> 'value_label' from jsonb_array_elements(api.get_cart() -> 'items') i
            where i -> 'customisation' -> 'colour' is not null), 'Gold', 'cart shows the option label');
select is((select (l ->> 'unit_price_paise')::bigint from jsonb_array_elements(api.checkout_preview() -> 'lines') l
            where l -> 'customisation' -> 'colour' is not null), 65000::bigint, 'checkout_preview unit price includes the deltas');
select is((select (l ->> 'unit_price_paise')::bigint from jsonb_array_elements(api.checkout_preview() -> 'lines') l
            where l -> 'customisation' -> 'colour' is null and l -> 'customisation' -> 'engraving' is not null), 55000::bigint, 'engraving only: 55000');
select is((api.checkout_preview() -> 'totals' ->> 'subtotal_paise')::bigint, (30000 + 3 * 65000 + 55000)::bigint, 'subtotal = vase + 3 x 65000 + 55000');

-- ============================================================================
-- D. place_order: COD refused, prepaid snapshot frozen
-- ============================================================================
select throws_ok($$select api.place_order('k-cust-cod', 'cod', 'ad790000-0000-7000-8000-000000000001')$$, 'P0001', 'cod_not_available', 'COD with a customised line is refused');
select throws_ok($$select api.place_order('k-cust-price', 'prepaid', 'ad790000-0000-7000-8000-000000000001', 1)$$, 'P0001', 'price_changed', 'a stale expected total (without the delta) is refused');
insert into res select 'ord', api.place_order('k-cust-ok', 'prepaid', 'ad790000-0000-7000-8000-000000000001', (30000 + 3 * 65000 + 55000)::bigint);
reset role;
select is((select (r ->> 'grand_total_paise')::bigint from res where tag = 'ord'), (30000 + 3 * 65000 + 55000)::bigint, 'grand total includes the deltas');
select is((select i.unit_price_paise from oms.order_item i
            where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'ord') and i.customisation_values -> 'colour' is not null), 65000::bigint, 'order_item unit price = base + deltas');
select is((select i.line_total_paise from oms.order_item i
            where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'ord') and i.customisation_values -> 'colour' is not null), 195000::bigint, 'line total = 3 x 65000');
select is((select i.customisation_values -> 'engraving' ->> 'value' from oms.order_item i
            where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'ord') and i.customisation_values -> 'colour' is not null), 'Asha', 'the chosen text is frozen (trimmed)');
select is((select i.customisation_values -> 'colour' ->> 'value_label' from oms.order_item i
            where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'ord') and i.customisation_values -> 'colour' is not null), 'Gold', 'the chosen option label is frozen');
select is((select i.customisation_values from oms.order_item i
            where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'ord') and i.sku_id = 'a1790000-0000-7000-8000-000000000002'), '{}'::jsonb, 'a plain line freezes {}');
-- the snapshot survives a later change to the field
update catalog.customisation_field set label = 'Renamed', options = '[{"value":"gold","label":"Changed","price_delta_paise":99}]'::jsonb
 where product_id = 'd0790000-0000-7000-8000-000000000001' and code = 'colour';
select is((select i.customisation_values -> 'colour' ->> 'value_label' from oms.order_item i
            where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'ord') and i.customisation_values -> 'colour' is not null), 'Gold', 'the snapshot does not follow later field edits');
-- reads show the chosen values
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1790000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((select count(*)::int from jsonb_array_elements(api.get_my_order((select (r ->> 'order_id')::uuid from res where tag = 'ord')) -> 'items') i
            where i -> 'customisation' -> 'colour' ->> 'value_label' = 'Gold'), 1, 'get_my_order shows the chosen values');
reset role;

-- ============================================================================
-- E. a field removed after the item was carted blocks the line instead of billing a wrong price
-- ============================================================================
update catalog.customisation_field set label = 'Colour', options = '[{"value":"gold","label":"Gold","price_delta_paise":10000},{"value":"red","label":"Red"}]'::jsonb
 where product_id = 'd0790000-0000-7000-8000-000000000001' and code = 'colour';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1790000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select lives_ok($$select api.add_item('a1790000-0000-7000-8000-000000000001', 1, '{"engraving":"Ravi","colour":"red"}')$$, 'c3 adds a red mug');
reset role;
update catalog.customisation_field set options = '[{"value":"gold","label":"Gold","price_delta_paise":10000}]'::jsonb
 where product_id = 'd0790000-0000-7000-8000-000000000001' and code = 'colour';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1790000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is(api.checkout_preview() -> 'lines' -> 0 -> 'problems', '["customisation_invalid"]'::jsonb, 'red was removed: the preview flags the line');
select is((api.checkout_preview() ->> 'ok')::boolean, false, 'the cart is not ok');
select is((api.get_cart() -> 'items' -> 0 ->> 'available')::boolean, false, 'get_cart marks it unavailable');
select throws_ok($$select api.place_order('k-stale', 'prepaid', 'ad790000-0000-7000-8000-000000000003')$$, 'P0001', 'customisation_invalid_choice', 'place_order re-validates and refuses');
reset role;

-- ============================================================================
-- F. guest cart
-- ============================================================================
set local role anon;
select throws_ok($$select api.guest_add_item(repeat('g', 40), 'a1790000-0000-7000-8000-000000000001', 1)$$, 'P0001', 'customisation_required', 'guest: required field');
select is((select api.guest_add_item(repeat('g', 40), 'a1790000-0000-7000-8000-000000000001', 1, '{"engraving":"Guest"}') ->> 'qty'), '1', 'guest adds a customised line');
select is((select (l ->> 'unit_price_paise')::bigint from jsonb_array_elements(api.guest_cart_preview(repeat('g', 40)) -> 'lines') l), 55000::bigint, 'guest preview price includes the delta');
reset role;

select * from finish();
rollback;
