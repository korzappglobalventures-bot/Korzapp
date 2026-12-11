-- 0053_onboarding_writes
-- Source: docs/SELLER-ONBOARDING.md sections 1-3 (decisions, flows, what is not built), docs/03-PRD.md 11 (Onboarding and KYC, KYC queue),
-- docs/05-system-design.md 3 (parties), 39 (PII), docs/DBSCHEMA.md 4.1 (idempotency), 4.4 (audit), 29.1 (C-40..C-53).
-- Depends on 0046 (statuses, events, bucket, created_by, pan_enc), 0047 (read RPCs), 0014 (seller edges), 0040 (AAL2), 0002 (idempotency, audit).
--
-- The write side of seller onboarding. Schema api, SECURITY DEFINER, empty search_path, EXECUTE: authenticated only. Errors are P0001 messages.
--   api.create_seller_application(name, segment, state, key, owner?)   draft seller + seller_owner role + slug; the agent may pass the owner
--   api.update_seller_application(id, version, patch, key)             draft edits; PAN and bank arrive as CIPHERTEXT only
--   api.add_kyc_document(id, doc_type, storage_path, key)              records a document the caller already uploaded to kyc-documents
--   api.record_consent(id, notice_version, key)                        the DPDP / truthfulness consent (event, once per notice version)
--   api.submit_kyc(id, version, key)                                   applied or kyc_info_needed -> kyc_pending, after the completeness check
--   api.review_kyc_document(doc_id, decision, reason, key)             reviewer verifies or rejects ONE document (reason on reject)
--   api.review_seller(id, decision, reason, version, key)              reviewer approves / asks for info / rejects (approver <> owner, <> created_by)
--   api.kyc_application(id)                                            the reviewer's read of one application (same masked shape + ids)
-- Helpers in schema parties (not callable by clients): idem_claim, idem_done, required_documents, submit_gaps, caller_relation,
-- application_json, make_slug.
--
-- Who may act: the owner (owner_user_id = caller), or the field agent who created the seller (created_by = caller and
-- api.has_permission('sellers.onboard_assisted'), which needs AAL2 for this platform role). Reviewers need sellers.kyc.review (AAL2) and must
-- be neither the owner nor the creator (maker/checker). Anyone else gets not_found.
--
-- Decisions recorded in C-53: segment A may be a draft without a GSTIN (the constraint now exempts applied and kyc_info_needed; submit_kyc
-- still requires it); the required-documents rule is read from config 'kyc.required_documents' ({"A":[...],...}) and is EMPTY until the
-- client decides it; bank and pickup address are not required to submit; approval needs every uploaded document verified.
set lock_timeout = '5s';

-- =====================================================================================================================
-- 1. Schema changes
-- =====================================================================================================================
alter table parties.seller_document add column reason text check (reason is null or char_length(reason) <= 2000);
alter table parties.seller add column pan_key_id text;
alter table parties.seller_bank_account add column account_key_id text;

alter table parties.seller_application_event drop constraint seller_application_event_kind_check;
alter table parties.seller_application_event add constraint seller_application_event_kind_check check (kind in
  ('created','updated','consent_recorded','document_added','document_reviewed','submitted','info_requested','resubmitted','approved','rejected'));

alter table parties.seller drop constraint seller_segment_a_needs_gstin;
alter table parties.seller add constraint seller_segment_a_needs_gstin check (tax_segment <> 'A' or gstin is not null
  or status in ('applied', 'kyc_info_needed'));

-- =====================================================================================================================
-- 2. Helpers (clients cannot call them)
-- =====================================================================================================================
-- Idempotency (DBSCHEMA 4.1): returns null for a fresh claim, the stored response for a replay, raises for a conflict or an in-flight twin.
create function parties.idem_claim(p_scope text, p_key text, p_hash bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rows int; v_old_hash bytea; v_old_status text; v_old_body jsonb;
begin
  if p_key is null or length(p_key) not between 1 and 128 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'idempotency key must be 1-128 characters';
  end if;
  insert into platform.idempotency_key (scope, key, request_hash, locked_until)
  values (p_scope, p_key, p_hash, now() + interval '60 seconds')
  on conflict (scope, key) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 1 then return null; end if;
  select k.request_hash, k.status, k.response_body into v_old_hash, v_old_status, v_old_body
    from platform.idempotency_key k where k.scope = p_scope and k.key = p_key;
  if v_old_hash is distinct from p_hash then raise exception 'idempotency_conflict' using errcode = 'P0001'; end if;
  if v_old_status = 'completed' and v_old_body is not null then return v_old_body || jsonb_build_object('replayed', true); end if;
  raise exception 'request_in_progress' using errcode = 'P0001';
end $$;

create function parties.idem_done(p_scope text, p_key text, p_body jsonb) returns void
language sql security definer set search_path = '' as $$
  update platform.idempotency_key set status = 'completed', response_code = 200, response_body = p_body
   where scope = p_scope and key = p_key;
$$;

-- The document types a segment must have, from config 'kyc.required_documents' (an approved global row in force). NOT invented: no row, no requirement.
create function parties.required_documents(p_segment text) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce((select array(select jsonb_array_elements_text(c.value -> p_segment))
                     from platform.config_value c
                    where c.key = 'kyc.required_documents' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
                      and jsonb_typeof(c.value) = 'object' and jsonb_typeof(c.value -> p_segment) = 'array'
                    order by lower(c.valid) desc, c.id desc limit 1), '{}'::text[]);
$$;

-- What is still missing before the application can be submitted.
create function parties.submit_gaps(p_seller_id uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  s parties.seller%rowtype; v_gaps text[] := '{}'; v_type text;
begin
  select * into s from parties.seller where id = p_seller_id;
  if not found then return '{}'; end if;
  if s.legal_name is null or btrim(s.legal_name) = '' then v_gaps := array_append(v_gaps, 'legal_name'::text); end if;
  if s.pan_enc is null then v_gaps := array_append(v_gaps, 'pan'::text); end if;
  if s.tax_segment = 'A' and s.gstin is null then v_gaps := array_append(v_gaps, 'gstin'::text); end if;
  if s.tax_segment = 'C' and s.enrolment_number is null then v_gaps := array_append(v_gaps, 'enrolment_number'::text); end if;
  if s.tax_segment = 'C' and (s.udyam_number is null or btrim(s.udyam_number) = '') then v_gaps := array_append(v_gaps, 'udyam_number'::text); end if;
  if not exists (select 1 from parties.seller_application_event e where e.seller_id = s.id and e.kind = 'consent_recorded') then
    v_gaps := array_append(v_gaps, 'consent'::text);
  end if;
  foreach v_type in array parties.required_documents(s.tax_segment) loop
    if not exists (select 1 from parties.seller_document d where d.seller_id = s.id and d.doc_type = v_type and d.status in ('uploaded', 'verified')) then
      v_gaps := v_gaps || ('document:' || v_type);
    end if;
  end loop;
  return v_gaps;
end $$;

-- The caller's relation to a seller: 'owner', 'agent' or null.
create function parties.caller_relation(p_seller_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when s.owner_user_id = (select auth.uid()) then 'owner'
              when s.created_by = (select auth.uid()) and (select api.has_permission('sellers.onboard_assisted')) then 'agent'
         end
    from parties.seller s where s.id = p_seller_id
$$;

-- The one application shape (masked): get_my_application, kyc_application and every write RPC return it.
create function parties.application_json(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s parties.seller%rowtype; v_consent timestamptz; v_info jsonb; v_dec jsonb; v_can_edit boolean; v_gaps text[];
begin
  select * into s from parties.seller where id = p_seller_id;
  if not found then return null; end if;
  select max(created_at) into v_consent from parties.seller_application_event where seller_id = s.id and kind = 'consent_recorded';
  v_can_edit := s.status in ('applied', 'kyc_info_needed');
  v_gaps := parties.submit_gaps(s.id);
  select jsonb_build_object('reason', e.reason, 'at', e.created_at) into v_info
    from parties.seller_application_event e
   where e.seller_id = s.id and e.kind = 'info_requested' and s.status = 'kyc_info_needed'
   order by e.created_at desc, e.id desc limit 1;
  select jsonb_build_object('outcome', e.kind, 'reason', e.reason, 'at', e.created_at) into v_dec
    from parties.seller_application_event e
   where e.seller_id = s.id and e.kind in ('approved', 'rejected') and s.status in ('approved', 'rejected', 'live', 'warned')
   order by e.created_at desc, e.id desc limit 1;
  return jsonb_build_object(
    'seller_id', s.id, 'status', s.status, 'version', s.version, 'display_name', s.display_name, 'legal_name', s.legal_name,
    'tax_segment', s.tax_segment, 'home_state_code', s.home_state_code, 'gstin', s.gstin, 'enrolment_number', s.enrolment_number,
    'udyam_number', s.udyam_number, 'pan_last4', s.pan_last4,
    'bank', (select jsonb_build_object('holder', b.account_holder, 'ifsc', b.ifsc, 'account_last4', b.account_last4, 'status', b.status)
               from parties.seller_bank_account b where b.seller_id = s.id and b.status <> 'retired'
              order by b.is_primary desc, b.created_at desc limit 1),
    'warehouse', (select jsonb_build_object('label', w.label, 'address', w.address, 'pincode', w.pincode)
                    from parties.seller_warehouse w where w.seller_id = s.id and w.active order by w.is_pickup desc, w.id limit 1),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'doc_type', d.doc_type, 'status', d.status,
                                                               'reason', d.reason, 'created_at', d.created_at) order by d.created_at, d.id)
                             from parties.seller_document d where d.seller_id = s.id), '[]'::jsonb),
    'required_documents', to_jsonb(parties.required_documents(s.tax_segment)),
    'consent', jsonb_build_object('recorded', v_consent is not null, 'at', v_consent),
    'info_request', v_info, 'decision', v_dec,
    'can_edit', v_can_edit,
    'can_submit', v_can_edit and cardinality(v_gaps) = 0,
    'missing', to_jsonb(v_gaps),
    'timeline', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'to_status', e.to_status, 'at', e.created_at)
                                           order by e.created_at, e.id)
                            from parties.seller_application_event e where e.seller_id = s.id), '[]'::jsonb));
end $$;

-- A URL-safe slug that does not exist yet (3 to 60 characters, a-z 0-9 and -).
create function parties.make_slug(p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_base text := regexp_replace(regexp_replace(lower(btrim(p_name)), '[^a-z0-9]+', '-', 'g'), '(^-+|-+$)', '', 'g');
  v_slug text;
begin
  if char_length(v_base) < 3 then v_base := 'store'; end if;
  v_base := regexp_replace(left(v_base, 50), '-+$', '');
  v_slug := v_base;
  while exists (select 1 from parties.seller where slug = v_slug) loop
    v_slug := v_base || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
  end loop;
  return v_slug;
end $$;

revoke all on function parties.idem_claim(text, text, bytea), parties.idem_done(text, text, jsonb), parties.required_documents(text),
  parties.submit_gaps(uuid), parties.caller_relation(uuid), parties.application_json(uuid), parties.make_slug(text)
  from public, anon, authenticated;

-- 0047's reader now delegates to the shared shape (it gains reasons on documents, required_documents from config and `missing`).
create or replace function api.get_my_application(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_agent boolean; v_id uuid; v_n int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_agent := (select api.has_permission('sellers.onboard_assisted'));
  if p_seller_id is null then
    select count(*), (array_agg(x.id))[1] into v_n, v_id
      from (select id from parties.seller where owner_user_id = v_uid or (v_agent and created_by = v_uid) order by created_at limit 2) x;
    if v_n = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
    if v_n > 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  else
    v_id := p_seller_id;
  end if;
  if not exists (select 1 from parties.seller s where s.id = v_id and (s.owner_user_id = v_uid or (v_agent and s.created_by = v_uid))) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return parties.application_json(v_id);
end $$;

-- =====================================================================================================================
-- 3. api.create_seller_application
-- =====================================================================================================================
create function api.create_seller_application(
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
-- 4. api.update_seller_application
-- =====================================================================================================================
-- p_patch keys (all optional): display_name, tax_segment, home_state_code, legal_name, gstin, enrolment_number, udyam_number (string or null),
--   pan {enc, last4, key_id}                          ciphertext as base64 (the encrypt Edge Function made it); never a plain PAN
--   bank {holder, ifsc, account_enc, account_last4, key_id}
--   warehouse {label, address (object), pincode}
create function api.update_seller_application(p_seller_id uuid, p_expected_version int, p_patch jsonb, p_idempotency_key text) returns jsonb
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
-- 5. api.add_kyc_document
-- =====================================================================================================================
create function api.add_kyc_document(p_seller_id uuid, p_doc_type text, p_storage_path text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; v_s parties.seller%rowtype; v_rel text;
  v_doc uuid := gen_random_uuid(); v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_seller_id is null or p_doc_type is null or p_storage_path is null
     or p_storage_path !~ '^sellers/[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'add_kyc_document:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('id', p_seller_id, 't', p_doc_type, 'p', p_storage_path)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  v_rel := parties.caller_relation(p_seller_id);
  if v_rel is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into v_s from parties.seller where id = p_seller_id for update;
  if v_s.status not in ('applied', 'kyc_info_needed') then raise exception 'not_editable' using errcode = 'P0001'; end if;
  -- the file must be in this seller's folder and really uploaded
  if split_part(p_storage_path, '/', 2) <> p_seller_id::text
     or not exists (select 1 from storage.objects o where o.bucket_id = 'kyc-documents' and o.name = p_storage_path) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  begin
    insert into parties.seller_document (id, seller_id, doc_type, storage_path, status) values (v_doc, p_seller_id, p_doc_type, p_storage_path, 'uploaded');
  exception when check_violation then raise exception 'invalid_input' using errcode = 'P0001';
  end;
  insert into parties.seller_application_event (id, seller_id, kind, actor_user_id, detail)
  values (gen_random_uuid(), p_seller_id, 'document_added', v_uid, jsonb_build_object('document_id', v_doc, 'doc_type', p_doc_type));
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, case v_rel when 'owner' then 'seller' else 'field_agent' end, 'parties.kyc_document.add', 'parties.seller_document', v_doc::text,
          nullif(current_setting('app.request_id', true), ''), null, jsonb_build_object('seller_id', p_seller_id, 'doc_type', p_doc_type));

  v_body := parties.application_json(p_seller_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.add_kyc_document(uuid, text, text, text) from public, anon;
grant execute on function api.add_kyc_document(uuid, text, text, text) to authenticated;

-- =====================================================================================================================
-- 6. api.record_consent
-- =====================================================================================================================
create function api.record_consent(p_seller_id uuid, p_notice_version text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; v_s parties.seller%rowtype; v_rel text; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_seller_id is null or p_notice_version is null or p_notice_version !~ '^[A-Za-z0-9._-]{1,40}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'record_consent:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('id', p_seller_id, 'n', p_notice_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  v_rel := parties.caller_relation(p_seller_id);
  if v_rel is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into v_s from parties.seller where id = p_seller_id for update;
  if v_s.status not in ('applied', 'kyc_info_needed') then raise exception 'not_editable' using errcode = 'P0001'; end if;
  if not exists (select 1 from parties.seller_application_event e
                  where e.seller_id = p_seller_id and e.kind = 'consent_recorded' and e.detail ->> 'notice_version' = p_notice_version) then
    insert into parties.seller_application_event (id, seller_id, kind, actor_user_id, detail)
    values (gen_random_uuid(), p_seller_id, 'consent_recorded', v_uid,
            jsonb_build_object('notice_version', p_notice_version, 'recorded_by', case v_rel when 'owner' then 'seller' else 'field_agent' end));
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, case v_rel when 'owner' then 'seller' else 'field_agent' end, 'parties.seller_application.consent', 'parties.seller', p_seller_id::text,
            nullif(current_setting('app.request_id', true), ''), null, jsonb_build_object('notice_version', p_notice_version));
  end if;
  v_body := parties.application_json(p_seller_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.record_consent(uuid, text, text) from public, anon;
grant execute on function api.record_consent(uuid, text, text) to authenticated;

-- =====================================================================================================================
-- 7. api.submit_kyc
-- =====================================================================================================================
create function api.submit_kyc(p_seller_id uuid, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; v_s parties.seller%rowtype; v_rel text; v_gaps text[];
  v_kind text; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_seller_id is null or p_expected_version is null or p_expected_version < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_scope := 'submit_kyc:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('id', p_seller_id, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  v_rel := parties.caller_relation(p_seller_id);
  if v_rel is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into v_s from parties.seller where id = p_seller_id for update;
  if v_s.status not in ('applied', 'kyc_info_needed') then raise exception 'not_editable' using errcode = 'P0001'; end if;
  if v_s.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  -- the edge must be seeded (0046): applied or kyc_info_needed -> kyc_pending
  if not exists (select 1 from oms.transition t where t.machine = 'seller' and t.from_state = v_s.status and t.to_state = 'kyc_pending' and t.delivery_mode = '*') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  v_gaps := parties.submit_gaps(p_seller_id);
  if cardinality(v_gaps) > 0 then
    raise exception 'incomplete' using errcode = 'P0001', detail = array_to_string(v_gaps, ',');
  end if;

  v_kind := case v_s.status when 'applied' then 'submitted' else 'resubmitted' end;
  update parties.seller set status = 'kyc_pending', version = version + 1, updated_at = now() where id = p_seller_id;
  insert into parties.seller_application_event (id, seller_id, kind, from_status, to_status, actor_user_id)
  values (gen_random_uuid(), p_seller_id, v_kind, v_s.status, 'kyc_pending', v_uid);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, case v_rel when 'owner' then 'seller' else 'field_agent' end, 'parties.seller_application.submit', 'parties.seller', p_seller_id::text,
          nullif(current_setting('app.request_id', true), ''), jsonb_build_object('status', v_s.status), jsonb_build_object('status', 'kyc_pending'));
  perform platform.emit_outbox_event('seller', p_seller_id::text, 'seller.kyc_submitted',
            jsonb_build_object('seller_id', p_seller_id, 'resubmission', v_kind = 'resubmitted'), v_uid);

  v_body := parties.application_json(p_seller_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.submit_kyc(uuid, int, text) from public, anon;
grant execute on function api.submit_kyc(uuid, int, text) to authenticated;

-- =====================================================================================================================
-- 8. api.review_kyc_document
-- =====================================================================================================================
create function api.review_kyc_document(p_document_id uuid, p_decision text, p_reason text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; d parties.seller_document%rowtype; v_s parties.seller%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.kyc.review')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_document_id is null or p_decision is null or p_decision not in ('verified', 'rejected') or (v_reason is not null and char_length(v_reason) > 2000) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_decision = 'rejected' and v_reason is null then raise exception 'reason_required' using errcode = 'P0001'; end if;
  v_scope := 'review_kyc_document:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('d', p_document_id, 'x', p_decision, 'r', v_reason)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  select * into d from parties.seller_document where id = p_document_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into v_s from parties.seller where id = d.seller_id;
  if v_uid in (v_s.owner_user_id, v_s.created_by) then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  if v_s.status <> 'kyc_pending' then raise exception 'not_reviewable' using errcode = 'P0001'; end if;

  update parties.seller_document
     set status = p_decision, reason = case when p_decision = 'rejected' then v_reason else null end, reviewed_by = v_uid, reviewed_at = now()
   where id = d.id;
  insert into parties.seller_application_event (id, seller_id, kind, actor_user_id, reason, detail)
  values (gen_random_uuid(), d.seller_id, 'document_reviewed', v_uid, case when p_decision = 'rejected' then v_reason end,
          jsonb_build_object('document_id', d.id, 'doc_type', d.doc_type, 'decision', p_decision));
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'reviewer', 'parties.kyc_document.review', 'parties.seller_document', d.id::text, nullif(current_setting('app.request_id', true), ''),
          v_reason, jsonb_build_object('status', d.status), jsonb_build_object('status', p_decision));

  v_body := parties.application_json(d.seller_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.review_kyc_document(uuid, text, text, text) from public, anon;
grant execute on function api.review_kyc_document(uuid, text, text, text) to authenticated;

-- =====================================================================================================================
-- 9. api.review_seller
-- =====================================================================================================================
create function api.review_seller(p_seller_id uuid, p_decision text, p_reason text, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; v_s parties.seller%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_to text; v_kind text; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.kyc.review')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_seller_id is null or p_expected_version is null or p_expected_version < 1 or p_decision is null
     or p_decision not in ('approve', 'reject', 'request_info') or (v_reason is not null and char_length(v_reason) > 2000) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_decision <> 'approve' and v_reason is null then raise exception 'reason_required' using errcode = 'P0001'; end if;
  v_scope := 'review_seller:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('id', p_seller_id, 'x', p_decision, 'r', v_reason, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  select * into v_s from parties.seller where id = p_seller_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_uid in (v_s.owner_user_id, v_s.created_by) then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  if v_s.status <> 'kyc_pending' then raise exception 'not_reviewable' using errcode = 'P0001'; end if;
  if v_s.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;

  v_to := case p_decision when 'approve' then 'approved' when 'reject' then 'rejected' else 'kyc_info_needed' end;
  v_kind := case p_decision when 'approve' then 'approved' when 'reject' then 'rejected' else 'info_requested' end;
  if not exists (select 1 from oms.transition t where t.machine = 'seller' and t.from_state = 'kyc_pending' and t.to_state = v_to and t.delivery_mode = '*') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if p_decision = 'approve' and exists (select 1 from parties.seller_document d where d.seller_id = p_seller_id and d.status in ('uploaded', 'rejected')) then
    raise exception 'documents_pending' using errcode = 'P0001';
  end if;

  begin
    if p_decision = 'approve' then
      update parties.seller set status = 'approved', approved_at = now(), approved_by = v_uid, version = version + 1, updated_at = now() where id = p_seller_id;
    else
      update parties.seller set status = v_to, version = version + 1, updated_at = now() where id = p_seller_id;
    end if;
  exception when check_violation then raise exception 'maker_checker' using errcode = 'P0001';
  end;
  insert into parties.seller_application_event (id, seller_id, kind, from_status, to_status, actor_user_id, reason)
  values (gen_random_uuid(), p_seller_id, v_kind, 'kyc_pending', v_to, v_uid, v_reason);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'reviewer', 'parties.seller.review', 'parties.seller', p_seller_id::text, nullif(current_setting('app.request_id', true), ''), v_reason,
          jsonb_build_object('status', 'kyc_pending'), jsonb_build_object('status', v_to));
  if p_decision = 'approve' then
    perform platform.emit_outbox_event('seller', p_seller_id::text, 'seller.kyc_approved', jsonb_build_object('seller_id', p_seller_id), v_uid);
  end if;

  v_body := parties.application_json(p_seller_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.review_seller(uuid, text, text, int, text) from public, anon;
grant execute on function api.review_seller(uuid, text, text, int, text) to authenticated;

-- =====================================================================================================================
-- 10. api.kyc_application: the reviewer's read of one application
-- =====================================================================================================================
create function api.kyc_application(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_s parties.seller%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.kyc.review')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_seller_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into v_s from parties.seller where id = p_seller_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  return parties.application_json(p_seller_id) || jsonb_build_object('created_by_is_agent', v_s.created_by <> v_s.owner_user_id,
           'own_application', v_uid in (v_s.owner_user_id, v_s.created_by));
end $$;
revoke all on function api.kyc_application(uuid) from public, anon;
grant execute on function api.kyc_application(uuid) to authenticated;
