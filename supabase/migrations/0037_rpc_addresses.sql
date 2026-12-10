-- 0037_rpc_addresses
-- Source: docs/05-system-design.md section 28 step 2 (checkout needs a ship-to address), docs/DBSCHEMA.md section 6
-- (parties.customer_address / customer_profile), 4.7 (writes only through RPCs), PRD 5.2 (checkout).
-- Depends on 0004 (api schema pattern), 0006 (customer tables) and 0031 (api.place_order reads these rows).
--
-- Customer delivery-address RPCs, schema `api`:
--   api.save_address(...)        create or update one of the caller's addresses, optionally make it the default
--   api.list_my_addresses()      the caller's live addresses, default first
--   api.delete_my_address(uuid)  soft delete (deleted_at), clears the default pointer if it pointed here
-- The caller is ALWAYS (select auth.uid()); no user id is accepted as a parameter. SECURITY DEFINER, owned by the migrating
-- role (postgres, member of r_parties, which owns the tables), search_path empty, everything schema-qualified.
-- EXECUTE: authenticated only. Nothing is exposed to anon.
--
-- Personal data (DPDP): no RAISE NOTICE / logging of address content; error DETAIL carries only a FIELD NAME.
--
-- Error codes (SQLSTATE P0001, message = stable code):
--   forbidden (no signed-in user), invalid_input (DETAIL = field: name, line1, line2, landmark, city),
--   invalid_phone, invalid_pincode, invalid_state, not_found (update of a missing / foreign / deleted address),
--   address_limit (more than 10 live addresses).
--
-- DECISIONS where the spec is silent:
--   * State codes: DBSCHEMA stores state_code char(2) with no reference table or CHECK (sellers too). Addresses are
--     validated against the GST state codes a delivery can use: 01-24, 26, 27, 29-38. Excluded on purpose: 25 (Daman and
--     Diu, merged into 26), 28 (Andhra Pradesh before the 2014 split, replaced by 37), 97 (other territory) and 99 (centre
--     jurisdiction). The storefront list (features/checkout/india-states.ts) carries the same set.
--   * Limit: 10 live addresses per user [TBD, my default]. Updating never counts against the limit.
--   * Length bound: 120 characters for name, line1, line2, landmark and city.
--   * customer_address has no created_at column, so "newest first" cannot be honoured: the list is default first, then
--     by name and id (stable). Adding a timestamp would be a table change outside this migration.
--   * Writes lock the caller's customer_profile row (created on first use) so the limit check and the default pointer
--     cannot race between two concurrent saves.
--   * Updating the address that is currently the default keeps it the default even when p_make_default is false.
--   * Text inputs are trimmed; a blank line2 / landmark is stored as null.
set lock_timeout = '5s';

-- =====================================================================================================================
-- api.save_address -> {address_id, is_default}
-- =====================================================================================================================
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
  p_address_id   uuid    default null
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

  -- profile row (created on first use) locked: serialises the limit check and the default pointer per user
  insert into parties.customer_profile (user_id) values (v_uid) on conflict (user_id) do nothing;
  select cp.default_address_id into v_default from parties.customer_profile cp where cp.user_id = v_uid for update;

  if p_address_id is null then
    select count(*)::int into v_live from parties.customer_address a where a.user_id = v_uid and a.deleted_at is null;
    if v_live >= v_max_live then
      raise exception 'address_limit' using errcode = 'P0001';
    end if;
    v_id := gen_random_uuid();
    insert into parties.customer_address (id, user_id, name, phone_e164, line1, line2, landmark, city, state_code, pincode)
    values (v_id, v_uid, v_name, v_phone, v_line1, v_line2, v_landmark, v_city, v_state, v_pin);
  else
    update parties.customer_address a
       set name = v_name, phone_e164 = v_phone, line1 = v_line1, line2 = v_line2, landmark = v_landmark,
           city = v_city, state_code = v_state, pincode = v_pin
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

-- =====================================================================================================================
-- api.list_my_addresses -> {default_address_id, items:[...]}
-- =====================================================================================================================
create function api.list_my_addresses() returns jsonb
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
           'is_default', coalesce(a.id = v_default, false))
         order by coalesce(a.id = v_default, false) desc, a.name, a.id), '[]'::jsonb)
    into v_items
    from parties.customer_address a
   where a.user_id = v_uid and a.deleted_at is null;

  return jsonb_build_object('default_address_id', v_default, 'items', v_items);
end $$;

-- =====================================================================================================================
-- api.delete_my_address -> true when an address was deleted, false when there was nothing to delete (idempotent)
-- =====================================================================================================================
create function api.delete_my_address(p_address_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := (select auth.uid());
  v_rows int;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_address_id is null then
    return false;
  end if;

  -- same lock order as save_address: profile row first
  perform 1 from parties.customer_profile cp where cp.user_id = v_uid for update;

  update parties.customer_address a set deleted_at = now()
   where a.id = p_address_id and a.user_id = v_uid and a.deleted_at is null;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return false;
  end if;

  update parties.customer_profile cp set default_address_id = null
   where cp.user_id = v_uid and cp.default_address_id = p_address_id;
  return true;
end $$;

-- =====================================================================================================================
-- Privileges: authenticated only
-- =====================================================================================================================
revoke all on function api.save_address(text, text, text, text, text, text, text, text, boolean, uuid) from public, anon, service_role;
revoke all on function api.list_my_addresses()          from public, anon, service_role;
revoke all on function api.delete_my_address(uuid)      from public, anon, service_role;
grant execute on function api.save_address(text, text, text, text, text, text, text, text, boolean, uuid) to authenticated;
grant execute on function api.list_my_addresses()       to authenticated;
grant execute on function api.delete_my_address(uuid)   to authenticated;
