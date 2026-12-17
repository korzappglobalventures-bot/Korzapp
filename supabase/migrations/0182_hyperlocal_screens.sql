-- 0182_hyperlocal_screens (DBSCHEMA C-182). Slice H5 of docs/HYPERLOCAL-PLAN.md: the read and action RPCs behind the rider-delivery screens.
-- Depends on 0171, 0172, 0173, 0107 (delivery.exceptions, audit pattern), 0090 (parties.seller_ids_full: an agent-only user is not a full seller user).
-- Customer: api.my_delivery_tracking(shipment)  status, tracking link (https only), rider first name, the timeline. Never a fare, partner id, phone or failure code.
-- Seller:   api.seller_delivery_booking(shipment), api.seller_cancel_delivery_booking(shipment, reason, rebook)  cancel (and optionally rebook) while no rider has
--           picked the parcel up. No fare: the platform pays the partner.
-- Staff (permission delivery.exceptions, AAL2 through has_permission): api.admin_hl_overview() (switches, accounts by name, 24 hour counts, approved config values),
--           api.admin_hl_bookings(status, limit, before), api.admin_hl_rebook(shipment, reason) (a booking in flight is cancelled and booked again; a shipment at
--           partner_unavailable goes back to packed and is booked again) with an audit row.
-- logistics.shipments_to_book is replaced (0172 text) with one change: a last booking that failed OR was cancelled with the rebook flag is booked again.
-- Error codes (P0001): not_authenticated, forbidden, invalid_input, not_found, invalid_state, mode_not_supported.
set lock_timeout = '5s';

create or replace function logistics.shipments_to_book(p_limit int default 20) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('shipment_id', x.id, 'rebook', x.rebook)), '[]'::jsonb)
    from (
      select s.id, coalesce(lb.rebook, false) as rebook
        from oms.shipment s
        left join lateral (select b.rebook, b.status from logistics.provider_booking b where b.shipment_id = s.id order by b.attempt desc limit 1) lb on true
       where logistics.hyperlocal_on() and s.delivery_mode = 'HYPERLOCAL' and s.status = 'packed'
         and not exists (select 1 from logistics.provider_booking b where b.shipment_id = s.id
                            and b.status in ('requested', 'booked', 'assigned', 'picked_up', 'out_for_delivery'))
         and ((select count(*) from logistics.provider_booking b where b.shipment_id = s.id) < logistics.config_int('hyperlocal.max_book_attempts', 1, 6, 2)
              or (lb.status in ('cancelled', 'failed') and lb.rebook))
       order by s.created_at limit greatest(1, least(coalesce(p_limit, 20), 100))
    ) x
$$;

-- the shared timeline: customer-safe statuses only
create function logistics.timeline_json(p_shipment_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('status', e.status, 'at', e.occurred_at, 'note', e.note) order by e.occurred_at, e.id), '[]'::jsonb)
    from logistics.tracking_event e
   where e.shipment_id = p_shipment_id and e.status in ('booked', 'assigned', 'picked_up', 'out_for_delivery', 'delivered', 'delayed')
$$;

create function api.my_delivery_tracking(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s     oms.shipment%rowtype;
  b     logistics.provider_booking%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select s2.* into s from oms.shipment s2 join oms."order" o on o.id = s2.order_id where s2.id = p_shipment_id and o.customer_id = v_uid;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into b from logistics.provider_booking x where x.shipment_id = s.id order by x.attempt desc limit 1;
  return jsonb_build_object('shipment_id', s.id, 'delivery_mode', s.delivery_mode, 'status', s.status,
    'tracking', case when b.id is not null and b.status in ('booked', 'assigned', 'picked_up', 'out_for_delivery', 'delivered')
                     then jsonb_build_object('status', b.status, 'tracking_url', b.tracking_url, 'rider_label', b.rider_label) end,
    'events', logistics.timeline_json(s.id));
end $$;

create function api.seller_delivery_booking(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s     oms.shipment%rowtype;
  b     logistics.provider_booking%rowtype;
  v_n   int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select * into s from oms.shipment x where x.id = p_shipment_id and x.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]));
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.delivery_mode <> 'HYPERLOCAL' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  select count(*)::int into v_n from logistics.provider_booking x where x.shipment_id = s.id;
  select * into b from logistics.provider_booking x where x.shipment_id = s.id order by x.attempt desc limit 1;
  return jsonb_build_object('shipment_id', s.id, 'status', s.status, 'attempts', v_n,
    'booking', case when b.id is not null then jsonb_build_object(
        'status', b.status, 'tracking_url', b.tracking_url, 'rider_label', b.rider_label,
        'failure_code', b.failure_code, 'cancel_requested', b.cancel_requested_at is not null,
        'can_cancel', b.status in ('requested', 'booked', 'assigned') and b.status_rank < 40 and b.cancel_requested_at is null) end,
    'events', logistics.timeline_json(s.id));
end $$;

create function api.seller_cancel_delivery_booking(p_shipment_id uuid, p_reason text, p_rebook boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s     oms.shipment%rowtype;
  v_res jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select * into s from oms.shipment x where x.id = p_shipment_id and x.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[])) for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.delivery_mode <> 'HYPERLOCAL' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  v_res := logistics.booking_cancel_begin(s.id, 'seller', p_reason, coalesce(p_rebook, false));
  if v_res ->> 'result' = 'too_late' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'the rider already has the parcel'; end if;
  if v_res ->> 'result' = 'no_booking' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'no live booking'; end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'seller', 'logistics.hyperlocal.cancel_requested', 'oms.shipment', s.id::text, left(btrim(p_reason), 300),
          nullif(current_setting('app.request_id', true), ''), '{}'::jsonb, jsonb_build_object('rebook', coalesce(p_rebook, false)));
  return api.seller_delivery_booking(s.id);
end $$;

-- ===== staff =====
create function api.admin_hl_overview() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('delivery.exceptions')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'on', logistics.hyperlocal_on(),
    'enabled_row', logistics.config_bool('hyperlocal.enabled'),
    'kill_switch', platform.flag_on('hyperlocal.disabled'),
    'fee_model_ok', logistics.fee_model_ok(),
    'accounts', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'provider', a.provider, 'status', a.status, 'priority', a.priority,
                                                               'api_version', a.api_version, 'secret_name', a.credentials_ref) order by a.priority)
                            from logistics.provider_account a), '[]'::jsonb),
    'bookings_24h', coalesce((select jsonb_object_agg(t.status, t.n) from (select b.status, count(*)::int as n from logistics.provider_booking b
                                where b.created_at > now() - interval '24 hours' group by b.status) t), '{}'::jsonb),
    'quotes_1h', jsonb_build_object(
        'serviceable', (select count(*)::int from logistics.provider_quote q where q.created_at > now() - interval '1 hour' and q.serviceable),
        'unserviceable', (select count(*)::int from logistics.provider_quote q where q.created_at > now() - interval '1 hour' and not q.serviceable)),
    'unavailable_shipments', (select count(*)::int from oms.shipment s where s.delivery_mode = 'HYPERLOCAL' and s.status = 'partner_unavailable'),
    'config', coalesce((select jsonb_object_agg(c.key, c.value) from platform.config_value c
                         where c.key like 'hyperlocal.%' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()), '{}'::jsonb));
end $$;

create function api.admin_hl_bookings(p_status text default null, p_limit int default 50, p_before timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_lim int := greatest(1, least(coalesce(p_limit, 50), 100));
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('delivery.exceptions')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_status is not null and p_status not in ('requested', 'booked', 'assigned', 'picked_up', 'out_for_delivery', 'delivered', 'cancelled', 'failed', 'unavailable') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  return coalesce((
    select jsonb_agg(row_to_json(x)::jsonb order by x.created_at desc) from (
      select b.id as booking_id, b.shipment_id, o.order_no, sl.display_name as seller_name, a.provider, b.attempt, b.status, b.failure_code,
             b.fare_paise, b.final_fare_paise, b.cancelled_by, b.created_at, s.status as shipment_status
        from logistics.provider_booking b
        join oms.shipment s on s.id = b.shipment_id join oms."order" o on o.id = s.order_id
        join parties.seller sl on sl.id = s.seller_id join logistics.provider_account a on a.id = b.provider_account_id
       where (p_status is null or b.status = p_status) and (p_before is null or b.created_at < p_before)
       order by b.created_at desc limit v_lim) x), '[]'::jsonb);
end $$;

create function api.admin_hl_rebook(p_shipment_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  s        oms.shipment%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_res    jsonb;
  v_last   uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('delivery.exceptions')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if v_reason is null or char_length(v_reason) not between 3 and 300 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'reason'; end if;
  select * into s from oms.shipment where id = p_shipment_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.delivery_mode <> 'HYPERLOCAL' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  if s.status = 'partner_unavailable' then
    select b.id into v_last from logistics.provider_booking b where b.shipment_id = s.id order by b.attempt desc limit 1;
    if v_last is not null then update logistics.provider_booking set rebook = true, version = version + 1 where id = v_last; end if;
    perform logistics.hl_walk(s.id, 'packed', 'staff_rebook', 'rpc', jsonb_build_object('reason', v_reason));
  elsif s.status in ('packed', 'partner_booked', 'partner_assigned') then
    v_res := logistics.booking_cancel_begin(s.id, 'staff', v_reason, true);
    if v_res ->> 'result' = 'too_late' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'the rider already has the parcel'; end if;
    if v_res ->> 'result' = 'no_booking' then
      select b.id into v_last from logistics.provider_booking b where b.shipment_id = s.id order by b.attempt desc limit 1;
      if v_last is null then raise exception 'invalid_state' using errcode = 'P0001', detail = 'there is no booking to book again'; end if;
      update logistics.provider_booking set rebook = true, version = version + 1 where id = v_last;
    end if;
  else
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status;
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'staff', 'logistics.hyperlocal.admin_rebook', 'oms.shipment', s.id::text, v_reason,
          nullif(current_setting('app.request_id', true), ''), jsonb_build_object('status', s.status), jsonb_build_object('rebook', true));
  return jsonb_build_object('shipment_id', s.id, 'ok', true);
end $$;

alter function logistics.shipments_to_book(int) owner to postgres;
alter function logistics.timeline_json(uuid) owner to postgres;
alter function api.my_delivery_tracking(uuid) owner to postgres;
alter function api.seller_delivery_booking(uuid) owner to postgres;
alter function api.seller_cancel_delivery_booking(uuid, text, boolean) owner to postgres;
alter function api.admin_hl_overview() owner to postgres;
alter function api.admin_hl_bookings(text, int, timestamptz) owner to postgres;
alter function api.admin_hl_rebook(uuid, text) owner to postgres;
revoke all on function logistics.shipments_to_book(int), logistics.timeline_json(uuid) from public, anon, authenticated, service_role;
grant execute on function logistics.shipments_to_book(int) to r_worker, postgres;
revoke all on function api.my_delivery_tracking(uuid), api.seller_delivery_booking(uuid), api.seller_cancel_delivery_booking(uuid, text, boolean),
  api.admin_hl_overview(), api.admin_hl_bookings(text, int, timestamptz), api.admin_hl_rebook(uuid, text) from public, anon, service_role;
grant execute on function api.my_delivery_tracking(uuid), api.seller_delivery_booking(uuid), api.seller_cancel_delivery_booking(uuid, text, boolean),
  api.admin_hl_overview(), api.admin_hl_bookings(text, int, timestamptz), api.admin_hl_rebook(uuid, text) to authenticated;
