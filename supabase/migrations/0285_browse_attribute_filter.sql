-- 0285_browse_attribute_filter.sql
-- Diet, gender and material filters on category pages and shop pages (DBSCHEMA C-285). Owner request 2026-12-28.
--
-- WHY A NEW FUNCTION: api.search_products (0283) needs a query text, and the category and shop pages have none. api.list_products (0033) and
-- api.list_shop_products (0100) are cached, plain lists with no filters, and changing their argument lists would break old callers. So the two pages keep
-- using them as before, and call THIS function only when a visitor has picked a choice, and to learn which choices exist.
--
--   api.browse_attribute_filter(p_category_slug, p_seller_slug, p_filters, p_sort, p_limit, p_offset) -> jsonb
--     { total, limit, offset, items: [same card shape as list_products and search_products], facets: { diet, gender, material } }
--     facets[x] = [{ value, value_hi, count }] like search (0283): a facet ignores its OWN filter and follows the other two.
--
-- Scope: exactly one of p_category_slug (the category and its active descendants) or p_seller_slug (one approved shop). Anything else is invalid_input.
-- An unknown, inactive or hidden category or shop is `not_found` (one answer for all, like api.get_shop). The pool is the 1,000 newest live
-- listings in scope (a technical cap, the same idea as the capped total in the admin lists); `total` counts the filtered products inside it.
-- Visibility is search.live_rows (published, live listing, active category, approved seller, a current price), so a card here is a card everywhere.
-- Filters: p_filters keys diet, gender, material (text, at most 60 characters, compared without case or surrounding spaces; empty = no filter;
-- an unknown value matches nothing; a product with no value never matches). Unknown keys are ignored. Sort: newest (default), price_asc, price_desc.
-- p_limit 1 to 60, p_offset 0 to 1000. Read only: STABLE, no log, no personal data, anon and authenticated.

create function api.browse_attribute_filter(p_category_slug text default null, p_seller_slug text default null, p_filters jsonb default '{}'::jsonb,
                                            p_sort text default 'newest', p_limit int default 24, p_offset int default 0)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c_pool constant int := 1000;
  v_limit    int;
  v_cat      text := nullif(btrim(p_category_slug), '');
  v_shop     text := nullif(btrim(p_seller_slug), '');
  v_cat_ids  uuid[];
  v_seller   uuid;
  v_ids      uuid[];
  v_diet     text;
  v_gender   text;
  v_material text;
  v_f        jsonb := coalesce(p_filters, '{}'::jsonb);
  v_total    int;
  v_items    jsonb;
  v_fd       jsonb;
  v_fg       jsonb;
  v_fm       jsonb;
begin
  if p_limit is null or p_limit < 1 or p_offset is null or p_offset < 0 or p_offset > 1000
     or p_sort is null or p_sort not in ('newest', 'price_asc', 'price_desc')
     or jsonb_typeof(v_f) <> 'object'
     or (v_cat is null) = (v_shop is null) then                       -- exactly one scope
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, 60);
  v_diet := lower(nullif(btrim(v_f ->> 'diet'), ''));
  v_gender := lower(nullif(btrim(v_f ->> 'gender'), ''));
  v_material := lower(nullif(btrim(v_f ->> 'material'), ''));
  if char_length(coalesce(v_diet, '')) > 60 or char_length(coalesce(v_gender, '')) > 60 or char_length(coalesce(v_material, '')) > 60 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  if v_cat is not null then
    with recursive tree as (
      select c.id from catalog.category c where c.slug = v_cat and c.active
      union
      select c.id from catalog.category c join tree t on c.parent_id = t.id where c.active
    )
    select array_agg(t.id) into v_cat_ids from tree t;
    if v_cat_ids is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  else
    select s.id into v_seller from parties.seller s where s.slug = v_shop and s.status = 'approved';
    if v_seller is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  end if;

  select coalesce(array_agg(x.pid), '{}'::uuid[]) into v_ids
    from (select p.id as pid
            from catalog.product p
            join catalog.listing l on l.product_id = p.id and l.status = 'live'
           where p.status = 'published'
             and (v_cat_ids is null or p.category_id = any (v_cat_ids))
             and (v_seller is null or p.seller_id = v_seller)
           order by l.published_at desc, l.id desc
           limit c_pool) x;

  with lr as (
    select r.* from search.live_rows(v_ids) r
  ),
  pa as materialized (
    select p.id as product_id,
           lower(btrim(p.attributes ->> 'diet')) as diet_l, nullif(btrim(p.attributes ->> 'diet'), '') as diet_v,
           lower(btrim(p.attributes ->> 'gender')) as gender_l, nullif(btrim(p.attributes ->> 'gender'), '') as gender_v,
           lower(btrim(p.attributes ->> 'material')) as material_l, nullif(btrim(p.attributes ->> 'material'), '') as material_v
      from catalog.product p
     where p.id = any (v_ids) and p.attributes ?| array['diet', 'gender', 'material']
  ),
  pool as materialized (
    select r.*, a.diet_l, a.diet_v, a.gender_l, a.gender_v, a.material_l, a.material_v
      from lr r left join pa a on a.product_id = r.product_id
  ),
  filt as (
    select p.* from pool p
     where (v_diet is null or p.diet_l = v_diet) and (v_gender is null or p.gender_l = v_gender) and (v_material is null or p.material_l = v_material)
  ),
  ranked as (
    select f.*, row_number() over (
             order by case when p_sort = 'price_asc' then f.price_paise end asc,
                      case when p_sort = 'price_desc' then f.price_paise end desc,
                      f.published_at desc, f.listing_id desc) as rn
      from filt f
  )
  select
    (select count(*)::int from filt),
    (select coalesce(jsonb_agg(jsonb_build_object(
        'listing_id', g.listing_id, 'product_id', g.product_id, 'slug', g.slug, 'title', g.title,
        'price_paise', g.price_paise, 'mrp_paise', g.mrp_paise, 'in_stock', g.in_stock,
        'image', case when g.image_path is null then null else jsonb_build_object('path', g.image_path, 'alt', g.image_alt) end,
        'category', jsonb_build_object('id', g.category_id, 'slug', g.cat_slug, 'name', g.cat_name),
        'seller', jsonb_build_object('id', g.seller_id, 'display_name', g.seller_name, 'slug', g.seller_slug))
        order by g.rn), '[]'::jsonb)
       from ranked g where g.rn > p_offset and g.rn <= p_offset + v_limit),
    (select coalesce(jsonb_agg(jsonb_build_object('value', x.v, 'value_hi', search.attr_value_hi('diet', x.v), 'count', x.n) order by x.n desc, x.v), '[]'::jsonb)
       from (select min(p.diet_v) as v, count(*)::int as n from pool p
              where p.diet_l is not null and (v_gender is null or p.gender_l = v_gender) and (v_material is null or p.material_l = v_material)
              group by p.diet_l order by count(*) desc, min(p.diet_v) limit 30) x),
    (select coalesce(jsonb_agg(jsonb_build_object('value', x.v, 'value_hi', search.attr_value_hi('gender', x.v), 'count', x.n) order by x.n desc, x.v), '[]'::jsonb)
       from (select min(p.gender_v) as v, count(*)::int as n from pool p
              where p.gender_l is not null and (v_diet is null or p.diet_l = v_diet) and (v_material is null or p.material_l = v_material)
              group by p.gender_l order by count(*) desc, min(p.gender_v) limit 30) x),
    (select coalesce(jsonb_agg(jsonb_build_object('value', x.v, 'value_hi', search.attr_value_hi('material', x.v), 'count', x.n) order by x.n desc, x.v), '[]'::jsonb)
       from (select min(p.material_v) as v, count(*)::int as n from pool p
              where p.material_l is not null and (v_diet is null or p.diet_l = v_diet) and (v_gender is null or p.gender_l = v_gender)
              group by p.material_l order by count(*) desc, min(p.material_v) limit 30) x)
  into v_total, v_items, v_fd, v_fg, v_fm;

  return jsonb_build_object('total', v_total, 'limit', v_limit, 'offset', p_offset, 'items', v_items,
                            'facets', jsonb_build_object('diet', v_fd, 'gender', v_fg, 'material', v_fm));
end;
$$;

revoke all on function api.browse_attribute_filter(text, text, jsonb, text, int, int) from public, anon, authenticated, service_role;
grant execute on function api.browse_attribute_filter(text, text, jsonb, text, int, int) to anon, authenticated;
