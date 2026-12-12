-- 0061_delivery_settings
-- Source: docs/03-PRD.md section 11 (Delivery settings: self-delivery on or off, a flat fee capped by Korza, store pickup with hours),
-- 5.9 (delivery modes), docs/DBSCHEMA.md 6 (parties.seller_delivery_settings), 29.1 (C-60). Depends on 0006, 0053 (idempotency helpers), 0057 (guard_seller).
--
--   api.get_delivery_settings(p_seller_id default null) -> jsonb   the caller's settings, the Korza fee cap if one is configured, can_edit
--   api.set_delivery_settings(p_seller_id, p_expected_version, p_patch, p_idempotency_key) -> jsonb
--     patch keys: self_enabled (bool), pickup_enabled (bool), self_fee_paise (int or null), self_free_above_paise (int or null),
--                 pickup_hours ({mon..sun: null | {open:"HH:MM", close:"HH:MM"}} or null)
-- The seller turns SELF and PICKUP on or off. HYPERLOCAL and COURIER entries in `modes` belong to the platform and are never touched here.
-- The Korza cap on the SELF fee is config 'delivery.self_fee_cap_paise' (global, approved, in force). It is [TBD] with the client (PHASES decision 5):
-- NO row means NO cap, nothing is invented. When a row exists, a fee above it is refused (fee_above_cap).
-- Not built here: the delivery area drawn on a map (self_delivery_zone polygons), distance bands, cut-off time and slots (no columns, [TBD]),
-- COD limit and deposit (their own feature), and charging the fee at checkout (the fee engine is not built).
set lock_timeout = '5s';

create function parties.self_fee_cap() returns bigint
language sql stable security definer set search_path = '' as $$
  select (c.value #>> '{}')::bigint
    from platform.config_value c
   where c.key = 'delivery.self_fee_cap_paise' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
     and jsonb_typeof(c.value) = 'number'
   order by lower(c.valid) desc, c.id desc limit 1
$$;
revoke all on function parties.self_fee_cap() from public, anon, authenticated;

create function parties.delivery_settings_json(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare d parties.seller_delivery_settings%rowtype; v_status text;
begin
  select * into d from parties.seller_delivery_settings where seller_id = p_seller_id;
  select status into v_status from parties.seller where id = p_seller_id;
  return jsonb_build_object(
    'seller_id', p_seller_id,
    'self_enabled', coalesce('SELF' = any (d.modes), false),
    'pickup_enabled', coalesce('PICKUP' = any (d.modes), false),
    'self_fee_paise', d.self_fee_paise, 'self_free_above_paise', d.self_free_above_paise,
    'pickup_hours', d.pickup_hours,
    'self_fee_cap_paise', parties.self_fee_cap(),
    'zone_count', (select count(*) from parties.self_delivery_zone z where z.seller_id = p_seller_id and z.active),
    'has_pickup_address', exists (select 1 from parties.seller_warehouse w where w.seller_id = p_seller_id and w.active),
    'version', coalesce(d.version, 0),
    'can_edit', v_status in ('approved', 'live', 'warned'));
end $$;
revoke all on function parties.delivery_settings_json(uuid) from public, anon, authenticated;

create function api.get_delivery_settings(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[]; v_id uuid := p_seller_id;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
  if v_id is null then
    if cardinality(v_ids) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
    if cardinality(v_ids) > 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_id := v_ids[1];
  elsif not (v_id = any (v_ids)) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return parties.delivery_settings_json(v_id);
end $$;

-- "HH:MM", 00:00 to 23:59
create function parties.valid_pickup_hours(p jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare k text; v jsonb; open_n text; close_n text; n_open int := 0;
begin
  if jsonb_typeof(p) <> 'object' then return false; end if;
  for k, v in select * from jsonb_each(p) loop
    if k not in ('mon','tue','wed','thu','fri','sat','sun') then return false; end if;
    if jsonb_typeof(v) = 'null' then continue; end if;
    if jsonb_typeof(v) <> 'object' then return false; end if;
    open_n := v ->> 'open'; close_n := v ->> 'close';
    if open_n is null or close_n is null or open_n !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or close_n !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or close_n <= open_n or (select count(*) from jsonb_object_keys(v)) <> 2 then
      return false;
    end if;
    n_open := n_open + 1;
  end loop;
  return n_open > 0;
end $$;
revoke all on function parties.valid_pickup_hours(jsonb) from public, anon, authenticated;

create function api.set_delivery_settings(p_seller_id uuid, p_expected_version int, p_patch jsonb, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; d parties.seller_delivery_settings%rowtype; v_exists boolean;
  v_allowed constant text[] := array['self_enabled','pickup_enabled','self_fee_paise','self_free_above_paise','pickup_hours'];
  v_key text; v_val jsonb; v_modes text[]; v_fee bigint; v_free bigint; v_hours jsonb; v_cap bigint; v_keys text[] := '{}'; v_body jsonb;
  v_self boolean; v_pickup boolean;
begin
  perform catalog.guard_seller(p_seller_id);
  if p_expected_version is null or p_expected_version < 0 or p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  for v_key in select jsonb_object_keys(p_patch) loop
    if not (v_key = any (v_allowed)) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end loop;
  v_scope := 'set_delivery_settings:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', p_seller_id, 'v', p_expected_version, 'x', p_patch)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  select * into d from parties.seller_delivery_settings where seller_id = p_seller_id for update;
  v_exists := found;
  if coalesce(d.version, 0) <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;

  v_modes := coalesce(d.modes, '{}'::text[]);
  v_fee := d.self_fee_paise; v_free := d.self_free_above_paise; v_hours := d.pickup_hours;
  for v_key, v_val in select * from jsonb_each(p_patch) loop
    if v_key in ('self_enabled', 'pickup_enabled') then
      if jsonb_typeof(v_val) <> 'boolean' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
      v_modes := array_remove(v_modes, case v_key when 'self_enabled' then 'SELF' else 'PICKUP' end);
      if (v_val #>> '{}')::boolean then v_modes := array_append(v_modes, case v_key when 'self_enabled' then 'SELF' else 'PICKUP' end); end if;
    elsif v_key in ('self_fee_paise', 'self_free_above_paise') then
      if jsonb_typeof(v_val) not in ('number', 'null') or (jsonb_typeof(v_val) = 'number' and (v_val #>> '{}') !~ '^[0-9]{1,9}$') then
        raise exception 'invalid_input' using errcode = 'P0001';
      end if;
      if v_key = 'self_fee_paise' then v_fee := (v_val #>> '{}')::bigint; else v_free := (v_val #>> '{}')::bigint; end if;
    else
      if jsonb_typeof(v_val) = 'null' then v_hours := null;
      elsif parties.valid_pickup_hours(v_val) then v_hours := v_val;
      else raise exception 'invalid_input' using errcode = 'P0001';
      end if;
    end if;
    v_keys := array_append(v_keys, v_key);
  end loop;

  v_self := 'SELF' = any (v_modes); v_pickup := 'PICKUP' = any (v_modes);
  v_cap := parties.self_fee_cap();
  if v_fee is not null and v_cap is not null and v_fee > v_cap then raise exception 'fee_above_cap' using errcode = 'P0001'; end if;
  if v_self and v_fee is null then raise exception 'fee_required' using errcode = 'P0001'; end if;
  if v_pickup and v_hours is null then raise exception 'pickup_hours_required' using errcode = 'P0001'; end if;
  if (v_self or v_pickup) and not exists (select 1 from parties.seller_warehouse w where w.seller_id = p_seller_id and w.active) then
    raise exception 'no_warehouse' using errcode = 'P0001';
  end if;

  if v_exists then
    update parties.seller_delivery_settings
       set modes = v_modes, self_fee_paise = v_fee, self_free_above_paise = v_free, pickup_hours = v_hours, version = version + 1
     where seller_id = p_seller_id;
  else
    insert into parties.seller_delivery_settings (seller_id, modes, self_fee_paise, self_free_above_paise, pickup_hours, version)
    values (p_seller_id, v_modes, v_fee, v_free, v_hours, 1);
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'parties.delivery_settings.update', 'parties.seller', p_seller_id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('modes', d.modes, 'self_fee_paise', d.self_fee_paise),
          jsonb_build_object('modes', v_modes, 'self_fee_paise', v_fee, 'keys', to_jsonb(v_keys)));
  v_body := parties.delivery_settings_json(p_seller_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

revoke all on function api.get_delivery_settings(uuid), api.set_delivery_settings(uuid, int, jsonb, text) from public, anon, service_role;
grant execute on function api.get_delivery_settings(uuid), api.set_delivery_settings(uuid, int, jsonb, text) to authenticated;
