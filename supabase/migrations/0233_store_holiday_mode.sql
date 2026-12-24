-- 0233 store holiday mode (DBSCHEMA C-236, wave 3 lane 3B item 4).
-- A shop owner (or owner-side staff, never a delivery-agent-only user) sets a holiday: from day, to day (IST dates) and an optional plain message
-- (at most 200 characters, control characters removed). While it is on:
--   * parties.delivery_offer (replaced from its 0211 text) returns NOTHING offered with reason 'holiday' and a 'holiday' key, so checkout_preview and
--     place_order refuse the shop with the existing delivery_mode_unavailable answer. The key is added only on this branch; every other answer is unchanged.
--   * api.get_shop (replaced from its 0100 text) gets one more key 'holiday' (null, or from_day / to_day / message).
--   * api.get_shop_notice(slug) is a tiny public read for the product page.
-- Listings are NEVER hidden or paused by a holiday. The seller can end it early (ended_at); it also ends on its own after the to day.
-- No return-policy text, no business value: the 365-day length is a technical sanity limit, not a rule. Search labels (search.delivery_states) still
-- copy the pre-holiday decision; that is another lane's function and is named in the report.
set lock_timeout = '5s';

create table parties.seller_holiday (
  seller_id  uuid primary key references parties.seller(id) on delete cascade,
  from_day   date not null,
  to_day     date not null,
  message    text,
  ended_at   timestamptz,
  updated_at timestamptz not null default now(),
  check (to_day >= from_day),
  check (to_day <= from_day + 365),
  check (message is null or char_length(message) <= 200)
);
alter table parties.seller_holiday enable row level security;      -- no policy, no grant: everything goes through the functions
alter table parties.seller_holiday owner to r_parties;

-- the holiday in force on an IST day, or null
create function parties.holiday_json(p_seller_id uuid, p_day date default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('from_day', h.from_day, 'to_day', h.to_day, 'message', h.message)
    from parties.seller_holiday h
   where h.seller_id = p_seller_id and h.ended_at is null
     and coalesce(p_day, parties.ist_date(now())) between h.from_day and h.to_day
$$;

-- the owner's own row, whether or not it is running now (for the settings screen)
create function parties.holiday_state_json(p_seller_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object('from_day', h.from_day, 'to_day', h.to_day, 'message', h.message, 'ended', h.ended_at is not null,
                          'active', parties.holiday_json(p_seller_id) is not null,
                          'upcoming', h.ended_at is null and h.from_day > parties.ist_date(now()),
                          'over', h.ended_at is null and h.to_day < parties.ist_date(now()))
                     from parties.seller_holiday h where h.seller_id = p_seller_id), 'null'::jsonb)
$$;

create function parties.resolve_own_seller(p_seller_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[]; v_id uuid;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  if cardinality(v_ids) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_seller_id is null then
    if cardinality(v_ids) > 1 then raise exception 'seller_selection_required' using errcode = 'P0001', detail = array_to_string(v_ids, ','); end if;
    v_id := v_ids[1];
  elsif p_seller_id = any (v_ids) then
    v_id := p_seller_id;
  else
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return v_id;
end $$;

create function api.seller_get_holiday(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return parties.holiday_state_json(parties.resolve_own_seller(p_seller_id));
end $$;

create function api.seller_set_holiday(p_from_day date, p_to_day date, p_message text, p_idempotency_key text, p_seller_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_id uuid; v_msg text; v_scope text; v_hash bytea; v_replay jsonb; v_today date := parties.ist_date(now());
  v_before jsonb; v_body jsonb;
begin
  v_id := parties.resolve_own_seller(p_seller_id);
  perform catalog.guard_seller(v_id);
  if p_idempotency_key is null or p_from_day is null or p_to_day is null or p_to_day < p_from_day or p_to_day < v_today or p_to_day > p_from_day + 365 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_msg := nullif(btrim(regexp_replace(coalesce(p_message, ''), '[\x00-\x1f\x7f]', ' ', 'g')), '');
  if v_msg is not null and char_length(v_msg) > 200 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_scope := 'seller_set_holiday:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', v_id, 'f', p_from_day, 't', p_to_day, 'm', v_msg)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  -- a technical rate limit: 20 changes an hour per person
  if (select count(*) from audit.audit_log a where a.actor_id = v_uid and a.action like 'parties.seller_holiday.%' and a.at > now() - interval '1 hour') >= 20 then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;
  v_before := parties.holiday_state_json(v_id);
  insert into parties.seller_holiday (seller_id, from_day, to_day, message, ended_at) values (v_id, p_from_day, p_to_day, v_msg, null)
  on conflict (seller_id) do update set from_day = excluded.from_day, to_day = excluded.to_day, message = excluded.message, ended_at = null, updated_at = now();
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'parties.seller_holiday.set', 'parties.seller', v_id::text, nullif(current_setting('app.request_id', true), ''),
          v_before, jsonb_build_object('from_day', p_from_day, 'to_day', p_to_day));
  v_body := parties.holiday_state_json(v_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

create function api.seller_end_holiday(p_idempotency_key text, p_seller_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_id uuid; v_scope text; v_hash bytea; v_replay jsonb; v_before jsonb; v_body jsonb;
begin
  v_id := parties.resolve_own_seller(p_seller_id);
  perform catalog.guard_seller(v_id);
  if p_idempotency_key is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_scope := 'seller_end_holiday:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', v_id)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  v_before := parties.holiday_state_json(v_id);
  update parties.seller_holiday set ended_at = now(), updated_at = now() where seller_id = v_id and ended_at is null;
  if found then
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'seller', 'parties.seller_holiday.end', 'parties.seller', v_id::text, nullif(current_setting('app.request_id', true), ''),
            v_before, parties.holiday_state_json(v_id));
  end if;
  v_body := parties.holiday_state_json(v_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- public: the holiday of one approved shop (product page notice). One identical not_found for unknown or hidden slugs.
create function api.get_shop_notice(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_sid uuid;
begin
  select s.id into v_sid from parties.seller s where s.slug = p_slug and s.status = 'approved';
  if v_sid is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  return jsonb_build_object('holiday', parties.holiday_json(v_sid));
end $$;

-- api.get_shop: the 0100 text plus the 'holiday' key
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
           'holiday',        parties.holiday_json(s.id))
    into v_body
    from parties.seller s
    left join parties.seller_profile pr on pr.seller_id = s.id
   where s.slug = p_slug and s.status = 'approved';
  if v_body is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return v_body;
end $$;

-- parties.delivery_offer: the 0211 text with one early return while a holiday is in force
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
                                            'band', v_cr_q ->> 'band', 'cod', false) end);
end $$;

alter function parties.holiday_json(uuid, date) owner to postgres;
alter function parties.holiday_state_json(uuid) owner to postgres;
alter function parties.resolve_own_seller(uuid) owner to postgres;
revoke all on function parties.holiday_json(uuid, date), parties.holiday_state_json(uuid), parties.resolve_own_seller(uuid) from public, anon, authenticated, service_role;
revoke all on function api.seller_get_holiday(uuid), api.seller_set_holiday(date, date, text, text, uuid), api.seller_end_holiday(text, uuid), api.get_shop_notice(text)
  from public, anon, authenticated, service_role;
grant execute on function api.seller_get_holiday(uuid), api.seller_set_holiday(date, date, text, text, uuid), api.seller_end_holiday(text, uuid) to authenticated;
grant execute on function api.get_shop_notice(text) to anon, authenticated;
