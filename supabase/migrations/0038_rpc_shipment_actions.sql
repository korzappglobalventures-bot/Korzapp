-- 0038_rpc_shipment_actions
-- Source: docs/03-PRD.md 5.1 (shipment states; `cancelled` before handover), 5.x Orders ("accept or reject (stock-out or capacity only,
-- counts against cancellation rate)"); docs/05-system-design.md 28 steps 6-7 and 29 ("Seller rejects / misses cut-off: cancel
-- shipment, release stock, proportional refund, seller health event, goodwill credit via trust engine"); docs/DBSCHEMA.md 11
-- (oms), 25.4 (seeded edges), 4.1, 4.7, 29.1 (C-23, C-25). Depends on 0004 (api.current_seller_ids), 0009 (inventory.release),
-- 0010 (ledger.resolve_entry_by_key, platform.emit_outbox_event), 0011 (oms), 0014 (transition seed), 0032 / 0035 (confirmation).
--
-- Two seller RPCs, schema `api`, SECURITY DEFINER, empty search_path, owned by the migrating role, EXECUTE: authenticated only.
-- The caller is identified ONLY by auth.uid(); the shipment must belong to a seller in api.current_seller_ids(), otherwise
-- not_found (existence is never revealed).
--   api.seller_accept_shipment(p_shipment_id uuid) returns jsonb   {shipment_id, status}
--   api.seller_reject_shipment(p_shipment_id uuid, p_reason text) returns jsonb   {shipment_id, status}
--
-- ACCEPT: confirmed -> seller_accepted. This edge IS seeded in oms.transition (0014), so the function reads the row (machine
--   'shipment', from 'confirmed', to 'seller_accepted', delivery_mode this shipment's or '*') and refuses if it is missing. Row lock,
--   version + 1, one shipment_event, outbox 'shipment.seller_accepted'. Already seller_accepted -> same body, nothing written.
--   Any other state -> invalid_state. required_permission is null on that row (seller staff may act); not read further.
--
-- REJECT: confirmed -> cancelled, COD shipments only.
--   * The EDGE: DBSCHEMA 25.4 / 11 text lists "any pre-handover -> cancelled" and PRD 5.1 lists `cancelled` ("before handover"), but
--     0014 seeded only the rows 25.4 prints explicitly (C-23), so oms.transition has NO confirmed -> cancelled row. This migration
--     does NOT seed one (owner instruction). The one edge confirmed -> cancelled is enforced in code below, exactly like the order
--     edge in 0032. WHEN the remaining shipment edges are seeded, replace the inline check with the table lookup.
--   * Reason: required, non-blank after trim, <= 200 chars (invalid_input). Stored in shipment_event.reason, oms.cancellation.reason_text.
--     PRD allows reject for "stock-out or capacity only": there is no reason-code list in the spec, so reason_code is the fixed
--     'seller_rejected' and the free text carries the detail. No code list is invented.
--   * Stock: every inventory.reservation of the order for the SKUs of this shipment is released (inventory.release, held or
--     committed; locked in the sweeper's (sku_id, location_id, id) order first). Reserved qty goes back to available.
--   * Ledger: the pending entry 'cod_pending:{shipment_id}' (0035) is VOIDED with ledger.resolve_entry_by_key(.., 'voided'): pending
--     balance is discarded, nothing was posted, so the books stay balanced and no reversal entry is needed. If no entry exists
--     (commission rounded to 0, so 0035 posted none) that is fine and skipped.
--   * Money: a COD shipment collected nothing, so there is nothing to refund (oms.cancellation.refund_id stays null). A PREPAID
--     shipment would need the proportional refund (05 s29), which is NOT built: it is refused with invalid_state, nothing changes.
--   * Invoice: the sale invoice issued at COD confirmation (0035) is NOT touched and NOT deleted (tax.invoice is never deleted).
--     SPEC GAP: tax.issue_credit_note / cancel_invoice_via_credit_note are "later" in 0013, so the invoice stays status 'issued' for a
--     cancelled shipment until that exists. Flagged, not invented.
--   * Order: the order state machine is [TBD] (PRD 5.1, no 'order' rows in oms.transition). When EVERY shipment of the order is
--     cancelled, the order moves confirmed -> cancelled (`cancelled` exists in the order CHECK), enforced in code; otherwise the
--     order stays confirmed. A mixed order with a cancelled shipment and live ones therefore stays 'confirmed' ([TBD - client]).
--   * Seller health event: no health table exists yet. The row oms.cancellation (cancelled_by 'seller', seller_penalty true) and the
--     outbox event 'shipment.seller_rejected' are the durable signal the health consumer will read; goodwill credit (trust engine) is
--     not built.
--   * Replay: an already cancelled shipment that has an oms.cancellation row by the seller returns the same body, nothing written.
--     Any other cancelled shipment -> invalid_state.
--
-- Error codes (SQLSTATE P0001, message = code): not_authenticated, invalid_input, not_found, invalid_state.
set lock_timeout = '5s';

-- The definer (postgres) already holds usage on ledger from 0035; the resolver was granted only to r_worker in 0010.
grant execute on function ledger.resolve_entry_by_key(text, text, uuid) to postgres;

-- ===== api.seller_accept_shipment =====
create function api.seller_accept_shipment(p_shipment_id uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid  uuid := (select auth.uid());
  v_ids  uuid[];
  v_s    oms.shipment%rowtype;
  v_body jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_shipment_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);

  -- not one of the caller's sellers and unknown look identical; the row stays locked until commit
  select * into v_s from oms.shipment s where s.id = p_shipment_id and s.seller_id = any (v_ids) for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  v_body := jsonb_build_object('shipment_id', v_s.id, 'status', 'seller_accepted');
  if v_s.status = 'seller_accepted' then
    return v_body;                                  -- idempotent replay: no second event, no version bump
  end if;
  if v_s.status <> 'confirmed' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || v_s.status;
  end if;

  -- the edge confirmed -> seller_accepted is seeded (0014); read it so a future change to the table is honoured
  if not exists (select 1 from oms.transition t
                  where t.machine = 'shipment' and t.from_state = 'confirmed' and t.to_state = 'seller_accepted'
                    and t.delivery_mode in (v_s.delivery_mode, '*')) then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'no confirmed -> seller_accepted transition';
  end if;

  update oms.shipment set status = 'seller_accepted', version = version + 1 where id = v_s.id;
  insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
  values (v_s.id, 'confirmed', 'seller_accepted', v_uid, 'seller', null, 'rpc', jsonb_build_object('seller_id', v_s.seller_id));

  perform platform.emit_outbox_event(
    'shipment', v_s.id::text, 'shipment.seller_accepted',
    jsonb_build_object('shipment_id', v_s.id, 'order_id', v_s.order_id, 'seller_id', v_s.seller_id,
                       'status', 'seller_accepted', 'delivery_mode', v_s.delivery_mode),
    v_uid);

  return v_body;
end $$;

-- ===== api.seller_reject_shipment =====
create function api.seller_reject_shipment(p_shipment_id uuid, p_reason text) returns jsonb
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
  if v_s.payment_method <> 'cod' then
    -- the proportional refund of a captured payment (05 s29) is not built; refuse rather than cancel without refunding
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'prepaid shipment: refund flow not built';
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

  -- ledger: void the pending COD entry of 0035 (nothing was posted). No entry exists when the commission rounded to 0.
  begin
    perform ledger.resolve_entry_by_key('cod_pending:' || v_s.id::text, 'voided', v_uid);
  exception when sqlstate 'P0001' then
    if sqlerrm not like 'not_found: key%' then
      raise;
    end if;
  end;

  update oms.shipment set status = 'cancelled', version = version + 1 where id = v_s.id;
  insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
  values (v_s.id, 'confirmed', 'cancelled', v_uid, 'seller', v_reason, 'rpc', jsonb_build_object('seller_id', v_s.seller_id));
  insert into oms.cancellation (id, shipment_id, cancelled_by, reason_code, reason_text, stock_released, refund_id, seller_penalty)
  values (gen_random_uuid(), v_s.id, 'seller', 'seller_rejected', v_reason, true, null, true);

  -- order: cancelled only when no shipment of it is left alive (order machine [TBD], enforced in code)
  select count(*)::int into v_live from oms.shipment s where s.order_id = v_s.order_id and s.status <> 'cancelled';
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

revoke all on function api.seller_accept_shipment(uuid)       from public, anon, authenticated, service_role;
revoke all on function api.seller_reject_shipment(uuid, text) from public, anon, authenticated, service_role;
grant execute on function api.seller_accept_shipment(uuid)       to authenticated;
grant execute on function api.seller_reject_shipment(uuid, text) to authenticated;
