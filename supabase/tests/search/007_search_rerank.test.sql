-- pgTAP: relevance reranking from approved config weights (0142, C-142).
-- Isolation: live listings are paused and categories deactivated first (rolled back), so only this file's rows can appear.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- privileges ----------
select has_function('api'::name, 'get_ranking_disclosure'::name, 'api.get_ranking_disclosure exists');
select is(has_function_privilege(r, 'api.get_ranking_disclosure()', 'EXECUTE'), true, r || ' may read the disclosure') from (values ('anon'), ('authenticated')) x(r);
select is(has_function_privilege('service_role', 'api.get_ranking_disclosure()', 'EXECUTE'), false, 'service_role may not');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where a.grantee = 0 and p.proname in ('get_ranking_disclosure', 'rank_config')), 0, 'none executable by PUBLIC');
select is(has_function_privilege(r, 'search.rank_config()', 'EXECUTE'), false, r || ' may not call search.rank_config') from (values ('anon'), ('authenticated')) x(r);

-- ---------- no row, no weight ----------
select is(search.rank_config(), '{"stock":0,"rating":0,"recency":0,"delivery":0,"rating_min_reviews":5,"recency_days":90}'::jsonb, 'no config row: every weight 0, developer defaults for K and D');
select is(api.get_ranking_disclosure(), '{"signals":[],"rating_min_reviews":null,"recency_days":null}'::jsonb, 'no weight: the disclosure lists no signal');

-- ---------- config rows: only approved, global, valid, whole, in range ----------
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('search.rank.weight_stock',    'global',      '10',  'int', tstzrange(now() - interval '1 hour', null, '[)'), '00000000-0000-7000-8000-000000000001', null,                                   'unapproved'),
  ('search.rank.weight_rating',   'global',      '150', 'int', tstzrange(now() - interval '1 hour', null, '[)'), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'out of range'),
  ('search.rank.weight_recency',  'category:x',  '20',  'int', tstzrange(now() - interval '1 hour', null, '[)'), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'wrong scope'),
  ('search.rank.weight_delivery', 'global',      '30',  'int', tstzrange(now() - interval '2 hour', now() - interval '1 hour', '[)'), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'expired'),
  ('search.rank.rating_min_reviews', 'global',   '0',   'int', tstzrange(now() - interval '1 hour', null, '[)'), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'below minimum'),
  ('search.rank.recency_days',    'global',      '"90"', 'text', tstzrange(now() - interval '1 hour', null, '[)'), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'a text, not a number');
select is(search.rank_config(), '{"stock":0,"rating":0,"recency":0,"delivery":0,"rating_min_reviews":5,"recency_days":90}'::jsonb,
          'unapproved, out of range, wrong scope, expired, below minimum and non-number rows are all ignored');
delete from platform.config_value where key like 'search.rank.%';

-- ---------- fixtures ----------
update catalog.listing  set status = 'paused' where status = 'live';
update catalog.category set active = false where active;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5ea60000-0000-7000-8000-000000000001', '0aa60000-0000-7000-8000-000000000001', 'Rank Shop A', 'rk-shop-a', 'B', '29', 'approved', now(), '0aa60000-0000-7000-8000-0000000000ff'),
  ('5ea60000-0000-7000-8000-000000000002', '0aa60000-0000-7000-8000-000000000002', 'Rank Shop B', 'rk-shop-b', 'B', '29', 'approved', now(), '0aa60000-0000-7000-8000-0000000000ff');
insert into parties.seller_delivery_settings (seller_id, modes) values ('5ea60000-0000-7000-8000-000000000002', '{SELF}');
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active) values
  ('2ea60000-0000-7000-8000-000000000002', '5ea60000-0000-7000-8000-000000000002', 'Zone B', '{560001}', true);
insert into catalog.category (id, parent_id, slug, name, sort_order, active) values ('ca5ea600-0000-7000-8000-000000000001', null, 'rk-cat', 'Rk Cat', 1, true);
-- five products with the same title (so the retrieval order is the product id order 1, 2, 3, 4, 5); products 1 to 4 belong to shop A, product 5 to shop B
insert into catalog.product (id, seller_id, category_id, title, attributes, hsn_code, origin_country, status)
  select ('d5ea6000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         case when n = 5 then '5ea60000-0000-7000-8000-000000000002' else '5ea60000-0000-7000-8000-000000000001' end::uuid,
         'ca5ea600-0000-7000-8000-000000000001', 'Zrank item', '{}', '6109', 'IN', 'published'
    from generate_series(1, 5) n;
-- products 1 to 4 are ready stock with none left (out of stock); product 5 is made to order (in stock)
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active)
  select ('c5ea6000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea6000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         'K' || n, '{}', case when n = 5 then 'made_to_order' else 'ready' end, case when n = 5 then 3 end, 200000, true from generate_series(1, 5) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
  select ('e5ea6000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ('d5ea6000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
         case when n = 5 then '5ea60000-0000-7000-8000-000000000002' else '5ea60000-0000-7000-8000-000000000001' end::uuid,
         'rk-p' || n, 'live', now() - interval '400 days' from generate_series(1, 5) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
  select ('c5ea6000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, 10000 * n, 200000,
         tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001' from generate_series(1, 5) n;
select search.refresh_product_docs(array(select id from catalog.product where id::text like 'd5ea6000-%'));

create function pg_temp.order_of(p_sort text default 'relevance', p_pin text default null, p_filters jsonb default '{}') returns text[]
language sql as $$
  select coalesce(array_agg(right(i ->> 'slug', 1) order by o), '{}')
    from jsonb_array_elements(api.search_products('zrank', p_filters, p_pin, p_sort, 24, null) -> 'items') with ordinality x(i, o) $$;
create function pg_temp.set_w(p_key text, p_val text) returns void language sql as $$
  delete from platform.config_value where key = p_key;
  insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
  values (p_key, 'global', p_val::jsonb, 'int', tstzrange(now() - interval '1 hour', null, '[)'), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'test') $$;
create function pg_temp.clear_w() returns void language sql as $$ delete from platform.config_value where key like 'search.rank.%' $$;

-- ---------- baseline: weights 0 ----------
select is(pg_temp.order_of(), array['1','2','3','4','5'], 'no weight: the retrieval order (equal titles: by product id)');
select is(jsonb_array_length(api.search_products('zrank') -> 'items'), 5, 'all five are found');

-- ---------- stock ----------
select pg_temp.set_w('search.rank.weight_stock', '100');
select is(pg_temp.order_of(), array['5','1','2','3','4'], 'stock weight 100: the in-stock product first, the rest keep their order');
select is(api.get_ranking_disclosure(), '{"signals":[{"key":"stock","weight":100}],"rating_min_reviews":null,"recency_days":null}'::jsonb, 'the disclosure lists the active signal');
select is(pg_temp.order_of('price_asc'), array['1','2','3','4','5'], 'the price sort is not touched');
select is(pg_temp.order_of('newest'), pg_temp.order_of('newest'), 'the newest sort is not touched');
select is(pg_temp.order_of('relevance', null, '{"in_stock_only":true}'), array['5'], 'filters still apply');
select pg_temp.clear_w();
select is(pg_temp.order_of(), array['1','2','3','4','5'], 'removing the row restores the order at once');

-- ---------- rating ----------
insert into reviews.rating_summary (product_id, review_count, rating_sum) values
  ('d5ea6000-0000-7000-8000-000000000002', 1, 5),     -- 5.0 but one review: scaled by 1/5
  ('d5ea6000-0000-7000-8000-000000000003', 10, 48),   -- 4.8 with enough reviews: (4.8 - 1) / 4 = 0.95
  ('d5ea6000-0000-7000-8000-000000000004', 0, 0);     -- a row with no published review: no boost
select pg_temp.set_w('search.rank.weight_rating', '100');
select is(pg_temp.order_of(), array['3','2','1','4','5'], 'rating weight 100: well-reviewed first, one review counts a fifth, none gets no boost and no penalty');
select pg_temp.set_w('search.rank.rating_min_reviews', '1');
select is(pg_temp.order_of(), array['2','3','1','4','5'], 'with K = 1 the single 5-star review counts in full (1.00 against 0.95)');
select is(api.get_ranking_disclosure() ->> 'rating_min_reviews', '1', 'the disclosure names K when the rating signal is on');
select pg_temp.clear_w();

-- ---------- recency ----------
update catalog.listing set published_at = now() - interval '1 day' where id = 'e5ea6000-0000-7000-8000-000000000004';
update catalog.listing set published_at = now() - interval '46 days' where id = 'e5ea6000-0000-7000-8000-000000000003';
select pg_temp.set_w('search.rank.weight_recency', '100');
select is(pg_temp.order_of(), array['4','3','1','2','5'], 'recency weight 100 (D = 90): yesterday first, 46 days next, older than D gets nothing');
select pg_temp.set_w('search.rank.recency_days', '10');
select is(pg_temp.order_of(), array['4','1','2','3','5'], 'with D = 10 a 46-day-old product gets nothing');
select is(api.get_ranking_disclosure() ->> 'recency_days', '10', 'the disclosure names D when the recency signal is on');
select pg_temp.clear_w();

-- ---------- delivery ----------
select pg_temp.set_w('search.rank.weight_delivery', '100');
select is(pg_temp.order_of('relevance', '560001'), array['5','1','2','3','4'], 'delivery weight 100 with a pincode the shop serves: that shop first');
select is(pg_temp.order_of('relevance', null), array['1','2','3','4','5'], 'no pincode: the signal is 0');
select is(pg_temp.order_of('relevance', 'nonsense'), array['1','2','3','4','5'], 'a bad pincode is ignored (no error), the signal is 0');
select is(pg_temp.order_of('relevance', '110001'), array['1','2','3','4','5'], 'a pincode nobody serves: no boost');
select is(pg_temp.order_of('relevance', '560001', '{"deliverable_only":true}'), array['5'], 'with the filter too');
select pg_temp.clear_w();

-- ---------- two signals together, paging ----------
select pg_temp.set_w('search.rank.weight_stock', '100');
select pg_temp.set_w('search.rank.weight_rating', '100');
select is(pg_temp.order_of(), array['3','5','2','1','4'], 'stock and rating add up (3: 0.95 + 0; 5: 1.00; 2: 0.2; the others 0)') ;
with p1 as (select api.search_products('zrank', '{}', null, 'relevance', 2, null) r),
     p2 as (select api.search_products('zrank', '{}', null, 'relevance', 2, (select r ->> 'next_cursor' from p1)) r),
     p3 as (select api.search_products('zrank', '{}', null, 'relevance', 2, (select r ->> 'next_cursor' from p2)) r)
select is((select array_agg(right(i ->> 'slug', 1) order by o) from (select i, row_number() over () o from (
              select jsonb_array_elements(r -> 'items') i from p1 union all select jsonb_array_elements(r -> 'items') from p2 union all select jsonb_array_elements(r -> 'items') from p3) q) w),
          array['3','5','2','1','4'], 'paging with ranking walks the whole set once, in order');
select is((select array_agg(k order by k) from jsonb_object_keys(api.search_products('zrank')) k), array['currency','facets','has_more','items','next_cursor','query','tax_mode'], 'top-level keys unchanged');
select is((select array_agg(k order by k) from jsonb_object_keys(api.search_products('zrank') -> 'items' -> 0) k),
          array['category','image','in_stock','listing_id','mrp_paise','price_paise','product_id','seller','slug','title'], 'item keys unchanged (the boost is never shown)');
select is(api.get_ranking_disclosure() -> 'signals', '[{"key":"stock","weight":100},{"key":"rating","weight":100}]'::jsonb, 'the disclosure lists the active signals in a fixed order');
select pg_temp.clear_w();

select * from finish();
rollback;
