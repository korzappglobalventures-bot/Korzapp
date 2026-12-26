-- 0283_search_attribute_filters (DBSCHEMA C-283): filters by diet, gender and material, with facets, for search (owner request 2026-12-26).
-- search.search_products is replaced from its 0156 text (the LATEST: no later migration replaces it, checked against origin/main) with the SAME signature, owner and
-- grants; api.search_products is untouched (it passes p_filters through).
--
-- Filters (p_filters keys, each a text of at most 60 characters, compared without case or surrounding spaces): diet, gender, material. The value is the STORED
-- English choice of the attribute (for example 'Vegetarian', 'Women', 'Brass'). A filter narrows the candidates like brand does; a product that has no value for
-- the attribute never matches it. An unknown value matches nothing (it is not an error). An empty value means no filter.
-- Facets: facets.attributes = {diet: [...], gender: [...], material: [...]}, each a list of {value, value_hi, count} (at most 30, most products first), computed over the
-- pool like the brand facet: a facet ignores its own filter and follows every other filter, so choosing 'Women' still shows the other genders to switch to.
-- value_hi is the Hindi word of the choice (catalog.attribute.enum_values_hi, 0278) or null. search.attr_value_hi(code, value) reads it.
-- The values are read from catalog.product.attributes of the products in the pool only (no change to search.product_doc, so no rebuild is needed and a change a seller
-- makes shows at once). Limits: gender exists only on the categories that define it (footwear, artificial jewellery); clothing is told apart by its category.
-- Nothing else changes: the sort, paging, the ranking weights, delivery, the rating and brand filters and the query log behave as before.
set lock_timeout = '5s';

create function search.attr_value_hi(p_code text, p_value text) returns text
language sql stable security definer set search_path = '' as $$
  select a.enum_values_hi[array_position(a.enum_values, p_value)]
    from catalog.attribute a
   where a.code = p_code and a.enum_values_hi is not null and p_value = any (a.enum_values)
   limit 1
$$;
revoke all on function search.attr_value_hi(text, text) from public, anon, authenticated, service_role;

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
  v_brand     text;
  v_diet      text;
  v_gender    text;
  v_material  text;
  v_fd        jsonb;
  v_fg        jsonb;
  v_fm        jsonb;
  v_rmin      int := 1;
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
  v_brands    jsonb;
  v_cursor    text;
  v_tsq       text;
begin
  -- ---- validate ----
  if p_query is null or btrim(p_query) = '' or p_limit is null or p_limit < 1
     or p_sort is null or p_sort not in ('relevance', 'price_asc', 'price_desc', 'newest', 'rating')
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
    v_brand      := lower(nullif(btrim(p_filters ->> 'brand'), ''));
    v_diet       := lower(nullif(btrim(p_filters ->> 'diet'), ''));
    v_gender     := lower(nullif(btrim(p_filters ->> 'gender'), ''));
    v_material   := lower(nullif(btrim(p_filters ->> 'material'), ''));
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'invalid_input' using errcode = 'P0001';
  end;
  if (v_origin is not null and v_origin !~ '^[A-Z]{2}$') or coalesce(v_pmin, 0) < 0 or coalesce(v_pmax, 0) < 0
     or (v_minr is not null and v_minr not between 1 and 4) or char_length(coalesce(v_brand, '')) > 100
     or char_length(coalesce(v_diet, '')) > 60 or char_length(coalesce(v_gender, '')) > 60 or char_length(coalesce(v_material, '')) > 60 then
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
  if p_sort = 'rating' then v_rmin := search.rating_sort_min_reviews(); end if;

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
  v_split := (v_cat_ids is not null or v_origin is not null or v_brand is not null
              or v_diet is not null or v_gender is not null or v_material is not null);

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
     where (v_brand is null or exists (select 1 from search.product_doc d where d.product_id = x.pid and lower(d.brand) = v_brand))
       and (v_diet is null or exists (select 1 from catalog.product p where p.id = x.pid and lower(btrim(p.attributes ->> 'diet')) = v_diet))
       and (v_gender is null or exists (select 1 from catalog.product p where p.id = x.pid and lower(btrim(p.attributes ->> 'gender')) = v_gender))
       and (v_material is null or exists (select 1 from catalog.product p where p.id = x.pid and lower(btrim(p.attributes ->> 'material')) = v_material))
       and (v_minr is null or exists (select 1 from reviews.rating_summary rs where rs.product_id = x.pid and rs.review_count > 0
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
                       when 'rating' then coalesce((select (round(rs.rating_sum::numeric / rs.review_count, 1) * 10)::float8 * 10000000
                                                           + least(rs.review_count, 9999999)::float8
                                                      from reviews.rating_summary rs
                                                     where rs.product_id = l.product_id and rs.review_count >= v_rmin), 0)
                       else l.price_paise::float8 end as sk
      from live l
     where (v_pmin is null or l.price_paise >= v_pmin) and (v_pmax is null or l.price_paise <= v_pmax)
       and (not v_stock_only or l.in_stock)
  ),
  pool_live as materialized (
    select l.* from search.live_rows((select array_agg(pid) from pc)) l
     where v_split and (not v_deliv or l.seller_id in (select d.sid from dst d where d.st in ('delivers', 'area_unlisted')))
  ),
  pool_raw as materialized (
    select * from live where not v_split
    union all
    select pl.*, 0::float8 from pool_live pl
  ),
  -- brand per pool product from the small partial index (only products that have a brand are in it, so the usual search touches no heap)
  pb as materialized (
    select d.product_id, d.brand from search.product_doc d
     where d.brand is not null and d.product_id = any (array(select r.product_id from pool_raw r))
  ),
  -- diet, gender and material of the pool products (0283): read from the product's attributes, only for the pool, and only the products that have one of the three
  pa as materialized (
    select p.id as product_id,
           lower(btrim(p.attributes ->> 'diet')) as diet_l, nullif(btrim(p.attributes ->> 'diet'), '') as diet_v,
           lower(btrim(p.attributes ->> 'gender')) as gender_l, nullif(btrim(p.attributes ->> 'gender'), '') as gender_v,
           lower(btrim(p.attributes ->> 'material')) as material_l, nullif(btrim(p.attributes ->> 'material'), '') as material_v
      from catalog.product p
     where p.id = any (array(select r.product_id from pool_raw r))
       and p.attributes ?| array['diet', 'gender', 'material']
  ),
  pool as materialized (
    select r.*, b.brand, lower(b.brand) as brand_l, a.diet_l, a.diet_v, a.gender_l, a.gender_v, a.material_l, a.material_v
      from pool_raw r
      left join pb b on b.product_id = r.product_id
      left join pa a on a.product_id = r.product_id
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
                and (v_brand is null or p.brand_l = v_brand) and (v_diet is null or p.diet_l = v_diet) and (v_gender is null or p.gender_l = v_gender)
                and (v_material is null or p.material_l = v_material)
              group by 1, 2, 3) x),
    (select coalesce(jsonb_agg(jsonb_build_object('code', x.origin, 'count', x.n) order by x.n desc, x.origin), '[]'::jsonb)
       from (select p.origin, count(*)::int as n from pool p
              where (v_pmin is null or p.price_paise >= v_pmin) and (v_pmax is null or p.price_paise <= v_pmax)
                and (not v_stock_only or p.in_stock) and (v_cat_ids is null or p.category_id = any (v_cat_ids))
                and (v_brand is null or p.brand_l = v_brand) and (v_diet is null or p.diet_l = v_diet) and (v_gender is null or p.gender_l = v_gender)
                and (v_material is null or p.material_l = v_material)
              group by 1) x),
    (select min(p.price_paise) from pool p
      where (not v_stock_only or p.in_stock) and (v_origin is null or p.origin = v_origin)
        and (v_cat_ids is null or p.category_id = any (v_cat_ids)) and (v_brand is null or p.brand_l = v_brand) and (v_diet is null or p.diet_l = v_diet) and (v_gender is null or p.gender_l = v_gender)
                and (v_material is null or p.material_l = v_material)),
    (select max(p.price_paise) from pool p
      where (not v_stock_only or p.in_stock) and (v_origin is null or p.origin = v_origin)
        and (v_cat_ids is null or p.category_id = any (v_cat_ids)) and (v_brand is null or p.brand_l = v_brand) and (v_diet is null or p.diet_l = v_diet) and (v_gender is null or p.gender_l = v_gender)
                and (v_material is null or p.material_l = v_material)),
    (select count(*)::int from pool p
      where p.in_stock and (v_pmin is null or p.price_paise >= v_pmin) and (v_pmax is null or p.price_paise <= v_pmax)
        and (v_origin is null or p.origin = v_origin) and (v_cat_ids is null or p.category_id = any (v_cat_ids))
        and (v_brand is null or p.brand_l = v_brand) and (v_diet is null or p.diet_l = v_diet) and (v_gender is null or p.gender_l = v_gender)
                and (v_material is null or p.material_l = v_material)),
    (select count(*)::int from pool p
      where not p.in_stock and (v_pmin is null or p.price_paise >= v_pmin) and (v_pmax is null or p.price_paise <= v_pmax)
        and (v_origin is null or p.origin = v_origin) and (v_cat_ids is null or p.category_id = any (v_cat_ids))
        and (v_brand is null or p.brand_l = v_brand) and (v_diet is null or p.diet_l = v_diet) and (v_gender is null or p.gender_l = v_gender)
                and (v_material is null or p.material_l = v_material)),
    (select count(*)::int from filt),
    (select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'count', x.n) order by x.n desc, x.name), '[]'::jsonb)
       from (select min(p.brand) as name, count(*)::int as n from pool p
              where p.brand is not null
                and (v_pmin is null or p.price_paise >= v_pmin) and (v_pmax is null or p.price_paise <= v_pmax)
                and (not v_stock_only or p.in_stock) and (v_origin is null or p.origin = v_origin)
                and (v_cat_ids is null or p.category_id = any (v_cat_ids))
                and (v_diet is null or p.diet_l = v_diet) and (v_gender is null or p.gender_l = v_gender)
                and (v_material is null or p.material_l = v_material)
              group by p.brand_l
              order by count(*) desc, min(p.brand) limit 30) x),
    (select coalesce(jsonb_agg(jsonb_build_object('value', x.v, 'value_hi', search.attr_value_hi('diet', x.v), 'count', x.n) order by x.n desc, x.v), '[]'::jsonb)
       from (select min(p.diet_v) as v, count(*)::int as n from pool p
              where p.diet_l is not null
                and (v_pmin is null or p.price_paise >= v_pmin) and (v_pmax is null or p.price_paise <= v_pmax)
                and (not v_stock_only or p.in_stock) and (v_origin is null or p.origin = v_origin)
                and (v_cat_ids is null or p.category_id = any (v_cat_ids)) and (v_brand is null or p.brand_l = v_brand)
                and (v_gender is null or p.gender_l = v_gender)
                and (v_material is null or p.material_l = v_material)
              group by p.diet_l
              order by count(*) desc, min(p.diet_v) limit 30) x),
    (select coalesce(jsonb_agg(jsonb_build_object('value', x.v, 'value_hi', search.attr_value_hi('gender', x.v), 'count', x.n) order by x.n desc, x.v), '[]'::jsonb)
       from (select min(p.gender_v) as v, count(*)::int as n from pool p
              where p.gender_l is not null
                and (v_pmin is null or p.price_paise >= v_pmin) and (v_pmax is null or p.price_paise <= v_pmax)
                and (not v_stock_only or p.in_stock) and (v_origin is null or p.origin = v_origin)
                and (v_cat_ids is null or p.category_id = any (v_cat_ids)) and (v_brand is null or p.brand_l = v_brand)
                and (v_diet is null or p.diet_l = v_diet)
                and (v_material is null or p.material_l = v_material)
              group by p.gender_l
              order by count(*) desc, min(p.gender_v) limit 30) x),
    (select coalesce(jsonb_agg(jsonb_build_object('value', x.v, 'value_hi', search.attr_value_hi('material', x.v), 'count', x.n) order by x.n desc, x.v), '[]'::jsonb)
       from (select min(p.material_v) as v, count(*)::int as n from pool p
              where p.material_l is not null
                and (v_pmin is null or p.price_paise >= v_pmin) and (v_pmax is null or p.price_paise <= v_pmax)
                and (not v_stock_only or p.in_stock) and (v_origin is null or p.origin = v_origin)
                and (v_cat_ids is null or p.category_id = any (v_cat_ids)) and (v_brand is null or p.brand_l = v_brand)
                and (v_diet is null or p.diet_l = v_diet)
                and (v_gender is null or p.gender_l = v_gender)
              group by p.material_l
              order by count(*) desc, min(p.material_v) limit 30) x)
  into v_items, v_has_more, v_last_sk, v_last_id, v_cats, v_origins, v_pfmin, v_pfmax, v_in, v_out, v_count, v_brands, v_fd, v_fg, v_fm;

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
      'in_stock', jsonb_build_object('in', v_in, 'out', v_out), 'brands', v_brands,
      'attributes', jsonb_build_object('diet', v_fd, 'gender', v_fg, 'material', v_fm)));
end $$;
