-- pgTAP: api.browse_attribute_filter, the diet, gender and material filters of category and shop pages (0285, C-285).
-- Isolation: live listings are paused and categories deactivated first (rolled back), so only this file's rows can appear.
-- Products (title 'Zqbr item n'), shop 'bf-shop':
--   1 cat A diet Vegetarian, material Brass     2 cat A diet Non-vegetarian            3 cat B diet Vegetarian, gender Women
--   4 cat B gender Men, material Wood           5 cat A no attributes                  6 cat A diet 'Vegetarian ' (a trailing space)
--   7 cat A gender Women, material brass        8 cat C (child of A) diet Contains egg
-- A second shop 'bf-other' has product 9 (cat A, diet Vegetarian) so the shop scope can be told from the category scope.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

update catalog.listing  set status = 'paused' where status = 'live';
update catalog.category set active = false where active;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5ebf0000-0000-7000-8000-000000000001', '0abf0000-0000-7000-8000-000000000001', 'Browse Filter Shop', 'bf-shop', 'B', '29', 'approved', now(), '0abf0000-0000-7000-8000-0000000000ff'),
  ('5ebf0000-0000-7000-8000-000000000002', '0abf0000-0000-7000-8000-000000000002', 'Other Shop', 'bf-other', 'B', '29', 'approved', now(), '0abf0000-0000-7000-8000-0000000000ff'),
  ('5ebf0000-0000-7000-8000-000000000003', '0abf0000-0000-7000-8000-000000000003', 'Hidden Shop', 'bf-hidden', 'B', '29', 'on_hold', now(), '0abf0000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('cabf0000-0000-7000-8000-000000000001', null, 'zqbr-a', 'Zqbr A', 1, true),
  ('cabf0000-0000-7000-8000-000000000002', null, 'zqbr-b', 'Zqbr B', 2, true),
  ('cabf0000-0000-7000-8000-000000000003', 'cabf0000-0000-7000-8000-000000000001', 'zqbr-c', 'Zqbr C', 1, true),
  ('cabf0000-0000-7000-8000-000000000004', null, 'zqbr-off', 'Zqbr Off', 4, false);
insert into catalog.product (id, seller_id, category_id, title, attributes, hsn_code, origin_country, status)
  select ('d5bf0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         case when n = 9 then '5ebf0000-0000-7000-8000-000000000002' else '5ebf0000-0000-7000-8000-000000000001' end::uuid,
         case when n in (3, 4) then 'cabf0000-0000-7000-8000-000000000002'
              when n = 8 then 'cabf0000-0000-7000-8000-000000000003'
              else 'cabf0000-0000-7000-8000-000000000001' end::uuid,
         'Zqbr item ' || n,
         case n when 1 then '{"diet":"Vegetarian","material":"Brass"}'
                when 2 then '{"diet":"Non-vegetarian"}'
                when 3 then '{"diet":"Vegetarian","gender":"Women"}'
                when 4 then '{"gender":"Men","material":"Wood"}'
                when 5 then '{}'
                when 6 then '{"diet":"Vegetarian "}'
                when 7 then '{"gender":"Women","material":"brass"}'
                when 8 then '{"diet":"Contains egg"}'
                when 9 then '{"diet":"Vegetarian"}' end::jsonb,
         '6109', 'IN', 'published' from generate_series(1, 9) n;
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active)
  select ('c5bf0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5bf0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         'B' || n, '{}', 'made_to_order', 3, 200000, true from generate_series(1, 9) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
  select ('e5bf0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5bf0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         case when n = 9 then '5ebf0000-0000-7000-8000-000000000002' else '5ebf0000-0000-7000-8000-000000000001' end::uuid,
         'bf-l' || n, 'live', now() - n * interval '1 hour' from generate_series(1, 9) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
  select ('c5bf0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, 10000 * n, 200000,
         tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001' from generate_series(1, 9) n;

create function pg_temp.slugs(p_cat text, p_shop text, p_filters jsonb, p_sort text default 'newest') returns text[]
language sql as $$
  select coalesce(array_agg(x order by o), '{}')
    from (select i ->> 'slug' x, o from jsonb_array_elements(api.browse_attribute_filter(p_cat, p_shop, p_filters, p_sort, 24, 0) -> 'items') with ordinality t(i, o)) y $$;
create function pg_temp.facet(p_cat text, p_shop text, p_filters jsonb, p_code text) returns text[]
language sql as $$
  select coalesce(array_agg(lower(e ->> 'value') || ':' || (e ->> 'count') order by (e ->> 'count')::int desc, lower(e ->> 'value')), '{}')
    from jsonb_array_elements(api.browse_attribute_filter(p_cat, p_shop, p_filters, 'newest', 24, 0) -> 'facets' -> p_code) e $$;

-- ---------- privileges ----------
select is((select has_function_privilege('anon', 'api.browse_attribute_filter(text,text,jsonb,text,int,int)', 'execute')), true, 'anon may read it');
select is((select has_function_privilege('authenticated', 'api.browse_attribute_filter(text,text,jsonb,text,int,int)', 'execute')), true, 'authenticated may read it');
select is((select has_function_privilege('service_role', 'api.browse_attribute_filter(text,text,jsonb,text,int,int)', 'execute')), false, 'service_role is not granted');

set local role anon;

-- ---------- scope ----------
select is(pg_temp.slugs('zqbr-a', null, '{}'), array['bf-l1', 'bf-l2', 'bf-l5', 'bf-l6', 'bf-l7', 'bf-l8', 'bf-l9'], 'category scope: the category AND its child (l8), newest first, both shops');
select is(pg_temp.slugs('zqbr-c', null, '{}'), array['bf-l8'], 'a child category alone');
select is(pg_temp.slugs(null, 'bf-shop', '{}'), array['bf-l1', 'bf-l2', 'bf-l3', 'bf-l4', 'bf-l5', 'bf-l6', 'bf-l7', 'bf-l8'], 'shop scope: that shop only');
select is(pg_temp.slugs(null, 'bf-other', '{}'), array['bf-l9'], 'another shop');
select is(pg_temp.slugs('zqbr-a', null, '{}', 'price_desc'), array['bf-l9', 'bf-l8', 'bf-l7', 'bf-l6', 'bf-l5', 'bf-l2', 'bf-l1'], 'price high to low');
select is(pg_temp.slugs('zqbr-a', null, '{}', 'price_asc'), array['bf-l1', 'bf-l2', 'bf-l5', 'bf-l6', 'bf-l7', 'bf-l8', 'bf-l9'], 'price low to high');

-- ---------- filters ----------
select is(pg_temp.slugs('zqbr-a', null, '{"diet":"Vegetarian"}'), array['bf-l1', 'bf-l6', 'bf-l9'], 'diet Vegetarian in a category (l3 is in another category)');
select is(pg_temp.slugs(null, 'bf-shop', '{"diet":"  VEGETARIAN "}'), array['bf-l1', 'bf-l3', 'bf-l6'], 'diet in a shop: case, spaces and the stored trailing space do not matter');
select is(pg_temp.slugs(null, 'bf-shop', '{"gender":"women"}'), array['bf-l3', 'bf-l7'], 'gender Women in a shop');
select is(pg_temp.slugs(null, 'bf-shop', '{"material":"BRASS"}'), array['bf-l1', 'bf-l7'], 'material Brass merges Brass and brass');
select is(pg_temp.slugs(null, 'bf-shop', '{"diet":"Vegetarian","gender":"Women"}'), array['bf-l3'], 'two filters together');
select is(pg_temp.slugs(null, 'bf-shop', '{"diet":"Vegan"}'), '{}'::text[], 'an unknown value matches nothing');
select is(pg_temp.slugs(null, 'bf-shop', '{"diet":"","gender":"  "}'), array['bf-l1', 'bf-l2', 'bf-l3', 'bf-l4', 'bf-l5', 'bf-l6', 'bf-l7', 'bf-l8'], 'empty values mean no filter');
select ok(not ('bf-l5' = any (pg_temp.slugs(null, 'bf-shop', '{"diet":"Vegetarian"}'))), 'a product with no attributes never matches');
select is(pg_temp.slugs(null, 'bf-shop', '{"colour":"red"}'), array['bf-l1', 'bf-l2', 'bf-l3', 'bf-l4', 'bf-l5', 'bf-l6', 'bf-l7', 'bf-l8'], 'an unknown key is ignored');

-- ---------- paging, total and shape ----------
select is((api.browse_attribute_filter(null, 'bf-shop', '{"diet":"Vegetarian"}', 'newest', 2, 0) ->> 'total')::int, 3, 'total counts every match, not the page');
select is((select array_agg(i ->> 'slug' order by o) from jsonb_array_elements(api.browse_attribute_filter(null, 'bf-shop', '{"diet":"Vegetarian"}', 'newest', 2, 2) -> 'items') with ordinality t(i, o)),
          array['bf-l6'], 'page 2 by offset');
select is((api.browse_attribute_filter(null, 'bf-shop', '{}', 'newest', 100, 0) ->> 'limit')::int, 60, 'the limit is capped at 60');
select is((select array(select jsonb_object_keys(i) from jsonb_array_elements(api.browse_attribute_filter(null, 'bf-shop', '{}', 'newest', 1, 0) -> 'items') i order by 1)),
          array['category', 'image', 'in_stock', 'listing_id', 'mrp_paise', 'price_paise', 'product_id', 'seller', 'slug', 'title'], 'a card has the same keys as list_products');

-- ---------- facets ----------
select is(pg_temp.facet(null, 'bf-shop', '{}', 'diet'), array['vegetarian:3', 'contains egg:1', 'non-vegetarian:1'], 'diet facet over a shop');
select is(pg_temp.facet('zqbr-a', null, '{}', 'diet'), array['vegetarian:3', 'contains egg:1', 'non-vegetarian:1'], 'diet facet over a category (includes the other shop l9)');
select is(pg_temp.facet(null, 'bf-shop', '{}', 'gender'), array['women:2', 'men:1'], 'gender facet');
select is(pg_temp.facet(null, 'bf-shop', '{}', 'material'), array['brass:2', 'wood:1'], 'material facet merges Brass and brass');
select is(pg_temp.facet(null, 'bf-shop', '{"diet":"Vegetarian"}', 'diet'), array['vegetarian:3', 'contains egg:1', 'non-vegetarian:1'], 'a facet ignores its own filter');
select is(pg_temp.facet(null, 'bf-shop', '{"diet":"Vegetarian"}', 'gender'), array['women:1'], 'and follows the others');
select is(pg_temp.facet(null, 'bf-shop', '{"diet":"Vegan"}', 'gender'), '{}'::text[], 'an unknown choice leaves the others empty');
select ok((select bool_and(e ? 'value_hi') from jsonb_array_elements(api.browse_attribute_filter(null, 'bf-shop', '{}', 'newest', 1, 0) -> 'facets' -> 'diet') e), 'every choice carries a value_hi key (a word or null)');

-- ---------- refusals ----------
select throws_ok($$select api.browse_attribute_filter(null, null, '{}')$$, 'P0001', 'invalid_input', 'a scope is required');
select throws_ok($$select api.browse_attribute_filter('zqbr-a', 'bf-shop', '{}')$$, 'P0001', 'invalid_input', 'not both scopes');
select throws_ok($$select api.browse_attribute_filter('zqbr-a', null, '{}', 'rating')$$, 'P0001', 'invalid_input', 'an unknown sort');
select throws_ok($$select api.browse_attribute_filter('zqbr-a', null, '[]')$$, 'P0001', 'invalid_input', 'filters must be an object');
select throws_ok($$select api.browse_attribute_filter('zqbr-a', null, '{}', 'newest', 0, 0)$$, 'P0001', 'invalid_input', 'limit 0');
select throws_ok($$select api.browse_attribute_filter('zqbr-a', null, '{}', 'newest', 24, -1)$$, 'P0001', 'invalid_input', 'negative offset');
select throws_ok($$select api.browse_attribute_filter('zqbr-a', null, '{}', 'newest', 24, 1001)$$, 'P0001', 'invalid_input', 'offset past 1000');
select throws_ok(format($$select api.browse_attribute_filter('zqbr-a', null, '{"diet":"%s"}')$$, repeat('x', 61)), 'P0001', 'invalid_input', 'a value over 60 characters');
select throws_ok($$select api.browse_attribute_filter('nope', null, '{}')$$, 'P0001', 'not_found', 'an unknown category');
select throws_ok($$select api.browse_attribute_filter('zqbr-off', null, '{}')$$, 'P0001', 'not_found', 'an inactive category');
select throws_ok($$select api.browse_attribute_filter(null, 'nope', '{}')$$, 'P0001', 'not_found', 'an unknown shop');
select throws_ok($$select api.browse_attribute_filter(null, 'bf-hidden', '{}')$$, 'P0001', 'not_found', 'a shop that is not approved gives the same answer');

select * from finish();
rollback;
