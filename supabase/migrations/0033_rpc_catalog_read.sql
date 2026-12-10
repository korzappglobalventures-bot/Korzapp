-- 0033_rpc_catalog_read
-- Source: docs/DBSCHEMA.md sections 6-9 (parties, catalog, pricing, inventory), section 4.7 (RLS/RPC patterns),
-- section 29.1 C-25 (RPC range 0030+, orchestration lives in `api`, GST placeholder). Depends on 0006, 0007, 0008, 0009
-- and 0030 (this file reuses its definition of "purchasable").
--
-- Public storefront browse RPCs, schema `api` (the only schema exposed to clients):
--   api.list_categories(), api.list_products(category_slug, limit, offset), api.get_product(product_id),
--   api.get_product_by_slug(listing_slug).
--
-- Ownership / privileges (C-25 b): these functions read catalog, pricing, inventory and parties, which rule 3.2 forbids
-- for a module role, so they are SECURITY DEFINER owned by the migrating role (postgres), exactly like api.has_permission
-- (0004) and the cart RPCs (0030). Documented exception to rule 3.2. search_path is empty, every object is qualified.
-- EXECUTE: anon and authenticated (public browse). Not service_role, not PUBLIC.
--
-- "Purchasable" (one definition, same as api.add_item / get_cart / checkout_preview in 0030):
--   * sku.active
--   * a catalog.listing with status = 'live' for the product
--   * parties.seller (product.seller_id) with status = 'approved'
--   * a pricing.price row whose valid range contains now()
-- Browse is deliberately STRICTER in two places, in the safe direction (browse hides what the cart would still accept):
--   * product.status must be 'published' (a live listing on a draft product is never shown),
--   * the product category must be active.
-- A product is listed when it has at least one purchasable SKU. Out-of-stock products are STILL listed with
-- in_stock = false (the cart also accepts them; the customer sees "sold out" instead of the page vanishing).
-- Stock rule (same as checkout_preview): available = sum(on_hand - reserved) over locations; made_to_order SKUs are not
-- stock-checked (capacity RPCs are not in M1), so they are in_stock and orderable up to the line maximum.
-- Max orderable per line = min(20, available) = the cart_item CHECK / add_item constant (20 [TBD]).
--
-- Not exposed (by construction, only listed keys are built): seller PAN/GSTIN/legal name/bank/documents/status, cost,
-- exact stock counts (only in_stock + max orderable), commission, hsn_code, internal ids of warehouses.
-- Not read: catalog.listing_card. It is a rebuildable projection with no projector yet (0007 header); browse reads the
-- base tables so it works today and can move to the card later without changing the output shape.
--
-- PLACEHOLDER [VERIFY - CA] GST: no tax logic. Every top-level result of the product RPCs carries
-- tax_mode = 'placeholder_no_gst'; prices are the selling price in paise as stored (C-25 c).
--
-- Error codes (SQLSTATE P0001, message = stable code): invalid_input, not_found.
--
-- Performance notes:
--   * list_products: the page query walks catalog.listing_live (published_at desc) WHERE status = 'live', joins product /
--     seller by primary key, probes catalog.sku_product, the pricing.price exclusion-constraint gist index
--     (sku_id, valid) and inventory.stock primary key (sku_id, ...). Price / stock / image are computed only for the
--     page rows (LATERAL after LIMIT), never for the whole catalogue. The count(*) is a separate pass over eligible
--     listings (O(live listings)); fine at M1 volume, replace by listing_card counts once the projector exists.
--   * Missing indexes worth adding later (non-transactional, so NOT in this file): catalog.listing (published_at desc,
--     id desc) where status = 'live' so the tie-break is index-ordered; catalog.media partial on
--     (owner_id, position) where status = 'ready'.
set lock_timeout = '5s';

-- =====================================================================================================================
-- api.list_categories: active categories reachable through active parents (an active child of an inactive parent is
-- hidden). Flat list, parents before children: {categories: [{id, parent_id, slug, name, sort_order, depth}]} ordered by
-- depth, sort_order, name, id. The client builds the tree from parent_id.
-- =====================================================================================================================
create function api.list_categories() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_items jsonb;
begin
  with recursive tree as (
    select c.id, c.parent_id, c.slug, c.name, c.sort_order, 1 as depth
      from catalog.category c
     where c.parent_id is null and c.active
    union all
    select c.id, c.parent_id, c.slug, c.name, c.sort_order, t.depth + 1
      from catalog.category c
      join tree t on c.parent_id = t.id
     where c.active and t.depth < 8                       -- guard against a corrupt parent cycle
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'parent_id', t.parent_id, 'slug', t.slug, 'name', t.name,
           'sort_order', t.sort_order, 'depth', t.depth)
         order by t.depth, t.sort_order, t.name, t.id), '[]'::jsonb)
    into v_items
    from tree t;

  return jsonb_build_object('categories', v_items);
end $$;

-- =====================================================================================================================
-- api.list_products: one page of purchasable products for cards.
--   p_category_slug  optional; filters to that category and all its active descendants. Unknown / inactive: not_found.
--   p_limit          1..60; values above 60 are clamped to 60 (the applied value is echoed as `limit`). <1 or null: invalid_input.
--   p_offset         >= 0. null or negative: invalid_input.
-- Ordering is stable: listing.published_at desc, listing.id desc (id is the tie-break).
-- Returns:
--   {tax_mode: 'placeholder_no_gst', currency: 'INR', total, limit, offset,
--    items: [{listing_id, product_id, slug, title,
--             price_paise,            -- lowest live selling price over the purchasable SKUs ("from" price)
--             mrp_paise,              -- MRP of that same SKU's price row
--             in_stock,               -- any purchasable SKU orderable (made_to_order counts as in stock)
--             image: {path, alt} | null,          -- first ready product image by position (storage path, not a URL)
--             category: {id, slug, name},
--             seller: {id, display_name, slug}}]}
-- =====================================================================================================================
create function api.list_products(p_category_slug text default null, p_limit int default 24, p_offset int default 0)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_max_limit constant int := 60;
  v_limit     int;
  v_cat_ids   uuid[];
  v_total     bigint;
  v_items     jsonb;
begin
  if p_limit is null or p_limit < 1 or p_offset is null or p_offset < 0
     or (p_category_slug is not null and length(btrim(p_category_slug)) = 0) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, v_max_limit);

  if p_category_slug is not null then
    with recursive tree as (
      select c.id from catalog.category c where c.slug = p_category_slug and c.active
      union                                               -- union (not all): terminates even on a corrupt cycle
      select c.id from catalog.category c join tree t on c.parent_id = t.id where c.active
    )
    select array_agg(t.id) into v_cat_ids from tree t;
    if v_cat_ids is null then
      raise exception 'not_found' using errcode = 'P0001';
    end if;
  end if;

  select count(*) into v_total
    from catalog.listing l
    join catalog.product p   on p.id = l.product_id and p.status = 'published'
    join catalog.category c  on c.id = p.category_id and c.active
    join parties.seller sel  on sel.id = p.seller_id and sel.status = 'approved'
   where l.status = 'live'
     and (v_cat_ids is null or p.category_id = any (v_cat_ids))
     and exists (select 1
                   from catalog.sku s
                   join pricing.price pr on pr.sku_id = s.id and pr.valid @> now()
                  where s.product_id = p.id and s.active);

  with page as (
    select l.id as listing_id, l.slug, l.published_at,
           p.id as product_id, p.title, p.category_id, p.seller_id
      from catalog.listing l
      join catalog.product p   on p.id = l.product_id and p.status = 'published'
      join catalog.category c  on c.id = p.category_id and c.active
      join parties.seller sel  on sel.id = p.seller_id and sel.status = 'approved'
     where l.status = 'live'
       and (v_cat_ids is null or p.category_id = any (v_cat_ids))
       and exists (select 1
                     from catalog.sku s
                     join pricing.price pr on pr.sku_id = s.id and pr.valid @> now()
                    where s.product_id = p.id and s.active)
     order by l.published_at desc, l.id desc
    offset p_offset limit v_limit
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'listing_id', pg.listing_id, 'product_id', pg.product_id, 'slug', pg.slug, 'title', pg.title,
           'price_paise', agg.price_paise, 'mrp_paise', agg.mrp_paise, 'in_stock', agg.in_stock,
           'image', case when img.storage_path is null then null
                         else jsonb_build_object('path', img.storage_path, 'alt', img.alt_text) end,
           'category', jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name),
           'seller', jsonb_build_object('id', sel.id, 'display_name', sel.display_name, 'slug', sel.slug))
         order by pg.published_at desc, pg.listing_id desc), '[]'::jsonb)
    into v_items
    from page pg
    join catalog.category c on c.id = pg.category_id
    join parties.seller sel on sel.id = pg.seller_id
   cross join lateral (
     select min(pr.selling_paise) as price_paise,
            (array_agg(pr.mrp_paise order by pr.selling_paise, s.id))[1] as mrp_paise,
            coalesce(bool_or(s.stock_type = 'made_to_order' or coalesce(st.avail, 0) > 0), false) as in_stock
       from catalog.sku s
       join pricing.price pr on pr.sku_id = s.id and pr.valid @> now()
       left join lateral (select sum(k.on_hand - k.reserved) as avail
                            from inventory.stock k where k.sku_id = s.id) st on true
      where s.product_id = pg.product_id and s.active
   ) agg
    left join lateral (
     select m.storage_path, m.alt_text
       from catalog.media m
      where m.owner_type = 'product' and m.owner_id = pg.product_id and m.kind = 'image' and m.status = 'ready'
      order by m.position, m.id
      limit 1
   ) img on true;

  return jsonb_build_object(
    'tax_mode', 'placeholder_no_gst',
    'currency', 'INR',
    'total',    v_total,
    'limit',    v_limit,
    'offset',   p_offset,
    'items',    v_items);
end $$;

-- =====================================================================================================================
-- api.get_product: product detail by product id. Not found, not published, listing not live, seller not approved,
-- category inactive, or no purchasable SKU: not_found (never reveals which). Returns:
--   {tax_mode, currency, id, listing_id, slug, title, description, attributes, brand, origin_country, is_maker_made,
--    in_stock, max_qty_per_line: 20,
--    category: {id, slug, name}, category_path: [{id, slug, name}] (root first, includes the category itself),
--    seller: {id, display_name, slug},
--    skus:  [{sku_id, variant, stock_type, lead_time_days, price_paise, mrp_paise, in_stock, max_qty}]
--           ordered by price, only purchasable SKUs; max_qty = min(20, available), 20 for made_to_order,
--    media: [{id, owner_type: 'product'|'sku', sku_id | null, kind: 'image'|'video', path, alt, width, height,
--             ai_generated}]  ready items only, product media first, then by position}
-- =====================================================================================================================
create function api.get_product(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_max_qty constant int := 20;                          -- [TBD] same as cart_item_qty_check / api.add_item
  v_p       record;
  v_skus    jsonb;
  v_sku_ids uuid[];
  v_in_stock boolean;
  v_path    jsonb;
  v_media   jsonb;
begin
  if p_product_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select l.id as listing_id, l.slug, p.id, p.title, p.description, p.attributes, p.origin_country, p.is_maker_made,
         p.category_id, c.slug as category_slug, c.name as category_name, b.name as brand_name,
         sel.id as seller_id, sel.display_name as seller_name, sel.slug as seller_slug
    into v_p
    from catalog.product p
    join catalog.listing l   on l.product_id = p.id and l.status = 'live'
    join catalog.category c  on c.id = p.category_id and c.active
    join parties.seller sel  on sel.id = p.seller_id and sel.status = 'approved'
    left join catalog.brand b on b.id = p.brand_id
   where p.id = p_product_id and p.status = 'published';
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  select jsonb_agg(jsonb_build_object(
           'sku_id', x.id, 'variant', x.variant, 'stock_type', x.stock_type, 'lead_time_days', x.lead_time_days,
           'price_paise', x.selling_paise, 'mrp_paise', x.mrp_paise,
           'in_stock', x.max_qty > 0, 'max_qty', x.max_qty)
         order by x.selling_paise, x.seller_sku, x.id),
         array_agg(x.id),
         coalesce(bool_or(x.max_qty > 0), false)
    into v_skus, v_sku_ids, v_in_stock
    from (
      select s.id, s.variant, s.stock_type, s.lead_time_days, s.seller_sku, pr.selling_paise, pr.mrp_paise,
             case when s.stock_type = 'made_to_order' then v_max_qty
                  else least(v_max_qty::bigint, greatest(coalesce(st.avail, 0), 0))::int end as max_qty
        from catalog.sku s
        join pricing.price pr on pr.sku_id = s.id and pr.valid @> now()
        left join lateral (select sum(k.on_hand - k.reserved) as avail
                             from inventory.stock k where k.sku_id = s.id) st on true
       where s.product_id = p_product_id and s.active
    ) x;
  if v_skus is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  with recursive up as (
    select c.id, c.parent_id, c.slug, c.name, 1 as depth from catalog.category c where c.id = v_p.category_id
    union all
    select c.id, c.parent_id, c.slug, c.name, u.depth + 1
      from catalog.category c join up u on c.id = u.parent_id
     where u.depth < 8
  )
  select jsonb_agg(jsonb_build_object('id', u.id, 'slug', u.slug, 'name', u.name) order by u.depth desc)
    into v_path
    from up u;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id, 'owner_type', m.owner_type,
           'sku_id', case when m.owner_type = 'sku' then m.owner_id end,
           'kind', m.kind, 'path', m.storage_path, 'alt', m.alt_text, 'width', m.width, 'height', m.height,
           'ai_generated', m.ai_generated)
         order by (m.owner_type = 'sku'), m.position, m.id), '[]'::jsonb)
    into v_media
    from catalog.media m
   where m.status = 'ready' and m.kind in ('image', 'video')
     and ((m.owner_type = 'product' and m.owner_id = p_product_id)
          or (m.owner_type = 'sku' and m.owner_id = any (v_sku_ids)));

  return jsonb_build_object(
    'tax_mode',         'placeholder_no_gst',
    'currency',         'INR',
    'id',               v_p.id,
    'listing_id',       v_p.listing_id,
    'slug',             v_p.slug,
    'title',            v_p.title,
    'description',      v_p.description,
    'attributes',       v_p.attributes,
    'brand',            v_p.brand_name,
    'origin_country',   v_p.origin_country,
    'is_maker_made',    v_p.is_maker_made,
    'in_stock',         v_in_stock,
    'max_qty_per_line', v_max_qty,
    'category',         jsonb_build_object('id', v_p.category_id, 'slug', v_p.category_slug, 'name', v_p.category_name),
    'category_path',    coalesce(v_path, '[]'::jsonb),
    'seller',           jsonb_build_object('id', v_p.seller_id, 'display_name', v_p.seller_name, 'slug', v_p.seller_slug),
    'skus',             v_skus,
    'media',            v_media);
end $$;

-- =====================================================================================================================
-- api.get_product_by_slug: same result as get_product, resolved from the LIVE listing slug (storefront URLs).
-- null / empty: invalid_input. No live listing with that slug (or not purchasable): not_found.
-- =====================================================================================================================
create function api.get_product_by_slug(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_product_id uuid;
begin
  if p_slug is null or length(btrim(p_slug)) = 0 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select l.product_id into v_product_id
    from catalog.listing l
   where l.slug = p_slug and l.status = 'live';
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  return api.get_product(v_product_id);
end $$;

-- =====================================================================================================================
-- Privileges: public browse. anon + authenticated only; never PUBLIC, never service_role.
-- Owner stays the migrating role (see header).
-- =====================================================================================================================
revoke all on function api.list_categories()                  from public, anon, authenticated, service_role;
revoke all on function api.list_products(text, int, int)      from public, anon, authenticated, service_role;
revoke all on function api.get_product(uuid)                  from public, anon, authenticated, service_role;
revoke all on function api.get_product_by_slug(text)          from public, anon, authenticated, service_role;
grant execute on function api.list_categories()               to anon, authenticated;
grant execute on function api.list_products(text, int, int)   to anon, authenticated;
grant execute on function api.get_product(uuid)               to anon, authenticated;
grant execute on function api.get_product_by_slug(text)       to anon, authenticated;
