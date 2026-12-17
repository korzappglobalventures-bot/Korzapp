-- 0194_hyperlocal_return_pickup (DBSCHEMA C-194). HYPERLOCAL slice T4 (docs/HYPERLOCAL-PLAN.md, PHASES §15 #108): a rider collects a return from the customer, on the mock provider.
-- ADDITIVE: no function of the returns module or of the forward booking flow is replaced. The return stays at pickup_scheduled; the rider only travels. Defaults (the client may change them):
--   * Only a return of a HYPERLOCAL shipment can ask for a rider pickup, only while it is at pickup_scheduled, and only when logistics.return_pickup_on() holds:
--     the whole rider chain (logistics.hyperlocal_on()) AND the approved config row hyperlocal.return_pickup_enabled = true (none seeded, so nothing changes).
--   * Who asks: the shop's owner side (parties.seller_ids_full) or staff with returns.manage. The customer never books a rider. The customer sees the status and the tracking link.
--   * Cost: the partner's charge is only RECORDED here (fare_paise, final_fare_paise); NO ledger entry is posted (who bears it is [TBD, client]). Nothing pays the partner.
--   * Handover proof: UNCHANGED. The rider's events never move the return. The return still ends with the existing code (api.seller_confirm_return_pickup) or the staff
--     override (api.admin_return_mark_picked_up). A rider that reports 'delivered' (parcel at the shop) is shown to the seller as a prompt to check the parcel and enter the code.
--   * At most 2 attempts per return, one live row per return; the partner's raw event payload shares logistics.provider_event_raw (and so the 0190 purge and the 0186 erasure).
-- Worker functions (r_worker): return_pickups_to_book, return_pickup_begin, return_pickup_result, return_pickup_expire_stale, return_pickups_to_cancel, return_pickup_cancel_done,
-- return_pickups_to_poll, return_pickup_owns, apply_return_pickup_event. Clients: api.request_return_pickup, api.cancel_return_pickup, api.get_return_pickup. Error codes (P0001):
-- not_authenticated, forbidden, invalid_input, not_found, invalid_state, return_pickup_off, mode_not_supported, attempts_used.
set lock_timeout = '5s';

alter table logistics.return_pickup
  add column status_rank          smallint    not null default 10,
  add column fare_paise           bigint      check (fare_paise is null or fare_paise >= 0),
  add column final_fare_paise     bigint      check (final_fare_paise is null or final_fare_paise >= 0),
  add column rider_label          text        check (rider_label is null or char_length(rider_label) <= 60),
  add column failure_code         text        check (failure_code is null or failure_code in ('unserviceable', 'no_rider', 'price_changed', 'provider_error', 'timeout', 'rejected')),
  add column requested_by         uuid,
  add column begun_at             timestamptz,
  add column cancel_requested_at  timestamptz,
  add column cancel_reason        text        check (cancel_reason is null or char_length(cancel_reason) <= 300),
  add column last_polled_at       timestamptz,
  add column updated_at           timestamptz not null default now();
create unique index return_pickup_one_live_idx on logistics.return_pickup (return_id) where status in ('requested', 'booked', 'assigned', 'picked_up');
create unique index return_pickup_external_idx on logistics.return_pickup (provider_account_id, external_id) where external_id is not null;
create index return_pickup_open_idx on logistics.return_pickup (last_polled_at nulls first) where status in ('booked', 'assigned', 'picked_up');

create function logistics.return_pickup_on() returns boolean
language sql stable security definer set search_path = '' as $$
  select logistics.hyperlocal_on() and logistics.config_bool('hyperlocal.return_pickup_enabled')
$$;

-- ===== clients =====
create function api.request_return_pickup(p_return_id uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid   uuid := (select auth.uid());
  r       returns.return_request%rowtype;
  v_mode  text;
  v_n     int;
  v_id    uuid;
  v_staff boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_return_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_staff := (select api.has_permission('returns.manage'));
  if v_staff then
    select * into r from returns.return_request x where x.id = p_return_id for update;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  else
    r := returns.seller_row(p_return_id);            -- not_found for anybody else; the seller's own row, locked
  end if;
  select s.delivery_mode into v_mode from oms.shipment s where s.id = r.shipment_id;
  if v_mode is distinct from 'HYPERLOCAL' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  if r.status <> 'pickup_scheduled' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'return is ' || r.status; end if;
  if not logistics.return_pickup_on() then raise exception 'return_pickup_off' using errcode = 'P0001'; end if;
  select id into v_id from logistics.return_pickup p where p.return_id = r.id and p.status in ('requested', 'booked', 'assigned', 'picked_up');
  if found then return jsonb_build_object('ok', true, 'duplicate', true, 'pickup_id', v_id); end if;
  select count(*)::int into v_n from logistics.return_pickup p where p.return_id = r.id;
  if v_n >= 2 then raise exception 'attempts_used' using errcode = 'P0001'; end if;
  insert into logistics.return_pickup (return_id, shipment_id, status, attempt, idempotency_key, requested_by)
  values (r.id, r.shipment_id, 'requested', v_n + 1, 'retpick:' || r.id::text || ':' || (v_n + 1)::text, v_uid) returning id into v_id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, case when v_staff then 'staff' else 'seller' end, 'logistics.return_pickup.requested', 'returns.return_request', r.id::text,
          nullif(current_setting('app.request_id', true), ''), null, jsonb_build_object('attempt', v_n + 1));
  return jsonb_build_object('ok', true, 'duplicate', false, 'pickup_id', v_id);
end $$;

create function api.cancel_return_pickup(p_return_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid uuid := (select auth.uid());
  r returns.return_request%rowtype; p logistics.return_pickup%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_staff boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if v_reason is null or char_length(v_reason) not between 3 and 300 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_staff := (select api.has_permission('returns.manage'));
  if v_staff then
    select * into r from returns.return_request x where x.id = p_return_id;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  else
    r := returns.seller_row(p_return_id);
  end if;
  select * into p from logistics.return_pickup x where x.return_id = r.id and x.status in ('requested', 'booked', 'assigned') for update;
  if not found then raise exception 'invalid_state' using errcode = 'P0001', detail = 'no rider pickup that can be cancelled'; end if;
  if p.cancel_requested_at is not null then return jsonb_build_object('ok', true, 'duplicate', true); end if;
  update logistics.return_pickup set cancel_requested_at = now(), cancel_reason = v_reason, updated_at = now() where id = p.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, case when v_staff then 'staff' else 'seller' end, 'logistics.return_pickup.cancel_requested', 'returns.return_request', r.id::text, v_reason,
          nullif(current_setting('app.request_id', true), ''), jsonb_build_object('status', p.status), null);
  return jsonb_build_object('ok', true, 'duplicate', false);
end $$;

-- What a customer, a seller or staff may see about the rider pickup of one return: status, rider first name, tracking link. Never a fare or a partner id.
create function api.get_return_pickup(p_return_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  r returns.return_request%rowtype; p logistics.return_pickup%rowtype; v_n int; v_who text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_return_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from returns.return_request x where x.id = p_return_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  v_who := case when r.customer_id = v_uid then 'customer'
                when r.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[])) then 'seller'
                when (select api.has_permission('returns.view')) or (select api.has_permission('returns.manage')) then 'staff' end;
  if v_who is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  select count(*)::int into v_n from logistics.return_pickup x where x.return_id = r.id;
  select * into p from logistics.return_pickup x where x.return_id = r.id order by x.attempt desc limit 1;
  return jsonb_build_object(
    'return_id', r.id, 'attempts', v_n,
    'can_request', v_who <> 'customer' and r.status = 'pickup_scheduled' and v_n < 2
                   and not exists (select 1 from logistics.return_pickup x where x.return_id = r.id and x.status in ('requested', 'booked', 'assigned', 'picked_up'))
                   and (select s.delivery_mode from oms.shipment s where s.id = r.shipment_id) = 'HYPERLOCAL' and logistics.return_pickup_on(),
    'pickup', case when p.id is not null then jsonb_build_object(
        'status', p.status, 'tracking_url', p.tracking_url, 'rider_label', p.rider_label,
        'failure_code', case when v_who = 'customer' then null else p.failure_code end,
        'can_cancel', v_who <> 'customer' and p.status in ('requested', 'booked', 'assigned') and p.cancel_requested_at is null,
        'cancel_requested', p.cancel_requested_at is not null) end);
end $$;

-- ===== the worker's lifecycle =====
create function logistics.return_pickups_to_book(p_limit int default 20) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('pickup_id', x.id)), '[]'::jsonb)
    from (select p.id from logistics.return_pickup p
           where p.status = 'requested' and p.begun_at is null and p.cancel_requested_at is null and logistics.return_pickup_on()
           order by p.created_at limit greatest(1, least(coalesce(p_limit, 20), 100))) x
$$;

-- the minimum the partner needs. Pickup is the CUSTOMER's address (from the order's ship_to snapshot), the drop is the shop's pickup point. No email, no order value, no code.
create function logistics.return_pickup_begin(p_pickup_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p  logistics.return_pickup%rowtype; s oms.shipment%rowtype; o oms."order"%rowtype; r returns.return_request%rowtype;
  v_acc logistics.provider_account%rowtype; v_wh parties.seller_warehouse%rowtype; v_cnt int;
begin
  select * into p from logistics.return_pickup where id = p_pickup_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p.status <> 'requested' or p.begun_at is not null then return jsonb_build_object('result', 'already', 'status', p.status); end if;
  select * into r from returns.return_request where id = p.return_id;
  if r.status <> 'pickup_scheduled' or p.cancel_requested_at is not null then
    update logistics.return_pickup set status = 'cancelled', status_rank = logistics.status_rank('cancelled'), cancel_reason = coalesce(cancel_reason, 'return no longer waiting for pickup'), updated_at = now() where id = p.id;
    return jsonb_build_object('result', 'cancelled');
  end if;
  if not logistics.return_pickup_on() then return jsonb_build_object('result', 'off'); end if;
  select * into v_acc from logistics.provider_account a
   where a.status in ('active', 'sandbox')
     and not exists (select 1 from logistics.return_pickup x where x.return_id = p.return_id and x.provider_account_id = a.id)
   order by a.priority limit 1;
  select * into s from oms.shipment where id = p.shipment_id;
  select * into o from oms."order" where id = s.order_id;
  select * into v_wh from parties.seller_warehouse w where w.seller_id = s.seller_id and w.active and w.is_pickup order by w.version desc, w.label limit 1;
  if v_acc.id is null or v_wh.id is null then
    update logistics.return_pickup set status = 'failed', status_rank = logistics.status_rank('failed'), failure_code = 'unserviceable', updated_at = now() where id = p.id;
    return jsonb_build_object('result', 'unavailable', 'reason', case when v_acc.id is null then 'no_provider' else 'no_pickup_address' end);
  end if;
  update logistics.return_pickup set provider_account_id = v_acc.id, begun_at = now(), updated_at = now() where id = p.id;
  select coalesce(sum(ri.qty), 0)::int into v_cnt from returns.return_line ri where ri.return_id = p.return_id;
  return jsonb_build_object(
    'result', 'begun', 'pickup_id', p.id, 'idempotency_key', p.idempotency_key, 'attempt', p.attempt,
    'provider_account_id', v_acc.id, 'provider', v_acc.provider, 'reference', o.order_no,
    'pickup', jsonb_build_object('shop', o.ship_to ->> 'name', 'label', 'Customer', 'phone', o.ship_to ->> 'phone_e164',
                                 'address', jsonb_build_object('line1', o.ship_to ->> 'line1', 'line2', o.ship_to ->> 'line2', 'city', o.ship_to ->> 'city'),
                                 'pincode', o.ship_to ->> 'pincode'),
    'drop', jsonb_build_object('name', (select sl.display_name from parties.seller sl where sl.id = s.seller_id), 'phone', '', 'line1', v_wh.address ->> 'line1',
                               'line2', v_wh.address ->> 'line2', 'city', v_wh.address ->> 'city', 'pincode', v_wh.pincode),
    'items', v_cnt, 'weight_band', 'w0', 'vehicle', 'two_wheeler');
end $$;

create function logistics.return_pickup_result(p_pickup_id uuid, p_outcome text, p_external_id text default null, p_fare_paise bigint default null,
                                               p_tracking_url text default null, p_rider_label text default null, p_failure_code text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p logistics.return_pickup%rowtype; v_next int; v_new uuid;
begin
  if p_outcome not in ('booked', 'failed') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into p from logistics.return_pickup where id = p_pickup_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p.status <> 'requested' then return jsonb_build_object('result', 'already', 'status', p.status); end if;
  if p_outcome = 'booked' then
    if p_external_id is null or char_length(p_external_id) not between 1 and 200 or (p_tracking_url is not null and p_tracking_url !~ '^https://') then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    update logistics.return_pickup set status = 'booked', status_rank = logistics.status_rank('booked'), external_id = p_external_id, fare_paise = p_fare_paise,
           tracking_url = p_tracking_url, rider_label = left(p_rider_label, 60), updated_at = now() where id = p.id;
    if p.cancel_requested_at is not null then return jsonb_build_object('result', 'cancel_requested', 'cancel_external_id', p_external_id); end if;
    return jsonb_build_object('result', 'booked');
  end if;
  update logistics.return_pickup set status = 'failed', status_rank = logistics.status_rank('failed'),
         failure_code = coalesce(nullif(p_failure_code, ''), 'provider_error'), external_id = coalesce(external_id, p_external_id), updated_at = now() where id = p.id;
  -- one more attempt on another provider, when the cap and the providers allow it
  select count(*)::int into v_next from logistics.return_pickup x where x.return_id = p.return_id;
  if v_next < 2 and p.cancel_requested_at is null
     and exists (select 1 from logistics.provider_account a where a.status in ('active', 'sandbox')
                  and not exists (select 1 from logistics.return_pickup x where x.return_id = p.return_id and x.provider_account_id = a.id)) then
    insert into logistics.return_pickup (return_id, shipment_id, status, attempt, idempotency_key, requested_by)
    values (p.return_id, p.shipment_id, 'requested', v_next + 1, 'retpick:' || p.return_id::text || ':' || (v_next + 1)::text, p.requested_by)
    returning id into v_new;
    return jsonb_build_object('result', 'fallback', 'next_pickup_id', v_new);
  end if;
  return jsonb_build_object('result', 'failed');
end $$;

-- A row left in 'requested' after begin (the worker died between begin and result) must not be called twice: the partner may hold a booking we cannot see. It fails as 'timeout'.
create function logistics.return_pickup_expire_stale(p_after_seconds int default 180) returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  update logistics.return_pickup set status = 'failed', status_rank = logistics.status_rank('failed'), failure_code = 'timeout', updated_at = now()
   where status = 'requested' and begun_at is not null and begun_at < now() - make_interval(secs => greatest(coalesce(p_after_seconds, 180), 30));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- cancel: asked for, or the return itself ended (cancelled or rejected). A parcel the rider already carries is never cancelled by this.
create function logistics.return_pickups_to_cancel(p_limit int default 20) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('pickup_id', x.id, 'external_id', x.external_id, 'provider', x.provider)), '[]'::jsonb)
    from (select p.id, p.external_id, a.provider
            from logistics.return_pickup p
            left join logistics.provider_account a on a.id = p.provider_account_id
            join returns.return_request r on r.id = p.return_id
           where p.status in ('booked', 'assigned') and p.external_id is not null
             and (p.cancel_requested_at is not null or r.status in ('return_cancelled', 'pickup_rejected'))
           order by p.updated_at limit greatest(1, least(coalesce(p_limit, 20), 100))) x
$$;

create function logistics.return_pickup_cancel_done(p_pickup_id uuid, p_ok boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p logistics.return_pickup%rowtype;
begin
  select * into p from logistics.return_pickup where id = p_pickup_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p.status not in ('booked', 'assigned') then return jsonb_build_object('result', 'already', 'status', p.status); end if;
  if not coalesce(p_ok, false) then return jsonb_build_object('result', 'retry'); end if;
  update logistics.return_pickup set status = 'cancelled', status_rank = logistics.status_rank('cancelled'), updated_at = now() where id = p.id;
  return jsonb_build_object('result', 'cancelled');
end $$;

create function logistics.return_pickups_to_poll(p_limit int default 20, p_provider text default null, p_min_age_seconds int default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_age int := coalesce(p_min_age_seconds, logistics.config_int('hyperlocal.poll_interval_seconds', 10, 3600, 60));
begin
  with c as (
    update logistics.return_pickup b set last_polled_at = now()
     where b.id in (select x.id from logistics.return_pickup x join logistics.provider_account xa on xa.id = x.provider_account_id
                     where x.status in ('booked', 'assigned', 'picked_up') and x.external_id is not null
                       and (p_provider is null or xa.provider = p_provider)
                       and (x.last_polled_at is null or x.last_polled_at < now() - make_interval(secs => greatest(v_age, 1)))
                     order by x.last_polled_at nulls first limit greatest(1, least(coalesce(p_limit, 20), 100)) for update of x skip locked)
     returning b.id, b.external_id, b.status, b.provider_account_id, b.created_at, b.shipment_id)
  select coalesce(jsonb_agg(jsonb_build_object('booking_id', c.id, 'external_id', c.external_id, 'status', c.status, 'provider', a.provider,
                                               'booked_at', c.created_at, 'drop_pincode',
                                               (select w.pincode from oms.shipment s join parties.seller_warehouse w on w.seller_id = s.seller_id and w.active and w.is_pickup
                                                 where s.id = c.shipment_id order by w.version desc, w.label limit 1))), '[]'::jsonb)
    into v from c join logistics.provider_account a on a.id = c.provider_account_id;
  return v;
end $$;

-- the consumer asks first: does this partner id belong to a return pickup?
create function logistics.return_pickup_owns(p_provider text, p_external_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from logistics.return_pickup p join logistics.provider_account a on a.id = p.provider_account_id
                  where a.provider = p_provider and p.external_id = p_external_id)
$$;

-- same dedupe, raw store and rank rule as apply_provider_event; moves no shipment and no return.
create function logistics.apply_return_pickup_event(p_provider text, p_event_key text, p_external_id text, p_status text, p_occurred_at timestamptz,
                                                    p_extra jsonb default '{}'::jsonb, p_raw jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p logistics.return_pickup%rowtype; v_rank smallint; v_ins int; v_to text;
begin
  if p_provider is null or p_event_key is null or p_external_id is null or p_status is null or p_occurred_at is null
     or jsonb_typeof(coalesce(p_extra, '{}'::jsonb)) <> 'object' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_status <> 'delayed' and logistics.status_rank(p_status) is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select x.* into p from logistics.return_pickup x join logistics.provider_account a on a.id = x.provider_account_id
   where a.provider = p_provider and x.external_id = p_external_id for update of x;
  if not found then return jsonb_build_object('result', 'unknown_booking'); end if;
  insert into logistics.provider_event_dedupe (provider, event_key) values (p_provider, p_event_key) on conflict do nothing;
  get diagnostics v_ins = row_count;
  if v_ins = 0 then return jsonb_build_object('result', 'duplicate'); end if;
  insert into logistics.provider_event_raw (provider, event_key, booking_external_id, payload, processed_at)
  values (p_provider, p_event_key, p_external_id, coalesce(p_raw, '{}'::jsonb), now());
  if p_status = 'delayed' then return jsonb_build_object('result', 'noted'); end if;
  v_to := case p_status when 'out_for_delivery' then 'picked_up' else p_status end;       -- the table has no out_for_delivery: the rider is carrying it
  v_rank := logistics.status_rank(v_to);
  if v_rank < p.status_rank then return jsonb_build_object('result', 'stale'); end if;
  if v_rank = p.status_rank then
    update logistics.return_pickup set tracking_url = coalesce(p_extra ->> 'tracking_url', tracking_url), rider_label = coalesce(left(p_extra ->> 'rider_label', 60), rider_label), updated_at = now() where id = p.id;
    return jsonb_build_object('result', 'same');
  end if;
  update logistics.return_pickup set status = v_to, status_rank = v_rank, updated_at = now(),
         tracking_url = coalesce(p_extra ->> 'tracking_url', tracking_url), rider_label = coalesce(left(p_extra ->> 'rider_label', 60), rider_label),
         final_fare_paise = coalesce((p_extra ->> 'final_fare_paise')::bigint, final_fare_paise),
         failure_code = case when v_to = 'failed' then coalesce(nullif(p_extra ->> 'failure_code', ''), 'rejected') else failure_code end
   where id = p.id;
  perform platform.emit_outbox_event('return', p.return_id::text, 'return.rider_pickup.' || v_to,
          jsonb_build_object('return_id', p.return_id, 'pickup_id', p.id, 'status', v_to), null);
  return jsonb_build_object('result', 'applied', 'pickup_status', v_to);
end $$;

-- ===== erasure: the rider's first name goes with the link (0186 text, the partner id list also covers return pickups, one assignment added) =====
create or replace function logistics.strip_personal_data(p_user uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_n int := 0; v_c int; v_ext text[];
begin
  select coalesce(array_agg(x.ext) filter (where x.ext is not null), '{}') into v_ext from (
    select b.external_id as ext from logistics.provider_booking b join oms.shipment s on s.id = b.shipment_id join oms."order" o on o.id = s.order_id where o.customer_id = p_user
    union all
    select p.external_id from logistics.return_pickup p join oms.shipment s on s.id = p.shipment_id join oms."order" o on o.id = s.order_id where o.customer_id = p_user) x;
  update logistics.provider_booking b set rider_label = null, tracking_url = null
   where (b.rider_label is not null or b.tracking_url is not null)
     and b.shipment_id in (select s.id from oms.shipment s join oms."order" o on o.id = s.order_id where o.customer_id = p_user);
  get diagnostics v_c = row_count; v_n := v_n + v_c;
  update logistics.tracking_event e set note = null
   where e.note is not null
     and e.shipment_id in (select s.id from oms.shipment s join oms."order" o on o.id = s.order_id where o.customer_id = p_user);
  get diagnostics v_c = row_count; v_n := v_n + v_c;
  update logistics.provider_event_raw r set payload = '{"erased":true}'::jsonb
   where r.booking_external_id = any (v_ext) and r.payload <> '{"erased":true}'::jsonb;
  get diagnostics v_c = row_count; v_n := v_n + v_c;
  update logistics.return_pickup p set tracking_url = null, rider_label = null
   where (p.tracking_url is not null or p.rider_label is not null)
     and p.shipment_id in (select s.id from oms.shipment s join oms."order" o on o.id = s.order_id where o.customer_id = p_user);
  get diagnostics v_c = row_count; v_n := v_n + v_c;
  return v_n;
end $$;

-- ===== ownership and grants =====
alter function logistics.return_pickup_on() owner to postgres;
alter function api.request_return_pickup(uuid) owner to postgres;
alter function api.cancel_return_pickup(uuid, text) owner to postgres;
alter function api.get_return_pickup(uuid) owner to postgres;
alter function logistics.return_pickups_to_book(int) owner to postgres;
alter function logistics.return_pickup_begin(uuid) owner to postgres;
alter function logistics.return_pickup_result(uuid, text, text, bigint, text, text, text) owner to postgres;
alter function logistics.return_pickup_expire_stale(int) owner to postgres;
alter function logistics.return_pickups_to_cancel(int) owner to postgres;
alter function logistics.return_pickup_cancel_done(uuid, boolean) owner to postgres;
alter function logistics.return_pickups_to_poll(int, text, int) owner to postgres;
alter function logistics.return_pickup_owns(text, text) owner to postgres;
alter function logistics.apply_return_pickup_event(text, text, text, text, timestamptz, jsonb, jsonb) owner to postgres;
revoke all on function logistics.return_pickup_on(), logistics.return_pickups_to_book(int), logistics.return_pickup_begin(uuid),
  logistics.return_pickup_result(uuid, text, text, bigint, text, text, text), logistics.return_pickup_expire_stale(int), logistics.return_pickups_to_cancel(int),
  logistics.return_pickup_cancel_done(uuid, boolean), logistics.return_pickups_to_poll(int, text, int), logistics.return_pickup_owns(text, text),
  logistics.apply_return_pickup_event(text, text, text, text, timestamptz, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function logistics.return_pickups_to_book(int), logistics.return_pickup_begin(uuid), logistics.return_pickup_result(uuid, text, text, bigint, text, text, text),
  logistics.return_pickup_expire_stale(int), logistics.return_pickups_to_cancel(int), logistics.return_pickup_cancel_done(uuid, boolean),
  logistics.return_pickups_to_poll(int, text, int), logistics.return_pickup_owns(text, text),
  logistics.apply_return_pickup_event(text, text, text, text, timestamptz, jsonb, jsonb) to r_worker, postgres;
revoke all on function api.request_return_pickup(uuid), api.cancel_return_pickup(uuid, text), api.get_return_pickup(uuid) from public, anon, service_role;
grant execute on function api.request_return_pickup(uuid), api.cancel_return_pickup(uuid, text), api.get_return_pickup(uuid) to authenticated;
