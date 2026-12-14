-- 0091_delivery_radius_guard
-- Source: docs/03-PRD.md 5.1 (SELF proof = customer OTP + GPS and time stamp; the GPS is evidence, not a gate), docs/04 6.5 (OTP + GPS within ~200 m favours
-- the seller in a "not received" dispute), docs/DBSCHEMA.md 6 (parties.customer_address.geo), 11.4, 15, 29.1 (C-93, which corrects C-72 and C-86).
-- Depends on 0006 (customer_address), 0011 (oms.order), 0037 (address RPCs), 0064/0068/0077/0078 (privacy hooks), 0071 (delivery_proof), 0088 (confirm).
--
-- The radius check is a FLAG, never a gate: api.seller_confirm_delivery still succeeds in every case. It records how far the seller's GPS fix was from the
-- customer's drop-off pin, and a verdict, as dispute evidence.
--   1. The pin. The customer may pin the delivery spot with the browser's location when saving an address (api.save_address gains p_lat, p_lng,
--      p_geo_accuracy_m, p_clear_geo). It is optional; checkout never depends on it. Stored on the address with accuracy, server capture time and source.
--      No geocoding vendor: nothing converts text to coordinates (PHASES P0-15 is open). Non-finite values, (0,0) and points outside a box around India
--      are refused (invalid_input, detail geo). api.list_my_addresses returns has_geo, never the coordinates.
--   2. The order's copy. NOT in the ship_to snapshot (a legal-retention document; precise home coordinates stay out of it). A separate table
--      oms.order_dropoff_point (one row per order, no client grant, definer functions only) is kept by an AFTER INSERT OR UPDATE OF ship_to trigger on
--      oms."order": it copies the pin of the address named by ship_to.address_id, and deletes the row when that address has no pin. place_order, the prepaid
--      path and change_my_order_address are NOT touched; the trigger covers all three and an address change can never leave the old pin attached.
--      Editing a saved address later does not move an existing order's pin. A pin added to an address AFTER an order was placed is not picked up.
--   3. The verdict. logistics.delivery_proof gains radius_check (within | outside | no_dropoff | no_gps | not_configured) and radius_m_applied.
--      distance_to_dropoff_m is computed whenever both points exist, whatever the config. Only the verdict depends on delivery.proof_radius_m
--      (global config, whole metres 1..100000; NO default and no row = not_configured; the ~200 m in the docs is a suggestion pending the client).
--      Precedence: no_gps, then no_dropoff, then not_configured, then within / outside. SELF only: a PICKUP handover happens at the shop, so the
--      customer's address is not the place to compare and radius_check stays null. Proofs written before this migration also have null.
--      The seller never gets the verdict, the distance or any customer coordinate (seller_shipment_json is unchanged: gps_recorded only). The audit row
--      carries the verdict and the distance, never a coordinate.
--   4. Privacy centre. build_export gains the address pins and the order pins; erase_user deletes the order pins (addresses, and with them their pins, are
--      already deleted in step 1). The retention period of the pin is [TBD, client] (PHASES 15 #34); none is invented.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The pin on the saved address
-- ---------------------------------------------------------------------------------------------------------------------
alter table parties.customer_address
  add column geo_accuracy_m  int check (geo_accuracy_m is null or geo_accuracy_m >= 0),
  add column geo_captured_at timestamptz,
  add column geo_source      text check (geo_source is null or geo_source = 'browser_geolocation'),
  add constraint customer_address_geo_meta check (geo is not null or (geo_accuracy_m is null and geo_captured_at is null and geo_source is null));

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The order's own copy of the drop-off pin
-- ---------------------------------------------------------------------------------------------------------------------
create table oms.order_dropoff_point (
  order_id    uuid primary key references oms."order"(id) on delete restrict,
  geo         extensions.geography(Point, 4326) not null,
  accuracy_m  int check (accuracy_m is null or accuracy_m >= 0),
  captured_at timestamptz not null,
  source      text not null check (source = 'browser_geolocation'),
  updated_at  timestamptz not null default now()
);
alter table oms.order_dropoff_point enable row level security;          -- no policy and no grant: only definer functions read or write it
alter table oms.order_dropoff_point owner to r_oms;
revoke all on oms.order_dropoff_point from public, anon, authenticated, service_role;

-- The module boundary: oms never reads parties tables. parties exposes ONE narrow definer function, executable by r_oms only, and the trigger
-- function is owned by r_oms like every other oms function.
create function parties.address_pin(p_address_id uuid, p_user_id uuid)
returns table (geo extensions.geography, accuracy_m int, captured_at timestamptz, source text)
language sql stable security definer set search_path = '' as $$
  select a.geo, a.geo_accuracy_m, coalesce(a.geo_captured_at, now()), coalesce(a.geo_source, 'browser_geolocation')
    from parties.customer_address a where a.id = p_address_id and a.user_id = p_user_id and a.geo is not null
$$;
revoke all on function parties.address_pin(uuid, uuid) from public, anon, authenticated, service_role;
grant usage on schema parties to r_oms;
grant usage on schema extensions to r_oms;
grant execute on function parties.address_pin(uuid, uuid) to r_oms;

create function oms.sync_order_dropoff() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_addr uuid; v_geo extensions.geography; v_acc int; v_at timestamptz; v_src text;
begin
  if tg_op = 'UPDATE' and new.ship_to is not distinct from old.ship_to then return null; end if;
  v_addr := case when new.ship_to ->> 'address_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                 then (new.ship_to ->> 'address_id')::uuid end;
  if v_addr is not null then
    select p.geo, p.accuracy_m, p.captured_at, p.source into v_geo, v_acc, v_at, v_src from parties.address_pin(v_addr, new.customer_id) p;
  end if;
  if v_geo is not null then
    insert into oms.order_dropoff_point (order_id, geo, accuracy_m, captured_at, source)
    values (new.id, v_geo, v_acc, v_at, v_src)
    on conflict (order_id) do update
       set geo = excluded.geo, accuracy_m = excluded.accuracy_m, captured_at = excluded.captured_at, source = excluded.source, updated_at = now();
  else
    delete from oms.order_dropoff_point where order_id = new.id;
  end if;
  return null;
end $$;
alter function oms.sync_order_dropoff() owner to r_oms;
create trigger sync_order_dropoff after insert or update of ship_to on oms."order"
  for each row execute function oms.sync_order_dropoff();
revoke all on function oms.sync_order_dropoff() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The verdict columns (the table stays insert-only; the value is written at insert)
-- ---------------------------------------------------------------------------------------------------------------------
alter table logistics.delivery_proof
  add column radius_check     text check (radius_check is null or radius_check in ('within', 'outside', 'no_dropoff', 'no_gps', 'not_configured')),
  add column radius_m_applied int  check (radius_m_applied is null or radius_m_applied > 0);

-- Like logistics.config_int, but with NO default: null when there is no valid approved row in force.
create function logistics.config_int_opt(p_key text, p_min int, p_max int) returns int
language sql stable security definer set search_path = '' as $$
  select (select (c.value #>> '{}')::int from platform.config_value c
           where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
             and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,6}$'
             and (c.value #>> '{}')::int between p_min and p_max
           order by lower(c.valid) desc, c.id desc limit 1)
$$;
revoke all on function logistics.config_int_opt(text, int, int) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. api.save_address (0037 text + the pin) and api.list_my_addresses (+ has_geo)
-- ---------------------------------------------------------------------------------------------------------------------
drop function api.save_address(text, text, text, text, text, text, text, text, boolean, uuid);

create function api.save_address(
  p_name         text,
  p_phone_e164   text,
  p_line1        text,
  p_line2        text,
  p_landmark     text,
  p_city         text,
  p_state_code   text,
  p_pincode      text,
  p_make_default boolean default true,
  p_address_id   uuid    default null,
  p_lat          double precision default null,
  p_lng          double precision default null,
  p_geo_accuracy_m double precision default null,
  p_clear_geo    boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid        uuid := (select auth.uid());
  v_max_live   constant int := 10;                           -- [TBD] addresses per user
  v_max_len    constant int := 120;
  v_states     constant text[] := array['01','02','03','04','05','06','07','08','09','10','11','12','13','14','15','16','17',
                                        '18','19','20','21','22','23','24','26','27','29','30','31','32','33','34','35',
                                        '36','37','38'];
  v_name       text := btrim(p_name);
  v_phone      text := btrim(p_phone_e164);
  v_line1      text := btrim(p_line1);
  v_line2      text := nullif(btrim(p_line2), '');
  v_landmark   text := nullif(btrim(p_landmark), '');
  v_city       text := btrim(p_city);
  v_state      text := btrim(p_state_code);
  v_pin        text := btrim(p_pincode);
  v_default    uuid;
  v_id         uuid;
  v_live       int;
  v_rows       int;
  v_is_default boolean;
  v_geo        extensions.geography := null;
  v_acc        int;
  v_keep       boolean;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  if v_name is null or v_name = '' or length(v_name) > v_max_len then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'name';
  end if;
  if v_line1 is null or v_line1 = '' or length(v_line1) > v_max_len then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'line1';
  end if;
  if length(v_line2) > v_max_len then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'line2';
  end if;
  if length(v_landmark) > v_max_len then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'landmark';
  end if;
  if v_city is null or v_city = '' or length(v_city) > v_max_len then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'city';
  end if;
  if v_phone is null or v_phone !~ '^\+91[6-9][0-9]{9}$' then
    raise exception 'invalid_phone' using errcode = 'P0001';
  end if;
  if v_pin is null or v_pin !~ '^[1-9][0-9]{5}$' then
    raise exception 'invalid_pincode' using errcode = 'P0001';
  end if;
  if v_state is null or not (v_state = any (v_states)) then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  -- the optional delivery pin: both coordinates or neither; finite (a NaN or infinity is outside any range), inside a box around India (this also
  -- refuses (0,0)); never together with p_clear_geo. A box, not a border: it keeps out the obvious mistakes, nothing finer.
  if p_lat is not null or p_lng is not null then
    if coalesce(p_clear_geo, false) or p_lat is null or p_lng is null
       or p_lat not between 6.0 and 37.6 or p_lng not between 68.0 and 97.6
       or (p_geo_accuracy_m is not null and p_geo_accuracy_m not between 0 and 1000000) then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'geo';
    end if;
    v_acc := case when p_geo_accuracy_m is null then null else least(round(p_geo_accuracy_m), 100000)::int end;
    v_geo := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography;
  end if;

  -- profile row (created on first use) locked: serialises the limit check and the default pointer per user
  insert into parties.customer_profile (user_id) values (v_uid) on conflict (user_id) do nothing;
  select cp.default_address_id into v_default from parties.customer_profile cp where cp.user_id = v_uid for update;

  if p_address_id is null then
    select count(*)::int into v_live from parties.customer_address a where a.user_id = v_uid and a.deleted_at is null;
    if v_live >= v_max_live then
      raise exception 'address_limit' using errcode = 'P0001';
    end if;
    v_id := gen_random_uuid();
    insert into parties.customer_address (id, user_id, name, phone_e164, line1, line2, landmark, city, state_code, pincode, geo, geo_accuracy_m, geo_captured_at, geo_source)
    values (v_id, v_uid, v_name, v_phone, v_line1, v_line2, v_landmark, v_city, v_state, v_pin,
            v_geo, v_acc, case when v_geo is not null then now() end, case when v_geo is not null then 'browser_geolocation' end);
  else
    -- an edit that sends no pin keeps the stored one, unless the place itself changed or the customer asked to remove it
    select not (coalesce(p_clear_geo, false) or a.line1 is distinct from v_line1 or a.line2 is distinct from v_line2 or a.city is distinct from v_city
                or a.state_code::text is distinct from v_state or a.pincode::text is distinct from v_pin)
      into v_keep
      from parties.customer_address a where a.id = p_address_id and a.user_id = v_uid and a.deleted_at is null;
    update parties.customer_address a
       set name = v_name, phone_e164 = v_phone, line1 = v_line1, line2 = v_line2, landmark = v_landmark,
           city = v_city, state_code = v_state, pincode = v_pin,
           geo = case when v_geo is not null then v_geo when v_keep then a.geo end,
           geo_accuracy_m = case when v_geo is not null then v_acc when v_keep then a.geo_accuracy_m end,
           geo_captured_at = case when v_geo is not null then now() when v_keep then a.geo_captured_at end,
           geo_source = case when v_geo is not null then 'browser_geolocation' when v_keep then a.geo_source end
     where a.id = p_address_id and a.user_id = v_uid and a.deleted_at is null;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'not_found' using errcode = 'P0001';
    end if;
    v_id := p_address_id;
  end if;

  -- default pointer: explicit request, the first address, a dangling pointer, or an update of the current default
  if coalesce(p_make_default, false) or v_default is null or v_default = v_id
     or not exists (select 1 from parties.customer_address a
                     where a.id = v_default and a.user_id = v_uid and a.deleted_at is null) then
    update parties.customer_profile cp set default_address_id = v_id where cp.user_id = v_uid;
    v_is_default := true;
  else
    v_is_default := false;
  end if;

  return jsonb_build_object('address_id', v_id, 'is_default', v_is_default);
end $$;

create or replace function api.list_my_addresses() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_default uuid;
  v_items   jsonb;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  select cp.default_address_id into v_default from parties.customer_profile cp where cp.user_id = v_uid;
  -- a pointer to a deleted address is not a default
  if v_default is not null and not exists (select 1 from parties.customer_address a
                                            where a.id = v_default and a.user_id = v_uid and a.deleted_at is null) then
    v_default := null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'address_id', a.id, 'name', a.name, 'phone_e164', a.phone_e164, 'line1', a.line1, 'line2', a.line2,
           'landmark', a.landmark, 'city', a.city, 'state_code', a.state_code::text, 'pincode', a.pincode::text,
           'is_default', coalesce(a.id = v_default, false), 'has_geo', a.geo is not null)
         order by coalesce(a.id = v_default, false) desc, a.name, a.id), '[]'::jsonb)
    into v_items
    from parties.customer_address a
   where a.user_id = v_uid and a.deleted_at is null;

  return jsonb_build_object('default_address_id', v_default, 'items', v_items);
end $$;

revoke all on function api.save_address(text, text, text, text, text, text, text, text, boolean, uuid, double precision, double precision, double precision, boolean) from public, anon, service_role;
grant execute on function api.save_address(text, text, text, text, text, text, text, text, boolean, uuid, double precision, double precision, double precision, boolean) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. api.seller_confirm_delivery: the 0088 text (same signature) + the radius check. The answer is unchanged: no verdict, no distance, no coordinate.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function api.seller_confirm_delivery(p_shipment_id uuid, p_code text, p_gps jsonb default null, p_handed_to text default null,
                                            p_captured_at timestamptz default null, p_photo_path text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); s oms.shipment%rowtype; c logistics.delivery_code%rowtype; v_from text; v_to text;
  v_max int := logistics.config_int('delivery.code_max_attempts', 1, 10, 5);
  v_lock int := logistics.config_int('delivery.code_lock_minutes', 1, 1440, 30);
  v_lat numeric; v_lng numeric; v_acc int; v_point extensions.geography := null; v_who text := nullif(btrim(coalesce(p_handed_to, '')), '');
  v_at timestamptz := coalesce(p_captured_at, now()); v_media uuid := null; v_full text;
  v_drop extensions.geography := null; v_dist int := null; v_radius int := null; v_check text := null;
begin
  s := parties.lock_seller_shipment(p_shipment_id);
  if s.delivery_mode not in ('SELF', 'PICKUP') then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  v_from := case s.delivery_mode when 'SELF' then 'out_for_delivery' else 'ready_for_pickup' end;
  v_to   := case s.delivery_mode when 'SELF' then 'delivered' else 'picked_up_by_customer' end;
  select * into c from logistics.delivery_code where shipment_id = s.id for update;

  -- a retry of a confirmation that already went through answers the same way and writes nothing
  if s.status = v_to and found and c.verified_at is not null then
    return jsonb_build_object('ok', true, 'shipment', parties.seller_shipment_json(s.id));
  end if;
  if s.status <> v_from then raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status; end if;
  if not found then raise exception 'code_not_issued' using errcode = 'P0001'; end if;
  if p_code is null or p_code !~ '^[0-9]{6}$' or (v_who is not null and char_length(v_who) > 100) or v_at > now() + interval '5 minutes' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_photo_path is not null then
    if p_photo_path !~ '^sellers/[0-9a-f-]{36}/shipments/[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$'
       or split_part(p_photo_path, '/', 2) <> s.seller_id::text or split_part(p_photo_path, '/', 4) <> s.id::text
       or not exists (select 1 from storage.objects o where o.bucket_id = 'delivery-proof' and o.name = p_photo_path) then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
  end if;
  if p_gps is not null then
    if jsonb_typeof(p_gps) <> 'object' or coalesce(jsonb_typeof(p_gps -> 'lat'), '') <> 'number' or coalesce(jsonb_typeof(p_gps -> 'lng'), '') <> 'number'
       or (p_gps ? 'accuracy_m' and jsonb_typeof(p_gps -> 'accuracy_m') <> 'number') then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    v_lat := (p_gps ->> 'lat')::numeric; v_lng := (p_gps ->> 'lng')::numeric;
    v_acc := case when p_gps ? 'accuracy_m' then least(round((p_gps ->> 'accuracy_m')::numeric), 100000)::int end;
    if v_lat not between -90 and 90 or v_lng not between -180 and 180 or coalesce(v_acc, 0) < 0 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_point := extensions.st_setsrid(extensions.st_makepoint(v_lng::float8, v_lat::float8), 4326)::extensions.geography;
  end if;

  if c.locked_until is not null and c.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'code_locked', 'attempts_left', 0, 'locked_until', c.locked_until);
  end if;
  if c.code <> p_code then
    if c.attempts + 1 >= v_max then
      update logistics.delivery_code set attempts = 0, locked_until = now() + make_interval(mins => v_lock) where shipment_id = s.id;
    else
      update logistics.delivery_code set attempts = attempts + 1 where shipment_id = s.id;
    end if;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'seller', 'logistics.delivery_code.wrong', 'oms.shipment', s.id::text, nullif(current_setting('app.request_id', true), ''),
            null, jsonb_build_object('attempt', c.attempts + 1, 'locked', c.attempts + 1 >= v_max));
    if c.attempts + 1 >= v_max then
      return jsonb_build_object('ok', false, 'error', 'code_locked', 'attempts_left', 0, 'locked_until', now() + make_interval(mins => v_lock));
    end if;
    return jsonb_build_object('ok', false, 'error', 'code_invalid', 'attempts_left', v_max - (c.attempts + 1), 'locked_until', null);
  end if;

  if p_photo_path is not null then
    v_full := 'delivery-proof/' || p_photo_path;
    select id into v_media from catalog.media where storage_path = v_full and owner_type = 'shipment';
    if not found then
      v_media := gen_random_uuid();
      insert into catalog.media (id, owner_type, owner_id, kind, storage_path, status) values (v_media, 'shipment', s.id, 'image', v_full, 'ready');
    end if;
  end if;
  -- the radius check: evidence only, it never stops the confirmation (SELF only: a pickup happens at the shop)
  if s.delivery_mode = 'SELF' then
    select d.geo into v_drop from oms.order_dropoff_point d where d.order_id = s.order_id;
    if v_point is not null and v_drop is not null then v_dist := round(extensions.st_distance(v_point, v_drop))::int; end if;
    v_radius := logistics.config_int_opt('delivery.proof_radius_m', 1, 100000);
    v_check := case when v_point is null then 'no_gps' when v_drop is null then 'no_dropoff' when v_radius is null then 'not_configured'
                    when v_dist <= v_radius then 'within' else 'outside' end;
  end if;
  insert into logistics.delivery_proof (shipment_id, method, otp_verified, code_kind, gps_point, gps_accuracy_m, handed_to, confirmed_by, captured_at, photo_media_id,
                                        distance_to_dropoff_m, radius_check, radius_m_applied)
  values (s.id, case when v_media is null then 'otp' else 'otp_photo' end, true, c.kind, v_point, v_acc, v_who, v_uid, v_at, v_media,
          v_dist, v_check, case when v_check in ('within', 'outside') then v_radius end);
  update logistics.delivery_code set verified_at = now(), attempts = 0, locked_until = null where shipment_id = s.id;
  perform parties.seller_step(s, v_to, 'shipment.' || v_to);
  update oms.shipment set delivered_at = now() where id = s.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'logistics.delivery.confirmed', 'oms.shipment', s.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', s.status), jsonb_build_object('status', v_to, 'gps_recorded', v_point is not null, 'photo_recorded', v_media is not null,
                             'radius_check', v_check, 'distance_m', v_dist));
  return jsonb_build_object('ok', true, 'shipment', parties.seller_shipment_json(s.id));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Privacy centre hooks. Same signature, owner and grants; each function is the 0078 text with the pin added.
--    Any later change to either function must start from THIS text (0091), not from 0064, 0068, 0077 or 0078.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function compliance.build_export(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_r     compliance.data_export_request%rowtype;
  v_phone text;
  v_out   jsonb;
begin
  select * into v_r from compliance.data_export_request e where e.id = p_request_id and e.status = 'building';
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select u.phone into v_phone from auth.users u where u.id = v_r.user_id;
  select jsonb_build_object(
    'generated_at', now(),
    'profile', (select jsonb_build_object('display_name', p.display_name, 'email', p.email, 'status', p.status, 'created_at', p.created_at)
                  from identity.user_profile p where p.user_id = v_r.user_id),
    'phone_e164', case when v_phone is null then null else '+' || ltrim(v_phone, '+') end,
    'addresses', coalesce((select jsonb_agg(jsonb_build_object(
                    'name', a.name, 'phone_e164', a.phone_e164, 'line1', a.line1, 'line2', a.line2, 'landmark', a.landmark,
                    'city', a.city, 'state_code', a.state_code::text, 'pincode', a.pincode::text,
                    'is_default', a.id = cp.default_address_id,
                    'delivery_pin', case when a.geo is null then null else jsonb_build_object(
                       'lat', extensions.st_y(a.geo::extensions.geometry), 'lng', extensions.st_x(a.geo::extensions.geometry),
                       'accuracy_m', a.geo_accuracy_m, 'captured_at', a.geo_captured_at, 'source', a.geo_source) end) order by a.name, a.id)
                  from parties.customer_address a
                  left join parties.customer_profile cp on cp.user_id = a.user_id
                 where a.user_id = v_r.user_id and a.deleted_at is null), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
                    'order_no', o.order_no, 'status', o.status, 'payment_method', o.payment_method, 'placed_at', o.placed_at,
                    'ship_to', o.ship_to - 'address_id',
                    'delivery_pin', (select jsonb_build_object('lat', extensions.st_y(d.geo::extensions.geometry), 'lng', extensions.st_x(d.geo::extensions.geometry),
                                'accuracy_m', d.accuracy_m, 'captured_at', d.captured_at, 'source', d.source)
                                from oms.order_dropoff_point d where d.order_id = o.id),
                    'totals', jsonb_build_object('items_paise', o.items_total_paise, 'delivery_fee_paise', o.delivery_fee_paise,
                                                 'cod_fee_paise', o.cod_fee_paise, 'round_off_paise', o.round_off_paise,
                                                 'grand_total_paise', o.grand_total_paise),
                    'items', (select coalesce(jsonb_agg(jsonb_build_object(
                                'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'), 'qty', i.qty,
                                'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise,
                                'seller_legal_name', i.seller_legal_name) order by i.line_no), '[]'::jsonb)
                                from oms.order_item i where i.order_id = o.id),
                    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('number', v.number, 'status', v.status, 'issued_at', v.issued_at,
                                'total_paise', v.total_paise) order by v.issued_at), '[]'::jsonb)
                                from tax.invoice v where v.order_id = o.id and v.doc_type in ('INV', 'BOS', 'SIM')),
                    'refunds', (select coalesce(jsonb_agg(jsonb_build_object('amount_paise', r.amount_paise, 'status', r.status,
                                'reason', r.reason, 'initiated_at', r.initiated_at, 'processed_at', r.processed_at) order by r.initiated_at), '[]'::jsonb)
                                from payments.refund r join payments.payment_intent pi on pi.id = r.intent_id where pi.order_id = o.id))
                  order by o.placed_at desc)
                  from oms."order" o where o.customer_id = v_r.user_id), '[]'::jsonb),
    'wishlist', coalesce((select jsonb_agg(jsonb_build_object('title', p.title, 'saved_at', w.created_at) order by w.created_at desc, w.product_id)
                  from growth.wishlist_item w join catalog.product p on p.id = w.product_id where w.user_id = v_r.user_id), '[]'::jsonb),
    'recently_viewed', coalesce((select jsonb_agg(jsonb_build_object('title', p.title, 'viewed_at', rv0.viewed_at) order by rv0.viewed_at desc, rv0.product_id)
                  from growth.recently_viewed_item rv0 join catalog.product p on p.id = rv0.product_id where rv0.user_id = v_r.user_id), '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'rating', rv.rating, 'title', rv.title, 'body', rv.body,
                    'language', rv.language, 'status', rv.status, 'seller_reply', rv.seller_reply, 'created_at', rv.created_at)
                    order by rv.created_at desc, rv.id)
                  from reviews.review rv join catalog.product p on p.id = rv.product_id where rv.customer_id = v_r.user_id), '[]'::jsonb),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'body', q.body, 'status', q.status, 'created_at', q.created_at)
                    order by q.created_at desc, q.id)
                  from reviews.question q join catalog.product p on p.id = q.product_id where q.customer_id = v_r.user_id), '[]'::jsonb),
    'answers', coalesce((select jsonb_agg(jsonb_build_object('type', a.answerer_type, 'body', a.body, 'status', a.status, 'created_at', a.created_at)
                    order by a.created_at desc, a.id)
                  from reviews.answer a where a.answered_by = v_r.user_id), '[]'::jsonb),
    'consents', coalesce((select jsonb_agg(jsonb_build_object('purpose', c.purpose, 'status', c.status, 'recorded_at', c.recorded_at,
                    'source', c.source, 'channel', c.channel) order by c.id)
                  from compliance.consent_record c where c.user_id = v_r.user_id), '[]'::jsonb))
    into v_out;
  perform compliance.audit(v_r.user_id, 'compliance.export.build', 'compliance.data_export_request', v_r.id::text, null, null);
  return v_out;
end $$;

create or replace function compliance.erase_user(p_request_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_r   compliance.erasure_request%rowtype;
  v_why text[];
  v_p   text;
begin
  select * into v_r from compliance.erasure_request e where e.id = p_request_id and e.status in ('pending', 'processing') for update;
  if not found then
    return false;                                                  -- cancelled, completed or unknown: nothing to do
  end if;
  v_why := compliance.erasure_blockers(v_r.user_id);
  if cardinality(v_why) > 0 then
    update compliance.erasure_request set last_block_reasons = v_why, attempts = attempts + 1 where id = v_r.id;
    return false;
  end if;
  update compliance.erasure_request set status = 'processing', last_block_reasons = null, attempts = attempts + 1 where id = v_r.id;

  -- 0. the drop-off pin of every order (the order and its ship_to snapshot stay; the precise point goes)
  delete from oms.order_dropoff_point where order_id in (select o.id from oms."order" o where o.customer_id = v_r.user_id);
  -- 1. saved addresses (and with them their pins) and the default pointer (orders keep their own ship_to snapshot)
  delete from parties.customer_address where user_id = v_r.user_id;
  update parties.customer_profile set default_address_id = null, marketing_opt_in = false where user_id = v_r.user_id;
  -- 2. marketing and other consents: a withdrawal row for every purpose still granted (the ledger itself is kept)
  insert into compliance.consent_record (user_id, purpose, status, channel, source, proof)
  select c.user_id, c.purpose, 'withdrawn', 'erasure', 'system', jsonb_build_object('erasure_request', v_r.id)
    from compliance.consent_current c where c.user_id = v_r.user_id and c.status = 'granted';
  -- 2b. the saved list (wishlist)
  delete from growth.wishlist_item where user_id = v_r.user_id;
  -- 2b2. browsing history (recently viewed)
  delete from growth.recently_viewed_item where user_id = v_r.user_id;
  -- 2c. reviews, questions, answers: the words go, the rating stays (anonymised: the profile below becomes a tombstone).
  --     Rows are updated, not deleted, so the product's published aggregate is unchanged and a seller reply stays attached to
  --     a rating. A placeholder keeps the length checks of the question and answer tables satisfied.
  update reviews.review set title = null, body = null, media_ids = '{}', version = version + 1
   where customer_id = v_r.user_id and (title is not null or body is not null or cardinality(media_ids) > 0);
  update reviews.question set body = '[removed]', version = version + 1 where customer_id = v_r.user_id and body <> '[removed]';
  update reviews.answer set body = '[removed]', version = version + 1 where answered_by = v_r.user_id and body <> '[removed]';
  -- 3. open carts (the customer's own, not orders)
  delete from cart.cart_item where cart_id in (select id from cart.cart where user_id = v_r.user_id);
  delete from cart.cart where user_id = v_r.user_id;
  -- 4. profile fields; the row stays as a tombstone with status erased
  insert into identity.user_profile (user_id, status) values (v_r.user_id, 'erased')
  on conflict (user_id) do update
     set display_name = null, email = null, phone_e164 = null, status = 'erased', version = identity.user_profile.version + 1, updated_at = now();
  -- 5. data exports: a ready file expires now (the worker deletes the file), a queued one fails
  update compliance.data_export_request set expires_at = now() where user_id = v_r.user_id and status = 'ready' and expires_at > now();
  update compliance.data_export_request set status = 'failed', error_code = 'user_erased' where user_id = v_r.user_id and status in ('requested', 'building');
  -- 6. the login: the old identity can no longer sign in, and the phone is free for a fresh account
  update auth.users
     set phone = null, email = null, banned_until = now() + interval '100 years', raw_user_meta_data = '{}'::jsonb, raw_app_meta_data = '{}'::jsonb,
         phone_change = '', email_change = '', confirmation_token = '', recovery_token = '', email_change_token_new = '',
         email_change_token_current = '', phone_change_token = '', reauthentication_token = '',
         phone_confirmed_at = null, email_confirmed_at = null, last_sign_in_at = null, updated_at = now()
   where id = v_r.user_id;
  delete from auth.one_time_tokens where user_id = v_r.user_id;
  -- search history: the free-text query may hold what the person typed (P3); unlink and blank it
  update search.query_log set user_id = null, session_hash = null, query = '' where user_id = v_r.user_id;
  delete from auth.sessions where user_id = v_r.user_id;            -- refresh tokens cascade
  delete from auth.refresh_tokens where user_id = v_r.user_id::text;
  delete from auth.identities where user_id = v_r.user_id;
  delete from auth.mfa_factors where user_id = v_r.user_id;

  update compliance.erasure_request set status = 'completed', completed_at = now(), last_error = null where id = v_r.id;
  perform compliance.audit(v_r.user_id, 'compliance.erasure.complete', 'compliance.erasure_request', v_r.id::text, null, null);
  perform platform.emit_outbox_event('user', v_r.user_id::text, 'user.erased', jsonb_build_object('user_id', v_r.user_id, 'request_id', v_r.id), null);
  return true;
end $$;
