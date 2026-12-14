-- 0089_delivery_agent_read_gaps
-- Source: docs/03-PRD.md (roles), supabase/migrations/0005_seed_rbac.sql (seller_delivery_agent: "Delivery module only: no prices, no payouts"),
-- docs/DBSCHEMA.md 29.1 (C-90). Closes the seller audit gap: a delivery agent could read earnings, the product list and prices, invoices, delivery
-- settings and order prices, and could change products, prices and delivery settings through catalog.guard_seller.
-- Depends on 0004, 0041, 0056, 0057, 0061, 0062, 0067.
--
-- parties.seller_ids_full(): the caller's sellers where the caller is the owner or holds a role other than seller_delivery_agent (the same rule as
-- parties.finance_seller, 0073). A person who is ONLY a delivery agent at a seller gets nothing for that seller from the functions below.
--   api.seller_earnings, api.seller_products, api.seller_get_product, api.seller_get_invoice, api.get_delivery_settings
--       use seller_ids_full: an agent-only caller gets the answer a stranger gets (an empty page, or not_found / invalid_input as before).
--   catalog.guard_seller (every product, price, stock, delivery-settings and zone write): not_found for an agent-only caller.
--   api.seller_orders, api.get_seller_order: an agent still sees the shipments of the delivery stages (packed .. delivered, delivery_failed,
--       returned_to_seller) and the COD cash to collect, but total_paise, unit_price_paise and line_total_paise are null, and orders before packing
--       are not visible to them (not_found).
-- Not changed here (reported, not hidden): the fulfilment WRITE steps (accept, production, pack, dispatch) still accept an agent.
-- The bodies below are the latest text of each function with only the lines named above changed.
set lock_timeout = '5s';

create function parties.seller_ids_full() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(s.id), '{}'::uuid[])
    from parties.seller s
   where s.id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))
     and (s.owner_user_id = (select auth.uid())
          or exists (select 1 from identity.user_role ur join identity.role r on r.id = ur.role_id
                      where ur.user_id = (select auth.uid()) and ur.seller_id = s.id and ur.revoked_at is null and r.code <> 'seller_delivery_agent')
          or exists (select 1 from identity.staff_membership sm join identity.role r on r.id = sm.role_id
                      where sm.user_id = (select auth.uid()) and sm.seller_id = s.id and sm.status = 'active' and r.code <> 'seller_delivery_agent')) $$;
revoke all on function parties.seller_ids_full() from public, anon, authenticated, service_role;

create or replace function api.seller_earnings(p_limit int default 25, p_after jsonb default null, p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_ids uuid[]; v_id uuid; v_limit int; v_ts timestamptz; v_sid uuid;
  v_bal jsonb; v_tot jsonb; v_items jsonb; v_next jsonb; v_n int;
  c_progress constant text[] := array['confirmed','seller_accepted','in_production','ready','packed','out_for_delivery','partner_booked',
                                      'partner_assigned','mode_changed','ready_for_pickup','ready_to_ship','picked_up','in_transit'];
  c_delivered constant text[] := array['delivered','picked_up_by_customer','settlement_eligible'];
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin
      v_ts := (p_after ->> 'created_at')::timestamptz; v_sid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001';
    end;
    if v_ts is null or v_sid is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  if cardinality(v_ids) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_seller_id is null then
    if cardinality(v_ids) > 1 then
      raise exception 'seller_selection_required' using errcode = 'P0001', detail = array_to_string(v_ids, ',');
    end if;
    v_id := v_ids[1];
  elsif not (p_seller_id = any (v_ids)) then
    raise exception 'invalid_input' using errcode = 'P0001';
  else
    v_id := p_seller_id;
  end if;

  select coalesce(jsonb_object_agg(x.code, jsonb_build_object('posted_paise', x.posted, 'pending_paise', x.pending)), '{}'::jsonb) into v_bal
    from (select a.code, coalesce(sum(b.posted_paise), 0)::bigint as posted, coalesce(sum(b.pending_paise), 0)::bigint as pending
            from ledger.account a left join ledger.account_balance b on b.account_id = a.id
           where a.owner_type = 'seller' and a.owner_id = v_id group by a.code) x;

  with sh as (
    select s.id, s.status,
           coalesce(sum(i.line_total_paise), 0)::bigint as sales,
           coalesce(sum((i.line_total_paise * i.commission_rate_bps::bigint) / 10000), 0)::bigint as commission
      from oms.shipment s
      left join oms.shipment_item si on si.shipment_id = s.id
      left join oms.order_item i on i.id = si.order_item_id and i.seller_id = s.seller_id
     where s.seller_id = v_id group by s.id, s.status
  )
  select jsonb_build_object(
           'in_progress', jsonb_build_object('shipments', count(*) filter (where status = any (c_progress)),
              'sales_paise', coalesce(sum(sales) filter (where status = any (c_progress)), 0),
              'commission_paise', coalesce(sum(commission) filter (where status = any (c_progress)), 0),
              'net_paise', coalesce(sum(sales - commission) filter (where status = any (c_progress)), 0)),
           'delivered', jsonb_build_object('shipments', count(*) filter (where status = any (c_delivered)),
              'sales_paise', coalesce(sum(sales) filter (where status = any (c_delivered)), 0),
              'commission_paise', coalesce(sum(commission) filter (where status = any (c_delivered)), 0),
              'net_paise', coalesce(sum(sales - commission) filter (where status = any (c_delivered)), 0)),
           'not_counted', count(*) filter (where not (status = any (c_progress) or status = any (c_delivered)))) into v_tot
    from sh;

  with page as (
    select s.id, s.created_at, s.status, s.payment_method, s.delivery_mode, s.order_id
      from oms.shipment s
     where s.seller_id = v_id and (p_after is null or (s.created_at, s.id) < (v_ts, v_sid))
     order by s.created_at desc, s.id desc limit v_limit + 1
  ), shown as (select * from page order by created_at desc, id desc limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', p.id, 'order_no', o.order_no, 'status', p.status, 'payment_method', p.payment_method,
           'delivery_mode', p.delivery_mode, 'counted', p.status = any (c_progress) or p.status = any (c_delivered),
           'sales_paise', m.sales, 'commission_paise', m.commission, 'net_paise', m.sales - m.commission,
           'created_at', p.created_at) order by p.created_at desc, p.id desc), '[]'::jsonb),
         (select count(*) from page)
    into v_items, v_n
    from shown p
    join oms."order" o on o.id = p.order_id
    cross join lateral (
      select coalesce(sum(i.line_total_paise), 0)::bigint as sales,
             coalesce(sum((i.line_total_paise * i.commission_rate_bps::bigint) / 10000), 0)::bigint as commission
        from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id and i.seller_id = v_id
       where si.shipment_id = p.id) m;

  if v_n > v_limit then
    v_next := jsonb_build_object('created_at', v_items -> (v_limit - 1) ->> 'created_at', 'id', v_items -> (v_limit - 1) ->> 'shipment_id');
  end if;
  return jsonb_build_object('seller_id', v_id, 'balances', v_bal, 'totals', v_tot, 'items', v_items, 'next', v_next);
end $$;

create or replace function api.seller_products(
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
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);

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

create or replace function api.seller_get_product(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_seller uuid;
begin
  select seller_id into v_seller from catalog.product where id = p_product_id;
  if v_seller is null then
    if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (v_seller = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]))) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return catalog.seller_product_json(p_product_id);
end $$;

create or replace function api.seller_get_invoice(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[]; s oms.shipment%rowtype; v tax.invoice%rowtype; v_seller record; v_wh record;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_shipment_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  select * into s from oms.shipment x where x.id = p_shipment_id and x.seller_id = any (v_ids);
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into v from tax.invoice i where i.shipment_id = s.id and i.doc_type in ('INV', 'BOS', 'SIM') order by i.issued_at desc limit 1;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select i.seller_legal_name, i.seller_tax_id, i.tax_segment into v_seller from oms.order_item i
   where i.order_id = s.order_id and i.seller_id = s.seller_id order by i.line_no limit 1;
  select w.label, w.address, w.pincode into v_wh from parties.seller_warehouse w where w.seller_id = s.seller_id and w.active order by w.is_pickup desc, w.id limit 1;
  return jsonb_build_object(
    'invoice_id', v.id, 'number', v.number, 'doc_type', v.doc_type, 'status', v.status, 'issued_at', v.issued_at, 'fy', v.fy,
    'seller', jsonb_build_object('legal_name', v_seller.seller_legal_name, 'tax_id', v_seller.seller_tax_id, 'tax_segment', v_seller.tax_segment,
                                 'address', v_wh.address, 'pincode', v_wh.pincode),
    'customer', v.customer_snapshot, 'place_of_supply_state', v.place_of_supply_state,
    'taxable_paise', v.taxable_paise, 'cgst_paise', v.cgst_paise, 'sgst_paise', v.sgst_paise, 'igst_paise', v.igst_paise,
    'round_off_paise', v.round_off_paise, 'total_paise', v.total_paise, 'irn', v.irn,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('description', l.description, 'hsn', l.hsn, 'qty', l.qty, 'taxable_paise', l.taxable_paise,
                                                           'gst_rate_bps', l.gst_rate_bps, 'cgst_paise', l.cgst_paise, 'sgst_paise', l.sgst_paise,
                                                           'igst_paise', l.igst_paise) order by l.id)
                         from tax.invoice_line l where l.invoice_id = v.id), '[]'::jsonb));
end $$;

create or replace function api.get_delivery_settings(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[]; v_id uuid := p_seller_id;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  if v_id is null then
    if cardinality(v_ids) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
    if cardinality(v_ids) > 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_id := v_ids[1];
  elsif not (v_id = any (v_ids)) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return parties.delivery_settings_json(v_id);
end $$;

create or replace function catalog.guard_seller(p_seller_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare v_status text;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_seller_id is null or not (p_seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]))) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select status into v_status from parties.seller where id = p_seller_id;
  if v_status is null or v_status not in ('approved', 'live', 'warned') then
    raise exception 'seller_not_active' using errcode = 'P0001';
  end if;
end $$;

create or replace function api.seller_orders(p_limit int default 20, p_offset int default 0, p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_ids   uuid[];
  v_limit int;
  v_total bigint;
  v_items jsonb;
  v_full  uuid[];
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
  v_full := parties.seller_ids_full();

  select count(*) into v_total
    from oms.shipment s
    join oms."order" o on o.id = s.order_id
   where s.seller_id = any (v_ids) and (p_status is null or s.status = p_status)
     and (s.seller_id = any (v_full) or s.status in ('packed', 'out_for_delivery', 'ready_for_pickup', 'picked_up_by_customer', 'delivered', 'delivery_failed', 'returned_to_seller'))
     and not (o.payment_method = 'prepaid' and o.status in ('pending_payment', 'payment_failed', 'payment_expired'));

  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', p.id, 'order_no', p.order_no, 'status', p.status, 'delivery_mode', p.delivery_mode,
           'payment_method', p.payment_method, 'cod_amount_paise', p.cod_amount_paise,
           'total_paise', case when p.seller_id = any (v_full) then c.total end, 'item_count', c.n, 'placed_at', p.placed_at)
         order by p.created_at desc, p.id desc), '[]'::jsonb)
    into v_items
    from (select s.id, s.seller_id, s.created_at, s.status, s.delivery_mode, s.payment_method, s.cod_amount_paise,
                 o.order_no, o.placed_at
            from oms.shipment s
            join oms."order" o on o.id = s.order_id
           where s.seller_id = any (v_ids) and (p_status is null or s.status = p_status)
     and (s.seller_id = any (v_full) or s.status in ('packed', 'out_for_delivery', 'ready_for_pickup', 'picked_up_by_customer', 'delivered', 'delivery_failed', 'returned_to_seller'))
             and not (o.payment_method = 'prepaid' and o.status in ('pending_payment', 'payment_failed', 'payment_expired'))
           order by s.created_at desc, s.id desc
           limit v_limit offset p_offset) p
    left join lateral (
      select coalesce(sum(i.line_total_paise), 0)::bigint as total, coalesce(sum(si.qty), 0)::int as n
        from oms.shipment_item si
        join oms.order_item i on i.id = si.order_item_id
       where si.shipment_id = p.id) c on true;

  return jsonb_build_object('total', v_total, 'limit', v_limit, 'offset', p_offset, 'items', v_items);
end $$;

create or replace function api.get_seller_order(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_ids   uuid[];
  v_s     oms.shipment%rowtype;
  v_o     record;
  v_items jsonb;
  v_total bigint;
  v_n     int;
  v_full  uuid[];
  v_money boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_shipment_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
  v_full := parties.seller_ids_full();

  select * into v_s from oms.shipment s where s.id = p_shipment_id and s.seller_id = any (v_ids);
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  -- a delivery agent sees the delivery stages only, and no prices (0005: no prices, no payouts); COD cash to collect stays
  v_money := v_s.seller_id = any (v_full);
  if not v_money and v_s.status not in ('packed', 'out_for_delivery', 'ready_for_pickup', 'picked_up_by_customer', 'delivered', 'delivery_failed', 'returned_to_seller') then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select o.order_no, o.placed_at, o.payment_method, o.status into v_o from oms."order" o where o.id = v_s.order_id;
  -- 0041: a prepaid order that is not paid yet is invisible to the seller (same answer as a missing shipment)
  if v_o.payment_method = 'prepaid' and v_o.status in ('pending_payment', 'payment_failed', 'payment_expired') then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  -- only the items attached to THIS shipment (one seller by construction); i.seller_id = v_s.seller_id is belt and braces
  select coalesce(jsonb_agg(jsonb_build_object(
           'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'),
           'variant', i.sku_attributes, 'qty', si.qty,
           'unit_price_paise', case when v_money then i.unit_price_paise end, 'line_total_paise', case when v_money then i.line_total_paise end)
         order by i.line_no), '[]'::jsonb),
         coalesce(sum(i.line_total_paise), 0)::bigint, coalesce(sum(si.qty), 0)::int
    into v_items, v_total, v_n
    from oms.shipment_item si
    join oms.order_item i on i.id = si.order_item_id
   where si.shipment_id = v_s.id and i.seller_id = v_s.seller_id;

  return jsonb_build_object(
    'shipment_id', v_s.id, 'order_no', v_o.order_no, 'status', v_s.status, 'delivery_mode', v_s.delivery_mode,
    'payment_method', v_s.payment_method, 'cod_amount_paise', v_s.cod_amount_paise,
    'total_paise', case when v_money then v_total end, 'item_count', v_n, 'placed_at', v_o.placed_at, 'promise_at', v_s.promise_at,
    'items', v_items);
end $$;
