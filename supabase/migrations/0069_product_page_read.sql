-- 0069_product_page_read
-- Source: docs/PRD 4.1 "Product page" row, docs/DESIGN.md 6 (price block, prior-price rule), docs/DBSCHEMA.md C-70.
-- Depends on 0008 (pricing.price), 0034 (api.get_product), 0061 (parties.seller_delivery_settings).
--
-- Extends api.get_product (and so api.get_product_by_slug, which delegates). Additive only:
--   skus[].prior_price_paise  bigint|null  lowest selling price in the 30 days BEFORE the current price began, only when
--                                          that is higher than the current price AND the current price began within the
--                                          last 30 days (a real, recent drop). Read from pricing.price (effective-dated,
--                                          rows never edited), so no new table is needed (C-70). Null = show nothing.
--   skus[].perishable         boolean      handling_flags contains 'perishable' (PRD: not returnable for change of mind).
--   delivery.self / delivery.pickup  boolean  modes the seller has switched on (SELF; PICKUP also needs an active pickup
--                                          warehouse). MODES ONLY: no fee, no address, no date (delivery charging and
--                                          the promise engine are not built).
-- Same signature, attributes, owner and privileges as 0034; everything else in the body is copied from it.
set lock_timeout = '5s';

create or replace function api.get_product(p_product_id uuid) returns jsonb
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
         sel.id as seller_id, sel.display_name as seller_name, sel.slug as seller_slug,
         sel.gstin as seller_gstin, nullif(btrim(sel.udyam_number), '') as seller_udyam,
         sel.home_state_code::text as seller_state_code,
         (select nullif(btrim(w.address ->> 'city'), '')
            from parties.seller_warehouse w
           where w.seller_id = sel.id and w.active and w.is_pickup
             and nullif(btrim(w.address ->> 'city'), '') is not null
           order by w.id
           limit 1) as seller_city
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
           'prior_price_paise', x.prior_paise, 'perishable', x.perishable,
           'in_stock', x.max_qty > 0, 'max_qty', x.max_qty)
         order by x.selling_paise, x.seller_sku, x.id),
         array_agg(x.id),
         coalesce(bool_or(x.max_qty > 0), false)
    into v_skus, v_sku_ids, v_in_stock
    from (
      select s.id, s.variant, s.stock_type, s.lead_time_days, s.seller_sku, pr.selling_paise, pr.mrp_paise,
             case when pp.lowest > pr.selling_paise then pp.lowest end as prior_paise,
             ('perishable' = any (s.handling_flags)) as perishable,
             case when s.stock_type = 'made_to_order' then v_max_qty
                  else least(v_max_qty::bigint, greatest(coalesce(st.avail, 0), 0))::int end as max_qty
        from catalog.sku s
        join pricing.price pr on pr.sku_id = s.id and pr.valid @> now()
        left join lateral (select min(h.selling_paise) as lowest
                             from pricing.price h
                            where h.sku_id = s.id and h.id <> pr.id
                              and h.valid && tstzrange(lower(pr.valid) - interval '30 days', lower(pr.valid), '[)')
                          ) pp on lower(pr.valid) > now() - interval '30 days'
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
    'seller',           jsonb_build_object('id', v_p.seller_id, 'display_name', v_p.seller_name, 'slug', v_p.seller_slug,
                                           'gstin', v_p.seller_gstin, 'udyam_number', v_p.seller_udyam,
                                           'city', v_p.seller_city, 'state_code', v_p.seller_state_code),
    'delivery',         jsonb_build_object(
                          'self',   coalesce((select 'SELF' = any (d.modes)
                                                from parties.seller_delivery_settings d where d.seller_id = v_p.seller_id), false),
                          'pickup', coalesce((select 'PICKUP' = any (d.modes)
                                                from parties.seller_delivery_settings d where d.seller_id = v_p.seller_id), false)
                                    and exists (select 1 from parties.seller_warehouse w
                                                 where w.seller_id = v_p.seller_id and w.active and w.is_pickup)),
    'skus',             v_skus,
    'media',            v_media);
end $$;

revoke all on function api.get_product(uuid)         from public, anon, authenticated, service_role;
grant execute on function api.get_product(uuid)      to anon, authenticated;
