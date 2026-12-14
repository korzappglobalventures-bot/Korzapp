-- 0082_delivery_zones_slots
-- Source: docs/03-PRD.md 5.9, 11 (delivery settings: delivery area, cut-off, slots), docs/DBSCHEMA.md 6 (parties.self_delivery_zone), 29.1 (C-85). Depends on 0061.
--
-- The STRUCTURE for a seller's own delivery area, cut-off time and delivery slots. Nothing here changes what a customer pays or when an order ships: no checkout code reads
-- zones, slots or the cut-off yet (the fee engine and serviceability are not built, C-25 f), so these are the seller's declared settings, ready to be consumed.
--   * Zones are lists of PINCODES (up to 50 per zone, 20 zones per seller), not map polygons: a map needs a mapping library and drawing UI that are not in the project.
--     parties.self_delivery_zone.polygon becomes optional and pincodes is added (a zone has one or the other). Each zone has a name, an optional fee (paise) and an
--     active flag. The zone fee obeys the same Korza cap as the flat SELF fee: config 'delivery.self_fee_cap_paise', [TBD] with the client; NO ROW = NO CAP, nothing is
--     invented, and the answer carries fee_cap_is_tbd so the screen can say so. An active pincode belongs to one active zone of a seller (pincode_in_other_zone).
--   * cut-off: seller_delivery_settings.cutoff_time (IST time of day, null = none), and slots: 1 to 6 {label, from, to} in "HH:MM", sorted and not overlapping.
--     Both are patch keys of api.set_delivery_settings (cutoff_time, slots). What the cut-off MEANS for the promise date, how many orders a slot takes and how a
--     customer picks a slot are [TBD - client].
--   api.upsert_self_delivery_zone(seller, zone, name, pincodes, fee, active, key)   create (zone null) or edit
--   api.delete_self_delivery_zone(seller, zone, key)
--   parties.delivery_settings_json (replaced): + cutoff_time, slots, zones[], fee_cap_is_tbd. api.set_delivery_settings (replaced): + the two keys. Signatures,
--   owners and grants of the replaced functions are unchanged.
-- Error codes (P0001): not_authenticated, not_found, invalid_input, stale_version, fee_above_cap, duplicate_zone, pincode_in_other_zone, too_many_zones,
-- seller_not_active, plus the existing set_delivery_settings ones.
set lock_timeout = '5s';

alter table parties.seller_delivery_settings add column cutoff_time time, add column slots jsonb;
alter table parties.self_delivery_zone alter column polygon drop not null;
alter table parties.self_delivery_zone add column pincodes text[] not null default '{}', add column created_at timestamptz not null default now();
alter table parties.self_delivery_zone add constraint self_delivery_zone_area check (polygon is not null or cardinality(pincodes) > 0);
alter table parties.self_delivery_zone add constraint self_delivery_zone_name check (char_length(name) between 2 and 60);

create or replace function parties.delivery_settings_json(p_seller_id uuid) returns jsonb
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
    'cutoff_time', to_char(d.cutoff_time, 'HH24:MI'), 'slots', d.slots,
    'fee_cap_is_tbd', parties.self_fee_cap() is null,
    'zones', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'pincodes', to_jsonb(z.pincodes), 'fee_paise', z.fee_paise, 'active', z.active)
                                        order by z.created_at, z.name, z.id) from parties.self_delivery_zone z where z.seller_id = p_seller_id), '[]'::jsonb),
    'self_fee_cap_paise', parties.self_fee_cap(),
    'zone_count', (select count(*) from parties.self_delivery_zone z where z.seller_id = p_seller_id and z.active),
    'has_pickup_address', exists (select 1 from parties.seller_warehouse w where w.seller_id = p_seller_id and w.active),
    'version', coalesce(d.version, 0),
    'can_edit', v_status in ('approved', 'live', 'warned'));
end $$;

create or replace function api.set_delivery_settings(p_seller_id uuid, p_expected_version int, p_patch jsonb, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; d parties.seller_delivery_settings%rowtype; v_exists boolean;
  v_allowed constant text[] := array['self_enabled','pickup_enabled','self_fee_paise','self_free_above_paise','pickup_hours','cutoff_time','slots'];
  v_key text; v_val jsonb; v_modes text[]; v_fee bigint; v_free bigint; v_hours jsonb; v_cap bigint; v_keys text[] := '{}'; v_body jsonb;
  v_self boolean; v_pickup boolean; v_cutoff time; v_slots jsonb; v_prev_to text; v_slot jsonb;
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
  v_fee := d.self_fee_paise; v_free := d.self_free_above_paise; v_hours := d.pickup_hours; v_cutoff := d.cutoff_time; v_slots := d.slots;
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
    elsif v_key = 'cutoff_time' then
      if jsonb_typeof(v_val) = 'null' then v_cutoff := null;
      elsif jsonb_typeof(v_val) = 'string' and (v_val #>> '{}') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then v_cutoff := (v_val #>> '{}')::time;
      else raise exception 'invalid_input' using errcode = 'P0001';
      end if;
    elsif v_key = 'slots' then
      -- null clears; otherwise 1 to 6 slots {label, from, to}, "HH:MM", from < to, sorted and not overlapping
      if jsonb_typeof(v_val) = 'null' then v_slots := null;
      else
        if jsonb_typeof(v_val) <> 'array' or jsonb_array_length(v_val) not between 1 and 6 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
        v_prev_to := null;
        for v_slot in select * from jsonb_array_elements(v_val) loop
          if jsonb_typeof(v_slot) <> 'object' or (select count(*) from jsonb_object_keys(v_slot)) <> 3
             or char_length(btrim(coalesce(v_slot ->> 'label', ''))) not between 1 and 40
             or coalesce(v_slot ->> 'from', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(v_slot ->> 'to', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
             or (v_slot ->> 'to') <= (v_slot ->> 'from') or (v_prev_to is not null and (v_slot ->> 'from') < v_prev_to) then
            raise exception 'invalid_input' using errcode = 'P0001';
          end if;
          v_prev_to := v_slot ->> 'to';
        end loop;
        v_slots := v_val;
      end if;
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
       set modes = v_modes, self_fee_paise = v_fee, self_free_above_paise = v_free, pickup_hours = v_hours, cutoff_time = v_cutoff, slots = v_slots, version = version + 1
     where seller_id = p_seller_id;
  else
    insert into parties.seller_delivery_settings (seller_id, modes, self_fee_paise, self_free_above_paise, pickup_hours, cutoff_time, slots, version)
    values (p_seller_id, v_modes, v_fee, v_free, v_hours, v_cutoff, v_slots, 1);
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'parties.delivery_settings.update', 'parties.seller', p_seller_id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('modes', d.modes, 'self_fee_paise', d.self_fee_paise),
          jsonb_build_object('modes', v_modes, 'self_fee_paise', v_fee, 'keys', to_jsonb(v_keys)));
  v_body := parties.delivery_settings_json(p_seller_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Zones
-- ---------------------------------------------------------------------------------------------------------------------
create function api.upsert_self_delivery_zone(p_seller_id uuid, p_zone_id uuid, p_name text, p_pincodes text[], p_fee_paise bigint, p_active boolean,
                                              p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; v_name text := btrim(coalesce(p_name, '')); v_pins text[]; v_cap bigint; v_id uuid; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_seller_id is null or not (p_seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))) then raise exception 'not_found' using errcode = 'P0001'; end if;
  perform catalog.guard_seller(p_seller_id);
  select coalesce(array_agg(distinct btrim(x) order by btrim(x)), '{}') into v_pins from unnest(coalesce(p_pincodes, '{}')) x;
  if char_length(v_name) not between 2 and 60 or cardinality(v_pins) not between 1 and 50 or exists (select 1 from unnest(v_pins) x where x !~ '^[1-9][0-9]{5}$')
     or (p_fee_paise is not null and (p_fee_paise < 0 or p_fee_paise > 999999999)) or p_active is null
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'upsert_self_delivery_zone:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', p_seller_id, 'z', p_zone_id, 'n', v_name, 'p', to_jsonb(v_pins), 'f', p_fee_paise, 'a', p_active)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  perform pg_advisory_xact_lock(hashtextextended('parties.zones:' || p_seller_id::text, 0));
  v_cap := parties.self_fee_cap();
  if p_fee_paise is not null and v_cap is not null and p_fee_paise > v_cap then raise exception 'fee_above_cap' using errcode = 'P0001'; end if;
  if p_zone_id is not null and not exists (select 1 from parties.self_delivery_zone z where z.id = p_zone_id and z.seller_id = p_seller_id) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if exists (select 1 from parties.self_delivery_zone z where z.seller_id = p_seller_id and lower(z.name) = lower(v_name) and z.id is distinct from p_zone_id) then
    raise exception 'duplicate_zone' using errcode = 'P0001';
  end if;
  if p_active and exists (select 1 from parties.self_delivery_zone z where z.seller_id = p_seller_id and z.active and z.id is distinct from p_zone_id and z.pincodes && v_pins) then
    raise exception 'pincode_in_other_zone' using errcode = 'P0001';
  end if;
  if p_zone_id is null then
    if (select count(*) from parties.self_delivery_zone z where z.seller_id = p_seller_id) >= 20 then raise exception 'too_many_zones' using errcode = 'P0001'; end if;
    v_id := gen_random_uuid();
    insert into parties.self_delivery_zone (id, seller_id, name, pincodes, fee_paise, active) values (v_id, p_seller_id, v_name, v_pins, p_fee_paise, p_active);
  else
    v_id := p_zone_id;
    update parties.self_delivery_zone set name = v_name, pincodes = v_pins, fee_paise = p_fee_paise, active = p_active where id = v_id;
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', case when p_zone_id is null then 'parties.delivery_zone.create' else 'parties.delivery_zone.update' end, 'parties.self_delivery_zone', v_id::text,
          nullif(current_setting('app.request_id', true), ''), null,
          jsonb_build_object('seller_id', p_seller_id, 'name', v_name, 'pincodes', cardinality(v_pins), 'fee_paise', p_fee_paise, 'active', p_active));
  v_body := parties.delivery_settings_json(p_seller_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

create function api.delete_self_delivery_zone(p_seller_id uuid, p_zone_id uuid, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; v_name text; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_seller_id is null or p_zone_id is null or not (p_seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))) then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  perform catalog.guard_seller(p_seller_id);
  v_scope := 'delete_self_delivery_zone:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', p_seller_id, 'z', p_zone_id)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  delete from parties.self_delivery_zone where id = p_zone_id and seller_id = p_seller_id returning name into v_name;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'parties.delivery_zone.delete', 'parties.self_delivery_zone', p_zone_id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('seller_id', p_seller_id, 'name', v_name), null);
  v_body := parties.delivery_settings_json(p_seller_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

revoke all on function api.upsert_self_delivery_zone(uuid, uuid, text, text[], bigint, boolean, text), api.delete_self_delivery_zone(uuid, uuid, text) from public, anon, service_role;
grant execute on function api.upsert_self_delivery_zone(uuid, uuid, text, text[], bigint, boolean, text), api.delete_self_delivery_zone(uuid, uuid, text) to authenticated;
