-- pgTAP: the diet, gender and material filters and facets of search (0283, C-283).
-- Isolation: live listings are paused and categories deactivated first (rolled back), so only this file's rows can appear.
-- Products (title 'Zqat item n'):
--   1 cat A diet Vegetarian, material Brass     2 cat A diet Non-vegetarian            3 cat B diet Vegetarian, gender Women
--   4 cat B gender Men, material Wood           5 cat A no attributes                  6 cat A diet 'Vegetarian ' (a trailing space)
--   7 cat A gender Women, material brass (lower case)                                  8 cat A diet Contains egg
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures ----------
update catalog.listing  set status = 'paused' where status = 'live';
update catalog.category set active = false where active;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('5ea70000-0000-7000-8000-000000000001', '0aa70000-0000-7000-8000-000000000001', 'Attr Filter Shop', 'af-shop', 'B', '29', 'approved',
        now(), '0aa70000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('ca5ea700-0000-7000-8000-000000000001', null, 'zqat-a', 'Zqat A', 1, true),
  ('ca5ea700-0000-7000-8000-000000000002', null, 'zqat-b', 'Zqat B', 2, true);
insert into catalog.product (id, seller_id, category_id, title, attributes, hsn_code, origin_country, status)
  select ('d5ea7000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, '5ea70000-0000-7000-8000-000000000001',
         case when n in (3, 4) then 'ca5ea700-0000-7000-8000-000000000002' else 'ca5ea700-0000-7000-8000-000000000001' end::uuid,
         'Zqat item ' || n,
         case n when 1 then '{"diet":"Vegetarian","material":"Brass"}'
                when 2 then '{"diet":"Non-vegetarian"}'
                when 3 then '{"diet":"Vegetarian","gender":"Women"}'
                when 4 then '{"gender":"Men","material":"Wood"}'
                when 5 then '{}'
                when 6 then '{"diet":"Vegetarian "}'
                when 7 then '{"gender":"Women","material":"brass"}'
                when 8 then '{"diet":"Contains egg"}' end::jsonb,
         '6109', 'IN', 'published' from generate_series(1, 8) n;
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active)
  select ('c5ea7000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea7000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         'A' || n, '{}', 'made_to_order', 3, 200000, true from generate_series(1, 8) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
  select ('e5ea7000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea7000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         '5ea70000-0000-7000-8000-000000000001', 'af-l' || n, 'live', now() - n * interval '1 hour' from generate_series(1, 8) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
  select ('c5ea7000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, 10000 * n, 200000,
         tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001' from generate_series(1, 8) n;
-- the attribute definition (with its Hindi words) comes AFTER the products, so the type check trigger of 0072 does not see the odd stored values
insert into catalog.attribute (id, category_id, code, label, type, enum_values, enum_values_hi, required) values
  ('a5ea7000-0000-7000-8000-000000000001', 'ca5ea700-0000-7000-8000-000000000001', 'diet', 'Veg or non-veg', 'enum',
   array['Vegetarian', 'Non-vegetarian', 'Contains egg'], array['शाकाहारी', 'मांसाहारी', 'अंडा शामिल'], false);
select search.refresh_product_docs(array(select id from catalog.product where id::text like 'd5ea7000-%'));

create function pg_temp.slugs(p_filters jsonb) returns text[]
language sql as $$
  select coalesce(array_agg(x order by x), '{}')
    from (select i ->> 'slug' x from jsonb_array_elements(api.search_products('zqat', p_filters, null, 'relevance', 24, null) -> 'items') i) y $$;
create function pg_temp.facet(p_filters jsonb, p_code text) returns text[]
language sql as $$
  select coalesce(array_agg(lower(e ->> 'value') || ':' || (e ->> 'count') order by (e ->> 'count')::int desc, lower(e ->> 'value')), '{}')
    from jsonb_array_elements(api.search_products('zqat', p_filters, null, 'relevance', 24, null) -> 'facets' -> 'attributes' -> p_code) e $$;

set local role anon;

-- ---------- nothing set: as before ----------
select is(pg_temp.slugs('{}'), array['af-l1', 'af-l2', 'af-l3', 'af-l4', 'af-l5', 'af-l6', 'af-l7', 'af-l8'], 'no filter: every product');
select is(pg_temp.slugs('{"diet":"","gender":"  ","material":""}'), array['af-l1', 'af-l2', 'af-l3', 'af-l4', 'af-l5', 'af-l6', 'af-l7', 'af-l8'], 'empty values mean no filter');

-- ---------- diet ----------
select is(pg_temp.slugs('{"diet":"Vegetarian"}'), array['af-l1', 'af-l3', 'af-l6'], 'diet Vegetarian (a trailing space in the stored value does not matter)');
select is(pg_temp.slugs('{"diet":"  VEGETARIAN "}'), array['af-l1', 'af-l3', 'af-l6'], 'diet: case and spaces around the filter do not matter');
select is(pg_temp.slugs('{"diet":"Non-vegetarian"}'), array['af-l2'], 'diet Non-vegetarian is not matched by Vegetarian and the other way round');
select is(pg_temp.slugs('{"diet":"Contains egg"}'), array['af-l8'], 'diet Contains egg');
select is(pg_temp.slugs('{"diet":"Vegan"}'), '{}'::text[], 'an unknown value matches nothing (not an error)');
-- ---------- gender and material ----------
select is(pg_temp.slugs('{"gender":"women"}'), array['af-l3', 'af-l7'], 'gender Women');
select is(pg_temp.slugs('{"gender":"Men"}'), array['af-l4'], 'gender Men');
select is(pg_temp.slugs('{"material":"BRASS"}'), array['af-l1', 'af-l7'], 'material Brass: case does not matter, in the filter or in the stored value');
select is(pg_temp.slugs('{"material":"wood"}'), array['af-l4'], 'material Wood');
-- ---------- together and with the other filters ----------
select is(pg_temp.slugs('{"diet":"Vegetarian","gender":"Women"}'), array['af-l3'], 'diet and gender together');
select is(pg_temp.slugs('{"diet":"Vegetarian","material":"Brass"}'), array['af-l1'], 'diet and material together');
select is(pg_temp.slugs('{"diet":"Vegetarian","category_slug":"zqat-a"}'), array['af-l1', 'af-l6'], 'with the category filter');
select is(pg_temp.slugs('{"gender":"Women","price_max_paise":30000}'), array['af-l3'], 'with a price filter (l7 costs 70000)');
select is(pg_temp.slugs('{"diet":"Vegetarian","min_rating":4}'), '{}'::text[], 'with the rating filter (no ratings in this file): nothing');
select ok(not ('af-l5' = any (pg_temp.slugs('{"diet":"Vegetarian"}')) or 'af-l5' = any (pg_temp.slugs('{"gender":"Women"}'))), 'a product with no attributes never matches a filter');
-- ---------- paging with a filter still walks the whole list ----------
select is((select array_agg(i ->> 'slug' order by o) from jsonb_array_elements(api.search_products('zqat', '{"diet":"Vegetarian"}', null, 'price_asc', 2,
             api.search_products('zqat', '{"diet":"Vegetarian"}', null, 'price_asc', 2, null) ->> 'next_cursor') -> 'items') with ordinality t(i, o)),
          array['af-l6'], 'page 2 of a filtered list (price order l1, l3, l6)');

-- ---------- facets ----------
select is(pg_temp.facet('{}', 'diet'), array['vegetarian:3', 'contains egg:1', 'non-vegetarian:1'], 'diet facet: counts, most first, then by name');
select is(pg_temp.facet('{}', 'gender'), array['women:2', 'men:1'], 'gender facet');
select is(pg_temp.facet('{}', 'material'), array['brass:2', 'wood:1'], 'material facet merges Brass and brass');
select is(pg_temp.facet('{"diet":"Vegetarian"}', 'diet'), array['vegetarian:3', 'contains egg:1', 'non-vegetarian:1'], 'a facet ignores its own filter, so the other choices stay on offer');
select is(pg_temp.facet('{"diet":"Vegetarian"}', 'gender'), array['women:1'], 'but it follows the other filters: genders among the vegetarian products');
select is(pg_temp.facet('{"gender":"Women"}', 'material'), array['brass:1'], 'materials among the women products');
select is(pg_temp.facet('{"category_slug":"zqat-b"}', 'diet'), array['vegetarian:1'], 'the facets follow the category filter');
select is(pg_temp.facet('{"diet":"Vegan"}', 'gender'), '{}'::text[], 'an unknown choice leaves the other facets empty');
select is((api.search_products('zqat', '{}', null, 'relevance', 24, null) -> 'facets' -> 'attributes' -> 'diet' -> 0 ->> 'value_hi'), 'शाकाहारी',
          'the Hindi word of a choice comes with the facet value');
select ok((api.search_products('zqat', '{}', null, 'relevance', 24, null) -> 'facets' -> 'attributes') ?& array['diet', 'gender', 'material'],
          'the facet block always has the three keys');
select ok((api.search_products('zqat', '{}', null, 'relevance', 24, null) -> 'facets') ?& array['categories', 'origin', 'price', 'in_stock', 'brands', 'attributes'],
          'and the older facets are still there');

-- ---------- errors ----------
select throws_ok($$select api.search_products('zqat', jsonb_build_object('diet', repeat('x', 61)))$$, 'P0001', 'invalid_input', 'a value over 60 characters is refused');
select throws_ok($$select api.search_products('zqat', '{"material":["Brass"]}'::jsonb || jsonb_build_object('gender', repeat('y', 61)))$$, 'P0001', 'invalid_input', 'so is a long gender');
select lives_ok($$select api.search_products('zqat', '{"diet":7}')$$, 'a number is read as its text and matches nothing');

select * from finish();
rollback;
