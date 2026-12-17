-- 0195_hyperlocal_return_pickup_staff (DBSCHEMA C-195). HYPERLOCAL slice T9 (docs/HYPERLOCAL-PLAN.md): the staff view of rider pickups of returns. READ ONLY and ADDITIVE:
-- two new functions, nothing replaced, no table or column changed, nothing written. Staff can already ask for or cancel a rider through 0194 (api.request_return_pickup,
-- api.cancel_return_pickup, permission returns.manage); this gives them something to look at.
--   * api.admin_return_pickups(status, limit, before): the list for the Rider delivery desk. Permission delivery.exceptions (the desk's own key), AAL2 through has_permission.
--     Newest first, keyset on created_at. A row carries the return's short code, the order number, the shop, the provider, the attempt, the status, the failure code, the rider
--     FIRST NAME, both fares and the cancel flag. Never the customer's name, phone, address or pincode, never a partner id or a tracking link.
--   * api.admin_return_pickup_detail(return_id): every attempt of one return. Permission returns.view or returns.manage; the fares are shown only to a holder of
--     delivery.exceptions (the same rule as the booking list: the partner's charge is staff money data, not return data). It embeds api.get_return_pickup so the "can request" and
--     "can cancel" rules live in one place, then ANDs them with returns.manage (a view-only person sees the state but gets no button).
-- Error codes (P0001): not_authenticated, forbidden, invalid_input, not_found.
set lock_timeout = '5s';

create function api.admin_return_pickups(p_status text default null, p_limit int default 50, p_before timestamptz default null) returns jsonb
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
             (p.cancel_requested_at is not null) as cancel_requested, rr.status as return_status, p.created_at
        from logistics.return_pickup p
        join returns.return_request rr on rr.id = p.return_id
        join oms."order" o on o.id = rr.order_id
        join parties.seller sl on sl.id = rr.seller_id
        left join logistics.provider_account a on a.id = p.provider_account_id
       where (p_status is null or p.status = p_status) and (p_before is null or p.created_at < p_before)
       order by p.created_at desc, p.id
       limit v_lim) x), '[]'::jsonb);
end $$;

create function api.admin_return_pickup_detail(p_return_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_manage boolean;
  v_money  boolean;
  v_sum    jsonb;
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
    'money_visible', v_money);
end $$;

alter function api.admin_return_pickups(text, int, timestamptz) owner to postgres;
alter function api.admin_return_pickup_detail(uuid) owner to postgres;
revoke all on function api.admin_return_pickups(text, int, timestamptz), api.admin_return_pickup_detail(uuid) from public, anon, service_role;
grant execute on function api.admin_return_pickups(text, int, timestamptz), api.admin_return_pickup_detail(uuid) to authenticated;
