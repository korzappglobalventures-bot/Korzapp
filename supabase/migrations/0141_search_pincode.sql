-- 0141_search_pincode: "can this shop deliver to my pincode" in search. docs/DBSCHEMA.md C-141. Depends on 0109 and 0119 (parties.delivery_offer, whose LATEST text is in 0119),
-- 0124 (search.search_products, the LATEST text: no later migration replaces it).
--
-- The rule is NOT changed and NOT copied: every answer comes from parties.delivery_offer(seller, pincode). New here:
--   search.delivery_state(offer jsonb)           offer -> 'delivers' (SELF, the pincode is in an active zone)
--                                                         'area_unlisted' (SELF, the seller has NO zone row at all, so the rule serves every pincode)
--                                                         'pickup_only' (PICKUP but no SELF here), 'not_available' (neither)
--   search.delivery_states(seller_ids, pincode)  SET-BASED form of the same decision for many sellers at once (see below): (seller_id, state)
--   api.delivery_availability(pincode, seller_ids)  ONE batched read for a whole list of cards: {pincode, items: [{seller_id, state}]}
--                                                   (approved sellers only, at most 100 ids, pincode = 6 digits, first digit 1-9, else invalid_input)
--   search.search_products + filter p_filters.deliverable_only (true) with p_pincode: keeps only products whose seller is 'delivers' or
--                                                   'area_unlisted'. PICKUP alone is NOT deliverable. Without the filter p_pincode is still ignored.
-- WHY A SET-BASED FORM. parties.delivery_offer builds a whole offer (slots, cut-off day, a config read) for ONE seller; measured on 202 sellers,
-- calling it per seller added 100 to 150 ms to a search. search.delivery_states answers only the question search needs ("which of these 200
-- sellers deliver to this pincode") with three reads for the whole list. It copies the DECISION of parties.delivery_offer (0119 text) and nothing
-- else; the pgTAP file supabase/tests/search/006 compares it with search.delivery_state(parties.delivery_offer(..)) for every kind of seller
-- (SELF with no zone / zone match / zone elsewhere / zone off, PICKUP, both, HYPERLOCAL, nothing set up, empty modes, SELF switched off), so
-- a future change of the rule that is not copied here fails that test. HYPERLOCAL and COURIER are never offered.
-- search.search_products is replaced from its 0124 text with the SAME signature, owner and grants. The filter narrows the candidate sellers
-- BEFORE the live join (one delivery_offer call per distinct seller of the candidate window, not per product), so facets, paging and the
-- other filters follow it; HYPERLOCAL and COURIER are never offered (the rule). The pincode is never logged and never leaves the call.
set lock_timeout = '5s';

create function search.delivery_state(p_offer jsonb) returns text
language sql immutable parallel safe security definer set search_path = '' as $$
  select case
           when coalesce(p_offer -> 'offered', '[]'::jsonb) ? 'SELF'
             then case when coalesce((p_offer ->> 'zones_not_set')::boolean, false) then 'area_unlisted' else 'delivers' end
           when coalesce(p_offer -> 'offered', '[]'::jsonb) ? 'PICKUP' then 'pickup_only'
           else 'not_available' end
$$;

create function search.delivery_states(p_seller_ids uuid[], p_pincode text) returns table (seller_id uuid, state text)
language sql stable security definer set search_path = '' as $$
  with ids as (select distinct x as id from unnest(coalesce(p_seller_ids, '{}'::uuid[])) x where x is not null),
  zz as (
    select z.seller_id, count(*)::int as n, coalesce(bool_or(z.active and p_pincode = any (z.pincodes)), false) as m
      from parties.self_delivery_zone z
     where z.seller_id in (select id from ids)
     group by z.seller_id
  ),
  d as (
    select i.id,
           coalesce(ds.modes is not null and cardinality(ds.modes) > 0, false) as has,
           coalesce('SELF' = any (ds.modes), false) as self_mode,
           coalesce('PICKUP' = any (ds.modes), false) as pickup,
           coalesce(zz.n, 0) as zones, coalesce(zz.m, false) as matched
      from ids i
      left join parties.seller_delivery_settings ds on ds.seller_id = i.id
      left join zz on zz.seller_id = i.id
  ),
  t as (
    select d.id, d.has, d.pickup, d.zones, d.matched,
           (d.has and d.self_mode and not platform.seller_switch_on('self_delivery', d.id)
            and (d.zones = 0 or d.matched)) as self_ok
      from d
  )
  select t.id,
         case when t.self_ok then case when t.zones = 0 then 'area_unlisted' else 'delivers' end
              when t.has and t.pickup then 'pickup_only'
              else 'not_available' end
    from t
$$;

create function api.delivery_availability(p_pincode text, p_seller_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pin text := btrim(coalesce(p_pincode, ''));
  v_ids uuid[];
begin
  if v_pin !~ '^[1-9][0-9]{5}$' or p_seller_ids is null or cardinality(p_seller_ids) > 100 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select array_agg(distinct x) into v_ids from unnest(p_seller_ids) x where x is not null;
  return jsonb_build_object('pincode', v_pin, 'items', coalesce((
    select jsonb_agg(jsonb_build_object('seller_id', x.seller_id, 'state', x.state) order by x.seller_id)
      from search.delivery_states(coalesce(v_ids, '{}'), v_pin) x
      join parties.seller s on s.id = x.seller_id and s.status = 'approved'), '[]'::jsonb));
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
  if v_deliv then
    v_pin := btrim(p_pincode);
    if v_pin is null or v_pin !~ '^[1-9][0-9]{5}$' then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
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
             case when v_pin is not null and v_deliv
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
           case p_sort when 'relevance' then l.score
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

revoke all on function search.delivery_state(jsonb) from public, anon, authenticated, service_role;
revoke all on function search.delivery_states(uuid[], text) from public, anon, authenticated, service_role;
revoke all on function api.delivery_availability(text, uuid[]) from public, anon, authenticated, service_role;
grant execute on function api.delivery_availability(text, uuid[]) to anon, authenticated;
