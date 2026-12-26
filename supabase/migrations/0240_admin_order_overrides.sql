-- 0240_admin_order_overrides
-- Source: docs/03-PRD.md 3.5 (permission keys, `orders.override_status`, `delivery.mode_override`), docs/DBSCHEMA.md 11 (oms), 29.1
-- (C-107: the four override actions on the admin order screen were a preview that never called the server; C-243 is this entry),
-- tools/ui-audit/WAVE3-BRIEF.md lane 3C item 1 (owner decision D9: the hidden panel is replaced by real calls).
-- Depends on 0004 (api.has_permission, AAL2 rule), 0005 (roles), 0042 / 0183 (api.cancel_my_order: the code path this reuses),
-- 0059 (oms.address_change_states, the address rules), 0071 (delivery codes are issued by events, so a mode change before packing
-- needs no code work), 0091 (oms.sync_order_dropoff follows ship_to), 0119 (platform.seller_switch_on), 0162 (coupon release follows the
-- order status).
--
-- WHAT THIS ADDS (three staff actions on a real order, plus one read that says what is possible)
--   api.admin_order_override_options(order_id)                          read: what each action can do now, and the override history
--   api.admin_order_force_cancel(order_id, reason)                       cancel before dispatch, stock released, prepaid refund requested
--   api.admin_order_fix_address(order_id, address jsonb, reason)         correct the delivery address (same state) before dispatch
--   api.admin_order_change_delivery_mode(shipment_id, mode, reason)      SELF <-> PICKUP before packing, zero-fee, no slot
--   A status picker is NOT built: no action here writes a free status. The order and shipment status changes are the same ones a normal
--   cancel makes (pending_payment | confirmed -> cancelled, enforced in code like api.cancel_my_order, because the order machine edges
--   are [TBD], C-23).
--
-- PERMISSION. NEW key `orders.override` (draft mapping: ops_admin and super_admin; owner reviews). AAL2 through has_permission. One person plus
-- a required reason (like Flags, 0119): a second approver exists only where an existing rule demands it, and none does for these actions.
-- Reason: required, 10 to 500 characters after trimming (10 is a technical default chosen by the developer, not a business rule).
-- AUDIT. One audit.audit_log row per change (action orders.override.force_cancel | fix_address | change_delivery_mode), reason, before and
-- after. Privacy: the address audit keeps city, state and pincode and the NAMES of the changed fields, never the street, name or phone
-- (same rule as 0059). The history read returns no staff id, only whether the caller made the change.
--
-- FORCE CANCEL rules (the same code path as a customer cancel: reservations released, COD pending ledger entry voided, shipments
-- cancelled with an oms.cancellation row (cancelled_by 'admin'), order cancelled, open payment intent expired; the coupon redemption is
-- released by the existing trigger on the order status; the customer is told through the existing outbox event `order.cancelled`):
--   order must be pending_payment or confirmed; at least one live shipment;
--   a SELF or PICKUP shipment may be cancelled while pending_payment, confirmed, seller_accepted, in_production, ready or packed;
--   a HYPERLOCAL or COURIER shipment only while pending_payment, confirmed or seller_accepted (after that a partner booking may exist);
--   anything out for delivery, delivered, failed or returned                                -> invalid_state
--   prepaid and paid but no captured payment intent the refund path can refund            -> manual_required (nothing is written)
--   a prepaid paid order refunds the whole remainder through api.request_refund (two-phase, the worker executes it).
-- ADDRESS rules: order confirmed; every live shipment in oms.address_change_states(); no refund in flight; the state code never changes
--   (place of supply and GST [VERIFY - CA], like the customer's own change); pincode must be six digits.
-- MODE rules: order confirmed; shipment confirmed or seller_accepted; SELF <-> PICKUP only; the shipment fee is 0 and it has no slot (a fee or a
--   slot would change the total or the promise: manual_required); the target must be a mode the seller offers (mode_unavailable) and SELF must
--   not be switched off for the seller (0119). HYPERLOCAL and COURIER shipments are never changed here (manual_required).
-- Error codes (SQLSTATE P0001, message = code): not_authenticated, forbidden, invalid_input, not_found, invalid_state, manual_required,
--   refund_in_progress, mode_unavailable, same_value, state_change_not_allowed.
set lock_timeout = '5s';

-- ===== permission =====
insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'orders.override'),
  ('00000000-0000-7000-9000-000000000006', 'orders.override')
on conflict do nothing;

-- ===== api.admin_order_override_options: the one place the rules are evaluated (the writers call it after locking) =====
create function api.admin_order_override_options(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_o         oms."order"%rowtype;
  v_live      int;
  v_bad       int;
  v_pend      int;
  v_conf      int;
  v_cancel    text := null;
  v_addr      text := null;
  v_ships     jsonb := '[]'::jsonb;
  v_s         record;
  v_modes     text[];
  v_allowed   text[];
  v_block     text;
  v_hist      jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('orders.override')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_order_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into v_o from oms."order" o where o.id = p_order_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;

  select count(*) filter (where s.status <> 'cancelled')::int,
         count(*) filter (where s.status <> 'cancelled' and not (
               (s.delivery_mode in ('SELF', 'PICKUP')
                 and s.status in ('pending_payment', 'confirmed', 'seller_accepted', 'in_production', 'ready', 'packed'))
            or (s.delivery_mode in ('HYPERLOCAL', 'COURIER') and s.status in ('pending_payment', 'confirmed', 'seller_accepted'))))::int,
         count(*) filter (where s.status = 'pending_payment')::int,
         count(*) filter (where s.status <> 'cancelled' and s.status <> 'pending_payment')::int
    into v_live, v_bad, v_pend, v_conf
    from oms.shipment s where s.order_id = v_o.id;

  -- cancel
  if v_o.status not in ('pending_payment', 'confirmed') or v_live = 0 or v_bad > 0 then
    v_cancel := 'invalid_state';
  elsif v_o.status = 'pending_payment' and v_conf > 0 then
    v_cancel := 'invalid_state';
  elsif v_o.status = 'confirmed' and v_pend > 0 then
    v_cancel := 'invalid_state';
  elsif v_o.status = 'confirmed' and v_o.payment_method = 'prepaid'
        and not exists (select 1 from payments.payment_intent i where i.order_id = v_o.id and i.status = 'captured') then
    v_cancel := 'manual_required';            -- paid, but the refund path cannot refund it (no captured intent): a person must handle it
  end if;

  -- address
  if v_o.status <> 'confirmed' or v_live = 0
     or exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status <> 'cancelled' and not (s.status = any (oms.address_change_states()))) then
    v_addr := 'invalid_state';
  elsif exists (select 1 from payments.refund r join payments.payment_intent pi on pi.id = r.intent_id
                 where pi.order_id = v_o.id and r.status in ('initiated', 'pending')) then
    v_addr := 'refund_in_progress';
  end if;

  -- delivery mode, per live shipment
  for v_s in select s.id, s.seller_id, s.delivery_mode, s.status, s.delivery_fee_paise, s.slot
               from oms.shipment s where s.order_id = v_o.id and s.status <> 'cancelled' order by s.created_at, s.id loop
    v_allowed := '{}';
    v_block := null;
    if v_o.status <> 'confirmed' or v_s.status not in ('confirmed', 'seller_accepted') then
      v_block := 'invalid_state';
    elsif v_s.delivery_mode not in ('SELF', 'PICKUP') or v_s.delivery_fee_paise <> 0 or v_s.slot is not null then
      v_block := 'manual_required';
    else
      select d.modes into v_modes from parties.seller_delivery_settings d where d.seller_id = v_s.seller_id;
      v_allowed := array(select m from unnest(array['SELF', 'PICKUP']) m
                          where m <> v_s.delivery_mode and v_modes is not null and m = any (v_modes)
                            and not (m = 'SELF' and platform.seller_switch_on('self_delivery', v_s.seller_id)));
      if cardinality(v_allowed) = 0 then v_block := 'mode_unavailable'; end if;
    end if;
    v_ships := v_ships || jsonb_build_array(jsonb_build_object(
      'shipment_id', v_s.id, 'delivery_mode', v_s.delivery_mode, 'status', v_s.status,
      'can_change_mode', v_block is null, 'mode_block', v_block, 'allowed_modes', to_jsonb(v_allowed)));
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'action', a.action, 'reason', a.reason, 'at', a.at, 'by_me', a.actor_id = v_uid,
           'before', a.before, 'after', a.after) order by a.id desc), '[]'::jsonb)
    into v_hist
    from (select * from audit.audit_log x
           where x.target_type = 'oms.order' and x.target_id = v_o.id::text and x.action like 'orders.override.%'
           order by x.id desc limit 50) a;

  return jsonb_build_object(
    'order_id', v_o.id, 'status', v_o.status, 'payment_method', v_o.payment_method,
    'can_force_cancel', v_cancel is null, 'cancel_block', v_cancel,
    'can_fix_address', v_addr is null, 'address_block', v_addr,
    'shipments', v_ships, 'history', v_hist);
end $$;

-- ===== api.admin_order_force_cancel =====
create function api.admin_order_force_cancel(p_order_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid      uuid := (select auth.uid());
  v_reason   text := btrim(coalesce(p_reason, ''));
  v_o        oms."order"%rowtype;
  v_opts     jsonb;
  v_s        record;
  v_res      record;
  v_pi       payments.payment_intent%rowtype;
  v_refunded bigint := 0;
  v_amt      bigint := 0;
  v_rf       jsonb;
  v_rf_id    uuid := null;
  v_ids      jsonb := '[]'::jsonb;
  v_prev     text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('orders.override')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_order_id is null or char_length(v_reason) not between 10 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;

  -- same lock order as the customer cancel: order row, shipments by id, then reservations in the sweeper's order
  select * into v_o from oms."order" o where o.id = p_order_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  perform 1 from oms.shipment s where s.order_id = v_o.id order by s.id for update;

  v_opts := api.admin_order_override_options(v_o.id);
  if not (v_opts ->> 'can_force_cancel')::boolean then
    raise exception '%', v_opts ->> 'cancel_block' using errcode = 'P0001';
  end if;
  v_prev := v_o.status;

  if v_o.status = 'confirmed' and v_o.payment_method = 'prepaid' then
    select * into v_pi from payments.payment_intent i where i.order_id = v_o.id and i.status = 'captured'
     order by i.created_at desc, i.id limit 1 for update;
    select coalesce(sum(f.amount_paise), 0)::bigint into v_refunded
      from payments.refund f where f.intent_id = v_pi.id and f.status <> 'failed' and f.attempt_id is null;
    v_amt := v_pi.amount_paise - v_refunded;
  end if;

  perform 1 from inventory.reservation r where r.order_id = v_o.id order by r.sku_id, r.location_id, r.id for update;
  for v_res in select r.id from inventory.reservation r where r.order_id = v_o.id order by r.sku_id, r.location_id, r.id loop
    perform inventory.release(v_res.id);
  end loop;

  if v_amt > 0 then
    begin
      v_rf := api.request_refund(v_pi.id, 'cancel', v_amt, null, 'rf_cancel_' || v_o.id::text);
    exception when sqlstate 'P0001' then
      raise exception 'manual_required' using errcode = 'P0001', detail = sqlerrm;
    end;
    v_rf_id := (v_rf ->> 'refund_id')::uuid;
  end if;

  for v_s in select s.id, s.seller_id, s.status, s.payment_method from oms.shipment s
              where s.order_id = v_o.id and s.status <> 'cancelled' order by s.id loop
    if v_s.payment_method = 'cod' and v_s.status <> 'pending_payment' then
      begin
        perform ledger.resolve_entry_by_key('cod_pending:' || v_s.id::text, 'voided', v_uid);
      exception when sqlstate 'P0001' then
        if sqlerrm not like 'not_found: key%' then raise; end if;
      end;
    end if;
    update oms.shipment set status = 'cancelled', version = version + 1 where id = v_s.id;
    insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
    values (v_s.id, v_s.status, 'cancelled', v_uid, 'staff', v_reason, 'rpc', jsonb_build_object('seller_id', v_s.seller_id, 'override', true));
    insert into oms.cancellation (id, shipment_id, cancelled_by, reason_code, reason_text, stock_released, refund_id, seller_penalty)
    values (gen_random_uuid(), v_s.id, 'admin', 'admin_override', v_reason, true, v_rf_id, false);
    v_ids := v_ids || to_jsonb(v_s.id::text);
  end loop;

  update oms."order" set status = 'cancelled', version = version + 1 where id = v_o.id;
  update payments.payment_intent set status = 'expired', version = version + 1
   where order_id = v_o.id and status in ('created', 'pending');

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
  values (v_uid, 'staff', 'orders.override.force_cancel', 'oms.order', v_o.id::text, v_reason,
          jsonb_build_object('status', v_prev, 'payment_method', v_o.payment_method),
          jsonb_build_object('status', 'cancelled', 'shipment_ids', v_ids, 'refund_requested_paise', v_amt),
          nullif(current_setting('app.request_id', true), ''));

  perform platform.emit_outbox_event(
    'order', v_o.id::text, 'order.cancelled',
    jsonb_build_object('order_id', v_o.id, 'order_no', v_o.order_no, 'cancelled_by', 'admin', 'previous_status', v_prev,
                       'payment_method', v_o.payment_method, 'shipment_ids', v_ids, 'stock_released', true),
    v_uid);

  return jsonb_build_object('order_id', v_o.id, 'status', 'cancelled', 'refund_requested_paise', v_amt);
end $$;

-- ===== api.admin_order_fix_address =====
-- p_address keys (all optional, at least one real change): line1, line2, landmark, city, pincode. The state code never changes here.
create function api.admin_order_fix_address(p_order_id uuid, p_address jsonb, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_reason  text := btrim(coalesce(p_reason, ''));
  v_o       oms."order"%rowtype;
  v_opts    jsonb;
  v_k       text;
  v_val     text;
  v_new     jsonb;
  v_changed text[] := '{}';
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('orders.override')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_order_id is null or p_address is null or jsonb_typeof(p_address) <> 'object' or char_length(v_reason) not between 10 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_object_keys(p_address) k where k not in ('line1', 'line2', 'landmark', 'city', 'pincode', 'state_code')) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'unknown address field';
  end if;

  select * into v_o from oms."order" o where o.id = p_order_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  perform 1 from oms.shipment s where s.order_id = v_o.id order by s.id for update;
  v_opts := api.admin_order_override_options(v_o.id);
  if not (v_opts ->> 'can_fix_address')::boolean then
    raise exception '%', v_opts ->> 'address_block' using errcode = 'P0001';
  end if;

  v_new := v_o.ship_to;
  for v_k in select k from jsonb_object_keys(p_address) k loop
    if jsonb_typeof(p_address -> v_k) not in ('string', 'null') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_val := nullif(btrim(p_address ->> v_k), '');
    if v_k = 'state_code' then
      if v_val is distinct from (v_o.ship_to ->> 'state_code') and v_val is distinct from v_o.place_of_supply_state then
        raise exception 'state_change_not_allowed' using errcode = 'P0001';       -- place of supply and GST [VERIFY - CA]
      end if;
      continue;
    end if;
    if v_k = 'pincode' and (v_val is null or v_val !~ '^[1-9][0-9]{5}$') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    if v_k in ('line1', 'city') and (v_val is null or char_length(v_val) > 200) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    if v_val is not null and char_length(v_val) > 200 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    if v_val is distinct from nullif(btrim(v_o.ship_to ->> v_k), '') then
      v_new := jsonb_set(v_new, array[v_k], coalesce(to_jsonb(v_val), 'null'::jsonb));
      v_changed := v_changed || v_k;
    end if;
  end loop;
  if cardinality(v_changed) = 0 then raise exception 'same_value' using errcode = 'P0001'; end if;

  update oms."order" set ship_to = v_new, version = version + 1 where id = v_o.id;

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
  values (v_uid, 'staff', 'orders.override.fix_address', 'oms.order', v_o.id::text, v_reason,
          jsonb_build_object('city', v_o.ship_to ->> 'city', 'state_code', v_o.ship_to ->> 'state_code', 'pincode', v_o.ship_to ->> 'pincode'),
          jsonb_build_object('city', v_new ->> 'city', 'state_code', v_new ->> 'state_code', 'pincode', v_new ->> 'pincode', 'changed_fields', to_jsonb(v_changed)),
          nullif(current_setting('app.request_id', true), ''));

  perform platform.emit_outbox_event(
    'order', v_o.id::text, 'order.address_changed',
    jsonb_build_object('order_id', v_o.id, 'order_no', v_o.order_no, 'previous_address_id', v_o.ship_to ->> 'address_id',
                       'address_id', v_o.ship_to ->> 'address_id', 'shipment_ids',
                       (select coalesce(jsonb_agg(s.id::text order by s.id), '[]'::jsonb) from oms.shipment s where s.order_id = v_o.id and s.status <> 'cancelled'),
                       'by', 'staff'),
    v_uid);

  return jsonb_build_object('order_id', v_o.id, 'changed_fields', to_jsonb(v_changed));
end $$;

-- ===== api.admin_order_change_delivery_mode =====
create function api.admin_order_change_delivery_mode(p_shipment_id uuid, p_mode text, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_order  uuid;
  v_s      oms.shipment%rowtype;
  v_opts   jsonb;
  v_item   jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('orders.override')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_shipment_id is null or p_mode is null or p_mode not in ('SELF', 'PICKUP') or char_length(v_reason) not between 10 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select s.order_id into v_order from oms.shipment s where s.id = p_shipment_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;

  perform 1 from oms."order" o where o.id = v_order for update;
  select * into v_s from oms.shipment s where s.id = p_shipment_id for update;
  if v_s.delivery_mode = p_mode then raise exception 'same_value' using errcode = 'P0001'; end if;

  v_opts := api.admin_order_override_options(v_order);
  select e into v_item from jsonb_array_elements(v_opts -> 'shipments') e where e ->> 'shipment_id' = p_shipment_id::text;
  if v_item is null then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if not (v_item ->> 'can_change_mode')::boolean then raise exception '%', v_item ->> 'mode_block' using errcode = 'P0001'; end if;
  if not (v_item -> 'allowed_modes') ? p_mode then raise exception 'mode_unavailable' using errcode = 'P0001'; end if;

  update oms.shipment set delivery_mode = p_mode, previous_delivery_mode = v_s.delivery_mode, version = version + 1 where id = v_s.id;

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
  values (v_uid, 'staff', 'orders.override.change_delivery_mode', 'oms.order', v_order::text, v_reason,
          jsonb_build_object('shipment_id', v_s.id, 'delivery_mode', v_s.delivery_mode, 'status', v_s.status),
          jsonb_build_object('shipment_id', v_s.id, 'delivery_mode', p_mode, 'status', v_s.status),
          nullif(current_setting('app.request_id', true), ''));

  return jsonb_build_object('shipment_id', v_s.id, 'delivery_mode', p_mode);
end $$;

-- ===== ownership and grants =====
alter function api.admin_order_override_options(uuid)               owner to postgres;
alter function api.admin_order_force_cancel(uuid, text)             owner to postgres;
alter function api.admin_order_fix_address(uuid, jsonb, text)       owner to postgres;
alter function api.admin_order_change_delivery_mode(uuid, text, text) owner to postgres;
revoke all on function api.admin_order_override_options(uuid), api.admin_order_force_cancel(uuid, text),
  api.admin_order_fix_address(uuid, jsonb, text), api.admin_order_change_delivery_mode(uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function api.admin_order_override_options(uuid), api.admin_order_force_cancel(uuid, text),
  api.admin_order_fix_address(uuid, jsonb, text), api.admin_order_change_delivery_mode(uuid, text, text) to authenticated;
