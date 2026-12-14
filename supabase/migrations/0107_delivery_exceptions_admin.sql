-- 0107_delivery_exceptions_admin
-- Source: docs/03-PRD.md 5.1 (SELF/PICKUP delivery proof, OTP lock, delivery_failed/retry), docs/DBSCHEMA.md section 15 (logistics.delivery_code,
-- delivery_proof), 29.1 (C-111). Depends on 0005 (identity.permission 'delivery.exceptions', seeded on ops_admin and super_admin), 0011 (oms.shipment,
-- shipment_event), 0040 (api.has_permission, AAL2 for platform-scope roles), 0071 (delivery_code, delivery_proof, seller_report_delivery_failed,
-- seller_retry_delivery), 0088 (photo proof), 0091 (radius-check columns on delivery_proof).
--
-- Replaces apps/admin's UI-only "Delivery exceptions" desk (CLAUDE.md: a mock owned by an earlier chat, Group A Batch 2) with a real admin queue over
-- the two SELF/PICKUP failure conditions the schema already supports:
--   1. kind 'delivery_failed'   a SELF shipment currently in status delivery_failed (api.seller_report_delivery_failed). This is the ONLY failure
--      state the schema has: HYPERLOCAL/COURIER do not exist yet (no 0015 logistics tables, no partner webhooks) and PICKUP has no failure or expiry
--      state wired anywhere -- 'pickup_expired' is listed in the oms.shipment status CHECK (0011) but no transition edge or RPC has ever used it, so
--      it is NOT invented here. A pickup that never gets collected is simply not surfaced by this queue; that gap is real and is left open rather than
--      papered over with a made-up cutoff.
--   2. kind 'code_locked'   a SELF (out_for_delivery) or PICKUP (ready_for_pickup) shipment whose logistics.delivery_code is currently locked
--      (too many wrong attempts; logistics.code_max_attempts/code_lock_minutes, both 0071). This genuinely covers both modes, unlike condition 1.
-- The mock's reassign_partner and initiate_rto actions are DROPPED, not wired: they need HYPERLOCAL/COURIER logistics and the `returns` schema
-- (0019), neither of which exists (both `[TBD - client]` per CLAUDE.md). mark_resolved/escalate are also dropped: there is no triage/ownership state
-- in the schema to attach them to, and inventing one was out of scope for this change -- a case "resolves itself" here by leaving the condition
-- (the seller retries, or the lock expires/clears), which the queue already reflects on the next read.
--
--   api.admin_delivery_exceptions_queue(kind, limit, after)   gated on delivery.exceptions. kind null = both; keyset on (opened_at, shipment_id).
--   api.admin_delivery_exception_detail(shipment_id)          gated on delivery.exceptions. Full timeline (oms.shipment_event), code and proof state.
--   api.admin_retry_delivery(shipment_id, reason)             gated on delivery.exceptions. SELF delivery_failed -> out_for_delivery, admin-initiated
--                                                              (mirrors api.seller_retry_delivery's effect -- a fresh code is issued by the existing
--                                                              logistics.issue_delivery_code trigger -- but bypasses the seller-ownership lock, since
--                                                              the caller is staff, not the seller).
--   api.admin_unlock_delivery_code(shipment_id, reason)       gated on delivery.exceptions. Clears attempts/locked_until on logistics.delivery_code
--                                                              for an unverified code on an open SELF/PICKUP shipment.
-- Both write actions require a reason (3..500 chars), write one oms.shipment_event (actor_role 'staff') where they change shipment state, one
-- audit.audit_log row, and (admin_retry_delivery only, matching api.seller_report_delivery_failed/seller_retry_delivery's own outbox behaviour)
-- one platform.outbox_event. No new table. No customer PII is exposed beyond what a seller already sees on their own shipment (logistics.delivery_proof
-- 'handed_to' is free text the SELLER typed, not read from a customer profile); admin_delivery_exception_detail is STABLE and writes no audit row on
-- read, consistent with api.admin_order_detail (0103, C-107) rather than api.grievance_detail (0087), since this screen carries no complainant contact.
-- Error codes (SQLSTATE P0001): not_authenticated, forbidden, invalid_input, not_found, invalid_state, mode_not_supported.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- api.admin_delivery_exceptions_queue
-- ---------------------------------------------------------------------------------------------------------------------
create function api.admin_delivery_exceptions_queue(p_kind text default null, p_limit int default 25, p_after jsonb default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_limit int; v_ts timestamptz; v_sid uuid; v_items jsonb; v_n int; v_next jsonb; v_more boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('delivery.exceptions')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_kind is not null and p_kind not in ('delivery_failed', 'code_locked') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'kind'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin v_ts := (p_after ->> 'opened_at')::timestamptz; v_sid := (p_after ->> 'shipment_id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_ts is null or v_sid is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;

  with failed as (
    select s.id as shipment_id, s.order_id, s.seller_id, s.delivery_mode, s.status, 'delivery_failed'::text as kind,
           (select e.occurred_at from oms.shipment_event e where e.shipment_id = s.id and e.to_status = 'delivery_failed'
             order by e.occurred_at desc limit 1) as opened_at,
           (select e.reason from oms.shipment_event e where e.shipment_id = s.id and e.to_status = 'delivery_failed'
             order by e.occurred_at desc limit 1) as reason,
           (select count(*) from oms.shipment_event e where e.shipment_id = s.id and e.to_status = 'delivery_failed') as retry_count,
           null::smallint as otp_attempts, null::int as otp_max_attempts, null::timestamptz as locked_until
      from oms.shipment s
     where s.delivery_mode = 'SELF' and s.status = 'delivery_failed' and (p_kind is null or p_kind = 'delivery_failed')
  ), locked as (
    select s.id as shipment_id, s.order_id, s.seller_id, s.delivery_mode, s.status, 'code_locked'::text as kind,
           c.locked_until - make_interval(mins => logistics.config_int('delivery.code_lock_minutes', 1, 1440, 30)) as opened_at,
           null::text as reason, 0::bigint as retry_count,
           c.attempts as otp_attempts, logistics.config_int('delivery.code_max_attempts', 1, 10, 5) as otp_max_attempts, c.locked_until
      from oms.shipment s
      join logistics.delivery_code c on c.shipment_id = s.id
     where c.verified_at is null and c.locked_until is not null and c.locked_until > now()
       and ((s.delivery_mode = 'SELF' and s.status = 'out_for_delivery') or (s.delivery_mode = 'PICKUP' and s.status = 'ready_for_pickup'))
       and (p_kind is null or p_kind = 'code_locked')
  ), q as (
    select * from failed union all select * from locked
  ), page as (
    select * from q where p_after is null or (opened_at, shipment_id) > (v_ts, v_sid)
     order by opened_at, shipment_id limit v_limit + 1
  ), shown as (select * from page order by opened_at, shipment_id limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', s.shipment_id, 'order_id', s.order_id,
           'order_no', (select o.order_no from oms."order" o where o.id = s.order_id),
           'seller_id', s.seller_id, 'seller_name', (select sl.display_name from parties.seller sl where sl.id = s.seller_id),
           'delivery_mode', s.delivery_mode, 'status', s.status, 'kind', s.kind,
           'opened_at', s.opened_at, 'reason', s.reason, 'retry_count', s.retry_count,
           'otp_attempts', s.otp_attempts, 'otp_max_attempts', s.otp_max_attempts, 'locked_until', s.locked_until)
           order by s.opened_at, s.shipment_id), '[]'::jsonb),
         count(*), (select count(*) from page) > v_limit
    into v_items, v_n, v_more from shown s;
  if v_more then
    v_next := jsonb_build_object('opened_at', v_items -> (v_n - 1) ->> 'opened_at', 'shipment_id', v_items -> (v_n - 1) ->> 'shipment_id');
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- api.admin_delivery_exception_detail
-- ---------------------------------------------------------------------------------------------------------------------
create function api.admin_delivery_exception_detail(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s oms.shipment%rowtype; c logistics.delivery_code%rowtype; dp logistics.delivery_proof%rowtype;
  v_order_no text; v_seller_name text; v_timeline jsonb; v_next text[] := '{}';
  v_max int := logistics.config_int('delivery.code_max_attempts', 1, 10, 5);
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('delivery.exceptions')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_shipment_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into s from oms.shipment where id = p_shipment_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into c from logistics.delivery_code where shipment_id = s.id;
  select * into dp from logistics.delivery_proof where shipment_id = s.id;
  select o.order_no into v_order_no from oms."order" o where o.id = s.order_id;
  select sl.display_name into v_seller_name from parties.seller sl where sl.id = s.seller_id;
  select coalesce(jsonb_agg(jsonb_build_object('from', e.from_status, 'to', e.to_status, 'at', e.occurred_at,
           'actor_role', e.actor_role, 'reason', e.reason) order by e.occurred_at, e.id), '[]'::jsonb)
    into v_timeline from oms.shipment_event e where e.shipment_id = s.id;
  if s.delivery_mode = 'SELF' and s.status = 'delivery_failed' then v_next := array_append(v_next, 'retry'); end if;
  if c.shipment_id is not null and c.verified_at is null and c.locked_until is not null and c.locked_until > now()
     and ((s.delivery_mode = 'SELF' and s.status = 'out_for_delivery') or (s.delivery_mode = 'PICKUP' and s.status = 'ready_for_pickup')) then
    v_next := array_append(v_next, 'unlock_code');
  end if;
  return jsonb_build_object(
    'shipment_id', s.id, 'order_id', s.order_id, 'order_no', v_order_no,
    'seller_id', s.seller_id, 'seller_name', v_seller_name,
    'delivery_mode', s.delivery_mode, 'status', s.status,
    'code', case when c.shipment_id is null then null else jsonb_build_object(
      'kind', c.kind, 'attempts', c.attempts, 'max_attempts', v_max,
      'locked_until', case when c.locked_until > now() then c.locked_until end, 'verified_at', c.verified_at) end,
    'proof', case when dp.id is null then null else jsonb_build_object(
      'method', dp.method, 'gps_recorded', dp.gps_point is not null, 'gps_accuracy_m', dp.gps_accuracy_m,
      'has_photo', dp.photo_media_id is not null, 'handed_to', dp.handed_to,
      'captured_at', dp.captured_at, 'received_at', dp.received_at,
      'radius_check', dp.radius_check, 'distance_to_dropoff_m', dp.distance_to_dropoff_m) end,
    'timeline', v_timeline, 'next', to_jsonb(v_next));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- api.admin_retry_delivery   SELF delivery_failed -> out_for_delivery, staff-initiated (parties.lock_seller_shipment cannot be reused: it requires
-- the caller to BE the seller; the permission check here does the authorising instead).
-- ---------------------------------------------------------------------------------------------------------------------
create function api.admin_retry_delivery(p_shipment_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); s oms.shipment%rowtype; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('delivery.exceptions')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_shipment_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if v_reason is null or char_length(v_reason) not between 3 and 500 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'reason'; end if;
  select * into s from oms.shipment where id = p_shipment_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.delivery_mode <> 'SELF' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  if s.status <> 'delivery_failed' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status; end if;
  update oms.shipment set status = 'out_for_delivery', version = version + 1 where id = s.id;
  insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
  values (s.id, s.status, 'out_for_delivery', v_uid, 'staff', v_reason, 'rpc', jsonb_build_object('seller_id', s.seller_id));
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'staff', 'logistics.delivery.admin_retry', 'oms.shipment', s.id::text, v_reason,
          nullif(current_setting('app.request_id', true), ''), jsonb_build_object('status', s.status), jsonb_build_object('status', 'out_for_delivery'));
  perform platform.emit_outbox_event('shipment', s.id::text, 'shipment.out_for_delivery',
    jsonb_build_object('shipment_id', s.id, 'order_id', s.order_id, 'seller_id', s.seller_id, 'status', 'out_for_delivery',
                        'delivery_mode', s.delivery_mode, 'initiated_by', 'admin'), v_uid);
  return api.admin_delivery_exception_detail(s.id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- api.admin_unlock_delivery_code   clears a wrong-code lock on an open SELF/PICKUP shipment so the seller can ask for a fresh attempt.
-- ---------------------------------------------------------------------------------------------------------------------
create function api.admin_unlock_delivery_code(p_shipment_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); s oms.shipment%rowtype; c logistics.delivery_code%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('delivery.exceptions')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_shipment_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if v_reason is null or char_length(v_reason) not between 3 and 500 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'reason'; end if;
  select * into s from oms.shipment where id = p_shipment_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if not ((s.delivery_mode = 'SELF' and s.status = 'out_for_delivery') or (s.delivery_mode = 'PICKUP' and s.status = 'ready_for_pickup')) then
    raise exception 'mode_not_supported' using errcode = 'P0001';
  end if;
  select * into c from logistics.delivery_code where shipment_id = s.id and verified_at is null for update;
  if not found or c.locked_until is null or c.locked_until <= now() then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'code is not locked';
  end if;
  update logistics.delivery_code set attempts = 0, locked_until = null where shipment_id = s.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'staff', 'logistics.delivery_code.admin_unlocked', 'oms.shipment', s.id::text, v_reason,
          nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('attempts', c.attempts, 'locked_until', c.locked_until), jsonb_build_object('attempts', 0, 'locked_until', null));
  return api.admin_delivery_exception_detail(s.id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function api.admin_delivery_exceptions_queue(text, int, jsonb) from public, anon, service_role;
revoke all on function api.admin_delivery_exception_detail(uuid)             from public, anon, service_role;
revoke all on function api.admin_retry_delivery(uuid, text)                  from public, anon, service_role;
revoke all on function api.admin_unlock_delivery_code(uuid, text)            from public, anon, service_role;
grant execute on function api.admin_delivery_exceptions_queue(text, int, jsonb) to authenticated;
grant execute on function api.admin_delivery_exception_detail(uuid)             to authenticated;
grant execute on function api.admin_retry_delivery(uuid, text)                  to authenticated;
grant execute on function api.admin_unlock_delivery_code(uuid, text)            to authenticated;
