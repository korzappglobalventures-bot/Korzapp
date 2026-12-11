-- 0042_customer_cancel_order
-- Source: docs/03-PRD.md 5.4 ("Customer cancels before ready_to_ship: Free; stock released; prepaid refunded to source"), 5.1 (`cancelled`
-- before handover), 4.x Orders ("cancel before dispatch"); docs/05-system-design.md 28, 29; docs/DBSCHEMA.md 11 (oms), 4.1, 4.7,
-- 29.1 (C-22 release on a committed reservation, C-23 unseeded edges, C-27, C-30 seller reject = the model for this file, C-31).
-- Depends on 0009 (inventory.release), 0010 (ledger.resolve_entry_by_key, granted to the migrating role in 0038),
-- 0011 / 0012 (oms, payments), 0036 (api.get_my_order, replaced here), 0038 (reject logic mirrored), 0039 (late capture).
--
-- WHAT THIS ADDS
--   api.cancel_my_order(p_order_id uuid, p_reason text default null) returns jsonb   {order_id, status}
--   api.get_my_order(uuid)   REPLACED (create or replace, identical signature and grants): the output gains ONE key, "can_cancel".
--
-- STRUCTURAL RULE (the PRD windows / fees for customer cancellation are not specified beyond "before ready_to_ship; free", and the
-- shipment edge confirmed -> cancelled is unseeded, C-23): an order is cancellable by its customer UNTIL A SELLER ACCEPTS. No fee, no
-- time window and no business value is invented. The PRD's wider window (until ready_to_ship) needs the seller-accepted /
-- made-to-order rules and the prepaid refund flow: later, [TBD - client].
--
-- ALLOWED
--   (a) order pending_payment (COD not yet confirmed, or prepaid not yet paid) and EVERY shipment pending_payment:
--       held reservations released, shipments -> cancelled, order -> cancelled, an open payment intent (created / pending) -> expired.
--   (b) order confirmed, payment_method cod, every live shipment still `confirmed` (no seller has accepted; shipments already
--       cancelled by a seller reject are skipped, at least one live shipment is required): committed reservations released (C-22), the
--       pending ledger entry 'cod_pending:{shipment}' VOIDED exactly like 0038 reject, shipments -> cancelled, order -> cancelled.
--       The sale invoice issued at confirmation stays `issued` (same documented gap as C-30: no credit notes yet).
-- REFUSED
--   * any live shipment seller_accepted or beyond (or any other state mix)     -> invalid_state
--   * a PAID prepaid order (confirmed)                                          -> refund_required (refund execution is not built)
--   * an order already cancelled by someone else / payment_expired / ...        -> invalid_state
--
-- Each cancelled shipment gets: a shipment_event (to cancelled, actor = the customer, role 'customer', source 'rpc', reason = the
-- trimmed reason or null), an oms.cancellation row (cancelled_by 'customer', reason_code 'customer_cancelled', reason_text = the
-- reason, stock_released true, refund_id null, seller_penalty false). Outbox: 'order.cancelled' (aggregate order, no PII, the free
-- text reason is NOT in the payload). The ledger voiding emits its own 'ledger.entry_voided'.
-- Idempotent: an order already cancelled BY THE CUSTOMER (a customer cancellation row exists for one of its shipments) returns the
-- same body and writes nothing.
-- Lock order: order row, then its shipments (by id), then reservations (sku_id, location_id, id as the sweeper), same as 0032 / 0038.
--
-- LATE CAPTURE after a customer cancel: api.apply_payment_captured (0039) ALREADY handles it, NO change to 0039. A capture for an
-- order whose status is 'cancelled' takes the `v_ok = false` branch: attempt captured, capture ledger entry posted, order status left
-- as is (no second order.cancelled event), refund row 'refund:{attempt}:late' (initiated), outbox payment.captured + refund.requested,
-- result 'cancelled_late_capture' with order_status 'cancelled'. It does not look at the intent status, so the expired intent is fine.
--
-- Error codes (SQLSTATE P0001, message = code): not_authenticated, invalid_input, not_found, invalid_state, refund_required.
set lock_timeout = '5s';

-- ===== api.cancel_my_order =====
create function api.cancel_my_order(p_order_id uuid, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_reason  text := nullif(btrim(p_reason), '');
  v_o       oms."order"%rowtype;
  v_body    jsonb;
  v_s       record;
  v_res     record;
  v_n       int := 0;
  v_pending int := 0;
  v_conf    int := 0;
  v_other   int := 0;
  v_ids     jsonb := '[]'::jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_order_id is null or (p_reason is not null and length(v_reason) > 200) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  -- own order only; unknown and someone else's look identical. The row stays locked until commit.
  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = v_uid for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  v_body := jsonb_build_object('order_id', v_o.id, 'status', 'cancelled');
  if v_o.status = 'cancelled' then
    if exists (select 1 from oms.cancellation c join oms.shipment s on s.id = c.shipment_id
                where s.order_id = v_o.id and c.cancelled_by = 'customer') then
      return v_body;                                -- idempotent replay: nothing written
    end if;
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order is already cancelled';
  end if;
  if v_o.payment_method = 'prepaid' and v_o.status = 'confirmed' then
    raise exception 'refund_required' using errcode = 'P0001';          -- paid online: the refund flow is not built
  end if;
  if v_o.status not in ('pending_payment', 'confirmed') then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order is ' || v_o.status;
  end if;

  -- shipments in a fixed order, then classify them
  for v_s in select s.id, s.seller_id, s.status from oms.shipment s where s.order_id = v_o.id order by s.id for update loop
    v_n := v_n + 1;
    if v_s.status = 'pending_payment' then
      v_pending := v_pending + 1;
    elsif v_s.status = 'confirmed' then
      v_conf := v_conf + 1;
    elsif v_s.status <> 'cancelled' then
      v_other := v_other + 1;
    end if;
  end loop;

  if v_o.status = 'pending_payment' then
    if v_n = 0 or v_pending <> v_n then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipments are not all pending_payment';
    end if;
  else
    -- confirmed (COD here: prepaid was refused above): no seller may have accepted
    if v_o.payment_method <> 'cod' or v_conf = 0 or v_other > 0 or v_pending > 0 then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'a seller has accepted or the order is past confirmation';
    end if;
  end if;

  -- stock: every reservation of the order, locked in the sweeper's order, then released (held or committed; others are no-ops)
  perform 1 from inventory.reservation r where r.order_id = v_o.id order by r.sku_id, r.location_id, r.id for update;
  for v_res in
    select r.id from inventory.reservation r where r.order_id = v_o.id order by r.sku_id, r.location_id, r.id
  loop
    perform inventory.release(v_res.id);
  end loop;

  for v_s in
    select s.id, s.seller_id, s.status from oms.shipment s where s.order_id = v_o.id and s.status in ('pending_payment', 'confirmed') order by s.id
  loop
    if v_s.status = 'confirmed' then
      -- ledger: void the pending COD entry of 0035 (nothing was posted); none exists when the commission rounded to 0
      begin
        perform ledger.resolve_entry_by_key('cod_pending:' || v_s.id::text, 'voided', v_uid);
      exception when sqlstate 'P0001' then
        if sqlerrm not like 'not_found: key%' then
          raise;
        end if;
      end;
    end if;

    update oms.shipment set status = 'cancelled', version = version + 1 where id = v_s.id;
    insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
    values (v_s.id, v_s.status, 'cancelled', v_uid, 'customer', v_reason, 'rpc', jsonb_build_object('seller_id', v_s.seller_id));
    insert into oms.cancellation (id, shipment_id, cancelled_by, reason_code, reason_text, stock_released, refund_id, seller_penalty)
    values (gen_random_uuid(), v_s.id, 'customer', 'customer_cancelled', v_reason, true, null, false);
    v_ids := v_ids || to_jsonb(v_s.id::text);
  end loop;

  -- order machine is [TBD]: the one edge (pending_payment | confirmed -> cancelled) is enforced here in code
  update oms."order" set status = 'cancelled', version = version + 1 where id = v_o.id;

  -- an open payment intent can no longer be paid (a late capture is still recorded by 0039 and refunded)
  update payments.payment_intent set status = 'expired', version = version + 1
   where order_id = v_o.id and status in ('created', 'pending');

  perform platform.emit_outbox_event(
    'order', v_o.id::text, 'order.cancelled',
    jsonb_build_object('order_id', v_o.id, 'order_no', v_o.order_no, 'cancelled_by', 'customer', 'previous_status', v_o.status,
                       'payment_method', v_o.payment_method, 'shipment_ids', v_ids, 'stock_released', true),
    v_uid);

  return v_body;
end $$;

revoke all on function api.cancel_my_order(uuid, text) from public, anon, authenticated, service_role;
grant execute on function api.cancel_my_order(uuid, text) to authenticated;

-- ===== api.get_my_order: identical to 0036 plus "can_cancel" =====
-- can_cancel is true exactly when api.cancel_my_order would proceed (the two ALLOWED cases above).
create or replace function api.get_my_order(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_o         oms."order"%rowtype;
  v_items     jsonb;
  v_shipments jsonb;
  v_invoices  jsonb;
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

  -- mirrors the checks of api.cancel_my_order
  v_can := case
    when v_o.status = 'pending_payment' then
      exists (select 1 from oms.shipment s where s.order_id = v_o.id)
      and not exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status <> 'pending_payment')
    when v_o.status = 'confirmed' and v_o.payment_method = 'cod' then
      exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status = 'confirmed')
      and not exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status not in ('confirmed', 'cancelled'))
    else false
  end;

  return jsonb_build_object(
    'order_id', v_o.id, 'order_no', v_o.order_no, 'status', v_o.status, 'payment_method', v_o.payment_method,
    'placed_at', v_o.placed_at, 'tax_mode', 'placeholder_no_gst',
    'totals', jsonb_build_object(
      'items_paise', v_o.items_total_paise, 'delivery_fee_paise', v_o.delivery_fee_paise,
      'cod_fee_paise', v_o.cod_fee_paise, 'round_off_paise', v_o.round_off_paise,
      'grand_total_paise', v_o.grand_total_paise),
    'items', v_items, 'shipments', v_shipments, 'invoices', v_invoices, 'can_cancel', v_can);
end $$;

revoke all on function api.get_my_order(uuid) from public, anon, authenticated, service_role;
grant execute on function api.get_my_order(uuid) to authenticated;
