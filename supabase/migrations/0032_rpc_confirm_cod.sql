-- 0032_rpc_confirm_cod
-- Source: docs/03-PRD.md 5.3 (COD pre-dispatch confirmation), inventory rule "commit on payment or COD confirmation, deduct on
-- dispatch"; docs/05-system-design.md sections 28/29 (flows); docs/DBSCHEMA.md 4.1, 4.7, 9 (inventory.commit), 11 (oms),
-- 29.1 (C-25: orchestrators are definer-owned by the migrating role). Depends on 0009 (inventory.commit), 0010
-- (platform.emit_outbox_event), 0011 (oms tables), 0014 (shipment pending_payment -> confirmed edge), 0031 (place_order).
--
-- Two functions:
--   api.confirm_cod_order_core(order, actor, via)  the real logic. Worker only. The future WhatsApp/OTP handler calls it AFTER it
--                                                  has verified the customer. Not executable by any client role.
--   api.confirm_cod_order(order)                   M1 SKELETON stand-in for the customer's own confirmation (authenticated).
--
-- WHAT CONFIRMATION DOES (one transaction): lock the order; commit every held reservation (stock stays reserved, on_hand is
-- deducted at dispatch, not here); order pending_payment -> confirmed; each shipment pending_payment -> confirmed with one
-- oms.shipment_event; outbox 'order.confirmed'. Idempotent: an already confirmed order returns the same body and changes nothing.
--
-- DECISIONS where the spec is silent or [TBD]:
--   * The ORDER-level state machine is [TBD] (PRD 5.1) and oms.transition has no 'order' rows. The single edge
--     pending_payment -> confirmed is therefore enforced in code below, not read from oms.transition. When the order machine is
--     decided and seeded, replace the inline check with the table lookup.
--   * oms."order" has no confirmed_at column; only status and version change. expires_at is left as placed.
--   * Expired or released reservations (swept after the 15 minute hold) raise reservation_expired and NOTHING changes. This
--     migration does NOT re-reserve; the caller decides the late path (re-reserve, or cancel and tell the customer).
--     A hold past expires_at that the sweeper has not yet touched is still 'held' and is committed (same as 0009 inventory.commit).
--   * p_via: 'otp' | 'whatsapp' | 'trusted_customer' | 'skeleton_self'. The rule that makes a customer "trusted" is NOT defined
--     anywhere yet; nothing here decides it, the caller states it.
--   * shipment_event: source 'rpc' and actor_role 'customer' for skeleton_self; source 'worker' and actor_role 'system' for the rest.
--   * The response body deliberately carries no per-call data (no via, no replayed flag), so a replay returns an identical body.
--   * Reservation rows are locked FOR UPDATE in (sku_id, location_id, id) order, the sweeper's order, before any is committed, so a
--     concurrent sweeper (SKIP LOCKED) cannot expire half of the order's holds between the check and the commits.
--
-- Error codes (all P0001): forbidden, not_found, invalid_input, invalid_state, reservation_expired.
set lock_timeout = '5s';

create function api.confirm_cod_order_core(
  p_order_id uuid,
  p_actor    uuid,
  p_via      text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_order      oms."order"%rowtype;
  v_ship       record;
  v_res        record;
  v_total      int;
  v_bad        int;
  v_n_ship     int := 0;
  v_ship_out   jsonb;
  v_seller_ids jsonb;
  v_response   jsonb;
begin
  -- ---------- input ----------
  if p_via is null or p_via not in ('otp', 'whatsapp', 'trusted_customer', 'skeleton_self') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'via must be otp, whatsapp, trusted_customer or skeleton_self';
  end if;
  if p_order_id is null then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'order id is required';
  end if;

  -- ---------- lock the order first (order row, then reservations, then shipments) ----------
  select * into v_order from oms."order" o where o.id = p_order_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_order.payment_method <> 'cod' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'only a COD order is confirmed here';
  end if;

  -- response body (shipment ids never change on confirmation, so the replay and the first call return the same body)
  select coalesce(jsonb_agg(jsonb_build_object('shipment_id', s.id, 'seller_id', s.seller_id) order by s.id), '[]'::jsonb),
         coalesce(jsonb_agg(distinct s.seller_id), '[]'::jsonb)
    into v_ship_out, v_seller_ids
    from oms.shipment s where s.order_id = p_order_id;
  v_response := jsonb_build_object(
    'order_id', v_order.id, 'order_no', v_order.order_no, 'status', 'confirmed',
    'payment_method', 'cod', 'shipments', v_ship_out);

  -- idempotent replay: already confirmed -> same body, no second commit, no second event
  if v_order.status = 'confirmed' then
    return v_response;
  end if;

  -- The order state machine is [TBD] and not seeded in oms.transition: the one edge allowed here is
  -- pending_payment -> confirmed, enforced in code. Anything else (payment_expired, cancelled, ...) is invalid_state.
  if v_order.status <> 'pending_payment' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order status is ' || v_order.status;
  end if;

  -- ---------- reservations: all must still be held (or already committed); lock them in sweeper order ----------
  select count(*)::int, (count(*) filter (where r.status not in ('held', 'committed')))::int
    into v_total, v_bad
    from (select v.status from inventory.reservation v
           where v.order_id = p_order_id
           order by v.sku_id, v.location_id, v.id
             for update) r;
  if v_total = 0 or v_bad > 0 then
    -- Nothing has been changed yet. The caller decides the late path; no re-reserve here.
    raise exception 'reservation_expired' using errcode = 'P0001';
  end if;

  for v_res in
    select v.id from inventory.reservation v
     where v.order_id = p_order_id and v.status = 'held'
     order by v.sku_id, v.location_id, v.id
  loop
    perform inventory.commit(v_res.id, p_order_id);
  end loop;

  -- ---------- shipments: pending_payment -> confirmed (edge seeded in 0014) + one event each ----------
  for v_ship in
    select s.id, s.status from oms.shipment s where s.order_id = p_order_id order by s.id for update
  loop
    v_n_ship := v_n_ship + 1;
    if v_ship.status <> 'pending_payment' then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment ' || v_ship.id::text || ' is ' || v_ship.status;
    end if;
    update oms.shipment set status = 'confirmed', version = version + 1 where id = v_ship.id;
    insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
    values (v_ship.id, 'pending_payment', 'confirmed', p_actor,
            case when p_via = 'skeleton_self' then 'customer' else 'system' end,
            'cod_confirmed',
            case when p_via = 'skeleton_self' then 'rpc' else 'worker' end,
            jsonb_build_object('via', p_via));
  end loop;
  if v_n_ship = 0 then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order has no shipment';
  end if;

  -- ---------- order ----------
  update oms."order" set status = 'confirmed', version = version + 1 where id = p_order_id;

  -- ---------- outbox (D7), same transaction; no PII in the payload ----------
  perform platform.emit_outbox_event(
    'order', p_order_id::text, 'order.confirmed',
    jsonb_build_object('order_id', p_order_id, 'order_no', v_order.order_no, 'payment_method', 'cod', 'status', 'confirmed',
                       'via', p_via,
                       'shipment_ids', (select jsonb_agg(e ->> 'shipment_id') from jsonb_array_elements(v_ship_out) e),
                       'seller_ids', v_seller_ids),
    p_actor);

  return v_response;
end $$;

-- Worker only. The function is owned by the migrating role (postgres, member of every r_* role, C-25), like place_order.
revoke all on function api.confirm_cod_order_core(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function api.confirm_cod_order_core(uuid, uuid, text) to r_worker, postgres;
grant usage on schema api to r_worker;   -- 0001 granted api usage to anon/authenticated only; the worker calls the core by name

-- ============================================================================================================================
-- M1 SKELETON: api.confirm_cod_order lets the CUSTOMER confirm their OWN COD order. It stands in for the WhatsApp/OTP flow,
-- which does not exist yet. WHEN THAT FLOW EXISTS: REVOKE EXECUTE on api.confirm_cod_order FROM authenticated (or drop it) and let
-- only the worker call api.confirm_cod_order_core after verifying the customer.
-- RISK: for a customer who is NOT trusted, self-confirmation defeats the PRD 5.3 risk control (the confirmation is meant to be
-- proof that a real person accepts the COD parcel). Acceptable only in the skeleton. No "trusted customer" rule is invented here.
-- ============================================================================================================================
create function api.confirm_cod_order(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  -- own orders only; another customer's order (or none) is the same answer, existence is never revealed
  if p_order_id is null or not exists (select 1 from oms."order" o where o.id = p_order_id and o.customer_id = v_uid) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return api.confirm_cod_order_core(p_order_id, v_uid, 'skeleton_self');
end $$;

revoke all on function api.confirm_cod_order(uuid) from public, anon, service_role;
grant execute on function api.confirm_cod_order(uuid) to authenticated;
