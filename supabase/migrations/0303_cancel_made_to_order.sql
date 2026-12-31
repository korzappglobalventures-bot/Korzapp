-- 0303_cancel_made_to_order (DBSCHEMA C-303; repeat-cancellation fee, made-to-order cancel; plan docs/CANCELLATION-FEE-PLAN.md; client answers 2026-12-31)
-- Client decision: a made-to-order item may be cancelled after the seller accepted and BEFORE production starts, under the same repeat-cancellation rule (30 days, 2 free
-- cancels, then the delivery fee), with the same refund (paid amount minus the fee). No separate charge, no seller approval step.
-- Change: parties.cancel_fee_quote (0295 text, the latest) no longer refuses made-to-order items. Nothing else changes: the quote already refuses any shipment past
-- seller_accepted, and a made-to-order shipment moves to in_production when the shop starts work, so "before production" is the existing status gate. Made-to-order items
-- are prepaid only (place_order), so the refund path of 0295 is the one used. Items with customisation stay refused (work can start without a status change).
-- api.cancel_my_order_after_accept is untouched (it reads the quote). NOT BUILT: a charge for material already bought, a cancel during production, GST [VERIFY - CA].
-- Needs 0295. Error codes: none new.
set lock_timeout = '5s';

create or replace function parties.cancel_fee_quote(p_uid uuid, p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_o      oms."order"%rowtype;
  v_win    int := coalesce(logistics.config_int_opt('orders.cancel_fee_window_days', 1, 365), 30);
  v_free   int := coalesce(logistics.config_int_opt('orders.cancel_fee_free_cancels', 0, 100), 2);
  v_prior  int;
  v_acc    int;
  v_live   int;
  v_fee    bigint := 0;
begin
  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = p_uid;
  if not found then return null; end if;
  if v_o.status <> 'confirmed' or v_o.payment_method not in ('cod', 'prepaid') then return null; end if;
  if v_o.payment_method = 'prepaid' and not exists (select 1 from payments.payment_intent i where i.order_id = v_o.id and i.status in ('captured', 'refunded_partial')) then
    return null;                                                      -- not paid (yet): the free cancel of 0042 / 0045 is the path
  end if;
  select count(*) filter (where s.status = 'seller_accepted'), count(*)
    into v_acc, v_live
    from oms.shipment s where s.order_id = v_o.id and s.status <> 'cancelled';
  if v_acc = 0 or v_live = 0
     or exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status not in ('cancelled', 'confirmed', 'seller_accepted')) then
    return null;
  end if;
  -- 0303: a made-to-order item may be cancelled here too (client decision 2026-12-31), because the shipment-status gate above already means work has not started:
  -- only 'confirmed' and 'seller_accepted' shipments get this far, and a made-to-order shipment leaves seller_accepted when the shop starts production (in_production).
  -- A customised item is still refused: the shop may start on it after accepting without any status change.
  if exists (select 1 from oms.shipment s join oms.shipment_item si on si.shipment_id = s.id join oms.order_item oi on oi.id = si.order_item_id
              where s.order_id = v_o.id and s.status <> 'cancelled' and oi.customisation_values <> '{}'::jsonb) then
    return null;
  end if;
  if exists (select 1 from payments.refund r join payments.payment_intent pi on pi.id = r.intent_id
              where pi.order_id = v_o.id and r.status in ('initiated', 'pending')) then
    return null;
  end if;
  select count(distinct s.order_id)::int into v_prior
    from oms.cancellation c join oms.shipment s on s.id = c.shipment_id join oms."order" o on o.id = s.order_id
   where o.customer_id = p_uid and c.cancelled_by = 'customer' and o.id <> v_o.id and c.created_at >= now() - make_interval(days => v_win);
  if v_prior >= v_free then
    select coalesce(sum(s.delivery_fee_paise), 0)::bigint into v_fee
      from oms.shipment s where s.order_id = v_o.id and s.status = 'seller_accepted';
  end if;
  return jsonb_build_object('fee_paise', v_fee, 'prior_cancels', v_prior, 'free_cancels', v_free, 'window_days', v_win,
                            'payment_method', v_o.payment_method);
end $$;
