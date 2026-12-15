-- 0119_kill_switches
-- Source: docs/03-PRD.md "Kill switches and feature flags" (launch list), docs/05-system-design.md D17 and the flags section,
-- docs/DBSCHEMA.md 21.2 (feature_flag), 25.6 (seeds), 29.1 C-123 (this entry; C-124 is the checkout side, 0120).
-- Depends on 0002 (platform.feature_flag, audit.audit_log), 0004 (api.has_permission, AAL2 rule), 0005 (roles), 0006 (parties.seller),
-- 0109 (parties.delivery_offer, whose latest text is in 0109; 0118 does not replace it).
--
-- WHAT THIS MAKES REAL. The admin Flags desk was a UI mock. platform.feature_flag had no rows (the 25.6 seeds were never applied) and nothing
-- could change it except raw SQL. Now staff can switch the defined switches from the desk and the server obeys them:
--   checkout.disabled   (global)  maintenance mode: place_order and checkout_preview refuse   -- enforced in 0120
--   cod.disabled        (global)  no new cash-on-delivery order                               -- enforced in 0120
--   cod        per seller         platform.seller_switch                                       -- enforced in 0120
--   self_delivery per seller      platform.seller_switch; parties.delivery_offer stops offering SELF  -- enforced HERE
--   banner.maintenance  (global)  a text notice on every storefront page; never blocks anything
-- NOT defined (no code path exists, so a switch would be dead): hyperlocal provider, coupons, sale mode, ai.paused, search.semantic_off,
-- notify.marketing_off. Each is defined together with its feature.
--
-- NO BEHAVIOUR CHANGE ON SHIPPING. The three seeded flags are enabled = false; no seller_switch row exists; a missing flag or a read error means
-- "switch not applied", which is today's behaviour. An order that is already placed is never touched: a switch is read only when an order is
-- created or priced.
--
-- Semantics. For a kill_switch, enabled = true means the switch is APPLIED (the thing is stopped). rollout_pct and the allow lists are not read
-- for the switches below (they stay for future release flags).
--
-- RPCs (all security definer, search_path '', AAL2 through has_permission, anon has no execute except get_site_notice):
--   api.flags_list()                                  every flag with state and version, plus per-seller counts
--   api.flag_set(key, enabled, expected_version, reason, payload)   one flag; reason required; version check; one audit row
--   api.flag_history(key, limit, after)               audit rows of one flag or seller switch family
--   api.seller_switch_list(switch, limit, after)      keyset page of sellers with the switch applied
--   api.seller_switch_set(switch, seller_id, on, reason)   idempotent; one audit row when something changes
--   api.get_site_notice()                             PUBLIC: { active, text: { en, hi } } and nothing else
-- Permission: NEW key flags.manage (super_admin and ops_admin, draft mapping; owner reviews: CLIENT-DECISIONS A 33). Not an entry key.
-- Approval: one person, a required reason, an audit row with old and new state. No maker-checker (C-123 says why; DBSCHEMA 21 said config.edit
-- with maker-checker, which would block recovery in an outage).
-- Privacy: no staff id is returned; the desk learns only whether the change was made by the caller.
-- Error codes (SQLSTATE P0001): not_authenticated, forbidden, invalid_input, not_found, version_conflict.
set lock_timeout = '5s';

-- ===== permission =====
insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'flags.manage'),
  ('00000000-0000-7000-9000-000000000006', 'flags.manage')
on conflict do nothing;

-- ===== flag text (the banner) =====
alter table platform.feature_flag
  add column if not exists payload jsonb check (payload is null or jsonb_typeof(payload) = 'object');

-- ===== seeds: off, so nothing changes =====
insert into platform.feature_flag (key, description, kind, enabled, rollout_pct, updated_by, version) values
  ('checkout.disabled',  'Maintenance mode: stops every new order. Orders already placed are not changed.', 'kill_switch', false, 100,
   '00000000-0000-0000-0000-000000000000', 0),
  ('cod.disabled',       'Stops cash on delivery for every shop. Prepaid orders and orders already placed are not changed.', 'kill_switch', false, 100,
   '00000000-0000-0000-0000-000000000000', 0),
  ('banner.maintenance', 'Shows a notice on every storefront page. Nothing is blocked.', 'release', false, 100,
   '00000000-0000-0000-0000-000000000000', 0)
on conflict (key) do nothing;

-- ===== per-seller switches (cod, self_delivery) =====
-- A row means the switch is applied to that seller. Separate from allow_seller_ids on purpose: one reason, author and time per entry,
-- a foreign key, and an insert or delete per entry cannot overwrite a colleague's change (an array can).
create table platform.seller_switch (
  switch     text        not null check (switch in ('cod', 'self_delivery')),
  seller_id  uuid        not null references parties.seller(id) on delete cascade,
  reason     text        not null check (char_length(btrim(reason)) between 1 and 500),
  created_by uuid        not null,
  created_at timestamptz not null default now(),
  primary key (switch, seller_id)
);
alter table platform.seller_switch enable row level security;   -- deny-all; read and written only through the api functions below
alter table platform.seller_switch owner to r_platform;

-- ===== read helpers: one primary-key read each; a read error means "not applied" (today's behaviour) =====
create function platform.flag_on(p_key text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((select f.enabled from platform.feature_flag f where f.key = p_key), false);
exception when others then
  return false;
end $$;

create function platform.seller_switch_on(p_switch text, p_seller_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (select 1 from platform.seller_switch s where s.switch = p_switch and s.seller_id = p_seller_id);
exception when others then
  return false;
end $$;

alter function platform.flag_on(text)                  owner to postgres;
alter function platform.seller_switch_on(text, uuid)   owner to postgres;
revoke all on function platform.flag_on(text), platform.seller_switch_on(text, uuid) from public, anon, authenticated, service_role;

-- ===== api.flags_list =====
create function api.flags_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('flags.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'flags', (select coalesce(jsonb_agg(jsonb_build_object(
                'key', f.key, 'description', f.description, 'kind', f.kind, 'enabled', f.enabled, 'version', f.version,
                'payload', f.payload, 'updated_at', case when f.version > 0 then f.updated_at end,
                'changed_by_me', (f.version > 0 and f.updated_by = v_uid)) order by f.key), '[]'::jsonb)
                from platform.feature_flag f),
    'seller_switches', jsonb_build_object(
      'cod',           (select count(*)::int from platform.seller_switch where switch = 'cod'),
      'self_delivery', (select count(*)::int from platform.seller_switch where switch = 'self_delivery')));
end $$;

-- ===== api.flag_set =====
create function api.flag_set(p_key text, p_enabled boolean, p_expected_version int, p_reason text, p_payload jsonb default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  f        platform.feature_flag%rowtype;
  v_en     text;
  v_hi     text;
  v_new    jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('flags.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_key is null or p_enabled is null or p_expected_version is null or char_length(v_reason) not between 1 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into f from platform.feature_flag where key = p_key for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if f.version <> p_expected_version then raise exception 'version_conflict' using errcode = 'P0001'; end if;

  -- the banner carries text; nothing else carries a payload
  if p_key = 'banner.maintenance' then
    v_new := coalesce(p_payload, f.payload);
    if p_enabled then
      if v_new is null or jsonb_typeof(v_new) <> 'object' or (select count(*) from jsonb_object_keys(v_new)) > 2
         or exists (select 1 from jsonb_object_keys(v_new) k where k not in ('en', 'hi')) then
        raise exception 'invalid_input' using errcode = 'P0001', detail = 'banner text must be { en, hi }';
      end if;
      v_en := nullif(btrim(v_new ->> 'en'), '');
      v_hi := nullif(btrim(v_new ->> 'hi'), '');
      if v_en is null or char_length(v_en) > 280 or (v_hi is not null and char_length(v_hi) > 280)
         or jsonb_typeof(v_new -> 'en') <> 'string' or (v_new ? 'hi' and jsonb_typeof(v_new -> 'hi') not in ('string', 'null')) then
        raise exception 'invalid_input' using errcode = 'P0001', detail = 'banner text: English required, at most 280 characters each';
      end if;
      v_new := jsonb_strip_nulls(jsonb_build_object('en', v_en, 'hi', v_hi));
    elsif v_new is not null then
      v_new := jsonb_strip_nulls(jsonb_build_object('en', nullif(btrim(v_new ->> 'en'), ''), 'hi', nullif(btrim(v_new ->> 'hi'), '')));
      if v_new = '{}'::jsonb then v_new := null; end if;
    end if;
  else
    if p_payload is not null then raise exception 'invalid_input' using errcode = 'P0001', detail = 'this flag has no text'; end if;
    v_new := null;
  end if;

  update platform.feature_flag
     set enabled = p_enabled, payload = v_new, updated_by = v_uid, updated_at = now(), version = f.version + 1
   where key = p_key;

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
  values (v_uid, 'staff', 'flag.set', 'feature_flag', p_key, v_reason,
          jsonb_build_object('enabled', f.enabled, 'version', f.version, 'payload', f.payload),
          jsonb_build_object('enabled', p_enabled, 'version', f.version + 1, 'payload', v_new),
          nullif(current_setting('app.request_id', true), ''));

  return (select jsonb_build_object('key', x.key, 'description', x.description, 'kind', x.kind, 'enabled', x.enabled,
                                    'version', x.version, 'payload', x.payload, 'updated_at', x.updated_at, 'changed_by_me', true)
            from platform.feature_flag x where x.key = p_key);
end $$;

-- ===== api.flag_history =====
-- p_key is a flag key, or 'seller_switch:cod' / 'seller_switch:self_delivery'. Keyset on the audit row id.
create function api.flag_history(p_key text, p_limit int default 20, p_after bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_rows  jsonb;
  v_more  boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('flags.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_key is null or (p_key not like 'seller_switch:%' and not exists (select 1 from platform.feature_flag where key = p_key))
     or (p_key like 'seller_switch:%' and p_key not in ('seller_switch:cod', 'seller_switch:self_delivery')) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  with h as (
    select a.id, a.at, a.reason, a.before, a.after, a.actor_id, a.action, a.target_id
      from audit.audit_log a
     where ((p_key not like 'seller_switch:%' and a.target_type = 'feature_flag' and a.target_id = p_key)
         or (p_key like 'seller_switch:%' and a.target_type = 'seller_switch' and a.action like 'seller_switch.%'
             and a.after ->> 'switch' = substr(p_key, 15)))
       and (p_after is null or a.id < p_after)
     order by a.id desc
     limit v_limit + 1)
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'at', x.at, 'reason', x.reason, 'before', x.before, 'after', x.after,
                                               'by_me', x.actor_id = v_uid) order by x.id desc) filter (where x.rn <= v_limit), '[]'::jsonb),
         bool_or(x.rn > v_limit)
    into v_rows, v_more
    from (select h.*, row_number() over (order by h.id desc) as rn from h) x;
  return jsonb_build_object('items', v_rows, 'next_after',
           case when coalesce(v_more, false) then (select min((e ->> 'id')::bigint) from jsonb_array_elements(v_rows) e) end);
end $$;

-- ===== api.seller_switch_list =====
create function api.seller_switch_list(p_switch text, p_limit int default 25, p_after timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_rows  jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('flags.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_switch is null or p_switch not in ('cod', 'self_delivery') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('seller_id', x.seller_id, 'seller_name', x.display_name, 'reason', x.reason,
                                               'since', x.created_at) order by x.created_at desc, x.seller_id), '[]'::jsonb)
    into v_rows
    from (select s.seller_id, sel.display_name, s.reason, s.created_at
            from platform.seller_switch s join parties.seller sel on sel.id = s.seller_id
           where s.switch = p_switch and (p_after is null or s.created_at < p_after)
           order by s.created_at desc, s.seller_id limit v_limit) x;
  return jsonb_build_object('items', v_rows);
end $$;

-- ===== api.seller_switch_set =====
create function api.seller_switch_set(p_switch text, p_seller_id uuid, p_on boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_reason  text := btrim(coalesce(p_reason, ''));
  v_changed boolean := false;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('flags.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_switch is null or p_switch not in ('cod', 'self_delivery') or p_seller_id is null or p_on is null
     or char_length(v_reason) not between 1 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if not exists (select 1 from parties.seller where id = p_seller_id) then raise exception 'not_found' using errcode = 'P0001'; end if;

  if p_on then
    insert into platform.seller_switch (switch, seller_id, reason, created_by) values (p_switch, p_seller_id, v_reason, v_uid)
      on conflict do nothing;
    v_changed := found;
  else
    delete from platform.seller_switch where switch = p_switch and seller_id = p_seller_id;
    v_changed := found;
  end if;

  if v_changed then
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, before, after, request_id)
    values (v_uid, 'staff', case when p_on then 'seller_switch.apply' else 'seller_switch.lift' end, 'seller_switch',
            p_switch || ':' || p_seller_id::text, v_reason,
            jsonb_build_object('applied', not p_on), jsonb_build_object('applied', p_on, 'switch', p_switch, 'seller_id', p_seller_id),
            nullif(current_setting('app.request_id', true), ''));
  end if;
  return jsonb_build_object('switch', p_switch, 'seller_id', p_seller_id, 'applied', p_on, 'changed', v_changed);
end $$;

-- ===== api.get_site_notice (PUBLIC) =====
create function api.get_site_notice() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f platform.feature_flag%rowtype;
begin
  select * into f from platform.feature_flag where key = 'banner.maintenance';
  if not found or not f.enabled or f.payload is null or nullif(btrim(f.payload ->> 'en'), '') is null then
    return jsonb_build_object('active', false, 'text', jsonb_build_object('en', null, 'hi', null));
  end if;
  return jsonb_build_object('active', true,
    'text', jsonb_build_object('en', f.payload ->> 'en', 'hi', nullif(btrim(f.payload ->> 'hi'), '')));
exception when others then
  return jsonb_build_object('active', false, 'text', jsonb_build_object('en', null, 'hi', null));
end $$;

alter function api.flags_list()                                   owner to postgres;
alter function api.flag_set(text, boolean, int, text, jsonb)      owner to postgres;
alter function api.flag_history(text, int, bigint)                owner to postgres;
alter function api.seller_switch_list(text, int, timestamptz)     owner to postgres;
alter function api.seller_switch_set(text, uuid, boolean, text)   owner to postgres;
alter function api.get_site_notice()                              owner to postgres;
revoke all on function api.flags_list(), api.flag_set(text, boolean, int, text, jsonb), api.flag_history(text, int, bigint),
  api.seller_switch_list(text, int, timestamptz), api.seller_switch_set(text, uuid, boolean, text), api.get_site_notice()
  from public, anon, authenticated, service_role;
grant execute on function api.flags_list(), api.flag_set(text, boolean, int, text, jsonb), api.flag_history(text, int, bigint),
  api.seller_switch_list(text, int, timestamptz), api.seller_switch_set(text, uuid, boolean, text) to authenticated;
grant execute on function api.get_site_notice() to anon, authenticated;

-- ===== parties.delivery_offer: the per-seller SELF switch (latest text: 0109; the only change is the marked block) =====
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

  if v_self then v_offered := array_append(v_offered, 'SELF'); end if;
  if v_pickup then v_offered := array_append(v_offered, 'PICKUP'); end if;
  v_rec := case when v_self then 'SELF' when v_pickup then 'PICKUP' end;
  if v_rec is null then
    v_reason := coalesce(v_self_reason,
                         case when v_has and 'HYPERLOCAL' = any (d.modes) then 'hyperlocal_only' else 'no_delivery_set_up' end);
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
    'earliest_day', v_first, 'last_day', case when v_self then v_first + v_win end);
end $$;
