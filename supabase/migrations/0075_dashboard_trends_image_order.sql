-- 0075_dashboard_trends_image_order
-- Source: docs/03-PRD.md 4.2 / 11 (seller dashboard, product photos), docs/DBSCHEMA.md 7 (catalog.media.position), 11 (oms), 29.1 (C-76).
-- Depends on 0007 (catalog.media), 0011 (oms), 0057 / 0060 (seller_product_json, lock_product, idem helpers), 0073 (parties.finance_seller).
--
-- 1. api.seller_reorder_product_images(product, media ids, key): the photo order is catalog.media.position and the FIRST photo is the main one (the
--    storefront already reads it that way). The caller sends every photo id of the product once, in the new order; anything else is invalid_input.
--    Draft, rejected or paused products only (same rule as add / remove). Idempotent by key. Replacing a photo needs no new RPC (add, then remove).
-- 2. Dashboard charts read the order snapshot, the same source as seller_earnings (0063), so no number is calculated a second way:
--      api.seller_sales_trend(days, seller)  per IST day: orders and sales (line totals), the shipment status mix, the five best products.
--      api.admin_ops_trend(days)             the same across the platform (orders.view): per day, status mix, the five sellers with most sales.
--    A shipment is COUNTED when it is not cancelled, failed or waiting for payment; the status mix shows every shipment of the window. Sales = the sum of
--    the shipment's order lines; delivery fees, COD fee and tax are not in it (all 0 today, and the tax base is [VERIFY - CA]). The window is the last N
--    days (7..90, default 30) ending today, in Asia/Kolkata. Money in paise.
--    The seller figure is for the owner and for staff whose role may see money (parties.finance_seller): a delivery agent has no payouts or prices (0005).
-- 3. oms.shipment gets an index on created_at for the platform-wide window (the seller one already exists).
set lock_timeout = '5s';

create index if not exists shipment_created_at_idx on oms.shipment (created_at desc);

-- ---------------------------------------------------------------------------------------------------------------------
-- Photo order
-- ---------------------------------------------------------------------------------------------------------------------
create function api.seller_reorder_product_images(p_product_id uuid, p_media_ids uuid[], p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; v_have uuid[]; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_product_id is null or p_media_ids is null or cardinality(p_media_ids) = 0 or cardinality(p_media_ids) > 8
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'seller_reorder_product_images:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'm', to_jsonb(p_media_ids))::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  p := catalog.lock_product(p_product_id);                                       -- not_found unless the caller's seller owns it
  if p.status not in ('draft', 'rejected', 'paused') then raise exception 'not_editable' using errcode = 'P0001'; end if;
  select coalesce(array_agg(m.id order by m.id), '{}') into v_have from catalog.media m
   where m.owner_type = 'product' and m.owner_id = p.id and m.kind = 'image';
  if (select array_agg(x order by x) from unnest(p_media_ids) x) is distinct from v_have then
    raise exception 'invalid_input' using errcode = 'P0001';                      -- every photo of the product, once each, and nothing else
  end if;
  update catalog.media m set position = o.ord - 1 from unnest(p_media_ids) with ordinality as o(id, ord) where m.id = o.id;
  update catalog.product set updated_at = now() where id = p.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.media.reorder', 'catalog.product', p.id::text, nullif(current_setting('app.request_id', true), ''),
          null, jsonb_build_object('order', to_jsonb(p_media_ids)));
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Dashboard windows
-- ---------------------------------------------------------------------------------------------------------------------
-- one place for "which shipments count"
create function parties.counted_status(p_status text) returns boolean
language sql immutable set search_path = '' as $$
  select p_status not in ('cancelled', 'payment_failed', 'pending_payment', 'capacity_rejected')
$$;

create function api.seller_sales_trend(p_days int default 30, p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := parties.finance_seller(p_seller_id); v_days int := least(greatest(coalesce(p_days, 30), 7), 90);
  v_to date := (now() at time zone 'Asia/Kolkata')::date; v_from date; v_series jsonb; v_status jsonb; v_top jsonb;
begin
  v_from := v_to - (v_days - 1);
  with sh as (
    select s.id, s.status, (s.created_at at time zone 'Asia/Kolkata')::date as d,
           coalesce(sum(i.line_total_paise), 0)::bigint as sales
      from oms.shipment s
      left join oms.shipment_item si on si.shipment_id = s.id
      left join oms.order_item i on i.id = si.order_item_id and i.seller_id = s.seller_id
     where s.seller_id = v_id and s.created_at >= (v_from::timestamp at time zone 'Asia/Kolkata') group by s.id, s.status, s.created_at),
  dd as (select g::date as d from generate_series(v_from, v_to, interval '1 day') g)
  select coalesce(jsonb_agg(jsonb_build_object('day', dd.d, 'orders', coalesce(x.orders, 0), 'sales_paise', coalesce(x.sales, 0)) order by dd.d), '[]'::jsonb)
    into v_series
    from dd left join (select d, count(*) filter (where parties.counted_status(status))::int as orders,
                               coalesce(sum(sales) filter (where parties.counted_status(status)), 0)::bigint as sales from sh group by d) x on x.d = dd.d;
  select coalesce(jsonb_object_agg(t.status, t.n), '{}'::jsonb) into v_status from (
    select s.status, count(*)::int as n from oms.shipment s
     where s.seller_id = v_id and s.created_at >= (v_from::timestamp at time zone 'Asia/Kolkata') group by s.status) t;
  select coalesce(jsonb_agg(jsonb_build_object('title', t.title, 'units', t.units, 'sales_paise', t.sales) order by t.sales desc, t.title), '[]'::jsonb) into v_top from (
    select coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi', 'item') as title, sum(si.qty)::int as units, sum(i.line_total_paise)::bigint as sales
      from oms.shipment s
      join oms.shipment_item si on si.shipment_id = s.id
      join oms.order_item i on i.id = si.order_item_id and i.seller_id = s.seller_id
     where s.seller_id = v_id and s.created_at >= (v_from::timestamp at time zone 'Asia/Kolkata') and parties.counted_status(s.status)
     group by 1 order by sales desc, title limit 5) t;
  return jsonb_build_object('seller_id', v_id, 'from', v_from, 'to', v_to, 'days', v_series, 'status', v_status, 'top_products', v_top,
    'total_orders', (select coalesce(sum((e ->> 'orders')::int), 0) from jsonb_array_elements(v_series) e),
    'total_sales_paise', (select coalesce(sum((e ->> 'sales_paise')::bigint), 0) from jsonb_array_elements(v_series) e));
end $$;

create function api.admin_ops_trend(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_days int := least(greatest(coalesce(p_days, 30), 7), 90); v_to date := (now() at time zone 'Asia/Kolkata')::date; v_from date;
  v_series jsonb; v_status jsonb; v_top jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('orders.view')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  v_from := v_to - (v_days - 1);
  with sh as (
    select s.id, s.seller_id, s.status, (s.created_at at time zone 'Asia/Kolkata')::date as d, coalesce(sum(i.line_total_paise), 0)::bigint as sales
      from oms.shipment s
      left join oms.shipment_item si on si.shipment_id = s.id
      left join oms.order_item i on i.id = si.order_item_id
     where s.created_at >= (v_from::timestamp at time zone 'Asia/Kolkata') group by s.id, s.seller_id, s.status, s.created_at),
  dd as (select g::date as d from generate_series(v_from, v_to, interval '1 day') g)
  select coalesce(jsonb_agg(jsonb_build_object('day', dd.d, 'orders', coalesce(x.orders, 0), 'sales_paise', coalesce(x.sales, 0)) order by dd.d), '[]'::jsonb)
    into v_series
    from dd left join (select d, count(*) filter (where parties.counted_status(status))::int as orders,
                               coalesce(sum(sales) filter (where parties.counted_status(status)), 0)::bigint as sales from sh group by d) x on x.d = dd.d;
  select coalesce(jsonb_object_agg(t.status, t.n), '{}'::jsonb) into v_status from (
    select s.status, count(*)::int as n from oms.shipment s where s.created_at >= (v_from::timestamp at time zone 'Asia/Kolkata') group by s.status) t;
  select coalesce(jsonb_agg(jsonb_build_object('seller_id', t.seller_id, 'seller_name', t.name, 'orders', t.orders, 'sales_paise', t.sales) order by t.sales desc, t.seller_id), '[]'::jsonb)
    into v_top from (
    select s.seller_id, (select d.display_name from parties.seller d where d.id = s.seller_id) as name, count(distinct s.id)::int as orders,
           sum(i.line_total_paise)::bigint as sales
      from oms.shipment s
      join oms.shipment_item si on si.shipment_id = s.id
      join oms.order_item i on i.id = si.order_item_id
     where s.created_at >= (v_from::timestamp at time zone 'Asia/Kolkata') and parties.counted_status(s.status)
     group by s.seller_id order by sales desc, s.seller_id limit 5) t;
  return jsonb_build_object('from', v_from, 'to', v_to, 'days', v_series, 'status', v_status, 'top_sellers', v_top,
    'total_orders', (select coalesce(sum((e ->> 'orders')::int), 0) from jsonb_array_elements(v_series) e),
    'total_sales_paise', (select coalesce(sum((e ->> 'sales_paise')::bigint), 0) from jsonb_array_elements(v_series) e));
end $$;

revoke all on function parties.counted_status(text) from public, anon, authenticated, service_role;
revoke all on function api.seller_reorder_product_images(uuid, uuid[], text), api.seller_sales_trend(int, uuid), api.admin_ops_trend(int) from public, anon, service_role;
grant execute on function api.seller_reorder_product_images(uuid, uuid[], text), api.seller_sales_trend(int, uuid), api.admin_ops_trend(int) to authenticated;
