-- pgTAP: the brand filter and the sort by rating (0156, C-156).
-- Isolation: live listings are paused and categories deactivated first (rolled back), so only this file's rows can appear.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures ----------
update catalog.listing  set status = 'paused' where status = 'live';
update catalog.category set active = false where active;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('5ea60000-0000-7000-8000-000000000001', '0aa60000-0000-7000-8000-000000000001', 'Brand Shop', 'br-shop', 'B', '29', 'approved',
        now(), '0aa60000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('ca5ea600-0000-7000-8000-000000000001', null, 'br-cat-a', 'Br Cat A', 1, true),
  ('ca5ea600-0000-7000-8000-000000000002', null, 'br-cat-b', 'Br Cat B', 2, true);
insert into catalog.brand (id, name, verified) values
  ('b5ea6000-0000-7000-8000-000000000001', 'Alpha Weaves', false),
  ('b5ea6000-0000-7000-8000-000000000002', 'Beta Pottery', false);
-- 1 Alpha 4.8 (10)   2 Alpha 4.7 (3)   3 no brand 5.0 (1)   4 no brand, no rating row   5 Beta 4.0 (5)   6 Beta, row with no review   7 Alpha 4.8 (20), category B
insert into catalog.product (id, seller_id, category_id, brand_id, title, attributes, hsn_code, origin_country, status)
  select ('d5ea6000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, '5ea60000-0000-7000-8000-000000000001',
         case when n = 7 then 'ca5ea600-0000-7000-8000-000000000002' else 'ca5ea600-0000-7000-8000-000000000001' end::uuid,
         case when n in (1, 2, 7) then 'b5ea6000-0000-7000-8000-000000000001' when n in (5, 6) then 'b5ea6000-0000-7000-8000-000000000002' end::uuid,
         'Zqbr item ' || n, '{}', '6109', 'IN', 'published' from generate_series(1, 7) n;
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active)
  select ('c5ea6000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea6000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         'B' || n, '{}', 'made_to_order', 3, 200000, true from generate_series(1, 7) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
  select ('e5ea6000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea6000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         '5ea60000-0000-7000-8000-000000000001', 'br-l' || n, 'live', now() - n * interval '1 hour' from generate_series(1, 7) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
  select ('c5ea6000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, 10000 * n, 200000,
         tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001' from generate_series(1, 7) n;
insert into reviews.rating_summary (product_id, review_count, rating_sum) values
  ('d5ea6000-0000-7000-8000-000000000001', 10, 48), ('d5ea6000-0000-7000-8000-000000000002', 3, 14),
  ('d5ea6000-0000-7000-8000-000000000003', 1, 5),   ('d5ea6000-0000-7000-8000-000000000005', 5, 20),
  ('d5ea6000-0000-7000-8000-000000000006', 0, 0),   ('d5ea6000-0000-7000-8000-000000000007', 20, 96);
select search.refresh_product_docs(array(select id from catalog.product where id::text like 'd5ea6000-%'));

create function pg_temp.slugs(p_filters jsonb, p_sort text default 'relevance') returns text[]
language sql as $$
  select coalesce(array_agg(i ->> 'slug' order by o), '{}')
    from jsonb_array_elements(api.search_products('zqbr', p_filters, null, p_sort, 24, null) -> 'items') with ordinality t(i, o) $$;

set local role anon;

-- ---------- sort by rating ----------
select is(pg_temp.slugs('{}', 'rating'), array['br-l3', 'br-l7', 'br-l1', 'br-l2', 'br-l5', 'br-l6', 'br-l4'],
          'rating: 5.0, then 4.8 with 20 reviews before 4.8 with 10, 4.7, 4.0; then the unrated (a row with no review counts as unrated), highest listing id first');
select is(cardinality(pg_temp.slugs('{}', 'rating')), 7, 'rating: every product is listed, rated or not');
select is(pg_temp.slugs('{"min_rating":4}', 'rating'), array['br-l3', 'br-l7', 'br-l1', 'br-l2', 'br-l5'], 'rating sort with the rating filter');
select is(pg_temp.slugs('{"brand":"alpha weaves"}', 'rating'), array['br-l7', 'br-l1', 'br-l2'], 'rating sort with the brand filter');
select is(cardinality(pg_temp.slugs('{"in_stock_only":true}', 'rating')), 7, 'rating sort with the stock filter (made-to-order items count as in stock)');
select is(pg_temp.slugs('{"price_max_paise":30000}', 'rating'), array['br-l3', 'br-l1', 'br-l2'], 'rating sort with a price filter');
-- keyset paging walks the same order
select is((select array_agg(s order by o) from (
             select (i ->> 'slug') s, row_number() over () o from jsonb_array_elements(
               api.search_products('zqbr', '{}', null, 'rating', 3, null) -> 'items') i) x), array['br-l3', 'br-l7', 'br-l1'], 'page 1 of 3');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('zqbr', '{}', null, 'rating', 3,
             api.search_products('zqbr', '{}', null, 'rating', 3, null) ->> 'next_cursor') -> 'items') i), array['br-l2', 'br-l5', 'br-l6'], 'page 2 follows the cursor');
select is((select array_agg(i ->> 'slug') from jsonb_array_elements(api.search_products('zqbr', '{}', null, 'rating', 3,
             api.search_products('zqbr', '{}', null, 'rating', 3,
               api.search_products('zqbr', '{}', null, 'rating', 3, null) ->> 'next_cursor') ->> 'next_cursor') -> 'items') i), array['br-l4'], 'page 3 holds the last one');
select throws_ok($$select api.search_products('zqbr', '{}', null, 'rating', 3, api.search_products('zqbr', '{}', null, 'price_asc', 3, null) ->> 'next_cursor')$$,
                 'P0001', 'invalid_input', 'a cursor made for another sort is refused');
select throws_ok($$select api.search_products('zqbr', '{}', null, 'rating_desc')$$, 'P0001', 'invalid_input', 'an unknown sort is still refused');

-- ---------- brand filter ----------
select is(pg_temp.slugs('{"brand":"Alpha Weaves"}'), (select array(select x from unnest(pg_temp.slugs('{"brand":"Alpha Weaves"}')) x order by x)),
          'brand filter returns a list');
select is((select array_agg(x order by x) from unnest(pg_temp.slugs('{"brand":"Alpha Weaves"}')) x), array['br-l1', 'br-l2', 'br-l7'], 'brand: Alpha Weaves');
select is((select array_agg(x order by x) from unnest(pg_temp.slugs('{"brand":"  ALPHA weaves "}')) x), array['br-l1', 'br-l2', 'br-l7'], 'brand: case and spaces around do not matter');
select is((select array_agg(x order by x) from unnest(pg_temp.slugs('{"brand":"Beta Pottery"}')) x), array['br-l5', 'br-l6'], 'brand: Beta Pottery');
select is(pg_temp.slugs('{"brand":"No Such Brand"}'), '{}'::text[], 'an unknown brand matches nothing (it is not an error)');
select is(cardinality(pg_temp.slugs('{"brand":""}')), 7, 'an empty brand is no filter');
select is(cardinality(pg_temp.slugs('{"brand":"   "}')), 7, 'a blank brand is no filter');
select is(cardinality(pg_temp.slugs('{"brand":"Alpha%"}')), 0, 'a percent sign is a plain character (no pattern matching)');
select is(cardinality(pg_temp.slugs('{"brand":"Alpha'' or 1=1 --"}')), 0, 'a quote is a plain character');
select throws_ok($$select api.search_products('zqbr', jsonb_build_object('brand', repeat('a', 101)))$$, 'P0001', 'invalid_input', 'a brand over 100 characters is refused');
select is(cardinality(pg_temp.slugs('{"brand":5}')), 0, 'a number as brand is read as the text 5 and matches nothing');
select is((select array_agg(x order by x) from unnest(pg_temp.slugs('{"brand":"Alpha Weaves","category_slug":"br-cat-a"}')) x), array['br-l1', 'br-l2'], 'brand with a category filter');
select is((select array_agg(x order by x) from unnest(pg_temp.slugs('{"brand":"Alpha Weaves","min_rating":4}')) x), array['br-l1', 'br-l2', 'br-l7'], 'brand with the rating filter');

-- ---------- facets ----------
select is(api.search_products('zqbr') -> 'facets' -> 'brands', '[{"name": "Alpha Weaves", "count": 3}, {"name": "Beta Pottery", "count": 2}]'::jsonb,
          'brand facet: names and counts, products with no brand are not counted');
select is(api.search_products('zqbr', '{"brand":"Beta Pottery"}') -> 'facets' -> 'brands', '[{"name": "Alpha Weaves", "count": 3}, {"name": "Beta Pottery", "count": 2}]'::jsonb,
          'brand facet ignores the brand filter itself, so the other brands stay on offer');
select is(api.search_products('zqbr', '{"category_slug":"br-cat-b"}') -> 'facets' -> 'brands', '[{"name": "Alpha Weaves", "count": 1}]'::jsonb,
          'brand facet follows the other filters (category)');
select is((select jsonb_agg(c ->> 'slug' order by c ->> 'slug') from jsonb_array_elements(api.search_products('zqbr', '{"brand":"Beta Pottery"}') -> 'facets' -> 'categories') c),
          '["br-cat-a"]'::jsonb, 'category facet follows the brand filter');
select is(api.search_products('zqbr', '{"brand":"Beta Pottery"}') -> 'facets' -> 'price', '{"min": 50000, "max": 60000}'::jsonb, 'price facet follows the brand filter');
select is(api.search_products('zqbr', '{"brand":"Beta Pottery"}') -> 'facets' -> 'in_stock', '{"in": 2, "out": 0}'::jsonb, 'stock facet follows the brand filter');
select is(api.search_products('zqbr', '{"brand":"No Such Brand"}') -> 'facets' -> 'brands', '[{"name": "Alpha Weaves", "count": 3}, {"name": "Beta Pottery", "count": 2}]'::jsonb,
          'an unknown brand still shows the brands that exist, so the shopper can change it');
select is(api.search_products('zqbr', '{}', null, 'rating') -> 'facets' -> 'brands' -> 0 ->> 'name', 'Alpha Weaves', 'brand facet is the same under another sort');
reset role;

-- ---------- the optional minimum of reviews for the rating sort (approved config row only) ----------
select is(search.rating_sort_min_reviews(), 1, 'no row: one review is enough');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('search.sort.rating_min_reviews', 'global', '5', 'int', tstzrange(now() - interval '1 hour', null, '[)'), '00000000-0000-7000-8000-000000000001', null, 'unapproved');
select is(search.rating_sort_min_reviews(), 1, 'an unapproved row is ignored');
delete from platform.config_value where key = 'search.sort.rating_min_reviews';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('search.sort.rating_min_reviews', 'global', '500', 'int', tstzrange(now() - interval '1 hour', null, '[)'), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'out of range');
select is(search.rating_sort_min_reviews(), 1, 'a value out of range is ignored');
delete from platform.config_value where key = 'search.sort.rating_min_reviews';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('search.sort.rating_min_reviews', 'global', '5', 'int', tstzrange(now() - interval '1 hour', null, '[)'), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'ok');
select is(search.rating_sort_min_reviews(), 5, 'an approved row counts');
set local role anon;
select is(pg_temp.slugs('{}', 'rating'), array['br-l7', 'br-l1', 'br-l5', 'br-l6', 'br-l4', 'br-l3', 'br-l2'],
          'with a minimum of 5 reviews the products with fewer (br-l3 with 1, br-l2 with 3) join the unrated, and are still listed');
reset role;

-- ---------- privileges ----------
select is(has_function_privilege('anon', 'search.rating_sort_min_reviews()', 'EXECUTE'), false, 'the config reader is not callable from outside');

select * from finish();
rollback;
