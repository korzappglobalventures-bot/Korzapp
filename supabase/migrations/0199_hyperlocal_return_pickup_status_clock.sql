-- 0199_hyperlocal_return_pickup_status_clock (DBSCHEMA C-199). HYPERLOCAL slice T12: fixes the known limit of 0198. The stuck alert aged a pickup from updated_at, which a repeated
-- same-stage partner event refreshes, so a stuck pickup could hide. A new column status_changed_at moves ONLY when the status changes, kept by a BEFORE UPDATE trigger, so none of the
-- 0194 worker functions is replaced and none can forget it. Existing rows start at updated_at (the best known time). The three readers of 0198 (api.admin_return_pickup_stuck,
-- admin_return_pickups, admin_return_pickup_detail) are replaced from their 0198 text with one change: they pass status_changed_at to logistics.return_pickup_stuck. The 0198 helper
-- keeps its signature (its parameter is still called p_updated). No client grant changes; no business value is added.

alter table logistics.return_pickup add column status_changed_at timestamptz not null default now();
update logistics.return_pickup set status_changed_at = updated_at;

create function logistics.return_pickup_status_clock() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from old.status then new.status_changed_at := now(); end if;
  return new;
end $$;
alter function logistics.return_pickup_status_clock() owner to postgres;
revoke all on function logistics.return_pickup_status_clock() from public, anon, authenticated, service_role;

create trigger return_pickup_status_clock before update on logistics.return_pickup
  for each row execute function logistics.return_pickup_status_clock();

create or replace function api.admin_return_pickup_stuck(p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_lim int := greatest(1, least(coalesce(p_limit, 50), 100)); v_n int; v_items jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('delivery.exceptions')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select count(*)::int into v_n
    from logistics.return_pickup p join returns.return_request rr on rr.id = p.return_id
   where logistics.return_pickup_stuck(p.status, p.created_at, p.status_changed_at, p.cancel_requested_at, rr.status,
           p.attempt = (select max(x.attempt) from logistics.return_pickup x where x.return_id = p.return_id)) is not null;
  select coalesce(jsonb_agg(to_jsonb(y) order by y.minutes desc, y.pickup_id), '[]'::jsonb) into v_items from (
    select * from (
      select p.id as pickup_id, p.return_id, returns.short_code(p.return_id) as short_code, o.order_no, sl.display_name as seller_name, p.attempt, p.status,
             s ->> 'reason' as reason, (s ->> 'minutes')::int as minutes
        from logistics.return_pickup p
        join returns.return_request rr on rr.id = p.return_id
        join oms."order" o on o.id = rr.order_id
        join parties.seller sl on sl.id = rr.seller_id
        cross join lateral logistics.return_pickup_stuck(p.status, p.created_at, p.status_changed_at, p.cancel_requested_at, rr.status,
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
        cross join lateral logistics.return_pickup_stuck(p.status, p.created_at, p.status_changed_at, p.cancel_requested_at, rr.status,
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
  select logistics.return_pickup_stuck(p.status, p.created_at, p.status_changed_at, p.cancel_requested_at, rr.status, true) into v_stuck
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
