-- 0234 pickup hours (DBSCHEMA C-237, wave 3 lane 3B item 5).
-- The seller writes one short plain line per weekday ("9 am to 6 pm", "Closed"), at most 40 characters each, control characters removed, no markup.
-- Stored in its own table (the store profile functions are not replaced). Shown:
--   * api.get_shop (replaced from my 0233 text): new key 'pickup_hours' (null, or an object with only the weekdays that were set: mon..sun),
--     shown only when the shop offers PICKUP;
--   * parties.delivery_offer (replaced from my 0233 text): the same object under 'pickup_hours' ONLY when PICKUP is offered and hours exist
--     (the key is absent otherwise, so no pinned key set changes).
-- Hours are the shop's own words, never a promise by Korza and never checked against orders. No business value.
set lock_timeout = '5s';

create table parties.seller_pickup_hours (
  seller_id  uuid primary key references parties.seller(id) on delete cascade,
  hours      jsonb not null,
  updated_at timestamptz not null default now(),
  check (jsonb_typeof(hours) = 'object')
);
alter table parties.seller_pickup_hours enable row level security;      -- no policy, no grant
alter table parties.seller_pickup_hours owner to r_parties;

create function parties.pickup_hours_json(p_seller_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select (select nullif(h.hours, '{}'::jsonb) from parties.seller_pickup_hours h where h.seller_id = p_seller_id)
$$;

create function api.seller_get_pickup_hours(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return jsonb_build_object('hours', coalesce(parties.pickup_hours_json(parties.resolve_own_seller(p_seller_id)), '{}'::jsonb));
end $$;

-- p_hours: an object, keys among mon tue wed thu fri sat sun, values short text; an empty or missing day is "not set"
create function api.seller_set_pickup_hours(p_hours jsonb, p_idempotency_key text, p_seller_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_id uuid; v_scope text; v_hash bytea; v_replay jsonb; v_clean jsonb := '{}'::jsonb; v_k text; v_v text; v_before jsonb; v_body jsonb;
begin
  v_id := parties.resolve_own_seller(p_seller_id);
  perform catalog.guard_seller(v_id);
  if p_idempotency_key is null or p_hours is null or jsonb_typeof(p_hours) <> 'object' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  for v_k in select jsonb_object_keys(p_hours) loop
    if v_k not in ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun') or jsonb_typeof(p_hours -> v_k) not in ('string', 'null') then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    v_v := nullif(btrim(regexp_replace(coalesce(p_hours ->> v_k, ''), '[\x00-\x1f\x7f<>]', ' ', 'g')), '');
    if v_v is not null and char_length(v_v) > 40 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    if v_v is not null then v_clean := v_clean || jsonb_build_object(v_k, v_v); end if;
  end loop;
  v_scope := 'seller_set_pickup_hours:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', v_id, 'h', v_clean)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  if (select count(*) from audit.audit_log a where a.actor_id = v_uid and a.action = 'parties.seller_pickup_hours.set' and a.at > now() - interval '1 hour') >= 20 then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;
  v_before := coalesce(parties.pickup_hours_json(v_id), '{}'::jsonb);
  insert into parties.seller_pickup_hours (seller_id, hours) values (v_id, v_clean)
  on conflict (seller_id) do update set hours = excluded.hours, updated_at = now();
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'parties.seller_pickup_hours.set', 'parties.seller', v_id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('days', (select count(*) from jsonb_object_keys(v_before))), jsonb_build_object('days', (select count(*) from jsonb_object_keys(v_clean))));
  v_body := jsonb_build_object('hours', v_clean);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- api.get_shop: the 0233 text plus 'pickup_hours'
create or replace function api.get_shop(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_body jsonb;
begin
  select jsonb_build_object(
           'slug',           s.slug,
           'display_name',   s.display_name,
           'logo_path',      case when pr.logo_path is null then null else 'store-logos/' || pr.logo_path end,
           'description',    pr.description,
           'maker_story',    pr.maker_story,
           'city',           (select nullif(btrim(w.address ->> 'city'), '')
                                from parties.seller_warehouse w
                               where w.seller_id = s.id and w.active and w.is_pickup
                                 and nullif(btrim(w.address ->> 'city'), '') is not null
                               order by w.id
                               limit 1),
           'verified_maker', exists (select 1
                                       from parties.seller_maker_verification v
                                      where v.seller_id = s.id and v.status = 'passed'
                                        and v.badge_valid_to is not null
                                        and v.badge_valid_to >= (now() at time zone 'Asia/Kolkata')::date),
           'holiday',        parties.holiday_json(s.id),
           'pickup_hours',   case when exists (select 1 from parties.seller_delivery_settings d where d.seller_id = s.id and 'PICKUP' = any (d.modes))
                              then parties.pickup_hours_json(s.id) end)
    into v_body
    from parties.seller s
    left join parties.seller_profile pr on pr.seller_id = s.id
   where s.slug = p_slug and s.status = 'approved';
  if v_body is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return v_body;
end $$;

-- parties.delivery_offer: the 0233 text plus the pickup hours
create or replace function parties.delivery_offer(p_seller_id uuid, p_pincode text, p_now timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  d              parties.seller_delivery_settings%rowtype;
  v_has          boolean;
  v_zones_all    int := 0;
  v_zones_active int := 0;
  v_match        boolean := false;
  v_self         boolean := false;
  v_pickup       boolean := false;
  v_zns          boolean := false;
  v_self_reason  text;
  v_offered      text[] := '{}';
  v_rec          text;
  v_reason       text;
  v_win          int := cart.config_int('delivery.slot_window_days', 3, 0, 14);
  v_first        date;
  v_slots        jsonb := '[]'::jsonb;
  v_hl           boolean := false;
  v_hl_state     text;
  v_hl_pin       text;
  v_hl_q         jsonb;
  v_cr           boolean := false;
  v_cr_state     text;
  v_cr_pin       text;
  v_cr_q         jsonb;
  v_holiday      jsonb;
  v_hours        jsonb;
begin
  -- 0233: a shop on holiday offers nothing (no delivery, no pickup); place_order then refuses it with delivery_mode_unavailable
  v_holiday := parties.holiday_json(p_seller_id, parties.ist_date(p_now));
  if v_holiday is not null then
    return jsonb_build_object('seller_id', p_seller_id, 'offered', '[]'::jsonb, 'recommended', null, 'reason', 'holiday',
                              'self_reason', null, 'zones_not_set', false, 'slots', '[]'::jsonb, 'cutoff_time', null,
                              'earliest_day', null, 'last_day', null, 'hyperlocal', null, 'courier', null, 'holiday', v_holiday);
  end if;
  select * into d from parties.seller_delivery_settings where seller_id = p_seller_id;
  v_has := found and d.modes is not null and cardinality(d.modes) > 0;

  if v_has and 'SELF' = any (d.modes) then
    -- 0119: staff switched SELF off for this seller; it is simply not offered (a read error counts as "not switched off")
    if platform.seller_switch_on('self_delivery', p_seller_id) then
      v_self_reason := 'switched_off';
    else
      select count(*)::int, (count(*) filter (where z.active))::int,
             coalesce(bool_or(z.active and p_pincode = any (z.pincodes)), false)
        into v_zones_all, v_zones_active, v_match
        from parties.self_delivery_zone z where z.seller_id = p_seller_id;
      if v_zones_all = 0 then
        v_self := true; v_zns := true;                      -- no zone row at all: serves every pincode
      elsif v_match then
        v_self := true;
      elsif v_zones_active = 0 then
        v_self_reason := 'all_zones_inactive';              -- has zones, all switched off: serves nothing by SELF
      else
        v_self_reason := 'outside_zone';
      end if;
    end if;
  end if;
  v_pickup := v_has and 'PICKUP' = any (d.modes);
  if v_pickup then v_hours := parties.pickup_hours_json(p_seller_id); end if;

  -- 0173 (HYPERLOCAL): offered only when the seller has it, the platform switch chain allows it (approved hyperlocal.enabled, kill switch off,
  -- an active or sandbox provider, an approved fee model) AND a fresh, serviceable quote exists for this route. No quote yet = 'quote_pending'
  -- (the storefront asks api.request_delivery_quote and asks again); an unserviceable answer = 'unserviceable'. Never a silent offer.
  if v_has and 'HYPERLOCAL' = any (d.modes) and logistics.hyperlocal_on() and logistics.fee_model_ok() then
    select w.pincode::text into v_hl_pin from parties.seller_warehouse w
     where w.seller_id = p_seller_id and w.active and w.is_pickup order by w.version desc, w.label limit 1;
    if v_hl_pin is null then
      v_hl_state := 'no_pickup_point';
    else
      v_hl_q := logistics.fresh_quote(v_hl_pin, p_pincode);
      if v_hl_q is null then v_hl_state := 'quote_pending';
      elsif not (v_hl_q ->> 'serviceable')::boolean then v_hl_state := 'unserviceable';
      else v_hl := true; v_hl_state := 'offered';
      end if;
    end if;
  end if;

  -- 0211 (COURIER): offered only when the seller has it, the chain allows it (approved courier.enabled, kill switch off, an active or sandbox courier
  -- account, approved weight bands), the shop has a pickup point, the cart weight of this shop is known and the route is serviceable. Never a silent offer.
  if v_has and 'COURIER' = any (d.modes) and logistics.courier_on() then
    select w.pincode::text into v_cr_pin from parties.seller_warehouse w
     where w.seller_id = p_seller_id and w.active and w.is_pickup order by w.version desc, w.label limit 1;
    if v_cr_pin is null then
      v_cr_state := 'no_pickup_point';
    else
      v_cr_q := logistics.courier_quote(v_cr_pin, p_pincode, parties.courier_cart_weight_g(p_seller_id));
      v_cr_state := v_cr_q ->> 'state';
      v_cr := (v_cr_q ->> 'serviceable')::boolean;
    end if;
  end if;

  if v_self then v_offered := array_append(v_offered, 'SELF'); end if;
  if v_pickup then v_offered := array_append(v_offered, 'PICKUP'); end if;
  if v_hl then v_offered := array_append(v_offered, 'HYPERLOCAL'); end if;
  if v_cr then v_offered := array_append(v_offered, 'COURIER'); end if;
  v_rec := case when v_self then 'SELF' when v_pickup then 'PICKUP' when v_hl then 'HYPERLOCAL' when v_cr then 'COURIER' end;
  if v_rec is null then
    v_reason := coalesce(v_self_reason,
                         case when v_hl_state in ('quote_pending', 'unserviceable', 'no_pickup_point') then 'hyperlocal_' || v_hl_state
                              when v_cr_state in ('weight_missing', 'too_heavy', 'unserviceable', 'no_bands', 'no_pickup_point', 'provider_not_ready') then 'courier_' || v_cr_state
                              when v_has and 'HYPERLOCAL' = any (d.modes) then 'hyperlocal_only'
                              when v_has and 'COURIER' = any (d.modes) then 'courier_only'
                              else 'no_delivery_set_up' end);
  end if;

  if v_self then
    v_first := parties.earliest_slot_day(p_now, d.cutoff_time);
    if d.slots is not null and jsonb_typeof(d.slots) = 'array' then
      select coalesce(jsonb_agg(jsonb_build_object('index', t.n, 'label', t.e ->> 'label', 'from', t.e ->> 'from', 'to', t.e ->> 'to')
                                order by t.n), '[]'::jsonb)
        into v_slots from jsonb_array_elements(d.slots) with ordinality as t(e, n);
    end if;
  end if;

  return jsonb_build_object(
    'seller_id', p_seller_id, 'offered', to_jsonb(v_offered), 'recommended', v_rec, 'reason', v_reason,
    'self_reason', v_self_reason, 'zones_not_set', v_zns, 'slots', v_slots,
    'cutoff_time', case when v_self then to_char(d.cutoff_time, 'HH24:MI') end,
    'earliest_day', v_first, 'last_day', case when v_self then v_first + v_win end,
    'hyperlocal', case when v_hl_state is null then null
                       else jsonb_build_object('state', v_hl_state, 'eta_minutes', v_hl_q ->> 'eta_minutes', 'cod', false) end,
    'courier', case when v_cr_state is null then null
                    else jsonb_build_object('state', case when v_cr then 'offered' else v_cr_state end, 'eta_days', v_cr_q -> 'eta_days',
                                            'band', v_cr_q ->> 'band', 'cod', false) end)
    -- 0234: the shop's own pickup hours, only when pickup is offered and hours were set (no key otherwise)
    || case when v_pickup and v_hours is not null then jsonb_build_object('pickup_hours', v_hours) else '{}'::jsonb end;
end $$;

alter function parties.pickup_hours_json(uuid) owner to postgres;
revoke all on function parties.pickup_hours_json(uuid) from public, anon, authenticated, service_role;
revoke all on function api.seller_get_pickup_hours(uuid), api.seller_set_pickup_hours(jsonb, text, uuid) from public, anon, authenticated, service_role;
grant execute on function api.seller_get_pickup_hours(uuid), api.seller_set_pickup_hours(jsonb, text, uuid) to authenticated;
