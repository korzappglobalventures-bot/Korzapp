-- 0065_order_item_sku_id
-- Source: docs/STOREFRONT-BACKLOG.md section 3 idea 1 ("Buy again"); docs/DBSCHEMA.md 29.1 C-65.
-- Depends on 0045 (api.get_my_order, last replaced there), oms.order_item.sku_id (0011).
--
-- WHAT THIS CHANGES (one function, create or replace, IDENTICAL signature, owner and grants)
--   api.get_my_order(uuid)   each element of "items" gains ONE key, "sku_id" (uuid of the SKU that was bought), so the
--                            storefront can add a past order's lines back to the cart through the normal cart RPCs.
--                            Nothing else changes. The SKU id is not personal data and the caller already owns the order.
-- No table change, no new RPC. Whether the SKU is still sold or in stock is NOT decided here: the cart RPCs and the cart
-- preview own that (add_item: unavailable; checkout_preview: out_of_stock, price_changed).

create or replace function api.get_my_order(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_o         oms."order"%rowtype;
  v_items     jsonb;
  v_shipments jsonb;
  v_invoices  jsonb;
  v_refunds   jsonb;
  v_can       boolean;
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
           'sku_id', i.sku_id, 'variant', i.sku_attributes, 'qty', i.qty,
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

  -- refunds of the order's payment intent(s), newest first
  select coalesce(jsonb_agg(jsonb_build_object(
           'refund_id', f.id, 'amount_paise', f.amount_paise, 'status', f.status, 'reason', f.reason,
           'initiated_at', f.initiated_at, 'processed_at', f.processed_at)
         order by f.initiated_at desc, f.id), '[]'::jsonb)
    into v_refunds
    from payments.refund f
    join payments.payment_intent i on i.id = f.intent_id
   where i.order_id = v_o.id;

  -- mirrors the checks of api.cancel_my_order
  v_can := case
    when v_o.status = 'pending_payment' then
      exists (select 1 from oms.shipment s where s.order_id = v_o.id)
      and not exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status <> 'pending_payment')
    when v_o.status = 'confirmed' and v_o.payment_method in ('cod', 'prepaid') then
      exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status = 'confirmed')
      and not exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status not in ('confirmed', 'cancelled'))
      and (v_o.payment_method = 'cod'
           or exists (select 1 from payments.payment_intent i
                       where i.order_id = v_o.id and i.status in ('captured', 'refunded_partial')))
    else false
  end;

  return jsonb_build_object(
    'order_id', v_o.id, 'order_no', v_o.order_no, 'status', v_o.status, 'payment_method', v_o.payment_method,
    'placed_at', v_o.placed_at, 'tax_mode', 'placeholder_no_gst',
    'totals', jsonb_build_object(
      'items_paise', v_o.items_total_paise, 'delivery_fee_paise', v_o.delivery_fee_paise,
      'cod_fee_paise', v_o.cod_fee_paise, 'round_off_paise', v_o.round_off_paise,
      'grand_total_paise', v_o.grand_total_paise),
    'items', v_items, 'shipments', v_shipments, 'invoices', v_invoices, 'can_cancel', v_can, 'refunds', v_refunds);
end $$;

revoke all on function api.get_my_order(uuid) from public, anon, authenticated, service_role;
grant execute on function api.get_my_order(uuid) to authenticated;
