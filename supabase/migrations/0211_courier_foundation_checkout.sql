-- 0211_courier_foundation_checkout (DBSCHEMA C-211). Slice C1 and C2 of docs/COURIER-PLAN.md: COURIER (a parcel carried by a courier company) on a MOCK
-- courier, so testers can follow a parcel from packed to delivered while the real aggregator (Shiprocket or similar) is still pending. Nothing here calls a
-- real courier; the real adapter later fills the same tables.
-- Depends on 0171, 0172 (config_bool, config_int, tg_mock_dev_only), 0173 (delivery_offer and delivery_fee LATEST text, replaced here), 0014 (the 0014 edge
-- packed -> ready_to_ship for COURIER already exists), 0011 (the shipment status check already lists every courier status used here).
-- New: logistics.courier_account (the courier company's account; secret NAME only; a 'mock' row only on a database with the dev marker), logistics.awb (one
-- waybill per shipment attempt), logistics.courier_event (one row per courier message, dedupe by key), logistics.ndr_case (a failed delivery attempt and the
-- customer's answer), kill switch courier.disabled (seeded off), logistics.courier_on(), logistics.courier_bands(), logistics.courier_quote(), parties.courier_cart_weight_g(),
-- the COURIER block in parties.delivery_offer and parties.delivery_fee, trigger oms.tg_courier_no_cod, thirteen COURIER edges in oms.transition.
-- Rule: COURIER is offered for a shop only when ALL hold: the shop has COURIER in its modes; logistics.courier_on() (approved config courier.enabled = true,
-- kill switch off, an active or sandbox courier account); an approved config row courier.weight_bands exists; the shop has an active pickup point; the weight
-- of the shop's lines in the signed-in customer's cart is known (every SKU has weight_g) and fits the largest band; the drop pincode is serviceable. The fee is
-- the band's flat customer fee, frozen on the shipment by place_order exactly like SELF. COD is refused for COURIER until a courier confirms in writing that it
-- collects and remits cash [TBD, client]. With no cart (search, product page) COURIER is never offered, so search is unchanged.
-- The mock courier: serviceable unless the last digit of the drop pincode is 1; delivery estimate courier.mock_eta_days (default 3, technical).
-- Config (global, approved, in force; no row = the stated default or off; none is seeded by this migration):
--   courier.enabled (bool, no default = off), courier.weight_bands (json array of {code, max_g, fee_paise}, ascending max_g, 1 to 10 entries; no row = nothing offered)
--   [TBD, client: the real bands and fees], courier.mock_eta_days 1..15 default 3.
-- Error codes (P0001): cod_not_available (trigger).
set lock_timeout = '5s';

-- ===== the courier company's account =====
create table logistics.courier_account (
  id              uuid        primary key default gen_random_uuid(),
  provider        text        not null unique check (provider in ('mock', 'shiprocket')),
  status          text        not null default 'disabled' check (status in ('active', 'disabled', 'sandbox')),
  api_version     text        not null check (char_length(btrim(api_version)) between 1 and 40),
  credentials_ref text        not null check (credentials_ref ~ '^[A-Z][A-Z0-9_]{2,63}$'),   -- the NAME of a secret, never a value
  created_at      timestamptz not null default now()
);
alter table logistics.courier_account enable row level security;        -- no policy and no grant: read only through definer functions
alter table logistics.courier_account owner to r_logistics;
create trigger courier_account_mock_dev_only before insert or update on logistics.courier_account
  for each row execute function logistics.tg_mock_dev_only();            -- the 0172 guard: provider = 'mock' needs the dev marker row

-- ===== one waybill per shipment attempt =====
create table logistics.awb (
  id                  uuid        primary key default gen_random_uuid(),
  shipment_id         uuid        not null,                             -- ref: oms.shipment(id)
  courier_account_id  uuid        not null references logistics.courier_account(id),
  attempt             smallint    not null default 1 check (attempt between 1 and 3),
  awb_code            text        not null check (awb_code ~ '^[A-Z0-9]{8,24}$'),
  courier_name        text        not null check (char_length(btrim(courier_name)) between 1 and 60),
  status              text        not null default 'booked' check (status in (
                        'booked', 'pickup_scheduled', 'picked_up', 'in_transit', 'out_for_delivery', 'delivery_attempt_failed', 'delivered',
                        'rto_initiated', 'rto_in_transit', 'rto_delivered', 'cancelled', 'lost', 'damaged')),
  weight_g            int         not null check (weight_g > 0),
  weight_band         text        not null check (char_length(weight_band) between 1 and 30),
  fare_paise          bigint      not null check (fare_paise >= 0),    -- what the courier charges us (booked once at the end)
  pickup_scheduled_at timestamptz,
  tracking_url        text        check (tracking_url is null or char_length(tracking_url) <= 300),
  label_path          text        check (label_path is null or char_length(label_path) <= 300),   -- a real courier's label file lives in Storage; the mock prints from data
  delivery_attempts   smallint    not null default 0 check (delivery_attempts between 0 and 9),
  last_event_at       timestamptz not null default now(),
  mock_step           smallint    not null default 0,                   -- the mock simulator's position in its script; unused by a real courier
  version             int         not null default 0,
  created_at          timestamptz not null default now(),
  unique (shipment_id, attempt),
  unique (courier_account_id, awb_code)
);
create unique index awb_one_live on logistics.awb (shipment_id)
  where status not in ('cancelled', 'delivered', 'rto_delivered', 'lost', 'damaged');
create index awb_live_idx on logistics.awb (last_event_at)
  where status not in ('cancelled', 'delivered', 'rto_delivered', 'lost', 'damaged');
alter table logistics.awb enable row level security;
alter table logistics.awb owner to r_logistics;

create table logistics.courier_event (
  id          bigint      generated always as identity primary key,
  awb_id      uuid        not null references logistics.awb(id),
  event_key   text        not null check (char_length(event_key) between 1 and 120),
  status      text        not null,
  occurred_at timestamptz not null,
  note        text        check (note is null or char_length(note) <= 200),
  created_at  timestamptz not null default now(),
  unique (awb_id, event_key)
);
alter table logistics.courier_event enable row level security;
alter table logistics.courier_event owner to r_logistics;

create table logistics.ndr_case (
  id          uuid        primary key default gen_random_uuid(),
  awb_id      uuid        not null references logistics.awb(id),
  shipment_id uuid        not null,
  attempt_no  smallint    not null check (attempt_no between 1 and 9),
  reason      text        not null check (reason in ('customer_unavailable', 'address_issue', 'refused', 'other')),
  status      text        not null default 'open' check (status in ('open', 'reattempt', 'return', 'expired')),
  reply_by    timestamptz not null,
  replied_at  timestamptz,
  reply_note  text        check (reply_note is null or char_length(reply_note) <= 200),
  created_at  timestamptz not null default now(),
  unique (awb_id, attempt_no)
);
alter table logistics.ndr_case enable row level security;
alter table logistics.ndr_case owner to r_logistics;

-- ===== kill switch, seeded off (off = COURIER may run; it still needs the approved config row courier.enabled) =====
insert into platform.feature_flag (key, description, kind, enabled, rollout_pct, updated_by, version) values
  ('courier.disabled', 'Stops new courier offers and bookings. Parcels already booked are not changed.', 'kill_switch', false, 100,
   '00000000-0000-0000-0000-000000000000', 0)
on conflict (key) do nothing;

-- ===== readers =====
create function logistics.courier_on() returns boolean
language sql stable security definer set search_path = '' as $$
  select logistics.config_bool('courier.enabled')
     and not platform.flag_on('courier.disabled')
     and exists (select 1 from logistics.courier_account a where a.status in ('active', 'sandbox'))
$$;

-- The approved weight bands, validated, sorted by max_g; null when there is no row or the row is malformed (then nothing is offered).
create function logistics.courier_bands() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v    jsonb;
  e    jsonb;
  v_prev int := 0;
begin
  select c.value into v from platform.config_value c
   where c.key = 'courier.weight_bands' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
   order by lower(c.valid) desc, c.id desc limit 1;
  if v is null or jsonb_typeof(v) <> 'array' or jsonb_array_length(v) not between 1 and 10 then return null; end if;
  for e in select x from jsonb_array_elements(v) x loop
    if jsonb_typeof(e) <> 'object'
       or jsonb_typeof(e -> 'code') is distinct from 'string' or char_length(e ->> 'code') not between 1 and 30
       or jsonb_typeof(e -> 'max_g') is distinct from 'number' or (e ->> 'max_g') !~ '^[0-9]{1,7}$'
       or jsonb_typeof(e -> 'fee_paise') is distinct from 'number' or (e ->> 'fee_paise') !~ '^[0-9]{1,7}$'
       or (e ->> 'max_g')::int <= v_prev then
      return null;
    end if;
    v_prev := (e ->> 'max_g')::int;
  end loop;
  return v;
end $$;

-- One answer for a route and a weight: {serviceable, state, band, fee_paise, eta_days}. state is 'offered' or the plain reason.
-- Only the mock courier answers today; a real courier's account answers 'provider_not_ready' until its adapter writes a serviceability cache.
create function logistics.courier_quote(p_pickup text, p_drop text, p_weight_g int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_bands jsonb := logistics.courier_bands();
  v_prov  text;
  e       jsonb;
begin
  select a.provider into v_prov from logistics.courier_account a where a.status in ('active', 'sandbox') order by a.created_at limit 1;
  if v_prov is null then return jsonb_build_object('serviceable', false, 'state', 'no_account'); end if;
  if v_prov <> 'mock' then return jsonb_build_object('serviceable', false, 'state', 'provider_not_ready'); end if;
  if v_bands is null then return jsonb_build_object('serviceable', false, 'state', 'no_bands'); end if;
  if p_weight_g is null or p_weight_g <= 0 then return jsonb_build_object('serviceable', false, 'state', 'weight_missing'); end if;
  if p_pickup is null or p_drop is null then return jsonb_build_object('serviceable', false, 'state', 'unserviceable'); end if;
  if right(p_drop, 1) = '1' then return jsonb_build_object('serviceable', false, 'state', 'unserviceable'); end if;   -- the mock rule
  for e in select x from jsonb_array_elements(v_bands) x loop
    if p_weight_g <= (e ->> 'max_g')::int then
      return jsonb_build_object('serviceable', true, 'state', 'offered', 'band', e ->> 'code', 'fee_paise', (e ->> 'fee_paise')::bigint,
                                'eta_days', logistics.config_int('courier.mock_eta_days', 1, 15, 3));
    end if;
  end loop;
  return jsonb_build_object('serviceable', false, 'state', 'too_heavy');
end $$;

-- The weight of this shop's lines in the signed-in customer's active cart (grams); null when there is no cart or any SKU has no weight.
create function parties.courier_cart_weight_g(p_seller_id uuid) returns int
language sql stable security definer set search_path = '' as $$
  select case when bool_or(k.weight_g is null) then null
              else least(sum(k.weight_g::bigint * ci.qty), 2000000000)::int end
    from cart.cart c
    join cart.cart_item ci on ci.cart_id = c.id and ci.seller_id = p_seller_id
    join catalog.sku k on k.id = ci.sku_id
   where c.user_id = (select auth.uid()) and c.status = 'active'
$$;

create function parties.courier_fee(p_seller_id uuid, p_pincode text) returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pin text;
  v_q   jsonb;
begin
  select w.pincode::text into v_pin from parties.seller_warehouse w
   where w.seller_id = p_seller_id and w.active and w.is_pickup order by w.version desc, w.label limit 1;
  if v_pin is null or not logistics.courier_on() then return 0; end if;     -- not offered, so never charged
  v_q := logistics.courier_quote(v_pin, p_pincode, parties.courier_cart_weight_g(p_seller_id));
  if not (v_q ->> 'serviceable')::boolean then return 0; end if;
  return (v_q ->> 'fee_paise')::bigint;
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
  v_cr           boolean := false;
  v_cr_state     text;
  v_cr_pin       text;
  v_cr_q         jsonb;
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

create or replace function parties.delivery_fee(p_seller_id uuid, p_pincode text, p_mode text, p_subtotal bigint) returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare
  d      parties.seller_delivery_settings%rowtype;
  v_zfee bigint;
  v_fee  bigint;
  v_cap  bigint;
begin
  if p_mode = 'HYPERLOCAL' then return parties.hyperlocal_fee(p_seller_id, p_pincode); end if;   -- 0173: the quoted fare plus the approved buffer
  if p_mode = 'COURIER' then return parties.courier_fee(p_seller_id, p_pincode); end if;         -- 0211: the band's flat fee
  if p_mode is distinct from 'SELF' then return 0; end if;          -- PICKUP is free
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

-- COD is not offered with COURIER: whether the courier collects and remits cash is unconfirmed [TBD, client]. The rule sits on the shipment insert.
create function oms.tg_courier_no_cod() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.delivery_mode = 'COURIER' and new.payment_method = 'cod' then
    raise exception 'cod_not_available' using errcode = 'P0001', detail = 'seller ' || new.seller_id::text || ' COURIER is prepaid only';
  end if;
  return new;
end $$;
create trigger courier_no_cod before insert on oms.shipment for each row execute function oms.tg_courier_no_cod();

-- ===== COURIER edges (system actor: required_permission null). 0014 seeded only packed -> ready_to_ship. =====
insert into oms.transition (machine, from_state, to_state, delivery_mode, required_permission, requires_reason, guard) values
  ('shipment', 'ready_to_ship',     'picked_up',          'COURIER', null, false, null),
  ('shipment', 'picked_up',         'in_transit',         'COURIER', null, false, null),
  ('shipment', 'in_transit',        'out_for_delivery',   'COURIER', null, false, null),
  ('shipment', 'out_for_delivery',  'delivered',          'COURIER', null, false, null),
  ('shipment', 'out_for_delivery',  'delivery_failed',    'COURIER', null, true,  null),
  ('shipment', 'delivery_failed',   'out_for_delivery',   'COURIER', null, false, null),
  ('shipment', 'delivery_failed',   'rto_initiated',      'COURIER', null, true,  null),
  ('shipment', 'rto_initiated',     'rto_in_transit',     'COURIER', null, false, null),
  ('shipment', 'rto_in_transit',    'rto_delivered',      'COURIER', null, false, null),
  ('shipment', 'rto_delivered',     'returned_to_seller', 'COURIER', null, false, null),
  ('shipment', 'picked_up',         'lost_in_transit',    'COURIER', null, true,  null),
  ('shipment', 'in_transit',        'lost_in_transit',    'COURIER', null, true,  null),
  ('shipment', 'in_transit',        'damaged_in_transit', 'COURIER', null, true,  null)
on conflict do nothing;

alter function logistics.courier_on() owner to postgres;
alter function logistics.courier_bands() owner to postgres;
alter function logistics.courier_quote(text, text, int) owner to postgres;
alter function parties.courier_cart_weight_g(uuid) owner to postgres;
alter function parties.courier_fee(uuid, text) owner to postgres;
alter function oms.tg_courier_no_cod() owner to r_oms;
revoke all on function logistics.courier_on(), logistics.courier_bands(), logistics.courier_quote(text, text, int), parties.courier_cart_weight_g(uuid),
  parties.courier_fee(uuid, text), oms.tg_courier_no_cod() from public, anon, authenticated, service_role;
grant select, insert, update on logistics.courier_account, logistics.awb, logistics.courier_event, logistics.ndr_case to r_logistics;
