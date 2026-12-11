-- 0056_seller_products_list
-- Source: docs/03-PRD.md section 11 (Catalog and listings: statuses draft, in review, live, rejected, blocked; Inventory: low-stock alerts),
-- docs/DBSCHEMA.md section 7 (catalog), 4.3 (keyset paging), 29.1 (C-57).
-- Depends on 0004 (api.current_seller_ids), 0007 (catalog), 0008 (pricing), 0009 (inventory).
--
-- api.seller_products: the seller's own product list (read only). Drafts, paused and rejected products included, which the public
-- catalog RPCs (0033) never show. Owner RPCs that create or change products are NOT in this migration.
--   api.seller_products(p_status text default null, p_query text default null, p_limit int default 25, p_after jsonb default null)
-- Callers: the owner of a seller, or its staff (api.current_seller_ids). A caller with no seller gets an empty page, like api.seller_orders.
-- Returns {items, next, counts}: items newest-updated first (keyset on (updated_at, id)); counts = products per status for the filter tabs
-- (archived are left out of counts and, unless asked for with p_status = 'archived', out of the list).
-- Each item: product_id, title, status, listing_status, category {id, name}, image {path, alt} | null, sku_count, price_min_paise,
-- price_max_paise (current prices of active SKUs, null when none is priced), stock_available (ready SKUs: on_hand - reserved, summed),
-- has_made_to_order, low_stock, updated_at. No cost, commission or buyer data.
set lock_timeout = '5s';

create function api.seller_products(
  p_status text default null, p_query text default null, p_limit int default 25, p_after jsonb default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_ids   uuid[];
  v_limit int;
  v_q     text := nullif(btrim(coalesce(p_query, '')), '');
  v_after_ts timestamptz; v_after_id uuid;
  v_items jsonb; v_next jsonb; v_counts jsonb; v_n int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_limit is null or p_limit < 1
     or (p_status is not null and p_status not in ('draft','in_review','published','paused','rejected','archived'))
     or (v_q is not null and char_length(v_q) > 100) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin
      v_after_ts := (p_after ->> 'updated_at')::timestamptz;
      v_after_id := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001';
    end;
    if v_after_ts is null or v_after_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);

  select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) into v_counts
    from (select p.status, count(*) as n from catalog.product p
           where p.seller_id = any (v_ids) and p.status <> 'archived' group by p.status) c;

  with page as (
    select p.id, p.title, p.status, p.category_id, p.updated_at
      from catalog.product p
     where p.seller_id = any (v_ids)
       and ((p_status is null and p.status <> 'archived') or p.status = p_status)
       and (v_q is null or p.title ilike '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
       and (p_after is null or (p.updated_at, p.id) < (v_after_ts, v_after_id))
     order by p.updated_at desc, p.id desc
     limit v_limit + 1
  ), shown as (select * from page order by updated_at desc, id desc limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object(
           'product_id', s.id, 'title', s.title, 'status', s.status,
           'listing_status', lst.status,
           'category', jsonb_build_object('id', c.id, 'name', c.name),
           'image', case when img.storage_path is null then null
                         else jsonb_build_object('path', img.storage_path, 'alt', img.alt_text) end,
           'sku_count', agg.sku_count, 'price_min_paise', agg.price_min, 'price_max_paise', agg.price_max,
           'stock_available', agg.stock_available, 'has_made_to_order', agg.has_mto, 'low_stock', agg.low_stock,
           'updated_at', s.updated_at) order by s.updated_at desc, s.id desc), '[]'::jsonb),
         (select count(*) from page)
    into v_items, v_n
    from shown s
    join catalog.category c on c.id = s.category_id
    left join lateral (
      select l.status from catalog.listing l where l.product_id = s.id order by l.created_at desc, l.id desc limit 1) lst on true
    left join lateral (
      select m.storage_path, m.alt_text from catalog.media m
       where m.owner_type = 'product' and m.owner_id = s.id and m.kind = 'image' and m.status = 'ready'
       order by m.position, m.id limit 1) img on true
    cross join lateral (
      select count(*)::int as sku_count,
             min(pr.selling_paise) as price_min, max(pr.selling_paise) as price_max,
             coalesce(sum(case when k.stock_type = 'ready' then st.avail end), 0)::int as stock_available,
             coalesce(bool_or(k.stock_type = 'made_to_order'), false) as has_mto,
             coalesce(bool_or(st.low), false) as low_stock
        from catalog.sku k
        left join pricing.price pr on pr.sku_id = k.id and pr.valid @> now()
        left join lateral (
          select sum(x.on_hand - x.reserved) as avail,
                 bool_or(x.low_stock_threshold is not null and x.on_hand - x.reserved <= x.low_stock_threshold) as low
            from inventory.stock x where x.sku_id = k.id) st on true
       where k.product_id = s.id and k.active) agg;

  if v_n > v_limit then
    v_next := jsonb_build_object('updated_at', v_items -> (v_limit - 1) ->> 'updated_at', 'id', v_items -> (v_limit - 1) ->> 'product_id');
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next, 'counts', v_counts);
end $$;

revoke all on function api.seller_products(text, text, int, jsonb) from public, anon, service_role;
grant execute on function api.seller_products(text, text, int, jsonb) to authenticated;
