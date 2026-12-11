-- 0046_seller_onboarding
-- Source: docs/03-PRD.md 5 (seller state machine "applied -> kyc_pending -> approved -> live -> warned -> on_hold -> suspended -> closed"),
-- 11 (Onboarding and KYC: self-serve or field-agent assisted, PAN for all, status tracker, resubmission), docs/05-system-design.md 39
-- (PII: application-level envelope encryption with KMS, not pgsodium), docs/DBSCHEMA.md 6 / 29.1 (C-40, C-41, C-42).
-- Depends on 0005 (field_agent role, sellers.onboard_assisted, sellers.kyc.review), 0006 (parties.seller), 0014 (seller transitions),
-- 0040 (api.has_permission needs AAL2 for platform roles), 0043 (store profile; its two status lists are updated here).
--
-- WHAT THIS MIGRATION DOES (schema only; the owner and admin RPCs come in later migrations, 0047 is the read side):
--   1. parties.seller.status takes the PRD state names (C-40): applied, kyc_pending, kyc_info_needed, approved, live, warned, on_hold,
--      rejected, suspended, closed. Old rows are mapped (draft -> applied, kyc_submitted/kyc_review -> kyc_pending, offboarded -> closed).
--      The seller transition edges are seeded in oms.transition, so the 0014 edge kyc_pending -> approved can finally fire.
--   2. parties.seller.pan (plaintext) becomes pan_enc bytea + pan_last4 (C-41). The database only ever receives ciphertext; encryption
--      happens in an Edge Function or the worker, never in an api RPC (an RPC argument can end up in logs).
--   3. parties.seller.created_by, with approver <> created_by next to approver <> owner (C-42): a field agent who onboarded a seller can
--      never approve it. A before-insert trigger defaults created_by to the owner (self-serve), so existing writers keep working.
--   4. parties.seller_application_event: append-only history of the application (created, consent, documents, submit, review decisions).
--   5. Private bucket 'kyc-documents' and api.can_upload_kyc_document(): the owner, or the agent who created the seller (needs
--      sellers.onboard_assisted at AAL2), may upload while the application is open (applied or kyc_info_needed). No client read policy:
--      documents are viewed through signed URLs minted by an Edge Function with the service role, never by SQL.
--   6. api.get_my_store and api.update_store_profile editable-status list follows the new names.
--
-- NOT HERE: any business value. Document types per segment, bank verification method and the DPDP consent wording are [TBD] (C-42 notes).
set lock_timeout = '5s';

-- =====================================================================================================================
-- 1. Seller status names (C-40)
-- =====================================================================================================================
alter table parties.seller drop constraint seller_status_check;
alter table parties.seller drop constraint seller_segment_c_needs_enrolment;
drop index parties.seller_status;

update parties.seller
   set status = case status
                  when 'draft'         then 'applied'
                  when 'kyc_submitted' then 'kyc_pending'
                  when 'kyc_review'    then 'kyc_pending'
                  when 'offboarded'    then 'closed'
                  else status end
 where status in ('draft', 'kyc_submitted', 'kyc_review', 'offboarded');

alter table parties.seller alter column status set default 'applied';
alter table parties.seller add constraint seller_status_check check (status in
  ('applied','kyc_pending','kyc_info_needed','approved','live','warned','on_hold','rejected','suspended','closed'));
alter table parties.seller add constraint seller_segment_c_needs_enrolment check (tax_segment <> 'C' or enrolment_number is not null
  or status in ('applied','kyc_pending','kyc_info_needed','rejected'));
create index seller_status on parties.seller (status) where status = 'kyc_pending';   -- the KYC queue

-- Seller state machine edges (machine 'seller'). Null permission = the seller's own action through an owner RPC.
-- kyc_pending -> approved and live -> on_hold were seeded by 0014. 'approved -> live' and the warned / suspended / closed edges are
-- NOT seeded: what makes a seller live is a business decision [TBD], and the consumers of status = 'approved' (0031, 0033, 0034)
-- must be widened to live and warned when that edge is built (C-40).
insert into oms.transition (machine, from_state, to_state, delivery_mode, required_permission, requires_reason, guard) values
  ('seller', 'applied',         'kyc_pending',     '*', null,                  false, null),
  ('seller', 'kyc_pending',     'kyc_info_needed', '*', 'sellers.kyc.review',  true,  'maker_ne_checker'),
  ('seller', 'kyc_info_needed', 'kyc_pending',     '*', null,                  false, null),
  ('seller', 'kyc_pending',     'rejected',        '*', 'sellers.kyc.review',  true,  'maker_ne_checker')
on conflict do nothing;

-- =====================================================================================================================
-- 2. PAN: ciphertext plus last four (C-41)
-- =====================================================================================================================
alter table parties.seller add column pan_enc bytea, add column pan_last4 char(4);
alter table parties.seller drop column pan;
alter table parties.seller add constraint seller_pan_last4_shape check (pan_last4 is null or pan_last4 ~ '^[A-Z0-9]{4}$');
alter table parties.seller add constraint seller_pan_pair check ((pan_enc is null) = (pan_last4 is null));
comment on column parties.seller.pan_enc is
  'PII: PAN, application-level envelope encryption (docs/05 39: KMS, not pgsodium). Ciphertext only; encrypted by an Edge Function or the worker, never by an api RPC. Dev key only until the KMS and vault exist (PHASES P0).';

-- =====================================================================================================================
-- 3. created_by and the maker/checker rule (C-42)
-- =====================================================================================================================
alter table parties.seller add column created_by uuid;     -- ref: identity.user_profile; the owner (self-serve) or the field agent
update parties.seller set created_by = owner_user_id where created_by is null;
alter table parties.seller alter column created_by set not null;

create function parties.tg_seller_created_by() returns trigger language plpgsql as $$
begin
  new.created_by := coalesce(new.created_by, new.owner_user_id);   -- self-serve; assisted onboarding sets the agent explicitly
  return new;
end $$;
create trigger seller_created_by before insert on parties.seller for each row execute function parties.tg_seller_created_by();

alter table parties.seller add constraint seller_approver_not_creator check (approved_by is null or approved_by <> created_by);

-- =====================================================================================================================
-- 4. Application history (append-only, no client access: read through the 0047 RPCs)
-- =====================================================================================================================
create table parties.seller_application_event (
  id            uuid primary key,
  seller_id     uuid not null references parties.seller(id),
  kind          text not null check (kind in ('created','updated','consent_recorded','document_added','submitted','info_requested',
                                              'resubmitted','approved','rejected')),
  from_status   text,
  to_status     text,
  actor_user_id uuid not null,                                -- ref: identity.user_profile
  reason        text check (reason is null or char_length(reason) <= 2000),   -- seller-facing fix hint or decision reason
  detail        jsonb not null default '{}'::jsonb,           -- internal: document ids, consent notice version and method, no PII values
  created_at    timestamptz not null default now()
);
create index seller_application_event_seller on parties.seller_application_event (seller_id, created_at, id);
alter table parties.seller_application_event enable row level security;      -- no policy and no grant: RPCs only
alter table parties.seller_application_event owner to r_parties;

create function parties.tg_application_event_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'append_only: % on %.%', tg_op, tg_table_schema, tg_table_name using errcode = 'P0001';
end $$;
create trigger seller_application_event_append_only before update or delete on parties.seller_application_event
  for each row execute function parties.tg_application_event_append_only();

-- =====================================================================================================================
-- 5. KYC documents: private bucket and the upload check
-- =====================================================================================================================
-- Technical defaults, not business values: 5 MiB, PDF or common image types. Change by a later migration if the client's document
-- list needs more.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kyc-documents', 'kyc-documents', false, 5242880, array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create function api.can_upload_kyc_document(p_seller_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from parties.seller s
     where s.id = p_seller_id
       and s.status in ('applied', 'kyc_info_needed')
       and (s.owner_user_id = (select auth.uid())
            or (s.created_by = (select auth.uid()) and (select api.has_permission('sellers.onboard_assisted')))))
$$;
revoke all on function api.can_upload_kyc_document(uuid) from public, anon;
grant execute on function api.can_upload_kyc_document(uuid) to authenticated;

-- Path: sellers/{seller_id}/{document_uuid}.{pdf|jpg|png|webp}. Insert only: no select, update or delete policy for clients.
create policy kyc_documents_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'kyc-documents'
    and case when name ~ '^sellers/[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$'
             then (select api.can_upload_kyc_document(split_part(name, '/', 2)::uuid))
             else false end);

-- =====================================================================================================================
-- 6. Store profile: editable statuses follow the new names (bodies copied from 0043 with only the status list changed)
-- =====================================================================================================================
create or replace function parties.store_profile_json(p_seller_id uuid) returns jsonb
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
                and s.status in ('applied', 'kyc_pending', 'kyc_info_needed', 'approved', 'live', 'warned'),
    'updated_at', p.updated_at)
  from parties.seller s
  left join parties.seller_profile p on p.seller_id = s.id
 where s.id = p_seller_id
$$;
revoke all on function parties.store_profile_json(uuid) from public, anon, authenticated;

create or replace function api.update_store_profile(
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
  if v_s.status not in ('applied', 'kyc_pending', 'kyc_info_needed', 'approved', 'live', 'warned') then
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
