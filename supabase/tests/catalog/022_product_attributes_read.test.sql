-- pgTAP: api.get_product_attributes (0276, C-276): labelled category attributes of a public product.
-- Fixtures are this file's own rows (rolled back). Cases: a group and a child category (a group field applies to the child), a required and an
-- optional field, text / number / bool / enum values, an empty text, a value of the wrong type, a key the category does not define, a draft
-- product, a paused one, an inactive category, a suspended seller, an unknown id.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures ----------
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5ea10000-0000-7000-8000-000000000001', '0ea10000-0000-7000-8000-000000000001', 'Pat Shop', 'pat-shop', 'B', '08', 'approved', now(), '0ea10000-0000-7000-8000-0000000000ff'),
  ('5ea10000-0000-7000-8000-000000000002', '0ea10000-0000-7000-8000-000000000002', 'Pat Gone', 'pat-gone', 'B', '08', 'suspended', now(), '0ea10000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, parent_id, slug, name, path, sort_order, active) values
  ('caa10000-0000-7000-8000-000000000001', null, 'pat-group', 'Pat group', 'pat-group', 1, true),
  ('caa10000-0000-7000-8000-000000000002', 'caa10000-0000-7000-8000-000000000001', 'pat-child', 'Pat child', 'pat-group/pat-child', 1, true),
  ('caa10000-0000-7000-8000-000000000003', null, 'pat-off', 'Pat off', 'pat-off', 2, false);
-- products: 1 public with values, 2 draft, 3 paused, 4 public in the inactive category, 5 public of the suspended seller, 6 public with no values
insert into catalog.product (id, seller_id, category_id, title, attributes, hsn_code, origin_country, status)
select ('dea10000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
       case when n = 5 then '5ea10000-0000-7000-8000-000000000002' else '5ea10000-0000-7000-8000-000000000001' end::uuid,
       case when n = 4 then 'caa10000-0000-7000-8000-000000000003' else 'caa10000-0000-7000-8000-000000000002' end::uuid,
       'Pat item ' || n,
       case n when 1 then jsonb_build_object('diet', 'Vegetarian', 'fssai_number', '  10012345678901  ', 'pieces', 12, 'organic', false,
                                             'storage', '   ', 'grade', 'Z', 'title_hi', 'हिंदी')
              when 6 then '{}'::jsonb
              else jsonb_build_object('diet', 'Vegetarian') end,
       '6109', 'IN',
       case n when 2 then 'draft' when 3 then 'paused' else 'published' end
  from generate_series(1, 6) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
select ('eea10000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('dea10000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
       case when n = 5 then '5ea10000-0000-7000-8000-000000000002' else '5ea10000-0000-7000-8000-000000000001' end::uuid,
       'pat-' || n, case n when 2 then 'draft' when 3 then 'paused' else 'live' end, now()
  from generate_series(1, 6) n;
-- The definitions come AFTER the products on purpose: the type check trigger (0072) only checks keys the category already defines, so the
-- stored values of product 1 (a text of spaces, 'Z' for a list of A and B, a key nobody defines) are written without touching any trigger.
-- group field (applies to the child too), child fields
insert into catalog.attribute (id, category_id, code, label, label_hi, type, enum_values, enum_values_hi, required) values
  ('aaa10000-0000-7000-8000-000000000001', 'caa10000-0000-7000-8000-000000000001', 'diet', 'Veg or non-veg', null, 'enum', array['Vegetarian', 'Non-vegetarian'], array['शाकाहारी', 'मांसाहारी'], true),
  ('aaa10000-0000-7000-8000-000000000002', 'caa10000-0000-7000-8000-000000000002', 'fssai_number', 'FSSAI number', 'एफ़एसएसएआई नंबर', 'text', null, null, true),
  ('aaa10000-0000-7000-8000-000000000003', 'caa10000-0000-7000-8000-000000000002', 'pieces', 'Pieces', null, 'number', null, null, false),
  ('aaa10000-0000-7000-8000-000000000004', 'caa10000-0000-7000-8000-000000000002', 'organic', 'Organic', null, 'bool', null, null, false),
  ('aaa10000-0000-7000-8000-000000000005', 'caa10000-0000-7000-8000-000000000002', 'storage', 'Storage', null, 'text', null, null, false),
  ('aaa10000-0000-7000-8000-000000000006', 'caa10000-0000-7000-8000-000000000002', 'grade', 'Grade', null, 'enum', array['A', 'B'], null, false);

create function pg_temp.attrs(p_n int) returns jsonb language sql as $$
  select api.get_product_attributes(('dea10000-0000-7000-8000-' || lpad(p_n::text, 12, '0'))::uuid) -> 'attributes' $$;

-- ---------- shape and privileges ----------
select has_function('api'::name, 'get_product_attributes'::name, array['uuid'], 'api.get_product_attributes exists');
select is(has_function_privilege(r, 'api.get_product_attributes(uuid)', 'EXECUTE'), true, r || ' may call it')
  from (values ('anon'), ('authenticated')) x(r);
select is(has_function_privilege('service_role', 'api.get_product_attributes(uuid)', 'EXECUTE'), false, 'service_role may not');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where a.grantee = 0 and p.proname = 'get_product_attributes'), 0,
          'not executable by PUBLIC');
select is((select array_agg(k order by k) from jsonb_object_keys(pg_temp.attrs(1) -> 0) k),
          array['code', 'label', 'label_hi', 'type', 'value', 'value_hi'], 'a row has exactly code, label, label_hi, type, value, value_hi');

-- ---------- the values ----------
select is((select jsonb_agg(e ->> 'code') from jsonb_array_elements(pg_temp.attrs(1)) e),
          '["fssai_number", "diet", "organic", "pieces"]'::jsonb,
          'required fields first (by label), then the others; an empty text, a wrong-type value and an undefined key are left out');
select is((select e -> 'value' from jsonb_array_elements(pg_temp.attrs(1)) e where e ->> 'code' = 'diet'), '"Vegetarian"'::jsonb,
          'a group field applies to the child category');
select is((select e ->> 'label' from jsonb_array_elements(pg_temp.attrs(1)) e where e ->> 'code' = 'fssai_number'), 'FSSAI number', 'the label comes with it');
select is((select e ->> 'label_hi' from jsonb_array_elements(pg_temp.attrs(1)) e where e ->> 'code' = 'fssai_number'), 'एफ़एसएसएआई नंबर', 'the Hindi label comes with it');
select is((select e -> 'label_hi' from jsonb_array_elements(pg_temp.attrs(1)) e where e ->> 'code' = 'diet'), 'null'::jsonb, 'no Hindi label set: null');
select throws_ok($$update catalog.attribute set label_hi = '' where id = 'aaa10000-0000-7000-8000-000000000001'$$, '23514', null, 'an empty Hindi label is refused');
select is((select e ->> 'value_hi' from jsonb_array_elements(pg_temp.attrs(1)) e where e ->> 'code' = 'diet'), 'शाकाहारी', 'a dropdown choice comes with its Hindi word');
select is((select e -> 'value_hi' from jsonb_array_elements(pg_temp.attrs(1)) e where e ->> 'code' = 'pieces'), 'null'::jsonb, 'a number has no Hindi word');
select throws_ok($$update catalog.attribute set enum_values_hi = array['एक'] where id = 'aaa10000-0000-7000-8000-000000000001'$$, '23514', null, 'a Hindi list of another length is refused');
select throws_ok($$update catalog.attribute set enum_values_hi = array['एक', ''] where id = 'aaa10000-0000-7000-8000-000000000001'$$, '23514', null, 'an empty Hindi word is refused');
select lives_ok($$update catalog.attribute set enum_values = array['Vegetarian', 'Non-vegetarian', 'Egg'] where id = 'aaa10000-0000-7000-8000-000000000001'$$, 'staff can edit the choice list');
select is((select enum_values_hi from catalog.attribute where id = 'aaa10000-0000-7000-8000-000000000001'), null::text[], 'editing the choice list clears the Hindi list, so lengths never disagree');
select is((select e -> 'value_hi' from jsonb_array_elements(pg_temp.attrs(1)) e where e ->> 'code' = 'diet'), 'null'::jsonb, 'then the page shows the stored choice');
select is((select e -> 'value' from jsonb_array_elements(pg_temp.attrs(1)) e where e ->> 'code' = 'pieces'), '12'::jsonb, 'a number stays a number');
select is((select e -> 'value' from jsonb_array_elements(pg_temp.attrs(1)) e where e ->> 'code' = 'organic'), 'false'::jsonb,
          'false is a value and is shown (not mistaken for empty)');
select is(pg_temp.attrs(6), '[]'::jsonb, 'a public product with no values: an empty list');

-- ---------- who may see it ----------
select throws_ok($$select api.get_product_attributes('dea10000-0000-7000-8000-000000000002')$$, 'P0001', 'not_found', 'draft product: not_found');
select throws_ok($$select api.get_product_attributes('dea10000-0000-7000-8000-000000000003')$$, 'P0001', 'not_found', 'paused product: not_found');
select throws_ok($$select api.get_product_attributes('dea10000-0000-7000-8000-000000000004')$$, 'P0001', 'not_found', 'inactive category: not_found');
select throws_ok($$select api.get_product_attributes('dea10000-0000-7000-8000-000000000005')$$, 'P0001', 'not_found', 'suspended seller: not_found');
select throws_ok($$select api.get_product_attributes('dea10000-0000-7000-8000-0000000000ff')$$, 'P0001', 'not_found', 'unknown id: not_found');
select throws_ok($$select api.get_product_attributes(null)$$, 'P0001', 'invalid_input', 'null id: invalid_input');

select * from finish();
rollback;
