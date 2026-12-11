-- 0045_refund_flows
-- Source: docs/03-PRD.md 5.4 ("Customer cancels before ready_to_ship: Free; stock released; prepaid refunded to source"), 5.1;
-- docs/05-system-design.md 29 ("Seller rejects ... cancel shipment, release stock, proportional refund"; "Cancel ... refund
-- (two-phase) reverse ledger"), D3; docs/DBSCHEMA.md 11 (oms), 12 (payments.refund), 4.1, 4.7, 29.1 (C-22, C-27, C-30, C-34, C-35).
-- Depends on 0012 (payments.refund), 0038 (seller reject), 0039 (intent / capture), 0041 (prepaid), 0042 (customer cancel),
-- 0044 (api.request_refund, the refund engine: creates the refund row 'initiated' plus its pending ledger entry; executing it with
-- the provider and processed / failed is the worker's business).
--
-- WHAT THIS CHANGES (three functions, create or replace, IDENTICAL signatures, owner and grants)
--   api.cancel_my_order(uuid, text)       a PAID prepaid order (confirmed, intent captured, no seller accepted) is now cancellable:
--                                         the COD cancellation steps (release committed reservations, shipments -> cancelled,
--                                         cancellation rows, order -> cancelled, outbox) PLUS api.request_refund(intent, 'cancel',
--                                         amount, null, 'rf_cancel_' || order_id) where amount = intent amount minus every
--                                         non-failed refund already requested for that intent (earlier proportional refunds of
--                                         shipments the seller rejected, or a late-capture refund); remainder 0 -> no refund.
--                                         No COD ledger entry exists for prepaid (the capture entry stays; the refund's pending
--                                         entry reverses it later). Every other behaviour and error code is unchanged.
--   api.seller_reject_shipment(uuid, text) a PREPAID shipment can be rejected: after the usual cancellation steps
--                                         api.request_refund(intent, 'cancel', shipment total, shipment id,
--                                         'rf_reject_' || shipment id). Shipment total = sum of its order lines (line_total_paise).
--                                         When the reject cancels the LAST live shipment the refund is the whole remainder of the
--                                         intent instead (so order-level amounts such as a delivery fee are not stranded).
--                                         COD behaviour is unchanged (ledger void, no refund).
--   api.get_my_order(uuid)                "can_cancel" is also true for a cancellable paid prepaid order (same conditions as
--                                         cancel_my_order), and the output gains ONE key, "refunds": jsonb array, newest first,
--                                         [] when none, of {refund_id, amount_paise, status, reason, initiated_at, processed_at}.
--
-- A prepaid order with NO captured intent but a status past pending_payment (inconsistent data) is refused with invalid_state, as is
-- a refund request that fails with refund_exceeds_captured. 'refund_required' is no longer raised by cancel_my_order (code reserved).
-- An intent counts as paid when its status is 'captured' or 'refunded_partial' (the latter once 0044 / the worker has processed an
-- earlier partial refund; 0044 decides whether a further request is still accepted).
--
-- Error codes (SQLSTATE P0001, message = code): not_authenticated, invalid_input, not_found, invalid_state.
set lock_timeout = '5s';

-- ===== api.cancel_my_order =====
create or replace function api.cancel_my_order(p_order_id uuid, p_reason text default null) returns jsonb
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
  v_pi      payments.payment_intent%rowtype;
  v_refunded bigint := 0;
  v_amt     bigint := 0;
  v_rf      jsonb;
  v_rf_id   uuid := null;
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
    -- confirmed (COD or paid prepaid): no seller may have accepted
    if v_conf = 0 or v_other > 0 or v_pending > 0 then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'a seller has accepted or the order is past confirmation';
    end if;
    if v_o.payment_method = 'prepaid' then
      -- paid online: the captured intent is locked (same lock api.request_refund takes) and what is still refundable is computed
      select * into v_pi from payments.payment_intent i
       where i.order_id = v_o.id and i.status in ('captured', 'refunded_partial')
       order by i.created_at desc, i.id limit 1
         for update;
      if not found then
        raise exception 'invalid_state' using errcode = 'P0001', detail = 'prepaid order has no captured payment';
      end if;
      select coalesce(sum(f.amount_paise), 0)::bigint into v_refunded
        from payments.refund f where f.intent_id = v_pi.id and f.status <> 'failed';
      v_amt := v_pi.amount_paise - v_refunded;
    end if;
  end if;

  -- stock: every reservation of the order, locked in the sweeper's order, then released (held or committed; others are no-ops)
  perform 1 from inventory.reservation r where r.order_id = v_o.id order by r.sku_id, r.location_id, r.id for update;
  for v_res in
    select r.id from inventory.reservation r where r.order_id = v_o.id order by r.sku_id, r.location_id, r.id
  loop
    perform inventory.release(v_res.id);
  end loop;

  -- money: refund the remainder of a paid prepaid order (two-phase: the refund row and its pending ledger entry are created by
  -- api.request_refund; the provider call happens later in the worker)
  if v_o.status = 'confirmed' and v_o.payment_method = 'prepaid' and v_amt > 0 then
    begin
      v_rf := api.request_refund(v_pi.id, 'cancel', v_amt, null, 'rf_cancel_' || v_o.id::text);
    exception when sqlstate 'P0001' then
      if sqlerrm like 'refund_exceeds_captured%' then
        raise exception 'invalid_state' using errcode = 'P0001', detail = 'refund exceeds the captured amount';
      end if;
      raise;
    end;
    v_rf_id := (v_rf ->> 'refund_id')::uuid;
  end if;

  for v_s in
    select s.id, s.seller_id, s.status from oms.shipment s where s.order_id = v_o.id and s.status in ('pending_payment', 'confirmed') order by s.id
  loop
    if v_s.status = 'confirmed' and v_o.payment_method = 'cod' then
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
    values (gen_random_uuid(), v_s.id, 'customer', 'customer_cancelled', v_reason, true, v_rf_id, false);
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

-- ===== api.seller_reject_shipment =====
create or replace function api.seller_reject_shipment(p_shipment_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_ids     uuid[];
  v_reason  text := btrim(p_reason);
  v_order   uuid;
  v_s       oms.shipment%rowtype;
  v_res     record;
  v_body    jsonb;
  v_live    int;
  v_pi      payments.payment_intent%rowtype;
  v_refunded bigint := 0;
  v_amt     bigint := 0;
  v_rf      jsonb;
  v_rf_id   uuid := null;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_shipment_id is null or v_reason is null or length(v_reason) = 0 or length(v_reason) > 200 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);

  select s.order_id into v_order from oms.shipment s where s.id = p_shipment_id and s.seller_id = any (v_ids);
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  -- lock order (order row first, as the confirmation does), then the shipment
  perform 1 from oms."order" o where o.id = v_order for update;
  select * into v_s from oms.shipment s where s.id = p_shipment_id and s.seller_id = any (v_ids) for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  v_body := jsonb_build_object('shipment_id', v_s.id, 'status', 'cancelled');
  if v_s.status = 'cancelled' and exists (select 1 from oms.cancellation c where c.shipment_id = v_s.id and c.cancelled_by = 'seller') then
    return v_body;                                  -- idempotent replay
  end if;
  -- confirmed -> cancelled is defined in the spec text but not seeded in oms.transition (C-23): enforced here in code
  if v_s.status <> 'confirmed' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || v_s.status;
  end if;
  if v_s.payment_method not in ('cod', 'prepaid') then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'unknown payment method ' || v_s.payment_method;
  end if;

  -- live shipments left after this reject (decides whether the order closes, and the size of a prepaid refund)
  select count(*)::int into v_live from oms.shipment s where s.order_id = v_s.order_id and s.status <> 'cancelled' and s.id <> v_s.id;

  if v_s.payment_method = 'prepaid' then
    -- the captured intent of the order is locked (same lock api.request_refund takes); the refund is this shipment's order lines,
    -- or the whole remainder when this is the last live shipment
    select * into v_pi from payments.payment_intent i
     where i.order_id = v_s.order_id and i.status in ('captured', 'refunded_partial')
     order by i.created_at desc, i.id limit 1
       for update;
    if not found then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'prepaid shipment has no captured payment';
    end if;
    select coalesce(sum(f.amount_paise), 0)::bigint into v_refunded
      from payments.refund f where f.intent_id = v_pi.id and f.status <> 'failed';
    if v_live = 0 then
      v_amt := v_pi.amount_paise - v_refunded;
    else
      select coalesce(sum(oi.line_total_paise), 0)::bigint into v_amt
        from oms.shipment_item si join oms.order_item oi on oi.id = si.order_item_id
       where si.shipment_id = v_s.id;
    end if;
  end if;

  -- stock: release the order's reservations for this shipment's SKUs, locked in the sweeper's order first
  perform 1 from inventory.reservation r
   where r.order_id = v_s.order_id
     and r.sku_id in (select oi.sku_id from oms.shipment_item si join oms.order_item oi on oi.id = si.order_item_id where si.shipment_id = v_s.id)
   order by r.sku_id, r.location_id, r.id
     for update;
  for v_res in
    select r.id from inventory.reservation r
     where r.order_id = v_s.order_id
       and r.sku_id in (select oi.sku_id from oms.shipment_item si join oms.order_item oi on oi.id = si.order_item_id where si.shipment_id = v_s.id)
     order by r.sku_id, r.location_id, r.id
  loop
    perform inventory.release(v_res.id);
  end loop;

  if v_s.payment_method = 'cod' then
    -- ledger: void the pending COD entry of 0035 (nothing was posted). No entry exists when the commission rounded to 0.
    begin
      perform ledger.resolve_entry_by_key('cod_pending:' || v_s.id::text, 'voided', v_uid);
    exception when sqlstate 'P0001' then
      if sqlerrm not like 'not_found: key%' then
        raise;
      end if;
    end;
  elsif v_amt > 0 then
    -- money: proportional refund of the captured payment (two-phase: refund row + pending ledger entry now, provider call later)
    begin
      v_rf := api.request_refund(v_pi.id, 'cancel', v_amt, v_s.id, 'rf_reject_' || v_s.id::text);
    exception when sqlstate 'P0001' then
      if sqlerrm like 'refund_exceeds_captured%' then
        raise exception 'invalid_state' using errcode = 'P0001', detail = 'refund exceeds the captured amount';
      end if;
      raise;
    end;
    v_rf_id := (v_rf ->> 'refund_id')::uuid;
  end if;

  update oms.shipment set status = 'cancelled', version = version + 1 where id = v_s.id;
  insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
  values (v_s.id, 'confirmed', 'cancelled', v_uid, 'seller', v_reason, 'rpc', jsonb_build_object('seller_id', v_s.seller_id));
  insert into oms.cancellation (id, shipment_id, cancelled_by, reason_code, reason_text, stock_released, refund_id, seller_penalty)
  values (gen_random_uuid(), v_s.id, 'seller', 'seller_rejected', v_reason, true, v_rf_id, true);

  -- order: cancelled only when no shipment of it is left alive (order machine [TBD], enforced in code)
  if v_live = 0 then
    update oms."order" set status = 'cancelled', version = version + 1 where id = v_s.order_id and status = 'confirmed';
  end if;

  perform platform.emit_outbox_event(
    'shipment', v_s.id::text, 'shipment.seller_rejected',
    jsonb_build_object('shipment_id', v_s.id, 'order_id', v_s.order_id, 'seller_id', v_s.seller_id, 'status', 'cancelled',
                       'reason', v_reason, 'seller_penalty', true, 'order_cancelled', v_live = 0),
    v_uid);

  return v_body;
end $$;

revoke all on function api.seller_reject_shipment(uuid, text) from public, anon, authenticated, service_role;
grant execute on function api.seller_reject_shipment(uuid, text) to authenticated;

-- ===== api.get_my_order: identical to 0042 plus "refunds" and the prepaid case of "can_cancel" =====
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
