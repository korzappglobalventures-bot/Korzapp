-- 0090_delivery_agent_fulfilment_writes
-- Source: supabase/migrations/0005_seed_rbac.sql (seller_delivery_agent: "Delivery module only: no prices, no payouts"), docs/DBSCHEMA.md 29.1 (C-91).
-- Depends on 0038, 0045, 0062, 0088, 0089 (parties.seller_ids_full).
--
-- 0089 cut a delivery-agent-only user off from money and the catalog but left the fulfilment write steps open to them. Now they are the seller's
-- own business: api.seller_accept_shipment, api.seller_reject_shipment, api.seller_start_production, api.seller_mark_ready,
-- api.seller_add_pack_proof and api.seller_mark_packed answer not_found to an agent-only caller (the answer a stranger gets), and
-- parties.seller_shipment_json no longer offers those steps in "next" to them.
-- An agent KEEPS the delivery steps: api.seller_dispatch (packed -> out_for_delivery / ready_for_pickup), api.seller_confirm_delivery,
-- api.seller_report_delivery_failed, api.seller_retry_delivery. Whether dispatch should stay with an agent is [TBD, client].
-- Bodies are the latest text of each function with only the authorisation lines changed.
set lock_timeout = '5s';

create function parties.lock_seller_shipment_ops(p_shipment_id uuid) returns oms.shipment
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_shipment_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into s from oms.shipment x
   where x.id = p_shipment_id and x.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[])) for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  return s;
end $$;
revoke all on function parties.lock_seller_shipment_ops(uuid) from public, anon, authenticated, service_role;

create or replace function api.seller_accept_shipment(p_shipment_id uuid) returns jsonb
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
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);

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
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);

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

create or replace function api.seller_start_production(p_shipment_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype;
begin
  s := parties.lock_seller_shipment_ops(p_shipment_id);
  if s.status = 'in_production' then return parties.seller_shipment_json(s.id); end if;
  if s.status <> 'seller_accepted' or not parties.is_made_to_order(s.id) then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status;
  end if;
  perform parties.seller_step(s, 'in_production', 'shipment.in_production');
  return parties.seller_shipment_json(s.id);
end $$;

create or replace function api.seller_mark_ready(p_shipment_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype;
begin
  s := parties.lock_seller_shipment_ops(p_shipment_id);
  if s.status = 'ready' then return parties.seller_shipment_json(s.id); end if;
  if s.status <> 'in_production' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status; end if;
  perform parties.seller_step(s, 'ready', 'shipment.ready');
  return parties.seller_shipment_json(s.id);
end $$;

create or replace function api.seller_add_pack_proof(p_shipment_id uuid, p_storage_path text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype; v_media uuid; v_full text;
begin
  if p_storage_path is null or p_storage_path !~ '^sellers/[0-9a-f-]{36}/shipments/[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  s := parties.lock_seller_shipment_ops(p_shipment_id);
  if split_part(p_storage_path, '/', 2) <> s.seller_id::text or split_part(p_storage_path, '/', 4) <> s.id::text
     or not exists (select 1 from storage.objects o where o.bucket_id = 'pack-proof' and o.name = p_storage_path) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_full := 'pack-proof/' || p_storage_path;
  select id into v_media from catalog.media where storage_path = v_full and owner_type = 'shipment';
  if found then return parties.seller_shipment_json(s.id); end if;       -- replay
  if s.status not in ('seller_accepted', 'ready', 'packed') then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status;
  end if;
  v_media := gen_random_uuid();
  insert into catalog.media (id, owner_type, owner_id, kind, storage_path, status) values (v_media, 'shipment', s.id, 'image', v_full, 'ready');
  update oms.shipment set pack_proof_media_id = v_media, version = version + 1 where id = s.id;
  insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
  values (s.id, s.status, s.status, (select auth.uid()), 'seller', 'pack_proof_added', 'rpc', jsonb_build_object('media_id', v_media));
  return parties.seller_shipment_json(s.id);
end $$;

create or replace function api.seller_mark_packed(p_shipment_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype;
begin
  s := parties.lock_seller_shipment_ops(p_shipment_id);
  if s.status = 'packed' then return parties.seller_shipment_json(s.id); end if;
  if s.status = 'seller_accepted' and parties.is_made_to_order(s.id) then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'made-to-order shipments go through in_production and ready first';
  end if;
  if s.status not in ('seller_accepted', 'ready') then raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status; end if;
  if s.pack_proof_media_id is null then raise exception 'pack_proof_required' using errcode = 'P0001'; end if;
  perform parties.seller_step(s, 'packed', 'shipment.packed');
  return parties.seller_shipment_json(s.id);
end $$;

create or replace function parties.seller_shipment_json(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s oms.shipment%rowtype; v_mto boolean; v_proof text; v_next text[] := '{}'; c logistics.delivery_code%rowtype; v_dp logistics.delivery_proof%rowtype;
        v_max int := logistics.config_int('delivery.code_max_attempts', 1, 10, 5); v_delivery jsonb := null; v_ops boolean;
begin
  select * into s from oms.shipment where id = p_shipment_id;
  if not found then return null; end if;
  v_mto := parties.is_made_to_order(s.id);
  -- a delivery agent is offered the delivery steps only (0089, 0090): no accept, production, pack photo or packed
  v_ops := s.seller_id = any (parties.seller_ids_full());
  select m.storage_path into v_proof from catalog.media m where m.id = s.pack_proof_media_id;
  select * into c from logistics.delivery_code where shipment_id = s.id;
  select * into v_dp from logistics.delivery_proof where shipment_id = s.id;
  if v_ops and s.status = 'seller_accepted' and v_mto then v_next := array_append(v_next, 'start_production'); end if;
  if v_ops and s.status = 'in_production' then v_next := array_append(v_next, 'mark_ready'); end if;
  if v_ops and s.status in ('seller_accepted', 'ready', 'packed') then v_next := array_append(v_next, 'add_pack_proof'); end if;
  if v_ops and ((s.status = 'seller_accepted' and not v_mto) or s.status = 'ready') then v_next := array_append(v_next, 'mark_packed'); end if;
  if s.status = 'packed' and s.delivery_mode in ('SELF', 'PICKUP') then v_next := array_append(v_next, 'dispatch'); end if;
  if (s.delivery_mode = 'SELF' and s.status = 'out_for_delivery') or (s.delivery_mode = 'PICKUP' and s.status = 'ready_for_pickup') then
    v_next := array_append(v_next, 'confirm_delivery');
  end if;
  if s.delivery_mode = 'SELF' and s.status = 'out_for_delivery' then v_next := array_append(v_next, 'report_delivery_failed'); end if;
  if s.delivery_mode = 'SELF' and s.status = 'delivery_failed' then v_next := array_append(v_next, 'retry_delivery'); end if;
  if c.shipment_id is not null or v_dp.id is not null then
    v_delivery := jsonb_build_object(
      'code_kind', coalesce(c.kind, v_dp.code_kind),
      'attempts_left', case when c.shipment_id is not null and c.verified_at is null then greatest(v_max - c.attempts, 0) end,
      'locked_until', case when c.locked_until > now() then c.locked_until end,
      'confirmed_at', v_dp.captured_at,
      'confirmed_received_at', v_dp.received_at,
      'handed_to', v_dp.handed_to,
      'gps_recorded', v_dp.gps_point is not null,
      'gps_accuracy_m', v_dp.gps_accuracy_m,
      'has_photo', v_dp.photo_media_id is not null,
      'photo_path', (select m.storage_path from catalog.media m where m.id = v_dp.photo_media_id));
  end if;
  return jsonb_build_object(
    'shipment_id', s.id, 'status', s.status, 'delivery_mode', s.delivery_mode, 'is_made_to_order', v_mto,
    'has_pack_proof', s.pack_proof_media_id is not null, 'pack_proof_path', v_proof,
    'next', to_jsonb(v_next),
    'dispatch_supported', s.delivery_mode in ('SELF', 'PICKUP'),
    'has_invoice', exists (select 1 from tax.invoice v where v.shipment_id = s.id and v.doc_type in ('INV', 'BOS', 'SIM')),
    'delivery', v_delivery,
    'timeline', coalesce((select jsonb_agg(jsonb_build_object('status', e.to_status, 'at', e.occurred_at) order by e.occurred_at, e.id)
                            from oms.shipment_event e where e.shipment_id = s.id), '[]'::jsonb));
end $$;
