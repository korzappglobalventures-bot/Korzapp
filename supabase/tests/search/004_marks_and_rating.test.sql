-- pgTAP: the Verified Maker mark read (0123, C-127) and the search rating filter (0124, C-128).
-- Isolation: live listings are paused and categories deactivated first (rolled back), so only this file's rows can appear.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures ----------
update catalog.listing  set status = 'paused' where status = 'live';
update catalog.category set active = false where active;

insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
select ('5ea20000-0000-7000-8000-00000000000' || n)::uuid, ('0aa20000-0000-7000-8000-00000000000' || n)::uuid,
       'Mark Shop ' || n, 'mk-shop-' || n, 'B', '29', case when n = 6 then 'suspended' else 'approved' end,
       now(), '0aa20000-0000-7000-8000-0000000000ff'
  from generate_series(1, 7) n;
-- 1 valid until tomorrow, 2 expired yesterday, 3 revoked, 4 only pending, 5 no row at all, 6 valid but suspended, 7 passed with no end date
insert into parties.seller_maker_verification (id, seller_id, method, status, badge_valid_to) values
  ('3ea20000-0000-7000-8000-000000000001', '5ea20000-0000-7000-8000-000000000001', 'sample_review', 'passed', (now() at time zone 'Asia/Kolkata')::date + 1),
  ('3ea20000-0000-7000-8000-000000000002', '5ea20000-0000-7000-8000-000000000002', 'sample_review', 'passed', (now() at time zone 'Asia/Kolkata')::date - 1),
  ('3ea20000-0000-7000-8000-000000000003', '5ea20000-0000-7000-8000-000000000003', 'sample_review', 'revoked', (now() at time zone 'Asia/Kolkata')::date + 30),
  ('3ea20000-0000-7000-8000-000000000004', '5ea20000-0000-7000-8000-000000000004', 'sample_review', 'pending', null),
  ('3ea20000-0000-7000-8000-000000000006', '5ea20000-0000-7000-8000-000000000006', 'sample_review', 'passed', (now() at time zone 'Asia/Kolkata')::date + 30),
  ('3ea20000-0000-7000-8000-000000000007', '5ea20000-0000-7000-8000-000000000007', 'sample_review', 'passed', null);

-- ---------- api.maker_marks ----------
select has_function('api'::name, 'maker_marks'::name, array['text[]'], 'api.maker_marks exists');
select is(has_function_privilege(r, 'api.maker_marks(text[])', 'EXECUTE'), true, r || ' may call maker_marks') from (values ('anon'), ('authenticated')) x(r);
select is(has_function_privilege('service_role', 'api.maker_marks(text[])', 'EXECUTE'), false, 'service_role may not');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where a.grantee = 0 and p.proname = 'maker_marks'), 0, 'not executable by PUBLIC');
select is(api.maker_marks(array['mk-shop-1','mk-shop-2','mk-shop-3','mk-shop-4','mk-shop-5','mk-shop-6','mk-shop-7','no-such-shop']),
          '["mk-shop-1"]'::jsonb, 'only the currently valid badge of an approved seller is returned');
select is(api.maker_marks('{}'), '[]'::jsonb, 'empty list gives an empty array');
select is(jsonb_typeof(api.maker_marks(array['mk-shop-1'])), 'array', 'the answer is an array of slugs (no object, no seller id)');
select is(api.maker_marks(array['mk-shop-1','mk-shop-1']), '["mk-shop-1"]'::jsonb, 'a repeated slug is returned once');
select throws_ok($$select api.maker_marks(null)$$, 'P0001', 'invalid_input', 'null is invalid_input');
select throws_ok($$select api.maker_marks(array_fill('mk-shop-1'::text, array[101]))$$, 'P0001', 'invalid_input', 'more than 100 slugs is invalid_input');
-- the same rule as the shop page
select is((api.maker_marks(array[s.slug]) @> to_jsonb(s.slug)), (api.get_shop(s.slug) ->> 'verified_maker')::boolean,
          'same answer as api.get_shop for ' || s.slug)
  from parties.seller s where s.slug in ('mk-shop-1','mk-shop-2','mk-shop-3','mk-shop-4','mk-shop-5','mk-shop-7');

-- ---------- rating filter ----------
insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('ca5ea200-0000-7000-8000-000000000001', null, 'mk-cat', 'Mk Cat', 1, true);
insert into catalog.product (id, seller_id, category_id, title, attributes, hsn_code, origin_country, status)
  select ('d5ea2000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, '5ea20000-0000-7000-8000-000000000001',
         'ca5ea200-0000-7000-8000-000000000001', 'Zqrate item ' || n, '{}', '6109', 'IN', 'published'
    from generate_series(1, 5) n;
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active)
  select ('c5ea2000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea2000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         'R' || n, '{}', 'made_to_order', 3, 200000, true from generate_series(1, 5) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
  select ('e5ea2000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea2000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         '5ea20000-0000-7000-8000-000000000001', 'mk-r' || n, 'live', now() - n * interval '1 hour' from generate_series(1, 5) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
  select ('c5ea2000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, 10000 * n, 200000,
         tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001' from generate_series(1, 5) n;
-- item 1: 4.50 (2 reviews)   item 2: 3.96 (25 reviews, shown as 4.0)   item 3: 3.00   item 4: no summary row   item 5: a row with no published review
insert into reviews.rating_summary (product_id, review_count, rating_sum) values
  ('d5ea2000-0000-7000-8000-000000000001', 2, 9), ('d5ea2000-0000-7000-8000-000000000002', 25, 99),
  ('d5ea2000-0000-7000-8000-000000000003', 4, 12), ('d5ea2000-0000-7000-8000-000000000005', 0, 0);
select search.refresh_product_docs(array(select id from catalog.product where id::text like 'd5ea2000-%'));

create function pg_temp.titles(p_filters jsonb, p_sort text default 'relevance') returns text[]
language sql as $$
  select coalesce(array_agg(i ->> 'title' order by i ->> 'title'), '{}')
    from jsonb_array_elements(api.search_products('zqrate', p_filters, null, p_sort, 24, null) -> 'items') i $$;

select is(cardinality(pg_temp.titles('{}')), 5, 'unfiltered: every product, rated or not');
select is(pg_temp.titles('{"min_rating":4}'), array['Zqrate item 1', 'Zqrate item 2'], '4 and up: 4.50 and 3.96 (shown as 4.0); no review, none');
select is(pg_temp.titles('{"min_rating":3}'), array['Zqrate item 1', 'Zqrate item 2', 'Zqrate item 3'], '3 and up');
select is(pg_temp.titles('{"min_rating":1}'), array['Zqrate item 1', 'Zqrate item 2', 'Zqrate item 3'], '1 and up still leaves out products with no published review');
select is(pg_temp.titles('{"min_rating":4,"price_max_paise":5000}'), '{}'::text[], 'composes with the price filter');
select is(pg_temp.titles('{"min_rating":4,"price_min_paise":20000}'), array['Zqrate item 2'], 'composes with the price filter (2)');
select is(pg_temp.titles('{"min_rating":3,"in_stock_only":true,"category_slug":"mk-cat"}'),
          array['Zqrate item 1', 'Zqrate item 2', 'Zqrate item 3'], 'composes with stock and category');
select is(pg_temp.titles('{"min_rating":3}', 'price_desc'), array['Zqrate item 1', 'Zqrate item 2', 'Zqrate item 3'], 'works with a sort');
select is((api.search_products('zqrate', '{"min_rating":3}', null, 'price_desc', 24, null) -> 'items' -> 0 ->> 'title'), 'Zqrate item 3', 'and the sort order is kept');
select throws_ok(format($$select api.search_products('zqrate', '{"min_rating":%s}', null, 'relevance', 24, null)$$, v), 'P0001', 'invalid_input', 'min_rating ' || v || ' is invalid_input')
  from (values ('0'), ('5'), ('-1'), ('4.5'), ('"x"'), ('true')) x(v);
-- paging: one per page, keyset after the filter, no repeat and no gap
with p1 as (select api.search_products('zqrate', '{"min_rating":3}', null, 'price_asc', 1, null) r),
     p2 as (select api.search_products('zqrate', '{"min_rating":3}', null, 'price_asc', 1, (select r ->> 'next_cursor' from p1)) r),
     p3 as (select api.search_products('zqrate', '{"min_rating":3}', null, 'price_asc', 1, (select r ->> 'next_cursor' from p2)) r)
select is(array[(select r -> 'items' -> 0 ->> 'title' from p1), (select r -> 'items' -> 0 ->> 'title' from p2), (select r -> 'items' -> 0 ->> 'title' from p3)],
          array['Zqrate item 1', 'Zqrate item 2', 'Zqrate item 3'], 'paging walks the filtered set in order')
  where (select (r ->> 'has_more')::boolean from p1) and (select (r ->> 'has_more')::boolean from p2) and not (select (r ->> 'has_more')::boolean from p3);
-- facets follow the filter
select is((api.search_products('zqrate', '{"min_rating":4}', null, 'relevance', 24, null) -> 'facets' -> 'in_stock' ->> 'in')::int, 2, 'facet count follows the filter');
select is((api.search_products('zqrate', '{}', null, 'relevance', 24, null) -> 'facets' -> 'in_stock' ->> 'in')::int, 5, 'and is unchanged without it');
-- key contract: unchanged
select is((select array_agg(k order by k) from jsonb_object_keys(api.search_products('zqrate', '{"min_rating":4}', null, 'relevance', 24, null)) k),
          array['currency','facets','has_more','items','next_cursor','query','tax_mode'], 'top-level keys unchanged');
select is((select array_agg(k order by k) from jsonb_object_keys(api.search_products('zqrate', '{"min_rating":4}', null, 'relevance', 24, null) -> 'items' -> 0) k),
          array['category','image','in_stock','listing_id','mrp_paise','price_paise','product_id','seller','slug','title'], 'item keys unchanged');
select is((select array_agg(k order by k) from jsonb_object_keys(api.search_products('zqrate', '{}', null, 'relevance', 24, null) -> 'facets') k),
          array['attributes','brands','categories','in_stock','origin','price'], 'facet keys: the four of 0050, brands (0156) and attributes (0283)');

select * from finish();
rollback;
