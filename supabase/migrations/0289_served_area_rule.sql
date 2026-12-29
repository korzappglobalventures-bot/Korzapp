-- 0289_served_area_rule (DBSCHEMA C-289). Owner decision 2026-12-29: orders are for Kota only ("order bhi Kota ke hi honge"), the customer side of 0275.
-- The staff-entered 'served' pincode list (0256, platform.pincode_list) was data only. It is now read by ONE helper, parties.outside_service_area(pincode):
--   true  = the list has at least one pincode AND this pincode is not in it;
--   false = the list is empty (no rule, nothing changes: no pincode is seeded and none is invented here), or the pincode is null or in the list.
-- Used in two places that must agree (pgTAP search/006 and parties/011 prove it):
--   parties.delivery_offer (replaced from its 0234 text, the latest): outside the area nothing is offered (reason 'outside_area'); checkout_preview and
--     place_order already refuse such a shop with delivery_mode_unavailable, so the customer cannot order outside the area.
--   search.delivery_states (replaced from its 0188 text, the latest): outside the area every shop is 'not_available' (the card label and the deliverable_only filter).
-- NOT built: refusing to SAVE an address outside the area (checkout is the gate; an address is only data), a list for COD (kind 'cod' stays unread).
-- Error codes unchanged. Technical choice, not a business value: an empty list means "no limit".
set lock_timeout = '5s';

create function parties.outside_service_area(p_pincode text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_pincode is not null
     and exists (select 1 from platform.pincode_list where kind = 'served')
     and not exists (select 1 from platform.pincode_list where kind = 'served' and pincode = p_pincode)
$$;
alter function parties.outside_service_area(text) owner to postgres;
revoke all on function parties.outside_service_area(text) from public, anon, authenticated, service_role;

-- parties.delivery_offer: the 0234 text plus the served-area guard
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
  -- 0289: the platform serves one area today (staff-entered 'served' pincode list). Outside it nothing is offered, whatever the shop set up.
  if parties.outside_service_area(p_pincode) then
    return jsonb_build_object('seller_id', p_seller_id, 'offered', '[]'::jsonb, 'recommended', null, 'reason', 'outside_area',
                              'self_reason', null, 'zones_not_set', false, 'slots', '[]'::jsonb, 'cutoff_time', null,
                              'earliest_day', null, 'last_day', null, 'hyperlocal', null, 'courier', null);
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

-- search.delivery_states: the 0188 text plus the served-area guard
create or replace function search.delivery_states(p_seller_ids uuid[], p_pincode text) returns table (seller_id uuid, state text)
language sql stable security definer set search_path = '' as $$
  with ids as (select distinct x as id from unnest(coalesce(p_seller_ids, '{}'::uuid[])) x where x is not null),
  g as (select (logistics.hyperlocal_on() and logistics.fee_model_ok()) as on),
  o as (select parties.outside_service_area(p_pincode) as outside),
  zz as (
    select z.seller_id, count(*)::int as n, coalesce(bool_or(z.active and p_pincode = any (z.pincodes)), false) as m
      from parties.self_delivery_zone z
     where z.seller_id in (select id from ids)
     group by z.seller_id
  ),
  d as (
    select i.id,
           coalesce(ds.modes is not null and cardinality(ds.modes) > 0, false) as has,
           coalesce('SELF' = any (ds.modes), false) as self_mode,
           coalesce('PICKUP' = any (ds.modes), false) as pickup,
           coalesce('HYPERLOCAL' = any (ds.modes), false) as rider,
           coalesce(zz.n, 0) as zones, coalesce(zz.m, false) as matched
      from ids i
      left join parties.seller_delivery_settings ds on ds.seller_id = i.id
      left join zz on zz.seller_id = i.id
  ),
  t as (
    select d.id, d.has, d.pickup, d.zones, d.matched,
           (d.has and d.self_mode and not platform.seller_switch_on('self_delivery', d.id)
            and (d.zones = 0 or d.matched)) as self_ok,
           (d.has and d.rider and (select g.on from g)) as rider_candidate
      from d
  ),
  r as (
    select t.*, p.pin,
           case when t.rider_candidate and p.pin is not null then logistics.fresh_quote(p.pin, p_pincode) end as q
      from t
      left join lateral (
        select w.pincode::text as pin from parties.seller_warehouse w
         where t.rider_candidate and w.seller_id = t.id and w.active and w.is_pickup
         order by w.version desc, w.label limit 1) p on true
  )
  select r.id,
         case when (select o.outside from o) then 'not_available'
              when r.self_ok then case when r.zones = 0 then 'area_unlisted' else 'delivers' end
              when r.rider_candidate and r.pin is not null and not (r.q is not null and not (r.q ->> 'serviceable')::boolean) then 'rider_possible'
              when r.has and r.pickup then 'pickup_only'
              else 'not_available' end
    from r
$$;

alter function parties.delivery_offer(uuid, text, timestamptz) owner to postgres;
revoke all on function parties.delivery_offer(uuid, text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function search.delivery_states(uuid[], text) from public, anon, authenticated, service_role;
