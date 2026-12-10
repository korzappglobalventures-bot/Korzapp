-- 0036_rpc_order_reads
-- Source: docs/DBSCHEMA.md section 11 (oms), section 4.7 (RLS/RPC patterns), section 29.1 C-25 (RPC range 0030+, GST placeholder).
-- Depends on 0004 (api.current_seller_ids, api.has_permission), 0011 (oms), 0013 (tax.invoice), 0006 (parties.seller),
-- 0031 (place_order writes the rows these RPCs read).
--
-- Order read RPCs, schema `api` (the only schema exposed to clients). Callers are identified ONLY by auth.uid(); no user id
-- is ever a parameter. All are STABLE SECURITY DEFINER owned by the migrating role with an empty search_path (documented
-- exception to rule 3.2, same as 0033 / 0030): they read oms, parties and tax. EXECUTE: authenticated only
-- (not anon, not service_role, not PUBLIC).
--   api.my_orders(limit, offset)                customer: own orders, newest first
--   api.get_my_order(order_id)                  customer: one own order with items, shipments, invoices
--   api.seller_orders(limit, offset, status)    seller staff: shipments of their sellers, newest first
--   api.get_seller_order(shipment_id)           seller staff: one shipment with only that seller's items
--   api.admin_orders(limit, offset, status)     platform staff with 'orders.view': all orders, newest first
--
-- Privacy: no customer personal data (name, phone, address, ship_to, customer_id) in any seller or admin output at this
-- stage. The customer sees their own order only; other callers get not_found (existence is never revealed).
-- item_count everywhere = total UNITS (sum of qty), not number of lines.
-- Seller line totals: order_item.line_total_paise (the snapshot value; GST placeholder, so equal to unit price x qty).
-- PLACEHOLDER [VERIFY - CA] GST: get_my_order carries tax_mode = 'placeholder_no_gst'; no tax logic here.
--
-- Error codes (SQLSTATE P0001, message = stable code): not_authenticated, invalid_input, not_found, forbidden.
-- Paging: limit is clamped to 50 (the applied value is echoed as `limit`); limit < 1, null, or offset < 0 / null is invalid_input.
--
-- Performance notes:
--   * my_orders walks oms.order_customer_idx (customer_id, placed_at desc); item counts are a per-page LATERAL on the
--     order_item unique (order_id, line_no) index.
--   * seller_orders / get_seller_order use oms.shipment_seller_idx (seller_id, created_at desc); the status filter is applied
--     on the heap (status is not in that index; fine at M1 volume). Totals are computed per page row only.
--   * admin_orders scans oms."order" with no supporting index on (placed_at desc, id desc) and (status, placed_at desc):
--     a seq scan + sort / count. Missing indexes worth adding later (CONCURRENTLY, so NOT in this transactional file):
--       oms."order" (placed_at desc, id desc)                       -- admin unfiltered list
--       oms."order" (status, placed_at desc, id desc)               -- admin status-filtered list
--       oms.shipment (seller_id, status, created_at desc)           -- seller status-filtered list
--     tax.invoice (order_id) already has an index (0013).
set lock_timeout = '5s';

-- =====================================================================================================================
-- api.my_orders
-- =====================================================================================================================
create function api.my_orders(p_limit int default 20, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_limit int;
  v_total bigint;
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_limit is null or p_limit < 1 or p_offset is null or p_offset < 0 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, 50);

  select count(*) into v_total from oms."order" o where o.customer_id = v_uid;

  select coalesce(jsonb_agg(jsonb_build_object(
           'order_id', p.id, 'order_no', p.order_no, 'status', p.status, 'payment_method', p.payment_method,
           'grand_total_paise', p.grand_total_paise, 'placed_at', p.placed_at, 'item_count', c.n)
         order by p.placed_at desc, p.id desc), '[]'::jsonb)
    into v_items
    from (select o.id, o.order_no, o.status, o.payment_method, o.grand_total_paise, o.placed_at
            from oms."order" o
           where o.customer_id = v_uid
           order by o.placed_at desc, o.id desc
           limit v_limit offset p_offset) p
    left join lateral (select coalesce(sum(i.qty), 0)::int as n from oms.order_item i where i.order_id = p.id) c on true;

  return jsonb_build_object('total', v_total, 'limit', v_limit, 'offset', p_offset, 'items', v_items);
end $$;

-- =====================================================================================================================
-- api.get_my_order
-- =====================================================================================================================
create function api.get_my_order(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_o         oms."order"%rowtype;
  v_items     jsonb;
  v_shipments jsonb;
  v_invoices  jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_order_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = v_uid;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';          -- unknown and someone else's look identical
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'),
           'variant', i.sku_attributes, 'qty', i.qty,
           'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise)
         order by i.line_no), '[]'::jsonb)
    into v_items
    from oms.order_item i where i.order_id = v_o.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', s.id, 'seller_name', sl.display_name, 'status', s.status, 'delivery_mode', s.delivery_mode)
         order by s.created_at, s.id), '[]'::jsonb)
    into v_shipments
    from oms.shipment s
    left join parties.seller sl on sl.id = s.seller_id
   where s.order_id = v_o.id;

  -- sale invoices only (INV / BOS / SIM); platform FEE invoices are addressed to sellers. Empty until issuing exists.
  select coalesce(jsonb_agg(jsonb_build_object('number', v.number, 'status', v.status)
                            order by v.issued_at, v.number), '[]'::jsonb)
    into v_invoices
    from tax.invoice v
   where v.order_id = v_o.id and v.doc_type in ('INV', 'BOS', 'SIM');

  return jsonb_build_object(
    'order_id', v_o.id, 'order_no', v_o.order_no, 'status', v_o.status, 'payment_method', v_o.payment_method,
    'placed_at', v_o.placed_at, 'tax_mode', 'placeholder_no_gst',
    'totals', jsonb_build_object(
      'items_paise', v_o.items_total_paise, 'delivery_fee_paise', v_o.delivery_fee_paise,
      'cod_fee_paise', v_o.cod_fee_paise, 'round_off_paise', v_o.round_off_paise,
      'grand_total_paise', v_o.grand_total_paise),
    'items', v_items, 'shipments', v_shipments, 'invoices', v_invoices);
end $$;

-- =====================================================================================================================
-- api.seller_orders
-- =====================================================================================================================
create function api.seller_orders(p_limit int default 20, p_offset int default 0, p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_ids   uuid[];
  v_limit int;
  v_total bigint;
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_limit is null or p_limit < 1 or p_offset is null or p_offset < 0
     or (p_status is not null and length(btrim(p_status)) = 0) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, 50);
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);

  select count(*) into v_total
    from oms.shipment s
   where s.seller_id = any (v_ids) and (p_status is null or s.status = p_status);

  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', p.id, 'order_no', p.order_no, 'status', p.status, 'delivery_mode', p.delivery_mode,
           'payment_method', p.payment_method, 'cod_amount_paise', p.cod_amount_paise,
           'total_paise', c.total, 'item_count', c.n, 'placed_at', p.placed_at)
         order by p.created_at desc, p.id desc), '[]'::jsonb)
    into v_items
    from (select s.id, s.created_at, s.status, s.delivery_mode, s.payment_method, s.cod_amount_paise,
                 o.order_no, o.placed_at
            from oms.shipment s
            join oms."order" o on o.id = s.order_id
           where s.seller_id = any (v_ids) and (p_status is null or s.status = p_status)
           order by s.created_at desc, s.id desc
           limit v_limit offset p_offset) p
    left join lateral (
      select coalesce(sum(i.line_total_paise), 0)::bigint as total, coalesce(sum(si.qty), 0)::int as n
        from oms.shipment_item si
        join oms.order_item i on i.id = si.order_item_id
       where si.shipment_id = p.id) c on true;

  return jsonb_build_object('total', v_total, 'limit', v_limit, 'offset', p_offset, 'items', v_items);
end $$;

-- =====================================================================================================================
-- api.get_seller_order
-- =====================================================================================================================
create function api.get_seller_order(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_ids   uuid[];
  v_s     oms.shipment%rowtype;
  v_o     record;
  v_items jsonb;
  v_total bigint;
  v_n     int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_shipment_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);

  select * into v_s from oms.shipment s where s.id = p_shipment_id and s.seller_id = any (v_ids);
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select o.order_no, o.placed_at into v_o from oms."order" o where o.id = v_s.order_id;

  -- only the items attached to THIS shipment (one seller by construction); i.seller_id = v_s.seller_id is belt and braces
  select coalesce(jsonb_agg(jsonb_build_object(
           'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'),
           'variant', i.sku_attributes, 'qty', si.qty,
           'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise)
         order by i.line_no), '[]'::jsonb),
         coalesce(sum(i.line_total_paise), 0)::bigint, coalesce(sum(si.qty), 0)::int
    into v_items, v_total, v_n
    from oms.shipment_item si
    join oms.order_item i on i.id = si.order_item_id
   where si.shipment_id = v_s.id and i.seller_id = v_s.seller_id;

  return jsonb_build_object(
    'shipment_id', v_s.id, 'order_no', v_o.order_no, 'status', v_s.status, 'delivery_mode', v_s.delivery_mode,
    'payment_method', v_s.payment_method, 'cod_amount_paise', v_s.cod_amount_paise,
    'total_paise', v_total, 'item_count', v_n, 'placed_at', v_o.placed_at, 'promise_at', v_s.promise_at,
    'items', v_items);
end $$;

-- =====================================================================================================================
-- api.admin_orders
-- =====================================================================================================================
create function api.admin_orders(p_limit int default 20, p_offset int default 0, p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_limit int;
  v_total bigint;
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not (select api.has_permission('orders.view')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_limit is null or p_limit < 1 or p_offset is null or p_offset < 0
     or (p_status is not null and length(btrim(p_status)) = 0) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, 50);

  select count(*) into v_total from oms."order" o where (p_status is null or o.status = p_status);

  select coalesce(jsonb_agg(jsonb_build_object(
           'order_id', p.id, 'order_no', p.order_no, 'status', p.status, 'payment_method', p.payment_method,
           'grand_total_paise', p.grand_total_paise, 'placed_at', p.placed_at,
           'shipment_count', c.shipments, 'seller_count', c.sellers)
         order by p.placed_at desc, p.id desc), '[]'::jsonb)
    into v_items
    from (select o.id, o.order_no, o.status, o.payment_method, o.grand_total_paise, o.placed_at
            from oms."order" o
           where (p_status is null or o.status = p_status)
           order by o.placed_at desc, o.id desc
           limit v_limit offset p_offset) p
    left join lateral (
      select count(*)::int as shipments, count(distinct s.seller_id)::int as sellers
        from oms.shipment s where s.order_id = p.id) c on true;

  return jsonb_build_object('total', v_total, 'limit', v_limit, 'offset', p_offset, 'items', v_items);
end $$;

-- =====================================================================================================================
-- Privileges: authenticated only.
-- =====================================================================================================================
revoke all on function api.my_orders(int, int)                from public, anon, authenticated, service_role;
revoke all on function api.get_my_order(uuid)                 from public, anon, authenticated, service_role;
revoke all on function api.seller_orders(int, int, text)      from public, anon, authenticated, service_role;
revoke all on function api.get_seller_order(uuid)             from public, anon, authenticated, service_role;
revoke all on function api.admin_orders(int, int, text)       from public, anon, authenticated, service_role;
grant execute on function api.my_orders(int, int)             to authenticated;
grant execute on function api.get_my_order(uuid)              to authenticated;
grant execute on function api.seller_orders(int, int, text)   to authenticated;
grant execute on function api.get_seller_order(uuid)          to authenticated;
grant execute on function api.admin_orders(int, int, text)    to authenticated;
