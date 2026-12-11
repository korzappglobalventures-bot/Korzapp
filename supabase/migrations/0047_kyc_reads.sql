-- 0047_kyc_reads
-- Source: docs/SELLER-ONBOARDING.md section 4 (read RPCs), docs/03-PRD.md 11 (Onboarding and KYC, KYC queue), docs/DBSCHEMA.md 29.1 (C-40..C-43).
-- Depends on 0046 (statuses, pan_last4, created_by, seller_application_event, kyc-documents bucket), 0040 (AAL2 for platform permissions),
-- 0002 (audit.audit_log, audit.mask_pii).
--
-- Three RPCs, schema `api`, SECURITY DEFINER, empty search_path, EXECUTE: authenticated only. Errors are P0001 messages.
--   api.get_my_application(p_seller_id uuid default null)       the application as the owner (or the creating agent) sees it
--   api.kyc_queue(p_status, p_limit, p_after)                   the reviewer's queue, masked, keyset pagination
--   api.access_kyc_document(p_document_id uuid)                 permission check + audit row for ONE document view; the Edge Function
--                                                               kyc-document-url calls it with the caller's JWT, then signs the URL
--
-- Who may do what:
--   * get_my_application: the seller's owner_user_id, or the field agent who created the seller (created_by = caller AND
--     api.has_permission('sellers.onboard_assisted'), which needs AAL2). Anyone else gets not_found (existence is not revealed).
--     With a null id the caller's only application is used; zero is not_found, more than one is invalid_input.
--   * kyc_queue: api.has_permission('sellers.kyc.review') (AAL2), otherwise forbidden.
--   * access_kyc_document: the owner, the creating agent (AAL2), or a reviewer with sellers.kyc.review (AAL2). Otherwise not_found.
--
-- Never returned by any of them: pan_enc, a full bank account number (account_no_enc), a storage path (only access_kyc_document returns
-- one, to the Edge Function, never to a screen), a phone number, an internal event `detail`.
--
-- Decisions recorded in C-43: required_documents is an empty list until the per-segment rule is decided [TBD, client/CA], so
-- can_submit means "the caller may edit and consent is recorded", nothing more; seller_document has no reason column yet, so the
-- per-document reject reason is not returned (0048 adds it with the review RPCs).
set lock_timeout = '5s';

-- =====================================================================================================================
-- api.get_my_application
-- =====================================================================================================================
create function api.get_my_application(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_agent   boolean;
  v_id      uuid;
  v_n       int;
  s         parties.seller%rowtype;
  v_consent timestamptz;
  v_info    jsonb;
  v_dec     jsonb;
  v_can_edit boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  v_agent := (select api.has_permission('sellers.onboard_assisted'));

  if p_seller_id is null then
    select count(*), (array_agg(x.id))[1] into v_n, v_id
      from (select id from parties.seller
             where owner_user_id = v_uid or (v_agent and created_by = v_uid)
             order by created_at limit 2) x;
    if v_n = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
    if v_n > 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  else
    v_id := p_seller_id;
  end if;

  select * into s from parties.seller
   where id = v_id and (owner_user_id = v_uid or (v_agent and created_by = v_uid));
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  select max(created_at) into v_consent from parties.seller_application_event where seller_id = s.id and kind = 'consent_recorded';
  v_can_edit := s.status in ('applied', 'kyc_info_needed');

  select jsonb_build_object('reason', e.reason, 'at', e.created_at) into v_info
    from parties.seller_application_event e
   where e.seller_id = s.id and e.kind = 'info_requested' and s.status = 'kyc_info_needed'
   order by e.created_at desc, e.id desc limit 1;

  select jsonb_build_object('outcome', e.kind, 'reason', e.reason, 'at', e.created_at) into v_dec
    from parties.seller_application_event e
   where e.seller_id = s.id and e.kind in ('approved', 'rejected') and s.status in ('approved', 'rejected', 'live', 'warned')
   order by e.created_at desc, e.id desc limit 1;

  return jsonb_build_object(
    'seller_id', s.id,
    'status', s.status,
    'version', s.version,
    'display_name', s.display_name,
    'legal_name', s.legal_name,
    'tax_segment', s.tax_segment,
    'home_state_code', s.home_state_code,
    'gstin', s.gstin,
    'enrolment_number', s.enrolment_number,
    'udyam_number', s.udyam_number,
    'pan_last4', s.pan_last4,
    'bank', (select jsonb_build_object('holder', b.account_holder, 'ifsc', b.ifsc, 'account_last4', b.account_last4, 'status', b.status)
               from parties.seller_bank_account b
              where b.seller_id = s.id and b.status <> 'retired'
              order by b.is_primary desc, b.created_at desc limit 1),
    'warehouse', (select jsonb_build_object('label', w.label, 'address', w.address, 'pincode', w.pincode)
                    from parties.seller_warehouse w
                   where w.seller_id = s.id and w.active
                   order by w.is_pickup desc, w.id limit 1),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'doc_type', d.doc_type, 'status', d.status,
                                                               'created_at', d.created_at) order by d.created_at, d.id)
                             from parties.seller_document d where d.seller_id = s.id), '[]'::jsonb),
    'required_documents', '[]'::jsonb,                                  -- [TBD] per segment and category (C-43)
    'consent', jsonb_build_object('recorded', v_consent is not null, 'at', v_consent),
    'info_request', v_info,
    'decision', v_dec,
    'can_edit', v_can_edit,
    'can_submit', v_can_edit and v_consent is not null,
    'timeline', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'to_status', e.to_status, 'at', e.created_at)
                                           order by e.created_at, e.id)
                            from parties.seller_application_event e where e.seller_id = s.id), '[]'::jsonb));
end $$;
revoke all on function api.get_my_application(uuid) from public, anon;
grant execute on function api.get_my_application(uuid) to authenticated;

-- =====================================================================================================================
-- api.kyc_queue
-- =====================================================================================================================
create function api.kyc_queue(p_status text default 'kyc_pending', p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid      uuid := (select auth.uid());
  v_after_ts timestamptz;
  v_after_id uuid;
  v_items    jsonb;
  v_next     jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not (select api.has_permission('sellers.kyc.review')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_status is null or p_status not in ('kyc_pending', 'kyc_info_needed', 'approved', 'rejected')
     or p_limit is null or p_limit < 1 or p_limit > 50 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_after is not null then
    begin
      v_after_ts := (p_after ->> 'submitted_at')::timestamptz;
      v_after_id := (p_after ->> 'seller_id')::uuid;
    exception when others then
      raise exception 'invalid_input' using errcode = 'P0001';
    end;
    if v_after_ts is null or v_after_id is null then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
  end if;

  with q as (
    select s.id, s.display_name, s.legal_name, s.tax_segment, s.home_state_code, s.gstin, s.enrolment_number, s.udyam_number,
           s.pan_last4, s.created_by <> s.owner_user_id as by_agent,
           coalesce(ev.at, s.created_at) as sub
      from parties.seller s
      left join lateral (select max(e.created_at) as at from parties.seller_application_event e
                          where e.seller_id = s.id and e.kind in ('submitted', 'resubmitted')) ev on true
     where s.status = p_status
  ), page as (
    select q.*, row_number() over (order by q.sub, q.id) as rn
      from (select * from q
             where p_after is null or (q.sub, q.id) > (v_after_ts, v_after_id)
             order by sub, id limit p_limit + 1) q
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'seller_id', p.id, 'display_name', p.display_name, 'legal_name', p.legal_name, 'tax_segment', p.tax_segment,
           'home_state_code', p.home_state_code, 'gstin', p.gstin, 'enrolment_number', p.enrolment_number,
           'udyam_number', p.udyam_number, 'pan_last4', p.pan_last4,
           'bank_last4', (select b.account_last4 from parties.seller_bank_account b
                           where b.seller_id = p.id and b.status <> 'retired' order by b.is_primary desc, b.created_at desc limit 1),
           'created_by_is_agent', p.by_agent,
           'submitted_at', p.sub,
           'age_hours', floor(extract(epoch from (now() - p.sub)) / 3600)::int,
           'document_count', (select count(*) from parties.seller_document d where d.seller_id = p.id),
           'documents_pending', (select count(*) from parties.seller_document d where d.seller_id = p.id and d.status = 'uploaded'))
         order by p.sub, p.id) filter (where p.rn <= p_limit), '[]'::jsonb),
         (select jsonb_build_object('submitted_at', l.sub, 'seller_id', l.id)
            from page l where l.rn = p_limit and exists (select 1 from page m where m.rn = p_limit + 1))
    into v_items, v_next
    from page p;

  return jsonb_build_object('items', v_items, 'next', v_next);
end $$;
revoke all on function api.kyc_queue(text, int, jsonb) from public, anon;
grant execute on function api.kyc_queue(text, int, jsonb) to authenticated;

-- =====================================================================================================================
-- api.access_kyc_document: the permission check and the audit row for one document view
-- =====================================================================================================================
-- Volatile on purpose: every successful call writes an audit row (who viewed which document). The Edge Function kyc-document-url calls
-- it with the CALLER's JWT (so auth.uid() and the aal claim are the caller's), then signs a short-lived URL with the service role.
create function api.access_kyc_document(p_document_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  d        parties.seller_document%rowtype;
  s        parties.seller%rowtype;
  v_role   text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_document_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into d from parties.seller_document where id = p_document_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select * into s from parties.seller where id = d.seller_id;

  if s.owner_user_id = v_uid then
    v_role := 'seller';
  elsif s.created_by = v_uid and (select api.has_permission('sellers.onboard_assisted')) then
    v_role := 'field_agent';
  elsif (select api.has_permission('sellers.kyc.review')) then
    v_role := 'reviewer';
  else
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, v_role, 'parties.kyc_document.view', 'parties.seller_document', d.id::text,
          nullif(current_setting('app.request_id', true), ''), null,
          jsonb_build_object('seller_id', d.seller_id, 'doc_type', d.doc_type));

  return jsonb_build_object('bucket', 'kyc-documents', 'path', d.storage_path, 'doc_type', d.doc_type, 'seller_id', d.seller_id);
end $$;
revoke all on function api.access_kyc_document(uuid) from public, anon;
grant execute on function api.access_kyc_document(uuid) to authenticated;
