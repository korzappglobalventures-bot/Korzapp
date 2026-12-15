-- 0116_admin_compliance_desk
-- Source: docs/03-PRD.md 4.3 (compliance centre), 11 / 578 (yearly dark-pattern self-audit), docs/DBSCHEMA.md 20 (compliance), 25.3 (permissions),
-- 29.1 C-120 (this entry). Depends on 0004 (api.has_permission, AAL2 rule 0040), 0005 (roles), 0002 (audit.audit_log), 0064 (erasure_request,
-- data_export_request, consent_record, consent_current, compliance.tg_forbid_mutation, compliance.erasure_blockers), 0099 (support.sla_breach).
--
-- Replaces the UI-only mock of the admin Compliance desk with what the database can really show. READ ONLY except one append-only register.
--   api.compliance_overview()                       counts, the effective cooling-off value and where it comes from, recorded SLA breaches
--   api.compliance_erasure_list(status, limit, after)   keyset page of erasure requests
--   api.compliance_erasure_detail(request_id)       one request; writes ONE audit row per open
--   api.compliance_export_list(status, limit, after)    keyset page of data export requests (status and dates only)
--   api.compliance_consent_summary()                counts per purpose (current granted / withdrawn, changes in the last 30 days)
--   api.compliance_audit_list()                     the dark-pattern audit register
--   api.compliance_record_audit(...)                append one audit row (corrections are new rows, never edits)
--
-- Permissions: NEW keys compliance.view and compliance.audit_manage, seeded to compliance_officer and super_admin only (draft mapping, owner
-- reviews: CLIENT-DECISIONS A 28). Neither key is added to the admin entry gate list: compliance_officer already passes it with audit.view.
-- api.has_permission requires an AAL2 token for platform roles (0040); unchanged.
--
-- Privacy (decided with the owner). RETURNED: ids of the request, status, dates, attempts, an error class, the block-reason keys, the phone as
-- ten characters (eight stars and the LAST TWO digits; null once the account is erased), aggregate counts. NEVER RETURNED: the user id, a full phone,
-- email, name, address, order or ticket text, the export file path or size, an IP or device, a person's consent history, the id of the staff
-- member who recorded an audit. Opening one erasure request writes ONE audit row (compliance.erasure_view, no before / after); lists and
-- aggregates write none.
--
-- Dark-pattern audit register (compliance.dark_pattern_audit, DBSCHEMA 20): insert-only evidence. RLS on with no policy and no grant, an
-- append-only trigger (update, delete, truncate raise append_only), unique per year and auditor type. The 13 patterns are the CCPA Guidelines for
-- Prevention and Regulation of Dark Patterns 2023 (Annexure 1) [VERIFY - counsel]; each audit must list all 13 once. NOT built: the public
-- certificate view, any pass or certificate on a public page, reading a report back (needs an Edge Function), a second signer (the PRD requires
-- none; the recorder is the sign-off), policy versions, ranking versions.
--
-- Storage: private bucket compliance-reports, PDF only, 20 MiB (technical default). ONE insert policy for compliance.audit_manage; no select,
-- update or delete policy. On NO sweep allowlist (0097): retention is [VERIFY - counsel].
--
-- Error codes (SQLSTATE P0001, message = stable code): not_authenticated, forbidden, invalid_input, not_found, already_recorded.
set lock_timeout = '5s';

-- ===== permissions (draft mapping like 0005 / 0111; the owner reviews the role matrix) =====
insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-00000000000c', 'compliance.view'),
  ('00000000-0000-7000-9000-000000000005', 'compliance.view'),
  ('00000000-0000-7000-9000-00000000000c', 'compliance.audit_manage'),
  ('00000000-0000-7000-9000-000000000005', 'compliance.audit_manage')
on conflict do nothing;

-- ===== the audit register =====
create table compliance.dark_pattern_audit (
  id              uuid primary key default gen_random_uuid(),
  audit_year      int  not null check (audit_year between 2024 and 2100),
  auditor_name    text not null check (char_length(auditor_name) between 1 and 120),
  auditor_type    text not null check (auditor_type in ('internal', 'external')),
  conducted_on    date not null,
  scope           text not null check (char_length(scope) between 1 and 2000),
  result          text not null check (result in ('pass', 'pass_with_actions', 'fail')),
  findings        jsonb not null check (jsonb_typeof(findings) = 'array' and jsonb_array_length(findings) = 13),
  report_ref      text not null check (report_ref ~ '^[0-9]{4}/[0-9a-f-]{36}\.pdf$'),     -- path in the private bucket compliance-reports
  certificate_ref text check (certificate_ref is null or certificate_ref ~ '^[0-9]{4}/[0-9a-f-]{36}\.pdf$'),
  displayed_from  date,
  displayed_until date,
  signed_off_by   uuid not null,                                                       -- the recorder; never returned by a read
  created_at      timestamptz not null default now(),
  unique (audit_year, auditor_type),
  check (displayed_from is null or displayed_until is null or displayed_from <= displayed_until)
);
alter table compliance.dark_pattern_audit enable row level security;                    -- no policy and no grant: RPCs only
alter table compliance.dark_pattern_audit owner to r_compliance;
revoke all on compliance.dark_pattern_audit from public, anon, authenticated, service_role;
create trigger dark_pattern_audit_append_only before update or delete on compliance.dark_pattern_audit
  for each row execute function compliance.tg_forbid_mutation();
create trigger dark_pattern_audit_no_truncate before truncate on compliance.dark_pattern_audit
  for each statement execute function compliance.tg_forbid_mutation();

-- ===== the bucket: private, PDF only, insert only =====
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('compliance-reports', 'compliance-reports', false, 20971520, array['application/pdf'])
on conflict (id) do nothing;

create policy compliance_reports_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'compliance-reports'
              and name ~ '^[0-9]{4}/[0-9a-f-]{36}\.pdf$'
              and (select api.has_permission('compliance.audit_manage')));

-- ===== helpers (no client grant) =====
create function compliance.mask_phone(p_phone text) returns text
language sql immutable set search_path = '' as $$
  select case when p_phone is null or p_phone !~ '^\+?[0-9]{6,15}$' then null else '********' || right(p_phone, 2) end
$$;

-- one erasure request as the desk may see it
create function compliance.erasure_item(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'request_id', e.id, 'status', e.status, 'requested_at', e.requested_at, 'due_at', e.due_at,
           'attempts', e.attempts, 'last_error', e.last_error,
           'block_reasons', to_jsonb(coalesce(e.last_block_reasons, '{}'::text[])),
           'completed_at', e.completed_at, 'cancelled_at', e.cancelled_at,
           'phone_masked', compliance.mask_phone((select u.phone from auth.users u where u.id = e.user_id)))
    from compliance.erasure_request e where e.id = p_id
$$;

-- the gate every desk read shares
create function compliance.require_desk(p_key text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if not (select api.has_permission(p_key)) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  return v_uid;
end $$;
revoke all on function compliance.mask_phone(text) from public, anon, authenticated, service_role;
revoke all on function compliance.erasure_item(uuid) from public, anon, authenticated, service_role;
revoke all on function compliance.require_desk(text) from public, anon, authenticated, service_role;

-- =====================================================================================================================
-- api.compliance_overview
-- =====================================================================================================================
create function api.compliance_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_days   int;
  v_source text;
  v_er     jsonb;
  v_ex     jsonb;
  v_sla    jsonb;
begin
  perform compliance.require_desk('compliance.view');

  -- the same rule as compliance.config_int (0064): an approved, current, numeric row within 1..365, else the built-in default
  select (c.value #>> '{}')::int into v_days
    from platform.config_value c
   where c.key = 'compliance.erasure_cooling_off_days' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,6}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_days is null or v_days < 1 or v_days > 365 then
    v_days := compliance.config_int('compliance.erasure_cooling_off_days', 7, 1, 365);
    v_source := 'dev_default';
  else
    v_source := 'approved_row';
  end if;

  select coalesce(jsonb_object_agg(k.status, coalesce(c.n, 0)), '{}'::jsonb) into v_er
    from (values ('pending'), ('processing'), ('completed'), ('cancelled')) k(status)
    left join (select e.status, count(*)::int n from compliance.erasure_request e group by e.status) c on c.status = k.status;
  select coalesce(jsonb_object_agg(k.status, coalesce(c.n, 0)), '{}'::jsonb) into v_ex
    from (values ('requested'), ('building'), ('ready'), ('failed'), ('expired')) k(status)
    left join (select e.status, count(*)::int n from compliance.data_export_request e group by e.status) c on c.status = k.status;
  select coalesce(jsonb_agg(jsonb_build_object('subject_type', b.subject_type, 'kind', b.kind, 'count', b.n) order by b.subject_type, b.kind), '[]'::jsonb)
    into v_sla
    from (select subject_type, kind, count(*)::int n from support.sla_breach group by subject_type, kind) b;

  return jsonb_build_object(
    'cooling_off', jsonb_build_object('days', v_days, 'source', v_source),
    'erasure', v_er,
    'erasure_pending_blocked', (select count(*)::int from compliance.erasure_request e
                                 where e.status = 'pending' and coalesce(cardinality(e.last_block_reasons), 0) > 0),
    'exports', v_ex,
    'sla_breaches', v_sla,
    'audit', jsonb_build_object('count', (select count(*)::int from compliance.dark_pattern_audit),
                                'latest_year', (select max(a.audit_year) from compliance.dark_pattern_audit a)));
end $$;
revoke all on function api.compliance_overview() from public, anon, service_role;
grant execute on function api.compliance_overview() to authenticated;

-- =====================================================================================================================
-- api.compliance_erasure_list
-- =====================================================================================================================
create function api.compliance_erasure_list(p_status text default null, p_limit int default 25, p_after jsonb default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ts    timestamptz;
  v_id    uuid;
  v_ids   uuid[];
  v_keys  jsonb;
  v_n     int;
  v_total int;
  v_next  jsonb;
  v_items jsonb;
begin
  perform compliance.require_desk('compliance.view');
  if p_limit is null or p_limit < 1 or p_limit > 50
     or (p_status is not null and p_status not in ('pending', 'processing', 'completed', 'cancelled')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_after is not null then
    begin
      v_ts := (p_after ->> 'k')::timestamptz;
      v_id := (p_after ->> 'id')::uuid;
    exception when others then
      raise exception 'invalid_input' using errcode = 'P0001';
    end;
    if v_ts is null or v_id is null then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
  end if;

  select count(*)::int into v_total
    from (select 1 from compliance.erasure_request e where p_status is null or e.status = p_status limit 1001) c;

  select array_agg(x.id order by x.requested_at desc, x.id desc), jsonb_agg(to_jsonb(x.requested_at) order by x.requested_at desc, x.id desc)
    into v_ids, v_keys
    from (select e.id, e.requested_at from compliance.erasure_request e
           where (p_status is null or e.status = p_status)
             and (p_after is null or (e.requested_at, e.id) < (v_ts, v_id))
           order by e.requested_at desc, e.id desc limit p_limit + 1) x;

  v_n := coalesce(cardinality(v_ids), 0);
  if v_n > p_limit then
    v_next := jsonb_build_object('k', v_keys -> (p_limit - 1), 'id', v_ids[p_limit]);
    v_ids := v_ids[1:p_limit];
  end if;

  select coalesce(jsonb_agg(compliance.erasure_item(t.id) order by t.ord), '[]'::jsonb)
    into v_items from unnest(coalesce(v_ids, '{}'::uuid[])) with ordinality t(id, ord);

  return jsonb_build_object('items', v_items, 'next', v_next, 'total', least(v_total, 1000), 'total_capped', v_total > 1000);
end $$;
revoke all on function api.compliance_erasure_list(text, int, jsonb) from public, anon, service_role;
grant execute on function api.compliance_erasure_list(text, int, jsonb) to authenticated;

-- =====================================================================================================================
-- api.compliance_erasure_detail (volatile: one audit row per open)
-- =====================================================================================================================
create function api.compliance_erasure_detail(p_request_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := compliance.require_desk('compliance.view');
  e     compliance.erasure_request%rowtype;
begin
  if p_request_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into e from compliance.erasure_request x where x.id = p_request_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id)
  values (v_uid, 'staff', 'compliance.erasure_view', 'compliance.erasure_request', e.id::text, nullif(current_setting('app.request_id', true), ''));
  return compliance.erasure_item(e.id)
         || jsonb_build_object('blockers_now',
              case when e.status in ('pending', 'processing') then to_jsonb(compliance.erasure_blockers(e.user_id)) else null end);
end $$;
revoke all on function api.compliance_erasure_detail(uuid) from public, anon, service_role;
grant execute on function api.compliance_erasure_detail(uuid) to authenticated;

-- =====================================================================================================================
-- api.compliance_export_list
-- =====================================================================================================================
create function api.compliance_export_list(p_status text default null, p_limit int default 25, p_after jsonb default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ts    timestamptz;
  v_id    uuid;
  v_rows  jsonb;
  v_n     int;
  v_total int;
  v_next  jsonb;
begin
  perform compliance.require_desk('compliance.view');
  if p_limit is null or p_limit < 1 or p_limit > 50
     or (p_status is not null and p_status not in ('requested', 'building', 'ready', 'failed', 'expired')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_after is not null then
    begin
      v_ts := (p_after ->> 'k')::timestamptz;
      v_id := (p_after ->> 'id')::uuid;
    exception when others then
      raise exception 'invalid_input' using errcode = 'P0001';
    end;
    if v_ts is null or v_id is null then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
  end if;

  select count(*)::int into v_total
    from (select 1 from compliance.data_export_request e where p_status is null or e.status = p_status limit 1001) c;

  select jsonb_agg(jsonb_build_object(
           'request_id', x.id, 'status', x.status, 'requested_at', x.requested_at, 'started_at', x.started_at,
           'ready_at', x.ready_at, 'expires_at', x.expires_at, 'attempts', x.attempts, 'error_code', x.error_code)
           order by x.requested_at desc, x.id desc)
    into v_rows
    from (select e.* from compliance.data_export_request e
           where (p_status is null or e.status = p_status)
             and (p_after is null or (e.requested_at, e.id) < (v_ts, v_id))
           order by e.requested_at desc, e.id desc limit p_limit + 1) x;

  v_n := coalesce(jsonb_array_length(v_rows), 0);
  if v_n > p_limit then
    v_next := jsonb_build_object('k', v_rows -> (p_limit - 1) -> 'requested_at', 'id', v_rows -> (p_limit - 1) -> 'request_id');
    select jsonb_agg(r.value order by r.ord) into v_rows from jsonb_array_elements(v_rows) with ordinality r(value, ord) where r.ord <= p_limit;
  end if;

  return jsonb_build_object('items', coalesce(v_rows, '[]'::jsonb), 'next', v_next, 'total', least(v_total, 1000), 'total_capped', v_total > 1000);
end $$;
revoke all on function api.compliance_export_list(text, int, jsonb) from public, anon, service_role;
grant execute on function api.compliance_export_list(text, int, jsonb) to authenticated;

-- =====================================================================================================================
-- api.compliance_consent_summary (counts only; no user id, no per-person history)
-- =====================================================================================================================
create function api.compliance_consent_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_since timestamptz := now() - interval '30 days';
begin
  perform compliance.require_desk('compliance.view');
  return jsonb_build_object('purposes', (
    select jsonb_agg(jsonb_build_object(
             'purpose', k.purpose,
             'granted', coalesce(c.granted, 0), 'withdrawn', coalesce(c.withdrawn, 0), 'changes_30d', coalesce(h.n, 0)) order by k.ord)
      from (values (1, 'marketing_whatsapp'), (2, 'marketing_sms'), (3, 'marketing_email'), (4, 'marketing_push'), (5, 'personalisation'),
                   (6, 'analytics'), (7, 'location'), (8, 'contact_sync'), (9, 'ai_processing')) k(ord, purpose)
      left join (select purpose, count(*) filter (where status = 'granted')::int granted, count(*) filter (where status = 'withdrawn')::int withdrawn
                   from compliance.consent_current group by purpose) c on c.purpose = k.purpose
      left join (select purpose, count(*)::int n from compliance.consent_record where recorded_at >= v_since group by purpose) h on h.purpose = k.purpose));
end $$;
revoke all on function api.compliance_consent_summary() from public, anon, service_role;
grant execute on function api.compliance_consent_summary() to authenticated;

-- =====================================================================================================================
-- api.compliance_audit_list
-- =====================================================================================================================
create function api.compliance_audit_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := compliance.require_desk('compliance.view');
begin
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'audit_year', a.audit_year, 'auditor_name', a.auditor_name, 'auditor_type', a.auditor_type,
             'conducted_on', a.conducted_on, 'scope', a.scope, 'result', a.result, 'findings', a.findings,
             'report_ref', a.report_ref, 'certificate_ref', a.certificate_ref,
             'displayed_from', a.displayed_from, 'displayed_until', a.displayed_until,
             'recorded_at', a.created_at, 'recorded_by_me', a.signed_off_by = v_uid)
             order by a.audit_year desc, a.auditor_type, a.id)
      from (select * from compliance.dark_pattern_audit x order by x.audit_year desc, x.auditor_type, x.id limit 100) a), '[]'::jsonb));
end $$;
revoke all on function api.compliance_audit_list() from public, anon, service_role;
grant execute on function api.compliance_audit_list() to authenticated;

-- =====================================================================================================================
-- api.compliance_record_audit (append one row; a correction is a new row)
-- =====================================================================================================================
create function api.compliance_record_audit(
  p_audit_year      int,
  p_auditor_name    text,
  p_auditor_type    text,
  p_conducted_on    date,
  p_scope           text,
  p_result          text,
  p_findings        jsonb,
  p_report_ref      text,
  p_certificate_ref text default null,
  p_displayed_from  date default null,
  p_displayed_until date default null
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid      uuid := compliance.require_desk('compliance.audit_manage');
  v_name     text := btrim(coalesce(p_auditor_name, ''));
  v_scope    text := btrim(coalesce(p_scope, ''));
  v_patterns text[] := array['false_urgency', 'basket_sneaking', 'confirm_shaming', 'forced_action', 'subscription_trap', 'interface_interference',
                             'bait_and_switch', 'drip_pricing', 'disguised_advertisement', 'nagging', 'trick_question', 'saas_billing', 'rogue_malware'];
  f          jsonb;
  v_seen     text[] := '{}';
  v_actions  int := 0;
  v_id       uuid;
begin
  if p_audit_year is null or p_audit_year < 2024 or p_audit_year > 2100
     or char_length(v_name) not between 1 and 120
     or p_auditor_type is null or p_auditor_type not in ('internal', 'external')
     or p_conducted_on is null or p_conducted_on > (now() at time zone 'Asia/Kolkata')::date
     or char_length(v_scope) not between 1 and 2000
     or p_result is null or p_result not in ('pass', 'pass_with_actions', 'fail')
     or p_findings is null or jsonb_typeof(p_findings) <> 'array' or jsonb_array_length(p_findings) <> 13
     or p_report_ref is null or p_report_ref !~ '^[0-9]{4}/[0-9a-f-]{36}\.pdf$' or left(p_report_ref, 4) <> p_audit_year::text
     or (p_certificate_ref is not null and (p_certificate_ref !~ '^[0-9]{4}/[0-9a-f-]{36}\.pdf$' or left(p_certificate_ref, 4) <> p_audit_year::text))
     or (p_displayed_from is not null and p_displayed_until is not null and p_displayed_from > p_displayed_until) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  -- all 13 patterns exactly once, each with an outcome; a note is required where action is needed
  for f in select value from jsonb_array_elements(p_findings) loop
    if jsonb_typeof(f) <> 'object'
       or jsonb_typeof(f -> 'pattern') <> 'string' or not ((f ->> 'pattern') = any (v_patterns)) or (f ->> 'pattern') = any (v_seen)
       or jsonb_typeof(f -> 'outcome') <> 'string' or (f ->> 'outcome') not in ('pass', 'action_needed')
       or (f ? 'note' and jsonb_typeof(f -> 'note') not in ('string', 'null'))
       or char_length(coalesce(f ->> 'note', '')) > 1000
       or ((f ->> 'outcome') = 'action_needed' and char_length(btrim(coalesce(f ->> 'note', ''))) = 0)
       or (select count(*) from jsonb_object_keys(f)) > 3 then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'findings';
    end if;
    v_seen := v_seen || (f ->> 'pattern');
    if (f ->> 'outcome') = 'action_needed' then v_actions := v_actions + 1; end if;
  end loop;
  if (p_result = 'pass' and v_actions > 0) or (p_result <> 'pass' and v_actions = 0) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'result';
  end if;

  -- the files must really be in the bucket
  if not exists (select 1 from storage.objects o where o.bucket_id = 'compliance-reports' and o.name = p_report_ref)
     or (p_certificate_ref is not null
         and not exists (select 1 from storage.objects o where o.bucket_id = 'compliance-reports' and o.name = p_certificate_ref)) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'report_ref';
  end if;

  begin
    insert into compliance.dark_pattern_audit (audit_year, auditor_name, auditor_type, conducted_on, scope, result, findings, report_ref,
                                               certificate_ref, displayed_from, displayed_until, signed_off_by)
    values (p_audit_year, v_name, p_auditor_type, p_conducted_on, v_scope, p_result, p_findings, p_report_ref,
            p_certificate_ref, p_displayed_from, p_displayed_until, v_uid)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'already_recorded' using errcode = 'P0001';
  end;

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, after, request_id)
  values (v_uid, 'staff', 'compliance.dark_pattern_audit.record', 'compliance.dark_pattern_audit', v_id::text,
          jsonb_build_object('audit_year', p_audit_year, 'auditor_type', p_auditor_type, 'result', p_result),
          nullif(current_setting('app.request_id', true), ''));

  return (select a.item from (
            select jsonb_build_object('id', x.id, 'audit_year', x.audit_year, 'auditor_name', x.auditor_name, 'auditor_type', x.auditor_type,
                     'conducted_on', x.conducted_on, 'scope', x.scope, 'result', x.result, 'findings', x.findings,
                     'report_ref', x.report_ref, 'certificate_ref', x.certificate_ref,
                     'displayed_from', x.displayed_from, 'displayed_until', x.displayed_until,
                     'recorded_at', x.created_at, 'recorded_by_me', true) item
              from compliance.dark_pattern_audit x where x.id = v_id) a);
end $$;
revoke all on function api.compliance_record_audit(int, text, text, date, text, text, jsonb, text, text, date, date) from public, anon, service_role;
grant execute on function api.compliance_record_audit(int, text, text, date, text, text, jsonb, text, text, date, date) to authenticated;
