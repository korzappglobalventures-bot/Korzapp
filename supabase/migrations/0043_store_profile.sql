-- 0043_store_profile
-- Source: docs/03-PRD.md 3.2 / 3.6 ("Store settings") / 4.2 ("Store profile"); docs/DBSCHEMA.md section 6 (parties), 4.1 (idempotency),
-- 4.4 (explicit audit write from the RPC), 4.7 (RLS), 29.1 C-36 (this file); docs/DESIGN.md 6.2 (seller identity), 3.8 (uploads).
-- Depends on 0004 (api.current_seller_ids), 0005 (roles), 0006 (parties.seller), 0002 (idempotency_key, audit_log, mask_pii).
--
-- WHAT THIS ADDS
--   parties.seller_profile        one optional row per seller: logo_path, description, maker_story, grievance contact.
--                                 RLS on, select-own policy, no client grants and no write policy: reads and writes go through the RPCs.
--   api.has_seller_permission     (seller_id, key): the seller-scoped permission check. api.has_permission ignores which seller a
--                                 grant is for, so it cannot be used for seller staff. The seller OWNER holds every key implicitly.
--   api.get_my_store              the signed-in seller's store profile (any member of the seller can read).
--   api.update_store_profile      patch semantics, optimistic version check, idempotency key, explicit audit row.
--   storage bucket 'store-logos'  public read, 512 KB, image/webp only; writes only for people who may edit that store.
--
-- DECISIONS where the spec is silent (all technical, none is a business value):
--   * Permission key 'store.settings' (PRD 3.6 "Store settings"). identity.permission is a role -> key mapping with no key registry, so
--     nothing is seeded: NO role holds it. Only the seller owner can edit until the client maps seller_staff roles ([TBD - client]).
--   * "Owner" = an active grant of the seller-scope role 'seller_owner' for THAT seller, through identity.user_role or
--     identity.staff_membership (the same two tables api.current_seller_ids reads). Suspended or revoked grants confer nothing.
--   * Limits [TBD, my defaults]: display_name 3-60 characters, description <= 300, maker_story <= 2000, grievance name <= 120,
--     grievance email <= 254, grievance phone +91 and ten digits (same rule as save_address). Text is trimmed; blank optional -> null.
--   * Grievance contact is PUBLIC. Email is required (a store cannot be saved without one); phone and name are optional.
--     [TBD: confirm with client + DPDP wording]. The audit snapshot masks email and phone (audit.mask_pii keys).
--   * Editable while the seller status is draft, kyc_submitted, kyc_review or approved. rejected, suspended and offboarded stores are
--     read-only (seller_not_editable).
--   * Renaming parties.seller.display_name is allowed and audited. slug never changes. Invoices use legal_name, not display_name.
--   * Logo: the client uploads a WebP to bucket 'store-logos' at sellers/{seller_id}/logo/{uuid}.webp, then saves that path. The RPC
--     accepts only that exact shape for this seller. Replacing a logo uploads a new uuid; the old object is deleted by the client
--     (the delete policy allows it) or left unreferenced; the storage orphan sweep (0097, C-100) removes it after the grace period.
--   * Holiday mode, return policy, pickup hours and the maker video are NOT in this slice (no columns, no limits invented).
--
-- Error codes (SQLSTATE P0001, message = code): not_authenticated, invalid_input, not_found, forbidden, seller_not_editable,
-- stale_version, idempotency_conflict, request_in_progress.
set lock_timeout = '5s';

-- =====================================================================================================================
-- parties.seller_profile
-- =====================================================================================================================
create table parties.seller_profile (
  seller_id        uuid primary key references parties.seller(id),
  logo_path        text check (logo_path ~ '^sellers/[0-9a-f-]{36}/logo/[0-9a-f-]{36}\.webp$'),
  description      text check (char_length(description) <= 300),
  maker_story      text check (char_length(maker_story) <= 2000),
  grievance_name   text check (char_length(grievance_name) <= 120),
  grievance_phone  text check (grievance_phone ~ '^\+91[6-9][0-9]{9}$'),
  grievance_email  text check (char_length(grievance_email) <= 254 and grievance_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  version          int  not null default 0,           -- 0 = never saved; every save adds 1
  updated_at       timestamptz,
  updated_by       uuid                               -- ref: identity.user_profile
);
alter table parties.seller_profile enable row level security;
create policy seller_reads_own_profile on parties.seller_profile for select to authenticated
  using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
alter table parties.seller_profile owner to r_parties;

-- =====================================================================================================================
-- api.has_seller_permission(p_seller_id, p_key)
-- =====================================================================================================================
create function api.has_seller_permission(p_seller_id uuid, p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and p_seller_id is not null and (
    exists (
      select 1 from identity.user_role ur
        join identity.role r on r.id = ur.role_id
       where ur.user_id = (select auth.uid()) and ur.revoked_at is null and ur.seller_id = p_seller_id and r.scope = 'seller'
         and (r.code = 'seller_owner'
              or exists (select 1 from identity.permission p where p.role_id = r.id and p.code = p_key)))
    or exists (
      select 1 from identity.staff_membership sm
        join identity.role r on r.id = sm.role_id
       where sm.user_id = (select auth.uid()) and sm.status = 'active' and sm.seller_id = p_seller_id and r.scope = 'seller'
         and (r.code = 'seller_owner'
              or exists (select 1 from identity.permission p where p.role_id = r.id and p.code = p_key))))
$$;
revoke all on function api.has_seller_permission(uuid, text) from public, anon;
grant execute on function api.has_seller_permission(uuid, text) to authenticated;

-- =====================================================================================================================
-- parties.store_profile_json: the one shape both RPCs return. Not callable by clients.
-- =====================================================================================================================
create function parties.store_profile_json(p_seller_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'seller_id', s.id,
    'display_name', s.display_name,
    'slug', s.slug,
    'status', s.status,
    'logo_path', p.logo_path,
    'description', p.description,
    'maker_story', p.maker_story,
    'grievance', jsonb_build_object('name', p.grievance_name, 'phone', p.grievance_phone, 'email', p.grievance_email),
    'version', coalesce(p.version, 0),
    'can_edit', (select api.has_seller_permission(s.id, 'store.settings'))
                and s.status in ('draft', 'kyc_submitted', 'kyc_review', 'approved'),
    'updated_at', p.updated_at)
  from parties.seller s
  left join parties.seller_profile p on p.seller_id = s.id
 where s.id = p_seller_id
$$;
revoke all on function parties.store_profile_json(uuid) from public, anon, authenticated;

-- =====================================================================================================================
-- api.get_my_store
-- =====================================================================================================================
create function api.get_my_store(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_ids uuid[];
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
  if p_seller_id is null then
    if cardinality(v_ids) = 0 then
      raise exception 'not_found' using errcode = 'P0001';
    elsif cardinality(v_ids) > 1 then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'seller id required';
    end if;
    v_id := v_ids[1];
  else
    if not (p_seller_id = any (v_ids)) then
      raise exception 'not_found' using errcode = 'P0001';        -- not one of the caller's sellers and unknown look identical
    end if;
    v_id := p_seller_id;
  end if;
  return parties.store_profile_json(v_id);
end $$;
revoke all on function api.get_my_store(uuid) from public, anon;
grant execute on function api.get_my_store(uuid) to authenticated;

-- =====================================================================================================================
-- api.update_store_profile
-- p_patch keys (all optional, string or null): display_name, description, maker_story, logo_path, grievance_name,
-- grievance_phone, grievance_email. A key that is present is set (null or blank clears an optional field); a key that is
-- absent is left alone. display_name and grievance_email can never end up empty.
-- =====================================================================================================================
create function api.update_store_profile(
  p_seller_id        uuid,
  p_expected_version int,
  p_patch            jsonb,
  p_idempotency_key  text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_allowed   constant text[] := array['display_name', 'description', 'maker_story', 'logo_path',
                                       'grievance_name', 'grievance_phone', 'grievance_email'];
  v_scope     text;
  v_hash      bytea;
  v_rows      int;
  v_old_hash  bytea;
  v_old_status text;
  v_old_body  jsonb;
  v_key       text;
  v_s         parties.seller%rowtype;
  v_p         parties.seller_profile%rowtype;
  v_name      text;
  v_desc      text;
  v_story     text;
  v_logo      text;
  v_gname     text;
  v_gphone    text;
  v_gemail    text;
  v_before    jsonb;
  v_after     jsonb;
  v_body      jsonb;
begin
  -- ---------- caller, input ----------
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_seller_id is null or p_expected_version is null or p_expected_version < 0
     or p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 1 and 128 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'idempotency key must be 1-128 characters';
  end if;

  -- ---------- idempotency: claim -> replay or conflict -> work -> store response (DBSCHEMA 4.1) ----------
  v_scope := 'update_store_profile:' || v_uid::text;
  v_hash  := sha256(convert_to(
               jsonb_build_object('seller_id', p_seller_id, 'expected_version', p_expected_version, 'patch', p_patch)::text, 'UTF8'));
  insert into platform.idempotency_key (scope, key, request_hash, locked_until)
  values (v_scope, p_idempotency_key, v_hash, now() + interval '60 seconds')
  on conflict (scope, key) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    select k.request_hash, k.status, k.response_body into v_old_hash, v_old_status, v_old_body
      from platform.idempotency_key k where k.scope = v_scope and k.key = p_idempotency_key;
    if v_old_hash is distinct from v_hash then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
    if v_old_status = 'completed' and v_old_body is not null then
      return v_old_body || jsonb_build_object('replayed', true);
    end if;
    raise exception 'request_in_progress' using errcode = 'P0001';
  end if;

  -- ---------- who may do this ----------
  select * into v_s from parties.seller s
   where s.id = p_seller_id and s.id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]));
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not (select api.has_seller_permission(p_seller_id, 'store.settings')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if v_s.status not in ('draft', 'kyc_submitted', 'kyc_review', 'approved') then
    raise exception 'seller_not_editable' using errcode = 'P0001';
  end if;

  -- ---------- patch shape: known keys only, each a string or null ----------
  for v_key in select jsonb_object_keys(p_patch) loop
    if v_key <> all (v_allowed) or jsonb_typeof(p_patch -> v_key) not in ('string', 'null') then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'unknown or non-text field ' || v_key;
    end if;
  end loop;

  -- ---------- lock the profile row (created empty on first save), then the version check ----------
  insert into parties.seller_profile (seller_id) values (p_seller_id) on conflict (seller_id) do nothing;
  select * into v_p from parties.seller_profile where seller_id = p_seller_id for update;
  if v_p.version <> p_expected_version then
    raise exception 'stale_version' using errcode = 'P0001';
  end if;

  -- ---------- apply the patch to the current values, then validate the resulting state ----------
  v_name   := v_s.display_name;
  v_desc   := v_p.description;
  v_story  := v_p.maker_story;
  v_logo   := v_p.logo_path;
  v_gname  := v_p.grievance_name;
  v_gphone := v_p.grievance_phone;
  v_gemail := v_p.grievance_email;
  if p_patch ? 'display_name'     then v_name   := nullif(btrim(p_patch ->> 'display_name'), '');     end if;
  if p_patch ? 'description'      then v_desc   := nullif(btrim(p_patch ->> 'description'), '');      end if;
  if p_patch ? 'maker_story'      then v_story  := nullif(btrim(p_patch ->> 'maker_story'), '');      end if;
  if p_patch ? 'logo_path'        then v_logo   := nullif(btrim(p_patch ->> 'logo_path'), '');        end if;
  if p_patch ? 'grievance_name'   then v_gname  := nullif(btrim(p_patch ->> 'grievance_name'), '');   end if;
  if p_patch ? 'grievance_phone'  then v_gphone := nullif(btrim(p_patch ->> 'grievance_phone'), '');  end if;
  if p_patch ? 'grievance_email'  then v_gemail := nullif(btrim(p_patch ->> 'grievance_email'), '');  end if;

  if v_name is null or char_length(v_name) not between 3 and 60 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'display_name must be 3-60 characters';
  end if;
  if v_desc is not null and char_length(v_desc) > 300 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'description is at most 300 characters';
  end if;
  if v_story is not null and char_length(v_story) > 2000 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'maker_story is at most 2000 characters';
  end if;
  if v_logo is not null and v_logo !~ ('^sellers/' || p_seller_id::text || '/logo/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'logo_path must be this store''s own logo upload';
  end if;
  if v_gname is not null and char_length(v_gname) > 120 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'grievance_name is at most 120 characters';
  end if;
  if v_gphone is not null and v_gphone !~ '^\+91[6-9][0-9]{9}$' then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'grievance_phone must be +91 and ten digits';
  end if;
  if v_gemail is null or char_length(v_gemail) > 254 or v_gemail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'grievance_email is required and must be an email address';
  end if;

  -- ---------- write only when something changed; audit in the same transaction (explicit, masked) ----------
  v_before := jsonb_build_object('display_name', v_s.display_name, 'description', v_p.description, 'maker_story', v_p.maker_story,
                                 'logo_path', v_p.logo_path, 'grievance_name', v_p.grievance_name,
                                 'phone', v_p.grievance_phone, 'email', v_p.grievance_email);
  v_after  := jsonb_build_object('display_name', v_name, 'description', v_desc, 'maker_story', v_story,
                                 'logo_path', v_logo, 'grievance_name', v_gname,
                                 'phone', v_gphone, 'email', v_gemail);
  if v_before is distinct from v_after then
    if v_name is distinct from v_s.display_name then
      update parties.seller set display_name = v_name, version = version + 1, updated_at = now() where id = p_seller_id;
    end if;
    update parties.seller_profile
       set logo_path = v_logo, description = v_desc, maker_story = v_story, grievance_name = v_gname,
           grievance_phone = v_gphone, grievance_email = v_gemail,
           version = version + 1, updated_at = now(), updated_by = v_uid
     where seller_id = p_seller_id;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'seller', 'parties.store_profile.update', 'parties.seller_profile', p_seller_id::text,
            nullif(current_setting('app.request_id', true), ''), audit.mask_pii(v_before), audit.mask_pii(v_after));
  end if;

  v_body := parties.store_profile_json(p_seller_id);
  update platform.idempotency_key
     set status = 'completed', response_code = 200, response_body = v_body
   where scope = v_scope and key = p_idempotency_key;
  return v_body;
end $$;
revoke all on function api.update_store_profile(uuid, int, jsonb, text) from public, anon;
grant execute on function api.update_store_profile(uuid, int, jsonb, text) to authenticated;

-- =====================================================================================================================
-- Storage: public bucket for store logos
-- =====================================================================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('store-logos', 'store-logos', true, 524288, array['image/webp'])
on conflict (id) do nothing;

-- Writes only to sellers/{seller_id}/logo/{uuid}.webp by someone who may edit that store. Reads need no policy (public bucket).
-- The CASE keeps the uuid cast from running on a path that does not match the shape.
create policy store_logos_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'store-logos'
    and case when name ~ '^sellers/[0-9a-f-]{36}/logo/[0-9a-f-]{36}\.webp$'
             then (select api.has_seller_permission(split_part(name, '/', 2)::uuid, 'store.settings'))
             else false end);
create policy store_logos_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'store-logos'
    and case when name ~ '^sellers/[0-9a-f-]{36}/logo/[0-9a-f-]{36}\.webp$'
             then (select api.has_seller_permission(split_part(name, '/', 2)::uuid, 'store.settings'))
             else false end);
