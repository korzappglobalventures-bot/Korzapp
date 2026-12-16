-- 0142_search_rerank: relevance reranking from signals the database really has, weights from approved config rows. docs/DBSCHEMA.md C-142.
-- Depends on 0141 (search.search_products, the LATEST text), 0077 (reviews.rating_summary), 0002 (platform.config_value).
--
-- WHAT IT DOES. With sort = relevance the score of every candidate (the retrieval score, 0050) is multiplied by (1 + boost), where
--   boost = ( w_stock * [in stock] + w_rating * rating + w_recency * recency + w_delivery * [shop delivers to the pincode] ) / 100
--   [in stock]  = 1 when the product can be bought now (made to order counts), else 0
--   rating      = (average - 1) / 4 scaled by min(reviews, K) / K, from PUBLISHED reviews only; no published review = 0 (no boost, never a penalty)
--   recency     = max(0, 1 - whole days since publication / D)
--   [delivers]  = 1 when parties.delivery_offer gives SELF inside an active zone for the visitor's pincode, else 0 (0 without a pincode)
-- Every weight is an integer 0 to 100 (percent), read from an APPROVED, global, currently valid platform.config_value row:
--   search.rank.weight_stock, search.rank.weight_rating, search.rank.weight_recency, search.rank.weight_delivery   NO row = 0   [TBD, client]
--   search.rank.rating_min_reviews (K, default 5, 1 to 100), search.rank.recency_days (D, default 90, 1 to 365)     developer defaults
-- A value that is not a whole number in range is IGNORED (treated as no row). NO weight is seeded: with no rows every boost is 0 and
-- the order, the scores and the cursors are exactly what 0141 gave. Only the relevance sort is touched; price and newest sorts, filters,
-- facets, paging and the response keys are unchanged. There is no paid-placement input anywhere in this function.
--
--   search.rank_config()              the effective numbers above as jsonb (internal)
--   api.get_ranking_disclosure()      what the public "How we rank" page may say: the signals whose weight is above 0 (public, anon + authenticated)
-- search.search_products is replaced from its 0141 text with the SAME signature, owner and grants. A weight change between two page loads of
-- one search can move a product between pages (the cursor holds the score at the time), like a price change does.
set lock_timeout = '5s';

create function search.rank_config() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
begin
  select coalesce(jsonb_object_agg(z.k, z.v), '{}'::jsonb) into v
    from (select distinct on (c.key) c.key as k, (c.value #>> '{}')::int as v
            from platform.config_value c
           where c.key in ('search.rank.weight_stock', 'search.rank.weight_rating', 'search.rank.weight_recency', 'search.rank.weight_delivery',
                           'search.rank.rating_min_reviews', 'search.rank.recency_days')
             and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
             and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,6}$'
           order by c.key, lower(c.valid) desc, c.id desc) z;
  return jsonb_build_object(
    'stock',    case when (v ->> 'search.rank.weight_stock')::int    between 0 and 100 then (v ->> 'search.rank.weight_stock')::int    else 0 end,
    'rating',   case when (v ->> 'search.rank.weight_rating')::int   between 0 and 100 then (v ->> 'search.rank.weight_rating')::int   else 0 end,
    'recency',  case when (v ->> 'search.rank.weight_recency')::int  between 0 and 100 then (v ->> 'search.rank.weight_recency')::int  else 0 end,
    'delivery', case when (v ->> 'search.rank.weight_delivery')::int between 0 and 100 then (v ->> 'search.rank.weight_delivery')::int else 0 end,
    'rating_min_reviews', case when (v ->> 'search.rank.rating_min_reviews')::int between 1 and 100 then (v ->> 'search.rank.rating_min_reviews')::int else 5 end,
    'recency_days',       case when (v ->> 'search.rank.recency_days')::int       between 1 and 365 then (v ->> 'search.rank.recency_days')::int       else 90 end);
end $$;

create function api.get_ranking_disclosure() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb := search.rank_config();
  s jsonb := '[]'::jsonb;
  k text;
begin
  foreach k in array array['stock', 'rating', 'recency', 'delivery'] loop
    if (v ->> k)::int > 0 then
      s := s || jsonb_build_object('key', k, 'weight', (v ->> k)::int);
    end if;
  end loop;
  return jsonb_build_object(
    'signals', s,
    'rating_min_reviews', case when (v ->> 'rating')::int > 0 then (v ->> 'rating_min_reviews')::int end,
    'recency_days',       case when (v ->> 'recency')::int > 0 then (v ->> 'recency_days')::int end);
end $$;

create or replace function search.search_products(p_query text, p_filters jsonb default '{}'::jsonb, p_pincode text default null,
                                       p_sort text default 'relevance', p_limit int default 24, p_after text default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  c_max_limit constant int := 60;
  v_t0        timestamptz := clock_timestamp();
  v_limit     int;
  v_query     text;
  v_key       text;
  v_bq        jsonb;
  v_cat_slug  text;
  v_cat_ids   uuid[];
  v_pmin      bigint;
  v_pmax      bigint;
  v_origin    text;
  v_stock_only boolean := false;
  v_minr      int;
  v_deliv     boolean := false;
  v_pin       text;
  v_rank      jsonb;
  v_ws        int;
  v_wr        int;
  v_wt        int;
  v_wd        int;
  v_rk        int;
  v_rdays     int;
  v_ranked    boolean;
  v_asc       boolean;
  v_cur       jsonb;
  v_cur_sk    float8;
  v_cur_id    uuid;
  v_split     boolean;
  v_items     jsonb;
  v_has_more  boolean;
  v_last_sk   float8;
  v_last_id   uuid;
  v_cats      jsonb;
  v_origins   jsonb;
  v_pfmin     bigint;
  v_pfmax     bigint;
  v_in        int;
  v_out       int;
  v_count     int;
  v_cursor    text;
  v_tsq       text;
begin
  -- ---- validate ----
  if p_query is null or btrim(p_query) = '' or p_limit is null or p_limit < 1
     or p_sort is null or p_sort not in ('relevance', 'price_asc', 'price_desc', 'newest')
     or (p_filters is not null and jsonb_typeof(p_filters) <> 'object') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, c_max_limit);
  v_query := left(btrim(p_query), 200);
  v_asc := (p_sort = 'price_asc');
  p_filters := coalesce(p_filters, '{}'::jsonb);
  begin
    v_cat_slug   := nullif(btrim(p_filters ->> 'category_slug'), '');
    v_pmin       := (p_filters ->> 'price_min_paise')::bigint;
    v_pmax       := (p_filters ->> 'price_max_paise')::bigint;
    v_origin     := nullif(upper(btrim(p_filters ->> 'origin_country')), '');
    v_stock_only := coalesce((p_filters ->> 'in_stock_only')::boolean, false);
    v_minr       := (p_filters ->> 'min_rating')::int;
    v_deliv      := coalesce((p_filters ->> 'deliverable_only')::boolean, false);
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'invalid_input' using errcode = 'P0001';
  end;
  if (v_origin is not null and v_origin !~ '^[A-Z]{2}$') or coalesce(v_pmin, 0) < 0 or coalesce(v_pmax, 0) < 0
     or (v_minr is not null and v_minr not between 1 and 4) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  -- "deliverable only" needs a real pincode; without the filter the pincode is still ignored (as before)
  v_pin := case when btrim(p_pincode) ~ '^[1-9][0-9]{5}$' then btrim(p_pincode) end;   -- a bad pincode is ignored unless the filter needs it
  if v_deliv and v_pin is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  -- ranking weights (approved config rows only; none today, so all are 0 and the order is the retrieval score as before)
  v_rank  := search.rank_config();
  v_ws    := (v_rank ->> 'stock')::int;
  v_wr    := (v_rank ->> 'rating')::int;
  v_wt    := (v_rank ->> 'recency')::int;
  v_wd    := case when v_pin is null then 0 else (v_rank ->> 'delivery')::int end;
  v_rk    := (v_rank ->> 'rating_min_reviews')::int;
  v_rdays := (v_rank ->> 'recency_days')::int;
  v_ranked := p_sort = 'relevance' and (v_ws + v_wr + v_wt + v_wd) > 0;

  if p_after is not null then
    begin
      v_cur := convert_from(decode(translate(p_after, '-_', '+/') || repeat('=', (4 - char_length(p_after) % 4) % 4), 'base64'), 'UTF8')::jsonb;
      if v_cur ->> 's' is distinct from p_sort then raise exception 'x'; end if;
      v_cur_sk := (v_cur ->> 'k')::float8;
      v_cur_id := (v_cur ->> 'id')::uuid;
    exception when others then
      raise exception 'invalid_input' using errcode = 'P0001';
    end;
  end if;

  if v_cat_slug is not null then
    with recursive tree as (
      select c.id from catalog.category c where c.slug = v_cat_slug and c.active
      union
      select c.id from catalog.category c join tree t on c.parent_id = t.id where c.active
    )
    select array_agg(t.id) into v_cat_ids from tree t;
    if v_cat_ids is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  end if;

  -- ---- normalise ----
  v_key := search.phonetic(v_query);
  v_bq  := search.build_query(v_key);
  v_split := (v_cat_ids is not null or v_origin is not null);

  if v_bq is null then                                   -- nothing searchable (only punctuation)
    return jsonb_build_object(
      'tax_mode', 'placeholder_no_gst', 'currency', 'INR',
      'query', jsonb_build_object('raw', v_query, 'normalized', v_key),
      'items', '[]'::jsonb, 'has_more', false, 'next_cursor', null,
      'facets', jsonb_build_object('categories', '[]'::jsonb, 'origin', '[]'::jsonb, 'price', null,
                                   'in_stock', jsonb_build_object('in', 0, 'out', 0)));
  end if;
  v_tsq := v_bq ->> 'tsq';

  -- ---- retrieve, join live data, filter, facet, page ----
  with c as materialized (
    select x.* from search.candidates(v_tsq, v_bq ->> 'tsq_or', v_key, v_cat_ids, v_origin) x
     where (v_minr is null or exists (select 1 from reviews.rating_summary rs where rs.product_id = x.pid and rs.review_count > 0
                                              and round(rs.rating_sum::numeric / rs.review_count, 1) >= v_minr))
  ),
  pc as materialized (
    select x.* from search.candidates(v_tsq, v_bq ->> 'tsq_or', v_key, null, null) x
     where v_split and (v_minr is null or exists (select 1 from reviews.rating_summary rs where rs.product_id = x.pid and rs.review_count > 0
                                              and round(rs.rating_sum::numeric / rs.review_count, 1) >= v_minr))
  ),
  -- Delivery to the visitor's pincode (0141): ONE answer per distinct seller of the candidate window (search.delivery_states, the set-based form
  -- of parties.delivery_offer); SELF inside a zone and SELF with no zones set count as deliverable, PICKUP alone does not.
  dst as materialized (
    select x.seller_id as sid, x.state as st
      from search.delivery_states(
             case when v_pin is not null and (v_deliv or (v_ranked and v_wd > 0))
                  then array(select d.seller_id from search.product_doc d where d.product_id in (select pid from c)
                             union
                             select d.seller_id from search.product_doc d where d.product_id in (select pid from pc))
                  else '{}'::uuid[] end, v_pin) x
  ),
  live as materialized (
    select l.*, c.score
      from search.live_rows((select array_agg(pid) from c)) l
      join c on c.pid = l.product_id
     where not v_deliv or l.seller_id in (select d.sid from dst d where d.st in ('delivers', 'area_unlisted'))
  ),
  filt as materialized (
    select l.*,
           case p_sort when 'relevance' then
                  case when v_ranked then
                    l.score * (1 + (
                        v_ws * (case when l.in_stock then 1 else 0 end)
                      + v_wr * coalesce((select ((rs.rating_sum::float8 / rs.review_count) - 1) / 4 * least(rs.review_count, v_rk)::float8 / v_rk
                                           from reviews.rating_summary rs where rs.product_id = l.product_id and rs.review_count > 0), 0)
                      + v_wt * greatest(0::float8, 1 - floor(extract(epoch from (now() - l.published_at)) / 86400) / v_rdays)
                      + v_wd * (case when exists (select 1 from dst d where d.sid = l.seller_id and d.st = 'delivers') then 1 else 0 end)
                    ) / 100.0)
                  else l.score end
                       when 'newest' then (extract(epoch from l.published_at) * 1000000)::float8
                       else l.price_paise::float8 end as sk
      from live l
     where (v_pmin is null or l.price_paise >= v_pmin) and (v_pmax is null or l.price_paise <= v_pmax)
       and (not v_stock_only or l.in_stock)
  ),
  pool_live as materialized (
    select l.* from search.live_rows((select array_agg(pid) from pc)) l
     where v_split and (not v_deliv or l.seller_id in (select d.sid from dst d where d.st in ('delivers', 'area_unlisted')))
  ),
  pool as materialized (
    select * from live where not v_split
    union all
    select pl.*, 0::float8 from pool_live pl
  ),
  ranked as (
    select f.*, row_number() over (
             order by case when v_asc then f.sk end asc, case when not v_asc then f.sk end desc,
                      case when v_asc then f.listing_id end asc, case when not v_asc then f.listing_id end desc) as rn
      from filt f
     where v_cur_id is null
        or case when v_asc then (f.sk, f.listing_id) > (v_cur_sk, v_cur_id)
                else (f.sk, f.listing_id) < (v_cur_sk, v_cur_id) end
  ),
  page as (select * from ranked where rn <= v_limit + 1)
  select
    (select coalesce(jsonb_agg(jsonb_build_object(
        'listing_id', g.listing_id, 'product_id', g.product_id, 'slug', g.slug, 'title', g.title,
        'price_paise', g.price_paise, 'mrp_paise', g.mrp_paise, 'in_stock', g.in_stock,
        'image', case when g.image_path is null then null else jsonb_build_object('path', g.image_path, 'alt', g.image_alt) end,
        'category', jsonb_build_object('id', g.category_id, 'slug', g.cat_slug, 'name', g.cat_name),
        'seller', jsonb_build_object('id', g.seller_id, 'display_name', g.seller_name, 'slug', g.seller_slug))
        order by g.rn), '[]'::jsonb) from page g where g.rn <= v_limit),
    (select count(*) > v_limit from page),
    (select g.sk from page g where g.rn = v_limit),
    (select g.listing_id from page g where g.rn = v_limit),
    (select coalesce(jsonb_agg(jsonb_build_object('id', x.category_id, 'slug', x.cat_slug, 'name', x.cat_name, 'count', x.n)
                              order by x.n desc, x.cat_name, x.category_id), '[]'::jsonb)
       from (select p.category_id, p.cat_slug, p.cat_name, count(*)::int as n from pool p
              where (v_pmin is null or p.price_paise >= v_pmin) and (v_pmax is null or p.price_paise <= v_pmax)
                and (not v_stock_only or p.in_stock) and (v_origin is null or p.origin = v_origin)
              group by 1, 2, 3) x),
    (select coalesce(jsonb_agg(jsonb_build_object('code', x.origin, 'count', x.n) order by x.n desc, x.origin), '[]'::jsonb)
       from (select p.origin, count(*)::int as n from pool p
              where (v_pmin is null or p.price_paise >= v_pmin) and (v_pmax is null or p.price_paise <= v_pmax)
                and (not v_stock_only or p.in_stock) and (v_cat_ids is null or p.category_id = any (v_cat_ids))
              group by 1) x),
    (select min(p.price_paise) from pool p
      where (not v_stock_only or p.in_stock) and (v_origin is null or p.origin = v_origin)
        and (v_cat_ids is null or p.category_id = any (v_cat_ids))),
    (select max(p.price_paise) from pool p
      where (not v_stock_only or p.in_stock) and (v_origin is null or p.origin = v_origin)
        and (v_cat_ids is null or p.category_id = any (v_cat_ids))),
    (select count(*)::int from pool p
      where p.in_stock and (v_pmin is null or p.price_paise >= v_pmin) and (v_pmax is null or p.price_paise <= v_pmax)
        and (v_origin is null or p.origin = v_origin) and (v_cat_ids is null or p.category_id = any (v_cat_ids))),
    (select count(*)::int from pool p
      where not p.in_stock and (v_pmin is null or p.price_paise >= v_pmin) and (v_pmax is null or p.price_paise <= v_pmax)
        and (v_origin is null or p.origin = v_origin) and (v_cat_ids is null or p.category_id = any (v_cat_ids))),
    (select count(*)::int from filt)
  into v_items, v_has_more, v_last_sk, v_last_id, v_cats, v_origins, v_pfmin, v_pfmax, v_in, v_out, v_count;

  if v_has_more then
    perform set_config('extra_float_digits', '3', true);   -- the score must survive the text round trip exactly
    v_cursor := translate(replace(encode(convert_to(jsonb_build_object('s', p_sort, 'k', v_last_sk::text, 'id', v_last_id)::text, 'UTF8'),
                                         'base64'), E'\n', ''), '+/=', '-_');
  end if;

  -- ---- query log: first page only, bounded length, no extra identifiers (P3, 90 days) ----
  if p_after is null and char_length(btrim(p_query)) <= 100 then
    insert into search.query_log (user_id, query, normalized, result_count, latency_ms)
    values (auth.uid(), btrim(p_query), v_key, v_count,
            (extract(epoch from clock_timestamp() - v_t0) * 1000)::int);
  end if;

  return jsonb_build_object(
    'tax_mode', 'placeholder_no_gst', 'currency', 'INR',
    'query', jsonb_build_object('raw', v_query, 'normalized', v_key),
    'items', v_items, 'has_more', v_has_more, 'next_cursor', v_cursor,
    'facets', jsonb_build_object(
      'categories', v_cats, 'origin', v_origins,
      'price', case when v_pfmin is null then null else jsonb_build_object('min', v_pfmin, 'max', v_pfmax) end,
      'in_stock', jsonb_build_object('in', v_in, 'out', v_out)));
end $$;

revoke all on function search.rank_config() from public, anon, authenticated, service_role;
revoke all on function api.get_ranking_disclosure() from public, anon, authenticated, service_role;
grant execute on function api.get_ranking_disclosure() to anon, authenticated;
