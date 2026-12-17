-- 0198_hyperlocal_return_pickup_stuck (DBSCHEMA C-198). HYPERLOCAL slice T11 (docs/HYPERLOCAL-PLAN.md): the staff alert for a rider pickup of a return that is stuck.
-- A DERIVED read: no table, no job, no outbox event (nothing consumes one yet). One rule, logistics.return_pickup_stuck(...), is used by three readers so they always agree:
--   * api.admin_return_pickup_stuck(limit)  : the list and the count, for the Rider delivery desk (permission delivery.exceptions, AAL2), oldest first.
--   * api.admin_return_pickups (0195 text)  : every row gains stuck_reason and stuck_minutes.
--   * api.admin_return_pickup_detail (0195 text): the return page gains a top-level `stuck` (reason, minutes) for the latest attempt.
-- Only the LATEST attempt of a return whose request is still at pickup_scheduled can be stuck (a return that moved on, or an older attempt, is history, not an alert). Reasons:
--   not_booked      status requested for longer than the limit        (the worker books within a minute: the worker or the partner is down)
--   no_rider        status booked, no rider assigned for longer
--   not_picked_up   status assigned, the rider has not collected the parcel for longer
--   not_delivered   status picked_up, the parcel has not reached the shop for longer
--   awaiting_code   status delivered (parcel at the shop) but the seller has not entered the pickup code, so the return still waits (the code stays the only proof)
--   cancel_pending  a cancel was asked for but the booking is still live for longer
--   rider_failed    the attempt failed or was cancelled and nothing replaced it: the return waits for a decision (no limit, shown at once)
-- LIMITS are developer-chosen technical defaults, NOT business rules; each can be replaced by an approved global config row (none seeded), integer 1 to 10080 minutes:
--   hyperlocal.return_pickup_stuck.<not_booked|no_rider|not_picked_up|not_delivered|awaiting_code|cancel_pending>_minutes   defaults 10, 30, 90, 180, 240, 10.
-- Known limit: the age of booked, assigned, picked_up and delivered is measured from return_pickup.updated_at, which a repeated same-stage partner event also refreshes, so a partner that
-- keeps repeating one stage can hide a stuck pickup longer than the limit. A status_changed_at column would fix it (it needs the 0194 worker functions replaced); not done here.
-- Error codes (P0001): not_authenticated, forbidden.
set lock_timeout = '5s';

create function logistics.return_pickup_stuck_minutes(p_reason text) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select (c.value #>> '{}')::int
                     from platform.config_value c
                    where c.key = 'hyperlocal.return_pickup_stuck.' || p_reason || '_minutes' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
                      and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,5}$' and (c.value #>> '{}')::int between 1 and 10080
                    order by lower(c.valid) desc, c.id desc limit 1),
                  case p_reason when 'not_booked' then 10 when 'no_rider' then 30 when 'not_picked_up' then 90 when 'not_delivered' then 180
                                when 'awaiting_code' then 240 when 'cancel_pending' then 10 end)
$$;

-- null when not stuck, else {reason, minutes} (minutes since the stage began)
create function logistics.return_pickup_stuck(p_status text, p_created timestamptz, p_updated timestamptz, p_cancel_at timestamptz, p_return_status text, p_is_latest boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_reason text; v_since timestamptz; v_min int;
begin
  if not coalesce(p_is_latest, false) or p_return_status is distinct from 'pickup_scheduled' then return null; end if;
  if p_cancel_at is not null and p_status in ('requested', 'booked', 'assigned') then
    v_reason := 'cancel_pending'; v_since := p_cancel_at;
  elsif p_status = 'requested' then v_reason := 'not_booked'; v_since := p_created;
  elsif p_status = 'booked' then v_reason := 'no_rider'; v_since := p_updated;
  elsif p_status = 'assigned' then v_reason := 'not_picked_up'; v_since := p_updated;
  elsif p_status = 'picked_up' then v_reason := 'not_delivered'; v_since := p_updated;
  elsif p_status = 'delivered' then v_reason := 'awaiting_code'; v_since := p_updated;
  elsif p_status in ('failed', 'cancelled') then
    return jsonb_build_object('reason', 'rider_failed', 'minutes', greatest(0, floor(extract(epoch from now() - p_updated) / 60)::int));
  else return null;
  end if;
  v_min := floor(extract(epoch from now() - v_since) / 60)::int;
  if v_min < logistics.return_pickup_stuck_minutes(v_reason) then return null; end if;
  return jsonb_build_object('reason', v_reason, 'minutes', greatest(0, v_min));
end $$;

create function api.admin_return_pickup_stuck(p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_lim int := greatest(1, least(coalesce(p_limit, 50), 100)); v_n int; v_items jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('delivery.exceptions')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select count(*)::int into v_n
    from logistics.return_pickup p join returns.return_request rr on rr.id = p.return_id
   where logistics.return_pickup_stuck(p.status, p.created_at, p.updated_at, p.cancel_requested_at, rr.status,
           p.attempt = (select max(x.attempt) from logistics.return_pickup x where x.return_id = p.return_id)) is not null;
  select coalesce(jsonb_agg(to_jsonb(y) order by y.minutes desc, y.pickup_id), '[]'::jsonb) into v_items from (
    select * from (
      select p.id as pickup_id, p.return_id, returns.short_code(p.return_id) as short_code, o.order_no, sl.display_name as seller_name, p.attempt, p.status,
             s ->> 'reason' as reason, (s ->> 'minutes')::int as minutes
        from logistics.return_pickup p
        join returns.return_request rr on rr.id = p.return_id
        join oms."order" o on o.id = rr.order_id
        join parties.seller sl on sl.id = rr.seller_id
        cross join lateral logistics.return_pickup_stuck(p.status, p.created_at, p.updated_at, p.cancel_requested_at, rr.status,
           p.attempt = (select max(x.attempt) from logistics.return_pickup x where x.return_id = p.return_id)) s
       where s is not null) z
     order by z.minutes desc, z.pickup_id limit v_lim) y;
  return jsonb_build_object('count', v_n, 'items', v_items);
end $$;

-- 0195 text, two fields added
create or replace function api.admin_return_pickups(p_status text default null, p_limit int default 50, p_before timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_lim int := greatest(1, least(coalesce(p_limit, 50), 100));
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('delivery.exceptions')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_status is not null and p_status not in ('requested', 'booked', 'assigned', 'picked_up', 'delivered', 'cancelled', 'failed') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.pickup_id) from (
      select p.id as pickup_id, p.return_id, returns.short_code(p.return_id) as short_code, o.order_no, sl.display_name as seller_name,
             a.provider, p.attempt, p.status, p.failure_code, p.rider_label, p.fare_paise, p.final_fare_paise,
             (p.cancel_requested_at is not null) as cancel_requested, rr.status as return_status, p.created_at,
             s ->> 'reason' as stuck_reason, (s ->> 'minutes')::int as stuck_minutes
        from logistics.return_pickup p
        join returns.return_request rr on rr.id = p.return_id
        join oms."order" o on o.id = rr.order_id
        join parties.seller sl on sl.id = rr.seller_id
        left join logistics.provider_account a on a.id = p.provider_account_id
        cross join lateral logistics.return_pickup_stuck(p.status, p.created_at, p.updated_at, p.cancel_requested_at, rr.status,
           p.attempt = (select max(x.attempt) from logistics.return_pickup x where x.return_id = p.return_id)) s
       where (p_status is null or p.status = p_status) and (p_before is null or p.created_at < p_before)
       order by p.created_at desc, p.id
       limit v_lim) x), '[]'::jsonb);
end $$;

-- 0195 text, one key added (`stuck`)
create or replace function api.admin_return_pickup_detail(p_return_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_manage boolean;
  v_money  boolean;
  v_sum    jsonb;
  v_stuck  jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_manage := (select api.has_permission('returns.manage'));
  if not (v_manage or (select api.has_permission('returns.view'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_return_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not exists (select 1 from returns.return_request x where x.id = p_return_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  v_money := (select api.has_permission('delivery.exceptions'));
  v_sum := api.get_return_pickup(p_return_id);
  v_sum := v_sum || jsonb_build_object('can_request', coalesce((v_sum ->> 'can_request')::boolean, false) and v_manage);
  if jsonb_typeof(v_sum -> 'pickup') = 'object' then
    v_sum := jsonb_set(v_sum, '{pickup,can_cancel}', to_jsonb(coalesce((v_sum #>> '{pickup,can_cancel}')::boolean, false) and v_manage));
  end if;
  select logistics.return_pickup_stuck(p.status, p.created_at, p.updated_at, p.cancel_requested_at, rr.status, true) into v_stuck
    from logistics.return_pickup p join returns.return_request rr on rr.id = p.return_id
   where p.return_id = p_return_id order by p.attempt desc limit 1;
  return jsonb_build_object(
    'return_id', p_return_id,
    'summary', v_sum,
    'attempts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'attempt', p.attempt, 'status', p.status, 'provider', a.provider, 'failure_code', p.failure_code, 'rider_label', p.rider_label,
               'fare_paise', case when v_money then p.fare_paise end, 'final_fare_paise', case when v_money then p.final_fare_paise end,
               'cancel_requested', p.cancel_requested_at is not null, 'cancel_reason', p.cancel_reason,
               'created_at', p.created_at, 'updated_at', p.updated_at) order by p.attempt)
        from logistics.return_pickup p left join logistics.provider_account a on a.id = p.provider_account_id
       where p.return_id = p_return_id), '[]'::jsonb),
    'money_visible', v_money,
    'stuck', v_stuck);
end $$;

alter function logistics.return_pickup_stuck_minutes(text) owner to postgres;
alter function logistics.return_pickup_stuck(text, timestamptz, timestamptz, timestamptz, text, boolean) owner to postgres;
alter function api.admin_return_pickup_stuck(int) owner to postgres;
revoke all on function logistics.return_pickup_stuck_minutes(text), logistics.return_pickup_stuck(text, timestamptz, timestamptz, timestamptz, text, boolean) from public, anon, authenticated, service_role;
revoke all on function api.admin_return_pickup_stuck(int) from public, anon, service_role;
grant execute on function api.admin_return_pickup_stuck(int) to authenticated;
