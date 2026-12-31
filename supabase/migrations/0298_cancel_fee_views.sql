-- 0298_cancel_fee_views (DBSCHEMA C-298; repeat-cancellation fee, seller and admin views; plan docs/CANCELLATION-FEE-PLAN.md)
-- api.get_seller_order (0213 text) gains `cancel_fee_cash_paise` (cash of an earlier order's fee that this shipment carries, so the shop and a delivery agent know why
-- the cash is more than the order total) and `cancel_fee_paise` (the fee caused by this shipment's own cancel; null for a delivery agent).
-- api.admin_order_detail (0162 text) gains `cancellation_fees`: kind charged (this order was cancelled with a fee) or carried (this order's cash carries an earlier fee),
-- with amount, status and the other order number. Read only; no new permission (orders.view). The fee is never part of the shop's earnings.
-- Needs 0297 (applied_shipment_id). Error codes: none new.
set lock_timeout = '5s';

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
  v_fee_cash bigint;
  v_fee_own  bigint;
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
           'variant', i.sku_attributes, 'customisation', case when v_money then i.customisation_values end, 'qty', si.qty,
           'unit_price_paise', case when v_money then i.unit_price_paise end, 'line_total_paise', case when v_money then i.line_total_paise end,
           'discount_paise', case when v_money then i.discount_alloc_paise end, 'discount_seller_paise', case when v_money then i.discount_seller_paise end)
         order by i.line_no), '[]'::jsonb),
         coalesce(sum(i.line_total_paise), 0)::bigint, coalesce(sum(si.qty), 0)::int
    into v_items, v_total, v_n
    from oms.shipment_item si
    join oms.order_item i on i.id = si.order_item_id
   where si.shipment_id = v_s.id and i.seller_id = v_s.seller_id;

  -- 0298: cash of an earlier order's cancellation fee that this shipment carries (everyone who collects the cash sees it), and the fee this shipment's own
  -- cancel caused (money viewers only)
  select coalesce(sum(f.amount_paise), 0)::bigint into v_fee_cash from oms.cancellation_fee f where f.applied_shipment_id = v_s.id and f.status in ('applied', 'collected');
  select f.amount_paise into v_fee_own from oms.cancellation_fee f where f.shipment_id = v_s.id and v_money;

  return jsonb_build_object(
    'shipment_id', v_s.id, 'order_no', v_o.order_no, 'status', v_s.status, 'delivery_mode', v_s.delivery_mode,
    'payment_method', v_s.payment_method, 'cod_amount_paise', v_s.cod_amount_paise,
    'delivery_fee_paise', case when v_money then (case when v_s.delivery_mode in ('HYPERLOCAL', 'COURIER') then 0 else v_s.delivery_fee_paise end) end,
    'total_paise', case when v_money then v_total end, 'item_count', v_n, 'placed_at', v_o.placed_at, 'promise_at', v_s.promise_at,
    'slot', parties.slot_json(v_s.slot, v_s.slot_label),
    'cancel_fee_cash_paise', v_fee_cash, 'cancel_fee_paise', v_fee_own,
    'items', v_items);
end $$;


create or replace function api.admin_order_detail(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_o         oms."order"%rowtype;
  v_customer  record;
  v_items     jsonb;
  v_shipments jsonb;
  v_invoices  jsonb;
  v_fees      jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_order_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if not (select api.has_permission('orders.view')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  select * into v_o from oms."order" o where o.id = p_order_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  select up.display_name, up.phone_e164 into v_customer
    from identity.user_profile up where up.user_id = v_o.customer_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'),
           'variant', i.sku_attributes, 'qty', i.qty, 'seller_id', i.seller_id, 'seller_name', sl.display_name,
           'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise,
           'discount_paise', i.discount_alloc_paise, 'discount_seller_paise', i.discount_seller_paise, 'discount_platform_paise', i.discount_platform_paise)
         order by i.line_no), '[]'::jsonb)
    into v_items
    from oms.order_item i
    left join parties.seller sl on sl.id = i.seller_id
   where i.order_id = v_o.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', s.id, 'seller_id', s.seller_id, 'seller_name', sl.display_name, 'status', s.status,
           'delivery_mode', s.delivery_mode, 'payment_method', s.payment_method, 'cod_amount_paise', s.cod_amount_paise,
           'promise_at', s.promise_at, 'delivered_at', s.delivered_at, 'created_at', s.created_at,
           'slot', parties.slot_json(s.slot, s.slot_label), 'delivery_fee_paise', s.delivery_fee_paise)
         order by s.created_at, s.id), '[]'::jsonb)
    into v_shipments
    from oms.shipment s
    left join parties.seller sl on sl.id = s.seller_id
   where s.order_id = v_o.id;

  select coalesce(jsonb_agg(jsonb_build_object('number', v.number, 'status', v.status)
                            order by v.issued_at, v.number), '[]'::jsonb)
    into v_invoices
    from tax.invoice v
   where v.order_id = v_o.id and v.doc_type in ('INV', 'BOS', 'SIM');

  -- 0298: the repeat-cancellation fee of this order (charged) and the fees of earlier cancelled orders this order's cash carries (carried); money amounts only
  select coalesce(jsonb_agg(x.o order by x.at, x.k), '[]'::jsonb) into v_fees
    from (select f.created_at as at, f.id::text as k, jsonb_build_object('kind', 'charged', 'amount_paise', f.amount_paise, 'status', f.status, 'created_at', f.created_at,
                 'shipment_id', f.shipment_id, 'other_order_no', (select o2.order_no from oms.shipment s2 join oms."order" o2 on o2.id = s2.order_id where s2.id = f.applied_shipment_id)) as o
            from oms.cancellation_fee f where f.order_id = v_o.id
          union all
          select f.created_at, f.id::text, jsonb_build_object('kind', 'carried', 'amount_paise', f.amount_paise, 'status', f.status, 'created_at', f.created_at,
                 'shipment_id', f.applied_shipment_id, 'other_order_no', (select o2.order_no from oms."order" o2 where o2.id = f.order_id))
            from oms.cancellation_fee f join oms.shipment s on s.id = f.applied_shipment_id where s.order_id = v_o.id) x;

  return jsonb_build_object(
    'order_id', v_o.id, 'order_no', v_o.order_no, 'status', v_o.status, 'payment_method', v_o.payment_method,
    'placed_at', v_o.placed_at, 'tax_mode', 'placeholder_no_gst',
    'customer', jsonb_build_object('name', v_customer.display_name, 'phone_e164', v_customer.phone_e164),
    'ship_to', v_o.ship_to,
    'totals', jsonb_build_object(
      'items_paise', v_o.items_total_paise, 'discount_paise', v_o.discount_paise, 'coupon_code', v_o.coupon_code, 'delivery_fee_paise', v_o.delivery_fee_paise,
      'cod_fee_paise', v_o.cod_fee_paise, 'round_off_paise', v_o.round_off_paise,
      'grand_total_paise', v_o.grand_total_paise),
    'items', v_items, 'shipments', v_shipments, 'invoices', v_invoices, 'cancellation_fees', v_fees);
end $$;

