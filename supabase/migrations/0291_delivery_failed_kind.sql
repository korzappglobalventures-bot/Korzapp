-- 0291_delivery_failed_kind
-- Source: owner request 2026-12-31 (doorstep trial, CLIENT-DECISIONS-RECOMMENDED 10b discussion). Depends on 0071 (api.seller_report_delivery_failed,
-- oms.shipment_event.payload), 0107 (api.admin_delivery_exceptions_queue, api.admin_delivery_exception_detail). DBSCHEMA C-291.
--
-- The owner asked for a "try at the door" facility (shoes etc.): nothing new needs building for the trial itself, because the existing SELF-delivery
-- flow already is one -- the customer only hands the seller the 6-digit delivery code (0071) once satisfied, so a customer who tries the item and
-- does not want it simply withholds the code, and the seller calls the ALREADY-BUILT api.seller_report_delivery_failed. The item never leaves the
-- seller's hand, so none of the return/refund/quality-check machinery (docs/RETURNS-PLAN.md) is involved, which is the whole point.
--
-- The one real gap: seller_report_delivery_failed takes only a free-text reason, so a doorstep-trial rejection is indistinguishable from "customer
-- not home" or "wrong address" in any report or queue. This adds an OPTIONAL structured p_kind, stored on the existing oms.shipment_event.payload
-- jsonb (no new column, no ALTER on the partitioned, append-only shipment_event table): 'customer_unavailable', 'wrong_address', 'tried_rejected',
-- 'other'. 'tried_rejected' is the doorstep-trial case; it is the signal that would let the seller/owner later see how often the facility is used
-- and how many returns it prevents. Replaced from the LATEST (only) text of each function (0071, 0107); no other behaviour changes.
--
-- Not built: a structured reason on the customer's own side (the customer never calls this RPC, only the seller/agent does, by design -- 0090 keeps
-- fulfilment-write steps including this one open to an agent, [TBD, client]); PICKUP has no equivalent (no agent waits with the customer there);
-- any count/report screen reading this signal (the data is now captured; a dashboard card is a separate, later ask).
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- api.seller_report_delivery_failed: add optional p_kind, same signature otherwise (0071 text, PRD 5.1, DBSCHEMA C-72)
-- ---------------------------------------------------------------------------------------------------------------------
drop function api.seller_report_delivery_failed(uuid, text);
create function api.seller_report_delivery_failed(p_shipment_id uuid, p_reason text, p_kind text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  s := parties.lock_seller_shipment(p_shipment_id);
  if v_reason is null or char_length(v_reason) not between 3 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_kind is not null and p_kind not in ('customer_unavailable', 'wrong_address', 'tried_rejected', 'other') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'kind';
  end if;
  if s.delivery_mode <> 'SELF' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  if s.status = 'delivery_failed' then return parties.seller_shipment_json(s.id); end if;
  if s.status <> 'out_for_delivery' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status; end if;
  update oms.shipment set status = 'delivery_failed', version = version + 1 where id = s.id;
  insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
  values (s.id, s.status, 'delivery_failed', (select auth.uid()), 'seller', v_reason, 'rpc',
          jsonb_build_object('seller_id', s.seller_id, 'kind', p_kind));
  perform platform.emit_outbox_event('shipment', s.id::text, 'shipment.delivery_failed',
    jsonb_build_object('shipment_id', s.id, 'order_id', s.order_id, 'seller_id', s.seller_id, 'status', 'delivery_failed', 'delivery_mode', s.delivery_mode),
    (select auth.uid()));
  return parties.seller_shipment_json(s.id);
end $$;
revoke all on function api.seller_report_delivery_failed(uuid, text, text) from public, anon, service_role;
grant execute on function api.seller_report_delivery_failed(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- api.admin_delivery_exceptions_queue: surface the same payload kind as failure_reason_kind (0107 text, DBSCHEMA C-111).
-- Distinct from the existing 'kind' column, which names the EXCEPTION TYPE (delivery_failed / code_locked), not the failure reason.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function api.admin_delivery_exceptions_queue(p_kind text default null, p_limit int default 25, p_after jsonb default null)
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
           (select e.payload ->> 'kind' from oms.shipment_event e where e.shipment_id = s.id and e.to_status = 'delivery_failed'
             order by e.occurred_at desc limit 1) as failure_reason_kind,
           (select count(*) from oms.shipment_event e where e.shipment_id = s.id and e.to_status = 'delivery_failed') as retry_count,
           null::smallint as otp_attempts, null::int as otp_max_attempts, null::timestamptz as locked_until
      from oms.shipment s
     where s.delivery_mode = 'SELF' and s.status = 'delivery_failed' and (p_kind is null or p_kind = 'delivery_failed')
  ), locked as (
    select s.id as shipment_id, s.order_id, s.seller_id, s.delivery_mode, s.status, 'code_locked'::text as kind,
           c.locked_until - make_interval(mins => logistics.config_int('delivery.code_lock_minutes', 1, 1440, 30)) as opened_at,
           null::text as reason, null::text as failure_reason_kind, 0::bigint as retry_count,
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
           'opened_at', s.opened_at, 'reason', s.reason, 'failure_reason_kind', s.failure_reason_kind, 'retry_count', s.retry_count,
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
-- api.admin_delivery_exception_detail: same payload kind on each timeline entry, as reason_kind (0107 text, DBSCHEMA C-111).
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function api.admin_delivery_exception_detail(p_shipment_id uuid) returns jsonb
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
           'actor_role', e.actor_role, 'reason', e.reason, 'reason_kind', e.payload ->> 'kind') order by e.occurred_at, e.id), '[]'::jsonb)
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
-- Privileges (unchanged targets; restated because drop/create replaced seller_report_delivery_failed's old signature)
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function api.admin_delivery_exceptions_queue(text, int, jsonb) from public, anon, service_role;
revoke all on function api.admin_delivery_exception_detail(uuid)             from public, anon, service_role;
grant execute on function api.admin_delivery_exceptions_queue(text, int, jsonb) to authenticated;
grant execute on function api.admin_delivery_exception_detail(uuid)             to authenticated;
