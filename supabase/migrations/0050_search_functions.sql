-- 0050_search_functions
-- Source: 05 section 7, DBSCHEMA 22.2, C-43..C-47. Depends on 0033 (the "purchasable" definition, card shape), 0048, 0049.
--
-- search.build_query(key)       phonetic key -> tsquery text (AND of token groups, each group = token OR its synonyms)
-- search.candidates(...)        retrieval + fusion: weighted FTS ('simple', phonetic form) -> pg_trgm only when the
--                               exact retriever returns too few (< 12) -> OR-relaxed FTS only when both are empty;
--                               Reciprocal Rank Fusion, k = 60. Filter first: category (tree) and origin are applied
--                               inside the retrievers. Returns at most ~1300 (product, score) pairs.
-- search.live_rows(ids)         joins LIVE price, stock, listing, seller, category, image for those products. Purchasable
--                               exactly as api.list_products (0033). A stale document can therefore never show
--                               something that cannot be bought, nor a wrong price.
-- search.search_products(...)   the pipeline, one function (05 section 7). Keyset pagination, no totals (has_more),
--                               facets from the candidate window (<= ~1000), one query_log row per first page.
-- search.suggest(prefix)        autocomplete from search.suggestion.
-- api.search_products / api.search_suggest  thin public wrappers: anon + authenticated, not service_role, not PUBLIC.
--
-- Result shape of api.search_products (cards = api.list_products items):
--   {tax_mode, currency, query: {raw, normalized}, items: [card], has_more, next_cursor,
--    facets: {categories: [{id, slug, name, count}], origin: [{code, count}], price: {min, max} | null,
--             in_stock: {in, out}}}
-- Filters (jsonb p_filters): category_slug, price_min_paise, price_max_paise, origin_country (2 letters), in_stock_only.
-- p_sort: relevance | price_asc | price_desc | newest. p_limit 1..60 (clamped). p_after: opaque cursor from next_cursor.
-- p_pincode: accepted and ignored (no serviceability data yet, C-45).
-- Error codes (SQLSTATE P0001, message = code): invalid_input, not_found (unknown category).
--
-- Facet semantics (C-45): categories are the products' own categories (not rolled up) and ignore the category filter;
-- origin ignores the origin filter; price min/max ignore the price filter; in_stock ignores the stock filter, so the
-- panel always offers a way to widen. When a category or origin filter is set a second retrieval without those two
-- filters feeds the facets (only then).
-- Window: at most 1000 FTS + 300 trigram candidates per request. Pages beyond the window do not exist (has_more = false).
set lock_timeout = '5s';

-- ===== query -> tsquery text =====
-- Filler words (Hindi particles and English function words) are dropped when at least one other word remains, so
-- "lakdi ka hathi" and "diya for diwali" are not blocked by "ka" / "for" (C-45). The AND query keeps every other word
-- (prefix match for words of 3+ letters, plus synonyms). The OR fallback (only used when nothing else matched) uses
-- whole words of 3+ letters that are not numbers, no prefixes: "iphone 15 pro" must not match every "product".
create function search.build_query(p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c_stop   constant text[] := array['ka','ki','ke','ko','se','me','mein','ek','aur','ya','par','wala','wali','and','or','of',
                                    'the','for','in','on','with','a','an','to','is','by','at','from'];
  v_stop   text[];
  v_tokens text[];
  v_kept   text[];
  t        text;
  v_syn    text;
  v_groups text[] := '{}';
  v_or     text[] := '{}';
begin
  select array_agg(x) into v_tokens
    from (select left(w, 32) as x from unnest(string_to_array(p_key, ' ')) w where w <> '' limit 8) s;
  if v_tokens is null then return null; end if;
  select array_agg(search.phonetic(w)) into v_stop from unnest(c_stop) w;
  select array_agg(x) into v_kept from unnest(v_tokens) x where x <> all (v_stop);
  if v_kept is not null then v_tokens := v_kept; end if;     -- only fillers: keep them, the user asked for them
  foreach t in array v_tokens loop
    select string_agg('(' || replace(k, ' ', ' & ') || ')', ' | ' order by k) into v_syn
      from (select distinct k
              from (select s.term_key as k from search.synonym s where s.term_key = t or t = any (s.equivalent_keys)
                    union all
                    select e from search.synonym s, unnest(s.equivalent_keys) e
                     where s.term_key = t or t = any (s.equivalent_keys)) z
             where k <> t and k <> '') y;
    v_groups := v_groups || ('(' || case when char_length(t) >= 3 then t || ':*' else t end
                             || coalesce(' | ' || v_syn, '') || ')');
    if char_length(t) >= 3 and t !~ '^[0-9]+$' then
      v_or := v_or || ('(' || t || coalesce(' | ' || v_syn, '') || ')');
    end if;
  end loop;
  return jsonb_build_object(
    'tsq',    array_to_string(v_groups, ' & '),
    'tsq_or', case when cardinality(v_groups) > 1 and cardinality(v_or) > 0 then array_to_string(v_or, ' | ') end);
end $$;

-- ===== retrieval + Reciprocal Rank Fusion =====
create function search.candidates(p_tsq text, p_tsq_or text, p_qkey text, p_cat_ids uuid[], p_origin text)
returns table (pid uuid, score float8)
language plpgsql volatile security definer set search_path = '' as $$
declare
  c_k         constant int := 60;      -- RRF constant (spec: 50-60, tune on the golden set)
  c_fts_limit constant int := 1000;
  c_trg_limit constant int := 300;
  c_min_exact constant int := 12;      -- fewer exact hits than this: also run the typo retriever
  v_q   tsquery := to_tsquery('simple', p_tsq);
  v_fts uuid[];
  v_trg uuid[] := '{}';
begin
  -- A function-level SET of pg_trgm.* is refused on the hosted project (permission denied), so the threshold is set
  -- for this transaction here (C-47). It drives the `<%` operator below: 0.4 for keys of 5+ letters (one-letter typos
  -- in a 5-letter word score exactly 0.5), stricter 0.55 for short keys so "men" does not match "pen".
  perform set_config('pg_trgm.word_similarity_threshold', case when char_length(p_qkey) >= 5 then '0.4' else '0.55' end, true);
  select array_agg(f.product_id order by f.r desc, f.product_id) into v_fts
    from (select d.product_id, ts_rank_cd(d.tsv, v_q, 32) as r
            from search.product_doc d
           where d.tsv @@ v_q
             and (p_cat_ids is null or d.category_id = any (p_cat_ids))
             and (p_origin is null or d.country_of_origin = p_origin)
           order by r desc, d.product_id
           limit c_fts_limit) f;
  v_fts := coalesce(v_fts, '{}');

  if cardinality(v_fts) < c_min_exact and p_qkey <> '' then
    select array_agg(t.product_id order by t.r desc, t.product_id) into v_trg
      from (select d.product_id, extensions.word_similarity(p_qkey, d.title_trgm) as r
              from search.product_doc d
             where p_qkey operator(extensions.<%) d.title_trgm
               and (p_cat_ids is null or d.category_id = any (p_cat_ids))
               and (p_origin is null or d.country_of_origin = p_origin)
             order by r desc, d.product_id
             limit c_trg_limit) t;
    v_trg := coalesce(v_trg, '{}');
  end if;

  if cardinality(v_fts) = 0 and cardinality(v_trg) = 0 and p_tsq_or is not null then
    v_q := to_tsquery('simple', p_tsq_or);
    select array_agg(f.product_id order by f.r desc, f.product_id) into v_fts
      from (select d.product_id, ts_rank_cd(d.tsv, v_q, 32) as r
              from search.product_doc d
             where d.tsv @@ v_q
               and (p_cat_ids is null or d.category_id = any (p_cat_ids))
               and (p_origin is null or d.country_of_origin = p_origin)
             order by r desc, d.product_id
             limit c_fts_limit) f;
    v_fts := coalesce(v_fts, '{}');
  end if;

  return query
    select u.id, sum(1.0 / (c_k + u.rn))::float8
      from (select x.id, x.rn from unnest(v_fts) with ordinality x(id, rn)
            union all
            select y.id, y.rn from unnest(v_trg) with ordinality y(id, rn)) u
     group by u.id;
end $$;

-- ===== live join (purchasable as in 0033) =====
-- Set-based on purpose (C-49): a per-product LATERAL made the planner probe the btree_gist exclusion index of
-- pricing.price, ~520 buffers per probe (3.5 s for 1000 candidates at 30k products). Collecting the SKU ids first and
-- reading price and stock with `sku_id = any (array(...))` uses the btree (0051) and the stock primary key: 45 ms.
create function search.live_rows(p_ids uuid[])
returns table (product_id uuid, listing_id uuid, slug text, title text, published_at timestamptz, category_id uuid,
               cat_slug text, cat_name text, seller_id uuid, seller_name text, seller_slug text, origin text,
               price_paise bigint, mrp_paise bigint, in_stock boolean, image_path text, image_alt text)
language sql stable security definer set search_path = '' as $$
  with prod as materialized (
    select p.id as pid, l.id as lid, l.slug, p.title, l.published_at, c.id as cid, c.slug as cslug, c.name as cname,
           sel.id as sid, sel.display_name as sname, sel.slug as sslug, p.origin_country
      from unnest(coalesce(p_ids, '{}'::uuid[])) u(id)
      join catalog.product p   on p.id = u.id and p.status = 'published'
      join catalog.listing l   on l.product_id = p.id and l.status = 'live'
      join catalog.category c  on c.id = p.category_id and c.active
      join parties.seller sel  on sel.id = p.seller_id and sel.status = 'approved'
  ),
  sk as materialized (
    select s.id as sku_id, s.product_id, s.stock_type
      from catalog.sku s
     where s.active and s.product_id = any (array(select pid from prod))
  ),
  pr as materialized (
    select x.sku_id, x.selling_paise, x.mrp_paise
      from pricing.price x
     where x.sku_id = any (array(select sku_id from sk)) and coalesce(x.valid @> now(), false)
  ),
  st as materialized (
    select k.sku_id, sum(k.on_hand - k.reserved) as avail
      from inventory.stock k
     where k.sku_id = any (array(select sku_id from sk))
     group by k.sku_id
  ),
  agg as (
    select sk.product_id as pid, min(pr.selling_paise) as price_paise,
           (array_agg(pr.mrp_paise order by pr.selling_paise, sk.sku_id))[1] as mrp_paise,
           coalesce(bool_or(sk.stock_type = 'made_to_order' or coalesce(st.avail, 0) > 0), false) as in_stock
      from sk
      join pr on pr.sku_id = sk.sku_id
      left join st on st.sku_id = sk.sku_id
     group by sk.product_id
  )
  select prod.pid, prod.lid, prod.slug, prod.title, prod.published_at, prod.cid, prod.cslug, prod.cname,
         prod.sid, prod.sname, prod.sslug, prod.origin_country,
         agg.price_paise, agg.mrp_paise, agg.in_stock, img.storage_path, img.alt_text
    from prod
    join agg on agg.pid = prod.pid
    left join lateral (
     select m.storage_path, m.alt_text
       from catalog.media m
      where m.owner_type = 'product' and m.owner_id = prod.pid and m.kind = 'image' and m.status = 'ready'
      order by m.position, m.id
      limit 1
   ) img on true;
$$;

-- ===== the pipeline =====
create function search.search_products(p_query text, p_filters jsonb default '{}'::jsonb, p_pincode text default null,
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
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'invalid_input' using errcode = 'P0001';
  end;
  if (v_origin is not null and v_origin !~ '^[A-Z]{2}$') or coalesce(v_pmin, 0) < 0 or coalesce(v_pmax, 0) < 0 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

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
    select * from search.candidates(v_tsq, v_bq ->> 'tsq_or', v_key, v_cat_ids, v_origin)
  ),
  live as materialized (
    select l.*, c.score
      from search.live_rows((select array_agg(pid) from c)) l
      join c on c.pid = l.product_id
  ),
  filt as materialized (
    select l.*,
           case p_sort when 'relevance' then l.score
                       when 'newest' then (extract(epoch from l.published_at) * 1000000)::float8
                       else l.price_paise::float8 end as sk
      from live l
     where (v_pmin is null or l.price_paise >= v_pmin) and (v_pmax is null or l.price_paise <= v_pmax)
       and (not v_stock_only or l.in_stock)
  ),
  pc as materialized (
    select * from search.candidates(v_tsq, v_bq ->> 'tsq_or', v_key, null, null) where v_split
  ),
  pool_live as materialized (
    select l.* from search.live_rows((select array_agg(pid) from pc)) l where v_split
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

-- ===== autocomplete =====
create function search.suggest(p_prefix text, p_limit int default 8) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_key text;
  v_n   int;
begin
  if p_prefix is null or p_limit is null or p_limit < 1 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_n := least(p_limit, 10);
  v_key := search.phonetic(left(btrim(p_prefix), 60));
  if v_key = '' then return jsonb_build_object('suggestions', '[]'::jsonb); end if;
  return jsonb_build_object('suggestions', (
    select coalesce(jsonb_agg(jsonb_build_object('text', s.display, 'kind', s.kind) order by s.starts desc, s.weight desc, s.display), '[]'::jsonb)
      from (select display, kind, weight, (key like v_key || '%') as starts
              from search.suggestion
             where key like v_key || '%' or key like '% ' || v_key || '%'
             order by (key like v_key || '%') desc, weight desc, display
             limit v_n) s));
end $$;

-- ===== api wrappers =====
create function api.search_products(p_query text, p_filters jsonb default '{}'::jsonb, p_pincode text default null,
                                    p_sort text default 'relevance', p_limit int default 24, p_after text default null)
returns jsonb
language sql volatile security definer set search_path = '' as $$
  select search.search_products(p_query, p_filters, p_pincode, p_sort, p_limit, p_after);
$$;

create function api.search_suggest(p_prefix text, p_limit int default 8) returns jsonb
language sql stable security definer set search_path = '' as $$
  select search.suggest(p_prefix, p_limit);
$$;

-- ===== privileges =====
revoke all on function search.build_query(text) from public, anon, authenticated, service_role;
revoke all on function search.candidates(text, text, text, uuid[], text) from public, anon, authenticated, service_role;
revoke all on function search.live_rows(uuid[]) from public, anon, authenticated, service_role;
revoke all on function search.search_products(text, jsonb, text, text, int, text) from public, anon, authenticated, service_role;
revoke all on function search.suggest(text, int) from public, anon, authenticated, service_role;
revoke all on function api.search_products(text, jsonb, text, text, int, text) from public, anon, authenticated, service_role;
revoke all on function api.search_suggest(text, int) from public, anon, authenticated, service_role;
grant execute on function api.search_products(text, jsonb, text, text, int, text) to anon, authenticated;
grant execute on function api.search_suggest(text, int) to anon, authenticated;
