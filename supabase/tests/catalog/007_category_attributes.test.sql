-- pgTAP: category attributes (migration 0069, DBSCHEMA C-70): list, value type check, required attributes block submit, category change keeps data.
-- Users (hex uuids, rolled back): 01 owner of S1 (approved), 02 owner of S2 (approved).
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the migrating role) ----------
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5e690000-0000-7000-8000-000000000001', '0a690000-0000-7000-8000-000000000001', 'Attr One', 'pgt-attr-one', 'B', '08', 'approved', now(), '0a690000-0000-7000-8000-000000000001'),
  ('5e690000-0000-7000-8000-000000000002', '0a690000-0000-7000-8000-000000000002', 'Attr Two', 'pgt-attr-two', 'B', '08', 'approved', now(), '0a690000-0000-7000-8000-000000000002');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('f6900000-0000-7000-8000-0000000000f1', '5e690000-0000-7000-8000-000000000001', 'Main', '{"line1":"1 Road"}'::jsonb, '302001');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a690000-0000-7000-8000-000000000001', '5e690000-0000-7000-8000-000000000001'),
               ('0a690000-0000-7000-8000-000000000002', '5e690000-0000-7000-8000-000000000002')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into catalog.category (id, slug, name, restricted) values
  ('ca690000-0000-7000-8000-000000000001', 'pgt-attr-parent', 'Attr Parent', false),
  ('ca690000-0000-7000-8000-000000000002', 'pgt-attr-other', 'Attr Other', false);
insert into catalog.category (id, parent_id, slug, name, restricted) values
  ('ca690000-0000-7000-8000-000000000003', 'ca690000-0000-7000-8000-000000000001', 'pgt-attr-child', 'Attr Child', false);
insert into catalog.attribute (id, category_id, code, label, type, enum_values, required) values
  ('a1690000-0000-7000-8000-000000000001', 'ca690000-0000-7000-8000-000000000001', 'fabric',  'Fabric',  'enum',   array['cotton','silk'], true),
  ('a1690000-0000-7000-8000-000000000002', 'ca690000-0000-7000-8000-000000000003', 'length_cm', 'Length', 'number', null, false),
  ('a1690000-0000-7000-8000-000000000003', 'ca690000-0000-7000-8000-000000000003', 'handmade', 'Handmade', 'bool', null, false),
  ('a1690000-0000-7000-8000-000000000004', 'ca690000-0000-7000-8000-000000000003', 'pattern',  'Pattern', 'text', null, false);

-- ---------- structure and privileges ----------
select has_function('api', 'list_category_attributes', array['uuid'], 'api.list_category_attributes exists');
select is(has_function_privilege('anon', 'api.list_category_attributes(uuid)', 'EXECUTE'), false, 'anon cannot list');
select is(has_function_privilege('authenticated', 'api.list_category_attributes(uuid)', 'EXECUTE'), true, 'authenticated can list');
select is(has_function_privilege('authenticated', 'catalog.attribute_problems(uuid,jsonb)', 'EXECUTE'), false, 'the checker is not callable by clients');
select has_trigger('catalog', 'product', 'product_attributes_check', 'the attribute trigger exists');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a690000-0000-7000-8000-000000000001","role":"authenticated"}', true);

-- ============================================================================
-- A. list: the category's own attributes plus the parent's, required first
-- ============================================================================
select is(jsonb_array_length(api.list_category_attributes('ca690000-0000-7000-8000-000000000003') -> 'attributes'), 4, 'child sees its 3 plus the parent''s 1');
select is(api.list_category_attributes('ca690000-0000-7000-8000-000000000003') -> 'attributes' -> 0 ->> 'code', 'fabric', 'required attribute first');
select is(jsonb_array_length(api.list_category_attributes('ca690000-0000-7000-8000-000000000002') -> 'attributes'), 0, 'a category with none lists none');
select throws_ok($$select api.list_category_attributes('ca690000-0000-7000-8000-0000000000ee')$$, 'P0001', 'not_found', 'unknown category');
select throws_ok($$select api.list_category_attributes(null)$$, 'P0001', 'invalid_input', 'null category');

-- ============================================================================
-- B. create / update: values are type checked, unknown keys are kept
-- ============================================================================
select set_config('t.p', api.seller_create_product('5e690000-0000-7000-8000-000000000001', 'Silk Scarf', 'ca690000-0000-7000-8000-000000000003',
  null, '6212', false, 'IN', '{"fabric":"silk","length_cm":180,"handmade":true,"title_hi":"रेशमी"}', 'a-c-1') ->> 'product_id', true);
select ok(current_setting('t.p') ~ '^[0-9a-f-]{36}$', 'created with valid attributes');
select is(api.seller_get_product(current_setting('t.p')::uuid) -> 'attributes' ->> 'title_hi', 'रेशमी', 'a key the category does not define is kept');
select throws_ok($$select api.seller_create_product('5e690000-0000-7000-8000-000000000001', 'Bad Enum', 'ca690000-0000-7000-8000-000000000003', null, '6212', false, 'IN', '{"fabric":"nylon"}', 'a-c-2')$$, 'P0001', 'invalid_input', 'enum value outside the list');
select throws_ok($$select api.seller_create_product('5e690000-0000-7000-8000-000000000001', 'Bad Num', 'ca690000-0000-7000-8000-000000000003', null, '6212', false, 'IN', '{"length_cm":"long"}', 'a-c-3')$$, 'P0001', 'invalid_input', 'text in a number attribute');
select throws_ok($$select api.seller_create_product('5e690000-0000-7000-8000-000000000001', 'Bad Bool', 'ca690000-0000-7000-8000-000000000003', null, '6212', false, 'IN', '{"handmade":"yes"}', 'a-c-4')$$, 'P0001', 'invalid_input', 'string in a bool attribute');
select throws_ok(format($$select api.seller_update_product(%L, 1, '{"attributes":{"fabric":"cotton","pattern":123}}', 'a-u-1')$$, current_setting('t.p')), 'P0001', 'invalid_input', 'number in a text attribute');
select is(api.seller_update_product(current_setting('t.p')::uuid, 1, '{"attributes":{"fabric":"cotton","pattern":"stripe"}}', 'a-u-2') -> 'attributes' ->> 'fabric', 'cotton', 'a valid update saves');

-- ============================================================================
-- C. required attributes block submit; category change does not drop values
-- ============================================================================
select set_config('t.q', api.seller_create_product('5e690000-0000-7000-8000-000000000001', 'No Fabric', 'ca690000-0000-7000-8000-000000000003',
  null, '6212', false, 'IN', '{}', 'a-c-5') ->> 'product_id', true);
select ok(api.seller_get_product(current_setting('t.q')::uuid) -> 'missing' @> '["attribute:fabric"]'::jsonb, 'a missing required attribute is listed as a gap');
select ok(not (api.seller_get_product(current_setting('t.p')::uuid) -> 'missing' @> '["attribute:fabric"]'::jsonb), 'a filled required attribute is not a gap');
select is(api.seller_update_product(current_setting('t.q')::uuid, 1, '{"attributes":{"fabric":"  "}}', 'a-u-3') -> 'missing' @> '["attribute:fabric"]'::jsonb, true, 'a blank string does not count as a value');
select is(api.seller_update_product(current_setting('t.p')::uuid, 2, '{"category_id":"ca690000-0000-7000-8000-000000000002"}', 'a-u-4') -> 'attributes' ->> 'pattern', 'stripe',
          'moving to a category with no attributes keeps the stored values');
select is(api.seller_get_product(current_setting('t.p')::uuid) -> 'missing' @> '["attribute:fabric"]'::jsonb, false, 'and that category requires nothing');

-- ============================================================================
-- D. another seller cannot touch the product
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"0a690000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(format($$select api.seller_update_product(%L, 3, '{"attributes":{"fabric":"silk"}}', 'a-u-5')$$, current_setting('t.p')), 'P0001', 'not_found', 'another seller: not_found');
reset role;
select set_config('request.jwt.claims', '', true);
select is((select p.attributes ->> 'fabric' from catalog.product p where p.id = current_setting('t.p')::uuid), 'cotton', 'and the stored value is unchanged');

select * from finish();
rollback;
