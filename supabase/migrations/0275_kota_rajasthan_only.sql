-- 0275_kota_rajasthan_only
-- Source: owner decision 2026-12-26 ("ye project only local Kota ke liye hi hai"). The launch city itself was already
-- decided and recorded (docs/03-PRD.md 2.1/10, "Launch city (Kota, confirmed 2026-12-21)"); this migration is the
-- first server-side enforcement of it for seller onboarding. Depends on 0053 (api.create_seller_application,
-- api.update_seller_application) and 0110 (api.set_pickup_address). Both are replaced here with their LATEST text
-- (confirmed identical to origin/main before writing this file; no later migration touches either), plus the new
-- checks below - nothing else in their bodies changes.
--
-- WHAT THIS ADDS
--   A new error code 'location_not_served' (SQLSTATE P0001, message = code), raised when:
--     - api.create_seller_application:  p_home_state_code <> '08' (Rajasthan)
--     - api.update_seller_application:  patch key 'home_state_code' <> '08', or patch key 'warehouse' whose
--                                        address.state_code <> '08' or address.city is not 'Kota' (case/space
--                                        insensitive)
--     - api.set_pickup_address:         state_code <> '08' or city is not 'Kota' (same comparison)
--   The seller app's own forms already restrict the state dropdown to Rajasthan and the city field to Kota
--   (packages/shared SERVED_LOCATIONS), so a normal user cannot reach this path; it exists so a direct API call
--   cannot create or move a seller outside the one city Korza serves today.
--
-- NOT a new business value: Kota/Rajasthan was already the client's confirmed launch city (PRD 2.1, 10); this only
-- stops onboarding and pickup-address writes that disagree with it. Widening to more cities later is a matter of
-- relaxing this same check (and packages/shared's SERVED_LOCATIONS), not a new migration shape. DBSCHEMA 29.1 C-275.
set lock_timeout = '5s';

-- =====================================================================================================================
-- api.create_seller_application (replaces 0053; adds the location_not_served check after the existing format check)
-- =====================================================================================================================
create or replace function api.create_seller_application(
  p_display_name text, p_tax_segment text, p_home_state_code text, p_idempotency_key text, p_owner_user_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb;
  v_name text := btrim(coalesce(p_display_name, '')); v_owner uuid; v_id uuid := gen_random_uuid(); v_role uuid; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if char_length(v_name) not between 3 and 60 or p_tax_segment is null or p_tax_segment not in ('A', 'B', 'C')
     or p_home_state_code is null or p_home_state_code !~ '^(0[1-9]|1[0-9]|2[0-4]|26|27|29|3[0-8])$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_home_state_code <> '08' then
    raise exception 'location_not_served' using errcode = 'P0001', detail = 'Korza serves Kota, Rajasthan only today';
  end if;
  v_scope := 'create_seller_application:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('n', v_name, 's', p_tax_segment, 'h', p_home_state_code, 'o', p_owner_user_id)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  if p_owner_user_id is null or p_owner_user_id = v_uid then
    v_owner := v_uid;                                      -- self-serve
  else
    if not (select api.has_permission('sellers.onboard_assisted')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
    if not exists (select 1 from auth.users u where u.id = p_owner_user_id) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_owner := p_owner_user_id;                            -- assisted: the seller's own account, created by the Edge Function
  end if;
  if exists (select 1 from parties.seller s where s.owner_user_id = v_owner) then
    raise exception 'already_has_store' using errcode = 'P0001';
  end if;

  insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, created_by)
  values (v_id, v_owner, v_name, parties.make_slug(v_name), p_tax_segment, p_home_state_code, 'applied', v_uid);
  select id into v_role from identity.role where code = 'seller_owner';
  insert into identity.user_role (user_id, role_id, seller_id, granted_by) values (v_owner, v_role, v_id, v_uid);
  insert into parties.seller_application_event (id, seller_id, kind, to_status, actor_user_id, detail)
  values (gen_random_uuid(), v_id, 'created', 'applied', v_uid, jsonb_build_object('assisted', v_owner <> v_uid));
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, case when v_owner = v_uid then 'seller' else 'field_agent' end, 'parties.seller_application.create', 'parties.seller', v_id::text,
          nullif(current_setting('app.request_id', true), ''), null,
          jsonb_build_object('tax_segment', p_tax_segment, 'home_state_code', p_home_state_code, 'assisted', v_owner <> v_uid));

  v_body := parties.application_json(v_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.create_seller_application(text, text, text, text, uuid) from public, anon;
grant execute on function api.create_seller_application(text, text, text, text, uuid) to authenticated;

-- =====================================================================================================================
-- api.update_seller_application (replaces 0053; adds the location_not_served check to the home_state_code and
-- warehouse patch keys only - every other key is byte-for-byte the 0053 text)
-- =====================================================================================================================
-- p_patch keys (all optional): display_name, tax_segment, home_state_code, legal_name, gstin, enrolment_number, udyam_number (string or null),
--   pan {enc, last4, key_id}                          ciphertext as base64 (the encrypt Edge Function made it); never a plain PAN
--   bank {holder, ifsc, account_enc, account_last4, key_id}
--   warehouse {label, address (object), pincode}
create or replace function api.update_seller_application(p_seller_id uuid, p_expected_version int, p_patch jsonb, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; v_s parties.seller%rowtype; v_rel text;
  v_allowed constant text[] := array['display_name','tax_segment','home_state_code','legal_name','gstin','enrolment_number','udyam_number','pan','bank','warehouse'];
  v_key text; v_val jsonb; v_str text; v_keys text[] := '{}'; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_seller_id is null or p_expected_version is null or p_expected_version < 1 or p_patch is null
     or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  for v_key in select jsonb_object_keys(p_patch) loop
    if not (v_key = any (v_allowed)) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end loop;
  v_scope := 'update_seller_application:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('id', p_seller_id, 'v', p_expected_version, 'p', p_patch)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  v_rel := parties.caller_relation(p_seller_id);
  if v_rel is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into v_s from parties.seller where id = p_seller_id for update;
  if v_s.status not in ('applied', 'kyc_info_needed') then raise exception 'not_editable' using errcode = 'P0001'; end if;
  if v_s.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;

  begin
    for v_key, v_val in select * from jsonb_each(p_patch) loop
      if v_key in ('display_name','tax_segment','home_state_code','legal_name','gstin','enrolment_number','udyam_number') then
        if jsonb_typeof(v_val) not in ('string', 'null') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
        v_str := nullif(btrim(coalesce(v_val #>> '{}', '')), '');
        if v_key = 'display_name' then
          if v_str is null or char_length(v_str) not between 3 and 60 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
          update parties.seller set display_name = v_str where id = p_seller_id;
        elsif v_key = 'tax_segment' then
          if v_str is null or v_str not in ('A','B','C') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
          update parties.seller set tax_segment = v_str where id = p_seller_id;
        elsif v_key = 'home_state_code' then
          if v_str is null or v_str !~ '^(0[1-9]|1[0-9]|2[0-4]|26|27|29|3[0-8])$' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
          if v_str <> '08' then raise exception 'location_not_served' using errcode = 'P0001'; end if;
          update parties.seller set home_state_code = v_str where id = p_seller_id;
        elsif v_key = 'legal_name' then
          if v_str is not null and char_length(v_str) > 200 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
          update parties.seller set legal_name = v_str where id = p_seller_id;
        elsif v_key = 'gstin' then
          update parties.seller set gstin = upper(v_str) where id = p_seller_id;
        elsif v_key = 'enrolment_number' then
          if v_str is not null and char_length(v_str) > 40 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
          update parties.seller set enrolment_number = v_str where id = p_seller_id;
        else
          if v_str is not null and char_length(v_str) > 40 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
          update parties.seller set udyam_number = v_str where id = p_seller_id;
        end if;
      elsif v_key = 'pan' then
        if jsonb_typeof(v_val) <> 'object' or coalesce(v_val ->> 'enc', '') !~ '^[A-Za-z0-9+/]+=*$' or char_length(v_val ->> 'enc') > 4096
           or coalesce(v_val ->> 'last4', '') !~ '^[A-Z0-9]{4}$' or coalesce(v_val ->> 'key_id', '') !~ '^[A-Za-z0-9._-]{1,64}$' then
          raise exception 'invalid_input' using errcode = 'P0001';
        end if;
        update parties.seller set pan_enc = decode(v_val ->> 'enc', 'base64'), pan_last4 = v_val ->> 'last4', pan_key_id = v_val ->> 'key_id'
         where id = p_seller_id;
      elsif v_key = 'bank' then
        if jsonb_typeof(v_val) <> 'object' or coalesce(v_val ->> 'account_enc', '') !~ '^[A-Za-z0-9+/]+=*$' or char_length(v_val ->> 'account_enc') > 4096
           or coalesce(v_val ->> 'account_last4', '') !~ '^[0-9]{4}$' or coalesce(v_val ->> 'key_id', '') !~ '^[A-Za-z0-9._-]{1,64}$'
           or char_length(btrim(coalesce(v_val ->> 'holder', ''))) not between 2 and 120
           or upper(coalesce(v_val ->> 'ifsc', '')) !~ '^[A-Z]{4}0[A-Z0-9]{6}$' then
          raise exception 'invalid_input' using errcode = 'P0001';
        end if;
        update parties.seller_bank_account set status = 'retired', is_primary = false
         where seller_id = p_seller_id and status in ('pending', 'failed');
        insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, account_key_id, status, is_primary)
        values (gen_random_uuid(), p_seller_id, btrim(v_val ->> 'holder'), upper(v_val ->> 'ifsc'), decode(v_val ->> 'account_enc', 'base64'),
                v_val ->> 'account_last4', v_val ->> 'key_id', 'pending', true);
      else  -- warehouse
        if jsonb_typeof(v_val) <> 'object' or char_length(btrim(coalesce(v_val ->> 'label', ''))) not between 1 and 80
           or jsonb_typeof(v_val -> 'address') <> 'object' or coalesce(v_val ->> 'pincode', '') !~ '^[1-9][0-9]{5}$' then
          raise exception 'invalid_input' using errcode = 'P0001';
        end if;
        if coalesce(v_val -> 'address' ->> 'state_code', '') <> '08'
           or lower(btrim(coalesce(v_val -> 'address' ->> 'city', ''))) <> 'kota' then
          raise exception 'location_not_served' using errcode = 'P0001';
        end if;
        update parties.seller_warehouse set label = btrim(v_val ->> 'label'), address = v_val -> 'address', pincode = v_val ->> 'pincode', version = version + 1
         where id = (select w.id from parties.seller_warehouse w where w.seller_id = p_seller_id and w.active order by w.id limit 1);
        if not found then
          insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
          values (gen_random_uuid(), p_seller_id, btrim(v_val ->> 'label'), v_val -> 'address', v_val ->> 'pincode');
        end if;
      end if;
      v_keys := v_keys || v_key;
    end loop;
  exception
    when check_violation then raise exception 'invalid_input' using errcode = 'P0001';
    when unique_violation then raise exception 'duplicate_gstin' using errcode = 'P0001';
  end;

  update parties.seller set version = version + 1, updated_at = now() where id = p_seller_id;
  insert into parties.seller_application_event (id, seller_id, kind, actor_user_id, detail)
  values (gen_random_uuid(), p_seller_id, 'updated', v_uid, jsonb_build_object('keys', to_jsonb(v_keys)));
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, case v_rel when 'owner' then 'seller' else 'field_agent' end, 'parties.seller_application.update', 'parties.seller', p_seller_id::text,
          nullif(current_setting('app.request_id', true), ''), null, jsonb_build_object('keys', to_jsonb(v_keys)));

  v_body := parties.application_json(p_seller_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.update_seller_application(uuid, int, jsonb, text) from public, anon;
grant execute on function api.update_seller_application(uuid, int, jsonb, text) to authenticated;

-- =====================================================================================================================
-- api.set_pickup_address (replaces 0110; adds the location_not_served check right after the existing field checks,
-- before the address jsonb is built - every other line is the 0110 text)
-- =====================================================================================================================
create or replace function api.set_pickup_address(
  p_seller_id        uuid,
  p_expected_version int,
  p_label            text,
  p_address          jsonb,
  p_pincode          text,
  p_idempotency_key  text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_scope     text;
  v_hash      bytea;
  v_replay    jsonb;
  v_w         parties.seller_warehouse%rowtype;
  v_existed   boolean;
  v_label     text;
  v_line1     text;
  v_line2     text;
  v_city      text;
  v_state_code text;
  v_state     text;
  v_pincode   text;
  v_address   jsonb;
  v_body      jsonb;
begin
  perform catalog.guard_seller(p_seller_id);
  if p_expected_version is null or p_expected_version < 0 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 1 and 128 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'idempotency key must be 1-128 characters';
  end if;

  v_scope := 'set_pickup_address:' || v_uid::text;
  v_hash  := sha256(convert_to(
               jsonb_build_object('s', p_seller_id, 'v', p_expected_version, 'l', p_label, 'a', p_address, 'p', p_pincode)::text,
               'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  -- ---------- validate (copied verbatim from 0053's 'warehouse' patch key) ----------
  v_label := nullif(btrim(p_label), '');
  if v_label is null or char_length(v_label) not between 1 and 80 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'label must be 1-80 characters';
  end if;
  if p_address is null or jsonb_typeof(p_address) <> 'object' then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'address must be an object';
  end if;
  v_line1 := nullif(btrim(p_address ->> 'line1'), '');
  v_line2 := nullif(btrim(p_address ->> 'line2'), '');
  v_city := nullif(btrim(p_address ->> 'city'), '');
  v_state_code := nullif(btrim(p_address ->> 'state_code'), '');
  v_state := nullif(btrim(p_address ->> 'state'), '');
  if v_line1 is null or char_length(v_line1) not between 3 and 120 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'line1 must be 3-120 characters';
  end if;
  if v_line2 is not null and char_length(v_line2) > 120 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'line2 is at most 120 characters';
  end if;
  if v_city is null or char_length(v_city) not between 2 and 60 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'city must be 2-60 characters';
  end if;
  if v_state_code is null or v_state_code !~ '^(0[1-9]|1[0-9]|2[0-4]|26|27|29|3[0-8])$' then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'state_code must be a GST state code';
  end if;
  if v_state is null or char_length(v_state) > 60 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'state is required';
  end if;
  v_pincode := nullif(btrim(p_pincode), '');
  if v_pincode is null or v_pincode !~ '^[1-9][0-9]{5}$' then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'pincode must be 6 digits';
  end if;
  if v_state_code <> '08' or lower(v_city) <> 'kota' then
    raise exception 'location_not_served' using errcode = 'P0001', detail = 'Korza serves Kota, Rajasthan only today';
  end if;
  v_address := jsonb_build_object('line1', v_line1, 'city', v_city, 'state_code', v_state_code, 'state', v_state)
               || case when v_line2 is not null then jsonb_build_object('line2', v_line2) else '{}'::jsonb end;

  -- ---------- lock the seller's one active row (created fresh if none), then the version check ----------
  select * into v_w from parties.seller_warehouse
   where seller_id = p_seller_id and active
   order by is_pickup desc, id
   limit 1
     for update;
  v_existed := found;
  if (case when v_existed then v_w.version else 0 end) <> p_expected_version then
    raise exception 'stale_version' using errcode = 'P0001';
  end if;

  if v_existed then
    update parties.seller_warehouse
       set label = v_label, address = v_address, pincode = v_pincode,
           version = version + 1, updated_at = now(), updated_by = v_uid
     where id = v_w.id;
  else
    insert into parties.seller_warehouse (id, seller_id, label, address, pincode, version, updated_at, updated_by)
    values (gen_random_uuid(), p_seller_id, v_label, v_address, v_pincode, 1, now(), v_uid);
  end if;

  -- audit the fact of the change, never the street address itself (0053's own choice for this column; see header)
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'parties.pickup_address.update', 'parties.seller_warehouse', p_seller_id::text,
          nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('existed', v_existed), jsonb_build_object('existed', true));

  v_body := parties.pickup_address_json(p_seller_id);
  update platform.idempotency_key set status = 'completed', response_code = 200, response_body = v_body
   where scope = v_scope and key = p_idempotency_key;
  return v_body;
end $$;
revoke all on function api.set_pickup_address(uuid, int, text, jsonb, text, text) from public, anon;
grant execute on function api.set_pickup_address(uuid, int, text, jsonb, text, text) to authenticated;
