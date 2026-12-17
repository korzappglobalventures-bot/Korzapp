-- 0173_hyperlocal_checkout (DBSCHEMA C-175). Slice H3 of docs/HYPERLOCAL-PLAN.md: checkout can offer HYPERLOCAL, with a fee frozen on the shipment.
-- Depends on 0171, 0172, 0118 (delivery_fee, the shipment fee column), 0119 (delivery_offer, LATEST text), 0120 / 0161 (checkout_preview / place_order call
-- these two functions, so they are NOT replaced: no signature changes), 0061 (parties.self_fee_cap).
-- Rule: HYPERLOCAL is offered for a shop only when ALL hold: the shop has HYPERLOCAL in its modes; logistics.hyperlocal_on() (approved hyperlocal.enabled, kill
-- switch off, an active or sandbox provider); an approved fee model exists (config hyperlocal.fee_model = "fare_plus_buffer": the customer-fee model is [TBD, client],
-- so with no row nothing is offered); the shop has an active pickup point; a fresh quote for (pickup pincode, drop pincode) exists and is serviceable.
-- Fee (parties.hyperlocal_fee, the ONE place) = the fresh quoted fare + hyperlocal.fee_buffer_paise (default 0) + ceil(fare * hyperlocal.fee_buffer_bps / 10000)
-- (default 0), capped by hyperlocal.fee_cap_paise when that row exists (no row = no cap). No config row is seeded. The fee is frozen on oms.shipment.delivery_fee_paise
-- by place_order exactly like SELF (0118). COD is refused for HYPERLOCAL (trigger on oms.shipment) until the partner is confirmed to collect cash [TBD, client].
-- Quotes are fetched, not invented: api.request_delivery_quote(address) writes a logistics.quote_request per HYPERLOCAL shop in the caller's cart; the worker job
-- calls the provider adapter and stores the answer (logistics.quote_store, 10-minute cache). This replaces the planned delivery-quote Edge Function: no deploy, no
-- caller-held secret. A request is per route (unique while pending) and capped per minute (hyperlocal.quote_requests_per_minute, default 60, technical).
-- Replaced from LATEST text: parties.delivery_offer (0119), parties.delivery_fee (0118). New: logistics.fee_model_ok, parties.hyperlocal_fee, logistics.quote_request,
-- api.request_delivery_quote, logistics.quote_requests_claim / quote_request_done, trigger oms.tg_hyperlocal_no_cod.
-- Error codes (P0001): forbidden, not_found, cod_not_available (trigger).
set lock_timeout = '5s';

create table logistics.quote_request (
  id             uuid        primary key default gen_random_uuid(),
  seller_id      uuid        not null references parties.seller(id),
  pickup_pincode text        not null check (pickup_pincode ~ '^[1-9][0-9]{5}$'),
  drop_pincode   text        not null check (drop_pincode ~ '^[1-9][0-9]{5}$'),
  vehicle        text        not null default 'two_wheeler',
  weight_band    text        not null default 'w0',
  status         text        not null default 'pending' check (status in ('pending', 'claimed', 'done', 'failed')),
  attempts       int         not null default 0,
  created_at     timestamptz not null default now(),
  claimed_at     timestamptz,
  done_at        timestamptz
);
create unique index quote_request_open_route on logistics.quote_request (pickup_pincode, drop_pincode, vehicle, weight_band) where status in ('pending', 'claimed');
create index quote_request_pending on logistics.quote_request (created_at) where status = 'pending';
alter table logistics.quote_request enable row level security;
alter table logistics.quote_request owner to r_logistics;

create function logistics.fee_model_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from platform.config_value c
                  where c.key = 'hyperlocal.fee_model' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
                    and jsonb_typeof(c.value) = 'string' and (c.value #>> '{}') = 'fare_plus_buffer')
$$;

create function parties.hyperlocal_fee(p_seller_id uuid, p_pincode text) returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pin  text;
  v_q    jsonb;
  v_fare bigint;
  v_fee  bigint;
  v_cap  bigint;
begin
  select w.pincode::text into v_pin from parties.seller_warehouse w
   where w.seller_id = p_seller_id and w.active and w.is_pickup order by w.version desc, w.label limit 1;
  if v_pin is null or not logistics.hyperlocal_on() or not logistics.fee_model_ok() then return 0; end if;   -- not offered, so never charged
  v_q := logistics.fresh_quote(v_pin, p_pincode);
  if v_q is null or not (v_q ->> 'serviceable')::boolean then return 0; end if;
  v_fare := (v_q ->> 'fare_paise')::bigint;
  v_fee := v_fare + logistics.config_int('hyperlocal.fee_buffer_paise', 0, 100000, 0)
         + ((v_fare * logistics.config_int('hyperlocal.fee_buffer_bps', 0, 10000, 0) + 9999) / 10000);
  select (c.value #>> '{}')::bigint into v_cap from platform.config_value c
   where c.key = 'hyperlocal.fee_cap_paise' and c.scope = 'global' and c.approved_by is not null and c.valid @> now() and jsonb_typeof(c.value) = 'number'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_cap is not null then v_fee := least(v_fee, v_cap); end if;
  return greatest(v_fee, 0);
end $$;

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
begin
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

  if v_self then v_offered := array_append(v_offered, 'SELF'); end if;
  if v_pickup then v_offered := array_append(v_offered, 'PICKUP'); end if;
  if v_hl then v_offered := array_append(v_offered, 'HYPERLOCAL'); end if;
  v_rec := case when v_self then 'SELF' when v_pickup then 'PICKUP' when v_hl then 'HYPERLOCAL' end;
  if v_rec is null then
    v_reason := coalesce(v_self_reason,
                         case when v_hl_state in ('quote_pending', 'unserviceable', 'no_pickup_point') then 'hyperlocal_' || v_hl_state
                              when v_has and 'HYPERLOCAL' = any (d.modes) then 'hyperlocal_only'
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
                       else jsonb_build_object('state', v_hl_state, 'eta_minutes', v_hl_q ->> 'eta_minutes', 'cod', false) end);
end $$;

create or replace function parties.delivery_fee(p_seller_id uuid, p_pincode text, p_mode text, p_subtotal bigint) returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare
  d      parties.seller_delivery_settings%rowtype;
  v_zfee bigint;
  v_fee  bigint;
  v_cap  bigint;
begin
  if p_mode = 'HYPERLOCAL' then return parties.hyperlocal_fee(p_seller_id, p_pincode); end if;   -- 0173: the quoted fare plus the approved buffer
  if p_mode is distinct from 'SELF' then return 0; end if;          -- PICKUP is free; COURIER is never offered
  select * into d from parties.seller_delivery_settings where seller_id = p_seller_id;
  if not found then return 0; end if;
  select z.fee_paise into v_zfee
    from parties.self_delivery_zone z
   where z.seller_id = p_seller_id and z.active and p_pincode = any (z.pincodes)
   order by z.id limit 1;                                            -- overlapping pincodes are refused when zones are saved
  v_fee := coalesce(v_zfee, d.self_fee_paise, 0);
  if d.self_free_above_paise is not null and coalesce(p_subtotal, 0) >= d.self_free_above_paise then
    return 0;
  end if;
  v_cap := parties.self_fee_cap();                                   -- no approved row = no cap
  if v_cap is not null then v_fee := least(v_fee, v_cap); end if;
  return greatest(v_fee, 0);
end $$;

alter function parties.delivery_offer(uuid, text, timestamptz) owner to postgres;
alter function parties.delivery_fee(uuid, text, text, bigint) owner to postgres;
revoke all on function parties.delivery_offer(uuid, text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function parties.delivery_fee(uuid, text, text, bigint) from public, anon, authenticated, service_role;

-- COD is not offered with HYPERLOCAL: the partner's cash handling is unconfirmed [U]. The rule sits on the shipment insert so place_order needs no change.
create function oms.tg_hyperlocal_no_cod() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.delivery_mode = 'HYPERLOCAL' and new.payment_method = 'cod' then
    raise exception 'cod_not_available' using errcode = 'P0001', detail = 'seller ' || new.seller_id::text || ' HYPERLOCAL is prepaid only';
  end if;
  return new;
end $$;
create trigger hyperlocal_no_cod before insert on oms.shipment for each row execute function oms.tg_hyperlocal_no_cod();

-- The storefront calls this while it shows checkout step 2: one request per HYPERLOCAL shop in the cart that has no fresh answer yet.
create function api.request_delivery_quote(p_address_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_pin   text;
  v_cart  uuid;
  r       record;
  v_made  int := 0;
  v_pend  int := 0;
  v_cap   int := logistics.config_int('hyperlocal.quote_requests_per_minute', 1, 1000, 60);
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select a.pincode::text into v_pin from parties.customer_address a where a.id = p_address_id and a.user_id = v_uid and a.deleted_at is null;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if not (logistics.hyperlocal_on() and logistics.fee_model_ok()) then return jsonb_build_object('requested', 0, 'pending', 0); end if;
  select c.id into v_cart from cart.cart c where c.user_id = v_uid and c.status = 'active';
  for r in
    select distinct ci.seller_id, w.pincode::text as pickup
      from cart.cart_item ci
      join parties.seller_delivery_settings d on d.seller_id = ci.seller_id and 'HYPERLOCAL' = any (d.modes)
      join lateral (select wh.pincode from parties.seller_warehouse wh where wh.seller_id = ci.seller_id and wh.active and wh.is_pickup
                     order by wh.version desc, wh.label limit 1) w on true
     where ci.cart_id = v_cart
  loop
    if logistics.fresh_quote(r.pickup, v_pin) is not null then continue; end if;
    -- a route that just failed is not asked again for two minutes (no hammering a partner that is down)
    if exists (select 1 from logistics.quote_request q where q.pickup_pincode = r.pickup and q.drop_pincode = v_pin and q.status = 'failed'
                  and q.done_at > now() - interval '2 minutes') then continue; end if;
    if (select count(*) from logistics.quote_request q where q.created_at > now() - interval '1 minute') >= v_cap then continue; end if;
    insert into logistics.quote_request (seller_id, pickup_pincode, drop_pincode) values (r.seller_id, r.pickup, v_pin) on conflict do nothing;
    if found then v_made := v_made + 1; end if;
    v_pend := v_pend + 1;
  end loop;
  return jsonb_build_object('requested', v_made, 'pending', v_pend);
end $$;
alter function api.request_delivery_quote(uuid) owner to postgres;
revoke all on function api.request_delivery_quote(uuid) from public, anon, service_role;
grant execute on function api.request_delivery_quote(uuid) to authenticated;

-- Worker side: claim a batch (a claimed row older than 2 minutes is claimable again), then record the answer.
create function logistics.quote_requests_claim(p_limit int default 10) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_rows jsonb;
begin
  if not logistics.hyperlocal_on() then return '[]'::jsonb; end if;
  with c as (
    select q.id from logistics.quote_request q
     where q.status = 'pending' or (q.status = 'claimed' and q.claimed_at < now() - interval '2 minutes')
     order by q.created_at limit greatest(1, least(coalesce(p_limit, 10), 50)) for update skip locked
  ), u as (
    update logistics.quote_request q set status = 'claimed', claimed_at = now(), attempts = q.attempts + 1
      from c where q.id = c.id returning q.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'pickup_pincode', u.pickup_pincode, 'drop_pincode', u.drop_pincode,
                                               'vehicle', u.vehicle, 'weight_band', u.weight_band, 'attempts', u.attempts) order by u.created_at), '[]'::jsonb)
    into v_rows from u;
  return v_rows;
end $$;

create function logistics.quote_request_done(p_id uuid, p_ok boolean) returns void
language sql security definer set search_path = '' as $$
  update logistics.quote_request set status = case when p_ok then 'done' else 'failed' end, done_at = now() where id = p_id
$$;

-- The provider accounts to ask, in priority order (id and provider name only; never a credential).
create function logistics.quote_accounts() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'provider', a.provider) order by a.priority), '[]'::jsonb)
    from logistics.provider_account a where a.status in ('active', 'sandbox')
$$;

alter function logistics.fee_model_ok() owner to postgres;
alter function parties.hyperlocal_fee(uuid, text) owner to postgres;
alter function oms.tg_hyperlocal_no_cod() owner to postgres;
alter function logistics.quote_requests_claim(int) owner to postgres;
alter function logistics.quote_request_done(uuid, boolean) owner to postgres;
alter function logistics.quote_accounts() owner to postgres;
revoke all on function logistics.fee_model_ok(), parties.hyperlocal_fee(uuid, text), oms.tg_hyperlocal_no_cod(),
  logistics.quote_requests_claim(int), logistics.quote_request_done(uuid, boolean), logistics.quote_accounts() from public, anon, authenticated, service_role;
grant execute on function logistics.quote_requests_claim(int), logistics.quote_request_done(uuid, boolean), logistics.quote_accounts(), logistics.fresh_quote(text, text, text, text, uuid),
  logistics.quote_store(uuid, text, text, text, text, boolean, bigint, int, jsonb) to r_worker, postgres;
grant select, insert, update on logistics.quote_request to r_logistics;
