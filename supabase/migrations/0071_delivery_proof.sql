-- 0071_delivery_proof
-- Source: docs/03-PRD.md 5.1 (shipment states; SELF proof = customer OTP entered by the seller + GPS and time stamp; PICKUP proof = the customer's pickup code
-- entered by the seller), docs/DBSCHEMA.md 11.4 (guards), 15 (logistics.delivery_proof, pickup_code), 29.1 (C-72).
-- Depends on 0001 (logistics schema, r_logistics, postgis), 0011 (oms.shipment, shipment_event), 0014 (transitions), 0062 (parties.lock_seller_shipment,
-- seller_step, seller_shipment_json, seller_dispatch).
--
-- Delivery proof for the two modes that exist today, SELF and PICKUP. HYPERLOCAL and COURIER proof comes from the partner or courier and waits on those
-- integrations (credentials, vendor [VERIFY]); nothing here pretends otherwise.
--
--   When a shipment becomes out_for_delivery (SELF) or ready_for_pickup (PICKUP) a 6-digit code is issued by a trigger on oms.shipment_event, so every
--   writer of those states issues one. The customer reads it on their own order (api.get_my_delivery_codes); the seller never can. The seller types it at
--   the door (api.seller_confirm_delivery). The comparison, the attempt count, the lock and the state change all happen here, in one transaction.
--
--   logistics.delivery_code   one row per shipment: kind, code (readable by no client role), attempts, locked_until, verified_at
--   logistics.delivery_proof  one row per shipment, INSERT ONLY: method otp, who confirmed, GPS point and accuracy as the device reported them, device time,
--                             server time, who received it (free text). Kept with the order as dispute evidence.
--   api.get_my_delivery_codes(order_id)                            customer: the open codes of their own order
--   api.seller_confirm_delivery(shipment, code, gps, handed_to, captured_at)   SELF out_for_delivery -> delivered; PICKUP ready_for_pickup -> picked_up_by_customer
--   api.seller_report_delivery_failed(shipment, reason)            SELF out_for_delivery -> delivery_failed (reason kept on the event)
--   api.seller_retry_delivery(shipment)                            SELF delivery_failed -> out_for_delivery (a NEW code is issued)
--   parties.seller_shipment_json (replaced)                        0062 body + next steps confirm_delivery / report_delivery_failed / retry_delivery and a
--                                                                  `delivery` block (code kind, attempts left, lock, proof summary). Never the code.
-- A wrong code does NOT raise: the attempt must be counted and an exception would roll the count back. It answers {ok:false, error:'code_invalid' |
-- 'code_locked', attempts_left, locked_until}. Everything that is a caller mistake or an illegal state still raises (P0001): not_authenticated, invalid_input,
-- not_found, invalid_state, mode_not_supported, code_not_issued.
-- Config (global, approved, in force; no row = the stated default, never an invented business value):
--   delivery.code_max_attempts   whole number 1..10, default 5 (the DBSCHEMA 15 pickup_code check)
--   delivery.code_lock_minutes   whole number 1..1440, default 30 (a lock that ends by itself: there is no staff unlock tool yet)
-- NOT here: the GPS-within-radius guard (config delivery.proof_radius_m). It needs the customer's drop-off point and checkout stores none (the address
-- snapshot has no coordinates), so the point is recorded as evidence and the distance is left null; COD cash collection and its ledger posting; photo proof;
-- the return window; delivery_failed -> returned_to_seller.
set lock_timeout = '5s';

grant usage on schema logistics to r_logistics;
alter schema logistics owner to r_logistics;

-- ---------------------------------------------------------------------------------------------------------------------
-- Failure edges the spec prints (DBSCHEMA 11.1 SELF path) and 0014 did not seed
-- ---------------------------------------------------------------------------------------------------------------------
insert into oms.transition (machine, from_state, to_state, delivery_mode, required_permission, requires_reason, guard) values
  ('shipment', 'out_for_delivery', 'delivery_failed', 'SELF', null, true,  null),
  ('shipment', 'delivery_failed',  'out_for_delivery', 'SELF', null, false, null)
on conflict do nothing;

-- ---------------------------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------------------------
create table logistics.delivery_code (
  shipment_id  uuid        primary key references oms.shipment(id),
  kind         text        not null check (kind in ('delivery_otp', 'pickup_code')),
  code         text        not null check (code ~ '^[0-9]{6}$'),
  issued_at    timestamptz not null default now(),
  attempts     smallint    not null default 0 check (attempts >= 0),
  locked_until timestamptz,
  verified_at  timestamptz
);
alter table logistics.delivery_code enable row level security;          -- no policy and no grant: only the definer functions below read it
alter table logistics.delivery_code owner to r_logistics;

create table logistics.delivery_proof (                                  -- insert-only
  id                    uuid        primary key default gen_random_uuid(),
  shipment_id           uuid        not null unique references oms.shipment(id),
  method                text        not null check (method in ('otp', 'photo', 'otp_photo')),
  otp_verified          boolean     not null,
  code_kind             text        not null check (code_kind in ('delivery_otp', 'pickup_code')),
  gps_point             extensions.geography(Point, 4326),
  gps_accuracy_m        int         check (gps_accuracy_m is null or gps_accuracy_m >= 0),
  distance_to_dropoff_m int,
  photo_media_id        uuid,
  handed_to             text        check (handed_to is null or char_length(handed_to) between 1 and 100),
  confirmed_by          uuid        not null,
  captured_at           timestamptz not null,                           -- the device's clock
  received_at           timestamptz not null default now(),             -- the server's
  check (otp_verified or photo_media_id is not null)
);
alter table logistics.delivery_proof enable row level security;
alter table logistics.delivery_proof owner to r_logistics;

create function logistics.forbid_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin raise exception 'logistics.delivery_proof is insert-only'; end $$;
create trigger delivery_proof_append_only before update or delete on logistics.delivery_proof
  for each row execute function logistics.forbid_mutation();

-- ---------------------------------------------------------------------------------------------------------------------
-- Config readers: null-safe, default when unset or malformed
-- ---------------------------------------------------------------------------------------------------------------------
create function logistics.config_int(p_key text, p_min int, p_max int, p_default int) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select (c.value #>> '{}')::int from platform.config_value c
     where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
       and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,5}$'
       and (c.value #>> '{}')::int between p_min and p_max
     order by lower(c.valid) desc, c.id desc limit 1), p_default)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Issue a code when the shipment reaches the customer-facing step
-- ---------------------------------------------------------------------------------------------------------------------
create function logistics.issue_delivery_code() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_mode text; v_kind text; v_code text;
begin
  select s.delivery_mode into v_mode from oms.shipment s where s.id = new.shipment_id;
  v_kind := case when new.to_status = 'out_for_delivery' and v_mode = 'SELF' then 'delivery_otp'
                 when new.to_status = 'ready_for_pickup' and v_mode = 'PICKUP' then 'pickup_code' end;
  if v_kind is null then return null; end if;
  select lpad(((get_byte(x.d, 0) * 65536 + get_byte(x.d, 1) * 256 + get_byte(x.d, 2)) % 1000000)::text, 6, '0') into v_code
    from (select decode(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6), 'hex') as d) x;
  insert into logistics.delivery_code (shipment_id, kind, code) values (new.shipment_id, v_kind, v_code)
  on conflict (shipment_id) do update
     set kind = excluded.kind, code = excluded.code, issued_at = now(), attempts = 0, locked_until = null
   where logistics.delivery_code.verified_at is null;
  return null;
end $$;
create trigger issue_delivery_code after insert on oms.shipment_event
  for each row execute function logistics.issue_delivery_code();

-- shipments already on the road when this ships get a code too (idempotent)
insert into logistics.delivery_code (shipment_id, kind, code)
select s.id, case s.delivery_mode when 'SELF' then 'delivery_otp' else 'pickup_code' end,
       lpad(((get_byte(d.b, 0) * 65536 + get_byte(d.b, 1) * 256 + get_byte(d.b, 2)) % 1000000)::text, 6, '0')
  from oms.shipment s
  cross join lateral (select decode(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6), 'hex') as b) d
 where (s.delivery_mode = 'SELF' and s.status = 'out_for_delivery') or (s.delivery_mode = 'PICKUP' and s.status = 'ready_for_pickup')
on conflict do nothing;

-- ---------------------------------------------------------------------------------------------------------------------
-- The seller's shipment shape: 0062 plus the delivery steps and a code-free `delivery` block
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function parties.seller_shipment_json(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s oms.shipment%rowtype; v_mto boolean; v_proof text; v_next text[] := '{}'; c logistics.delivery_code%rowtype; v_dp logistics.delivery_proof%rowtype;
        v_max int := logistics.config_int('delivery.code_max_attempts', 1, 10, 5); v_delivery jsonb := null;
begin
  select * into s from oms.shipment where id = p_shipment_id;
  if not found then return null; end if;
  v_mto := parties.is_made_to_order(s.id);
  select m.storage_path into v_proof from catalog.media m where m.id = s.pack_proof_media_id;
  select * into c from logistics.delivery_code where shipment_id = s.id;
  select * into v_dp from logistics.delivery_proof where shipment_id = s.id;
  if s.status = 'seller_accepted' and v_mto then v_next := array_append(v_next, 'start_production'); end if;
  if s.status = 'in_production' then v_next := array_append(v_next, 'mark_ready'); end if;
  if s.status in ('seller_accepted', 'ready', 'packed') then v_next := array_append(v_next, 'add_pack_proof'); end if;
  if (s.status = 'seller_accepted' and not v_mto) or s.status = 'ready' then v_next := array_append(v_next, 'mark_packed'); end if;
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
      'gps_accuracy_m', v_dp.gps_accuracy_m);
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

-- ---------------------------------------------------------------------------------------------------------------------
-- api.get_my_delivery_codes: the customer's own open codes
-- ---------------------------------------------------------------------------------------------------------------------
create function api.get_my_delivery_codes(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_order_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not exists (select 1 from oms."order" o where o.id = p_order_id and o.customer_id = v_uid) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return jsonb_build_object('codes', coalesce((
    select jsonb_agg(jsonb_build_object('shipment_id', s.id, 'kind', c.kind, 'code', c.code, 'seller_name', sl.display_name) order by s.created_at, s.id)
      from oms.shipment s
      join logistics.delivery_code c on c.shipment_id = s.id and c.verified_at is null
      left join parties.seller sl on sl.id = s.seller_id
     where s.order_id = p_order_id and s.status in ('out_for_delivery', 'ready_for_pickup')), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- api.seller_confirm_delivery
-- ---------------------------------------------------------------------------------------------------------------------
create function api.seller_confirm_delivery(p_shipment_id uuid, p_code text, p_gps jsonb default null, p_handed_to text default null,
                                            p_captured_at timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); s oms.shipment%rowtype; c logistics.delivery_code%rowtype; v_from text; v_to text;
  v_max int := logistics.config_int('delivery.code_max_attempts', 1, 10, 5);
  v_lock int := logistics.config_int('delivery.code_lock_minutes', 1, 1440, 30);
  v_lat numeric; v_lng numeric; v_acc int; v_point extensions.geography := null; v_who text := nullif(btrim(coalesce(p_handed_to, '')), '');
  v_at timestamptz := coalesce(p_captured_at, now());
begin
  s := parties.lock_seller_shipment(p_shipment_id);
  if s.delivery_mode not in ('SELF', 'PICKUP') then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  v_from := case s.delivery_mode when 'SELF' then 'out_for_delivery' else 'ready_for_pickup' end;
  v_to   := case s.delivery_mode when 'SELF' then 'delivered' else 'picked_up_by_customer' end;
  select * into c from logistics.delivery_code where shipment_id = s.id for update;

  -- a retry of a confirmation that already went through answers the same way and writes nothing
  if s.status = v_to and found and c.verified_at is not null then
    return jsonb_build_object('ok', true, 'shipment', parties.seller_shipment_json(s.id));
  end if;
  if s.status <> v_from then raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status; end if;
  if not found then raise exception 'code_not_issued' using errcode = 'P0001'; end if;
  if p_code is null or p_code !~ '^[0-9]{6}$' or (v_who is not null and char_length(v_who) > 100) or v_at > now() + interval '5 minutes' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_gps is not null then
    if jsonb_typeof(p_gps) <> 'object' or coalesce(jsonb_typeof(p_gps -> 'lat'), '') <> 'number' or coalesce(jsonb_typeof(p_gps -> 'lng'), '') <> 'number'
       or (p_gps ? 'accuracy_m' and jsonb_typeof(p_gps -> 'accuracy_m') <> 'number') then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    v_lat := (p_gps ->> 'lat')::numeric; v_lng := (p_gps ->> 'lng')::numeric;
    v_acc := case when p_gps ? 'accuracy_m' then least(round((p_gps ->> 'accuracy_m')::numeric), 100000)::int end;
    if v_lat not between -90 and 90 or v_lng not between -180 and 180 or coalesce(v_acc, 0) < 0 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_point := extensions.st_setsrid(extensions.st_makepoint(v_lng::float8, v_lat::float8), 4326)::extensions.geography;
  end if;

  if c.locked_until is not null and c.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'code_locked', 'attempts_left', 0, 'locked_until', c.locked_until);
  end if;
  if c.code <> p_code then
    if c.attempts + 1 >= v_max then
      update logistics.delivery_code set attempts = 0, locked_until = now() + make_interval(mins => v_lock) where shipment_id = s.id;
    else
      update logistics.delivery_code set attempts = attempts + 1 where shipment_id = s.id;
    end if;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'seller', 'logistics.delivery_code.wrong', 'oms.shipment', s.id::text, nullif(current_setting('app.request_id', true), ''),
            null, jsonb_build_object('attempt', c.attempts + 1, 'locked', c.attempts + 1 >= v_max));
    if c.attempts + 1 >= v_max then
      return jsonb_build_object('ok', false, 'error', 'code_locked', 'attempts_left', 0, 'locked_until', now() + make_interval(mins => v_lock));
    end if;
    return jsonb_build_object('ok', false, 'error', 'code_invalid', 'attempts_left', v_max - (c.attempts + 1), 'locked_until', null);
  end if;

  insert into logistics.delivery_proof (shipment_id, method, otp_verified, code_kind, gps_point, gps_accuracy_m, handed_to, confirmed_by, captured_at)
  values (s.id, 'otp', true, c.kind, v_point, v_acc, v_who, v_uid, v_at);
  update logistics.delivery_code set verified_at = now(), attempts = 0, locked_until = null where shipment_id = s.id;
  perform parties.seller_step(s, v_to, 'shipment.' || v_to);
  update oms.shipment set delivered_at = now() where id = s.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'logistics.delivery.confirmed', 'oms.shipment', s.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', s.status), jsonb_build_object('status', v_to, 'gps_recorded', v_point is not null));
  return jsonb_build_object('ok', true, 'shipment', parties.seller_shipment_json(s.id));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- api.seller_report_delivery_failed / api.seller_retry_delivery (SELF)
-- ---------------------------------------------------------------------------------------------------------------------
create function api.seller_report_delivery_failed(p_shipment_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  s := parties.lock_seller_shipment(p_shipment_id);
  if v_reason is null or char_length(v_reason) not between 3 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if s.delivery_mode <> 'SELF' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  if s.status = 'delivery_failed' then return parties.seller_shipment_json(s.id); end if;
  if s.status <> 'out_for_delivery' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status; end if;
  update oms.shipment set status = 'delivery_failed', version = version + 1 where id = s.id;
  insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
  values (s.id, s.status, 'delivery_failed', (select auth.uid()), 'seller', v_reason, 'rpc', jsonb_build_object('seller_id', s.seller_id));
  perform platform.emit_outbox_event('shipment', s.id::text, 'shipment.delivery_failed',
    jsonb_build_object('shipment_id', s.id, 'order_id', s.order_id, 'seller_id', s.seller_id, 'status', 'delivery_failed', 'delivery_mode', s.delivery_mode),
    (select auth.uid()));
  return parties.seller_shipment_json(s.id);
end $$;

create function api.seller_retry_delivery(p_shipment_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype;
begin
  s := parties.lock_seller_shipment(p_shipment_id);
  if s.delivery_mode <> 'SELF' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  if s.status = 'out_for_delivery' then return parties.seller_shipment_json(s.id); end if;
  if s.status <> 'delivery_failed' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status; end if;
  perform parties.seller_step(s, 'out_for_delivery', 'shipment.out_for_delivery');
  return parties.seller_shipment_json(s.id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function api.get_my_delivery_codes(uuid) from public, anon, service_role;
grant execute on function api.get_my_delivery_codes(uuid) to authenticated;
revoke all on function api.seller_confirm_delivery(uuid, text, jsonb, text, timestamptz) from public, anon, service_role;
grant execute on function api.seller_confirm_delivery(uuid, text, jsonb, text, timestamptz) to authenticated;
revoke all on function api.seller_report_delivery_failed(uuid, text) from public, anon, service_role;
grant execute on function api.seller_report_delivery_failed(uuid, text) to authenticated;
revoke all on function api.seller_retry_delivery(uuid) from public, anon, service_role;
grant execute on function api.seller_retry_delivery(uuid) to authenticated;
revoke all on function logistics.config_int(text, int, int, int) from public, anon, authenticated, service_role;
revoke all on function logistics.issue_delivery_code() from public, anon, authenticated, service_role;
revoke all on function logistics.forbid_mutation() from public, anon, authenticated, service_role;
