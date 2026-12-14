-- 0103_admin_order_detail
-- Source: docs/DBSCHEMA.md section 11 (oms), section 4.7 (RLS/RPC patterns), section 29.1 C-107 (this entry).
-- Depends on 0036 (api.admin_orders, the list RPC this detail RPC pairs with), 0004 (api.has_permission, identity.user_profile),
-- 0011 (oms), 0006 (parties.seller).
--
-- api.admin_order_detail(order_id)  platform staff with 'orders.view': one order, every shipment, and the customer's
--   contact + shipping address, for an admin who needs to act on a real order (CLAUDE.md task: replace the fabricated
--   apps/admin order-detail mock).
--
-- Privacy: this is a DELIBERATE, narrow exception to 0036's "no customer personal data in any seller or admin output"
-- rule (DBSCHEMA C-107): the admin DETAIL screen is where staff look up a customer to act on a specific order (fix a
-- failed delivery, answer a grievance, process a refund), and that requires a name, phone and address. The LIST RPCs
-- (api.my_orders, api.admin_orders, api.seller_orders) are unchanged and still carry no PII. Unknown order id and an
-- order that exists are indistinguishable (not_found both ways) -- existence is still never revealed to the wrong caller,
-- but there IS no "wrong caller" here beyond the permission gate itself: any staff member with orders.view can read any
-- order's customer PII. A per-order access-reason/audit trail is not built; if staff misuse of this screen becomes a
-- concern, log reads the way 0087 logs grievance contact views.
--
-- No GST or discount breakdown: like api.get_my_order (0036), 'totals' omits discount_paise and gst entirely. Both are
-- real columns / fields in oms."order" and oms.order_item respectively, but GST is a placeholder (0036 line 20) and no
-- discount engine exists yet (oms."order".discount_paise is always 0 in practice at M1) -- inventing non-zero figures
-- for them would violate CLAUDE.md's "never invent business values" rule. No single-order "timeline" either: the real
-- status machine lives per-shipment (oms.shipment.status), so 'shipments' is the real substitute for the fabricated
-- mock's 5-step timeline.
--
-- Error codes (SQLSTATE P0001, message = stable code): not_authenticated, invalid_input, forbidden, not_found.
set lock_timeout = '5s';

create function api.admin_order_detail(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_o         oms."order"%rowtype;
  v_customer  record;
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
           'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise)
         order by i.line_no), '[]'::jsonb)
    into v_items
    from oms.order_item i
    left join parties.seller sl on sl.id = i.seller_id
   where i.order_id = v_o.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', s.id, 'seller_id', s.seller_id, 'seller_name', sl.display_name, 'status', s.status,
           'delivery_mode', s.delivery_mode, 'payment_method', s.payment_method, 'cod_amount_paise', s.cod_amount_paise,
           'promise_at', s.promise_at, 'delivered_at', s.delivered_at, 'created_at', s.created_at)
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

  return jsonb_build_object(
    'order_id', v_o.id, 'order_no', v_o.order_no, 'status', v_o.status, 'payment_method', v_o.payment_method,
    'placed_at', v_o.placed_at, 'tax_mode', 'placeholder_no_gst',
    'customer', jsonb_build_object('name', v_customer.display_name, 'phone_e164', v_customer.phone_e164),
    'ship_to', v_o.ship_to,
    'totals', jsonb_build_object(
      'items_paise', v_o.items_total_paise, 'delivery_fee_paise', v_o.delivery_fee_paise,
      'cod_fee_paise', v_o.cod_fee_paise, 'round_off_paise', v_o.round_off_paise,
      'grand_total_paise', v_o.grand_total_paise),
    'items', v_items, 'shipments', v_shipments, 'invoices', v_invoices);
end $$;

revoke all on function api.admin_order_detail(uuid) from public, anon, authenticated, service_role;
grant execute on function api.admin_order_detail(uuid) to authenticated;
