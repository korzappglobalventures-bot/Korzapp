-- pgTAP: admin Compliance desk (migration 0116, DBSCHEMA C-120): api.compliance_* reads, the dark-pattern audit register, keys compliance.view
-- and compliance.audit_manage, bucket compliance-reports. Real callers: `authenticated` plus request.jwt.claims. All rolled back.
-- Ids: c6116000-0000-7000-8000-0000000000XX. Phones are fake.
--   users 01..05 customers (01 pending+blocked, 02 pending, 03 processing, 04 completed with the phone erased, 05 cancelled)
--   staff: a1 super_admin, a2 compliance_officer, a3 ops_admin (gets compliance.view inside the test only), a4 customer, a5 compliance_officer at AAL1
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure, privileges, seeds
-- ============================================================================
select has_function('api'::name, 'compliance_overview'::name, array[]::text[], 'api.compliance_overview exists');
select has_function('api'::name, 'compliance_erasure_list'::name, array['text', 'integer', 'jsonb'], 'api.compliance_erasure_list exists');
select has_function('api'::name, 'compliance_erasure_detail'::name, array['uuid'], 'api.compliance_erasure_detail exists');
select has_function('api'::name, 'compliance_export_list'::name, array['text', 'integer', 'jsonb'], 'api.compliance_export_list exists');
select has_function('api'::name, 'compliance_consent_summary'::name, array[]::text[], 'api.compliance_consent_summary exists');
select has_function('api'::name, 'compliance_audit_list'::name, array[]::text[], 'api.compliance_audit_list exists');
select has_function('api'::name, 'compliance_record_audit'::name,
                    array['integer', 'text', 'text', 'date', 'text', 'text', 'jsonb', 'text', 'text', 'date', 'date'], 'api.compliance_record_audit exists');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname like 'compliance\_%'
            and p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)), 7, 'all seven are SECURITY DEFINER with an empty search_path');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname like 'compliance\_%'
            and p.provolatile = 'v'), 2, 'only the erasure detail and the audit write are volatile');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and p.proname like 'compliance\_%' and a.grantee = 0), 0, 'none is executable by PUBLIC');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname like 'compliance\_%'
            and has_function_privilege('anon', p.oid, 'execute')), 0, 'anon has no EXECUTE');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname like 'compliance\_%'
            and has_function_privilege('authenticated', p.oid, 'execute')), 7, 'authenticated has EXECUTE on all seven');
select is(has_function_privilege('authenticated', 'compliance.erasure_item(uuid)', 'execute')
          or has_function_privilege('authenticated', 'compliance.require_desk(text)', 'execute')
          or has_function_privilege('authenticated', 'compliance.mask_phone(text)', 'execute'), false, 'the helpers have no client grant');
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'compliance.view'),
          array['compliance_officer', 'super_admin']::text[], 'compliance.view is seeded to compliance_officer and super_admin only');
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'compliance.audit_manage'),
          array['compliance_officer', 'super_admin']::text[], 'compliance.audit_manage is seeded to compliance_officer and super_admin only');
select ok(exists (select 1 from storage.buckets where id = 'compliance-reports' and not public and file_size_limit = 20971520
                   and allowed_mime_types = array['application/pdf']), 'bucket compliance-reports: private, 20 MiB, PDF only');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects'
            and (coalesce(qual, '') || coalesce(with_check, '')) like '%compliance-reports%'), 1, 'exactly one storage policy mentions the bucket');
select is((select cmd from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'compliance_reports_insert'),
          'INSERT', 'and it is an INSERT policy');
select ok((select relrowsecurity from pg_class where oid = 'compliance.dark_pattern_audit'::regclass), 'RLS is on for the register');
select is(has_table_privilege('authenticated', 'compliance.dark_pattern_audit', 'select')
          or has_table_privilege('anon', 'compliance.dark_pattern_audit', 'insert')
          or has_table_privilege('authenticated', 'compliance.dark_pattern_audit', 'insert'), false, 'no client grant on the register');

-- ============================================================================
-- B. Fixtures and the baseline (staff first, baseline, then data)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
insert into auth.users (id, email, phone)
select ('c6116000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-0116-' || n || '@korza.internal',
       case when n = 4 then null else '9199999777' || lpad(n::text, 2, '0') end
  from generate_series(1, 5) n;
insert into auth.users (id, email)
select u::uuid, 'pgt-0116-' || right(u, 2) || '@korza.internal'
  from unnest(array['c6116000-0000-7000-8000-0000000000a1', 'c6116000-0000-7000-8000-0000000000a2', 'c6116000-0000-7000-8000-0000000000a3',
                    'c6116000-0000-7000-8000-0000000000a4', 'c6116000-0000-7000-8000-0000000000a5']) u;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('c6116000-0000-7000-8000-0000000000a1', 'super_admin'), ('c6116000-0000-7000-8000-0000000000a2', 'compliance_officer'),
               ('c6116000-0000-7000-8000-0000000000a3', 'ops_admin'), ('c6116000-0000-7000-8000-0000000000a5', 'compliance_officer')) as u(uid, code)
  join identity.role r on r.code = u.code;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6116000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
insert into res values ('ov0', api.compliance_overview()), ('cs0', api.compliance_consent_summary());
reset role;

insert into compliance.erasure_request (id, user_id, status, requested_at, due_at, attempts, last_error, last_block_reasons, completed_at, cancelled_at) values
  ('c6116000-0000-7000-8000-0000000000e1', 'c6116000-0000-7000-8000-000000000001', 'pending', now() - interval '3 days', now() + interval '4 days', 2, 'erasure_blocked', array['open_order'], null, null),
  ('c6116000-0000-7000-8000-0000000000e2', 'c6116000-0000-7000-8000-000000000002', 'pending', now() - interval '2 days', now() + interval '5 days', 0, null, null, null, null),
  ('c6116000-0000-7000-8000-0000000000e3', 'c6116000-0000-7000-8000-000000000003', 'processing', now() - interval '1 day', now() - interval '1 hour', 1, null, null, null, null),
  ('c6116000-0000-7000-8000-0000000000e4', 'c6116000-0000-7000-8000-000000000004', 'completed', now() - interval '20 days', now() - interval '13 days', 1, null, null, now() - interval '12 days', null),
  ('c6116000-0000-7000-8000-0000000000e5', 'c6116000-0000-7000-8000-000000000005', 'cancelled', now() - interval '10 days', now() - interval '3 days', 0, null, null, null, now() - interval '9 days');
insert into compliance.data_export_request (id, user_id, status, requested_at, ready_at, expires_at, file_path, size_bytes, attempts, error_code) values
  ('c6116000-0000-7000-8000-0000000000d1', 'c6116000-0000-7000-8000-000000000001', 'ready', now() - interval '2 days', now() - interval '2 days', now() + interval '5 days',
   'users/c6116000-0000-7000-8000-000000000001/exports/c6116000-0000-7000-8000-0000000000d1.json', 2048, 1, null);
insert into compliance.data_export_request (id, user_id, status, requested_at, attempts, error_code) values
  ('c6116000-0000-7000-8000-0000000000d2', 'c6116000-0000-7000-8000-000000000002', 'failed', now() - interval '1 day', 3, 'build_failed');
insert into compliance.consent_record (user_id, purpose, status, channel, source) values
  ('c6116000-0000-7000-8000-000000000001', 'marketing_sms', 'granted', 'account_page', 'user'),
  ('c6116000-0000-7000-8000-000000000001', 'marketing_sms', 'withdrawn', 'account_page', 'user'),
  ('c6116000-0000-7000-8000-000000000002', 'marketing_sms', 'granted', 'account_page', 'user'),
  ('c6116000-0000-7000-8000-000000000003', 'analytics', 'granted', 'account_page', 'user');
insert into support.sla_breach (subject_type, subject_id, kind, due_at, status_at_detection, detected_by)
values ('grievance', 'zz0116-g1', 'acknowledge', now() - interval '1 day', 'received', 'sweeper');
-- the view-only role, inside this test only
insert into identity.permission (role_id, code) select r.id, 'compliance.view' from identity.role r where r.code = 'ops_admin' on conflict do nothing;

-- ============================================================================
-- C. Authentication and permission
-- ============================================================================
set local role anon;
select throws_ok($$select api.compliance_overview()$$, '42501', null, 'C. anon cannot call the overview');
select throws_ok($$select api.compliance_record_audit(2026, 'x', 'internal', current_date, 's', 'pass', '[]', '2026/c6116000-0000-7000-8000-0000000000f0.pdf')$$,
                 '42501', null, 'C. anon cannot record an audit');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.compliance_overview()$$, 'P0001', 'not_authenticated', 'C. overview without a subject: not_authenticated');
select throws_ok($$select api.compliance_erasure_detail('c6116000-0000-7000-8000-0000000000e1')$$, 'P0001', 'not_authenticated', 'C. detail without a subject: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"c6116000-0000-7000-8000-0000000000a4","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.compliance_overview()$$, 'P0001', 'forbidden', 'C. a customer: overview forbidden');
select throws_ok($$select api.compliance_erasure_list()$$, 'P0001', 'forbidden', 'C. a customer: erasure list forbidden');
select throws_ok($$select api.compliance_erasure_detail('c6116000-0000-7000-8000-0000000000e1')$$, 'P0001', 'forbidden', 'C. a customer: detail forbidden');
select throws_ok($$select api.compliance_export_list()$$, 'P0001', 'forbidden', 'C. a customer: export list forbidden');
select throws_ok($$select api.compliance_consent_summary()$$, 'P0001', 'forbidden', 'C. a customer: consent summary forbidden');
select throws_ok($$select api.compliance_audit_list()$$, 'P0001', 'forbidden', 'C. a customer: audit list forbidden');
select set_config('request.jwt.claims', '{"sub":"c6116000-0000-7000-8000-0000000000a5","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.compliance_overview()$$, 'P0001', 'forbidden', 'C. compliance_officer with an AAL1 token: overview forbidden');
select throws_ok($$select api.compliance_erasure_detail('c6116000-0000-7000-8000-0000000000e1')$$, 'P0001', 'forbidden', 'C. compliance_officer with an AAL1 token: detail forbidden');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'compliance.erasure_view' and target_id like 'c6116000-%'), 0, 'C. no audit row from any refused call');

-- ============================================================================
-- D. Reads as compliance_officer (AAL2)
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6116000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
insert into res values ('ov1', api.compliance_overview()), ('cs1', api.compliance_consent_summary()), ('au0', api.compliance_audit_list()),
  ('er_all', api.compliance_erasure_list(null, 50)), ('er_p1', api.compliance_erasure_list('pending', 1)), ('ex_all', api.compliance_export_list(null, 50));
insert into res select 'er_p2', api.compliance_erasure_list('pending', 1, (select r -> 'next' from res where tag = 'er_p1'));
insert into res values ('d1', api.compliance_erasure_detail('c6116000-0000-7000-8000-0000000000e1')),
                       ('d4', api.compliance_erasure_detail('c6116000-0000-7000-8000-0000000000e4'));
select throws_ok($$select api.compliance_erasure_detail('c6116000-0000-7000-8000-0000000000ff')$$, 'P0001', 'not_found', 'D. unknown request: not_found');
select throws_ok($$select api.compliance_erasure_detail(null)$$, 'P0001', 'invalid_input', 'D. null id: invalid_input');
select throws_ok($$select api.compliance_erasure_list('blocked')$$, 'P0001', 'invalid_input', 'D. the mock status "blocked" does not exist: invalid_input');
select throws_ok($$select api.compliance_erasure_list(null, 0)$$, 'P0001', 'invalid_input', 'D. limit 0: invalid_input');
select throws_ok($$select api.compliance_erasure_list(null, 51)$$, 'P0001', 'invalid_input', 'D. limit 51: invalid_input');
select throws_ok($$select api.compliance_erasure_list(null, 5, '{"k":"nonsense","id":"x"}')$$, 'P0001', 'invalid_input', 'D. a bad cursor: invalid_input');
select throws_ok($$select api.compliance_export_list('blocked')$$, 'P0001', 'invalid_input', 'D. export list: a bad status is invalid_input');
reset role;

-- key sets: the JSON holds exactly the allowed keys, so a new field cannot slip in unnoticed
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'items' -> 0 from res where tag = 'er_all')) k),
          array['attempts', 'block_reasons', 'cancelled_at', 'completed_at', 'due_at', 'last_error', 'phone_masked', 'request_id', 'requested_at', 'status']::text[],
          'D. an erasure list item has exactly the allowed keys');
select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'd1')) k),
          array['attempts', 'block_reasons', 'blockers_now', 'cancelled_at', 'completed_at', 'due_at', 'last_error', 'phone_masked', 'request_id', 'requested_at', 'status']::text[],
          'D. the detail has the same keys plus blockers_now');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'items' -> 0 from res where tag = 'ex_all')) k),
          array['attempts', 'error_code', 'expires_at', 'ready_at', 'request_id', 'requested_at', 'started_at', 'status']::text[],
          'D. an export list item has exactly the allowed keys (no path, no size, no user)');
select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'ov1')) k),
          array['audit', 'cooling_off', 'erasure', 'erasure_pending_blocked', 'exports', 'sla_breaches']::text[], 'D. the overview has exactly the allowed keys');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'purposes' -> 0 from res where tag = 'cs1')) k),
          array['changes_30d', 'granted', 'purpose', 'withdrawn']::text[], 'D. a consent summary row has exactly the allowed keys');
-- nothing from the NEVER list anywhere in what the desk returned
select ok(not exists (select 1 from res where r::text ~ '9999977701|9199999777|c6116000-0000-7000-8000-00000000000[1-5]|pgt-0116|users/c6116000|\.json|"user_id"|"file_path"|"size_bytes"|"email"|"name"|"ip|device'),
          'D. no full phone, user id, email, file path, size, IP or device appears in any desk read');
select ok((select r ->> 'phone_masked' from res where tag = 'd1') ~ '^\*{8}01$', 'D. a phone is eight stars and the last two digits');
select is((select r -> 'phone_masked' from res where tag = 'd4'), 'null'::jsonb, 'D. a completed (erased) request has no phone at all');
select is((select r -> 'block_reasons' from res where tag = 'd1'), '["open_order"]'::jsonb, 'D. the stored block reasons are returned as keys');
select is((select r -> 'blockers_now' from res where tag = 'd4'), 'null'::jsonb, 'D. blockers_now is null for a completed request');
select ok(jsonb_typeof((select r -> 'blockers_now' from res where tag = 'd1')) = 'array', 'D. blockers_now is a live array for an open request');
select is((select count(*)::int from audit.audit_log where action = 'compliance.erasure_view' and target_id like 'c6116000-%'), 2,
          'D. two detail opens wrote exactly two audit rows (the lists and the aggregates wrote none)');
select ok(not exists (select 1 from audit.audit_log where action = 'compliance.erasure_view' and target_id like 'c6116000-%'
                       and (before is not null or after is not null)), 'D. the audit rows store no before / after value');
select ok(exists (select 1 from audit.audit_log where action = 'compliance.erasure_view' and actor_id = 'c6116000-0000-7000-8000-0000000000a2'
                   and target_type = 'compliance.erasure_request' and target_id = 'c6116000-0000-7000-8000-0000000000e1'), 'D. the audit row names the actor and the request');
-- paging
select is(jsonb_array_length((select r -> 'items' from res where tag = 'er_p1')), 1, 'D. page 1 of pending has one item');
select ok(jsonb_typeof((select r -> 'next' from res where tag = 'er_p1')) = 'object', 'D. and a next cursor');
select isnt((select r -> 'items' -> 0 ->> 'request_id' from res where tag = 'er_p2'), (select r -> 'items' -> 0 ->> 'request_id' from res where tag = 'er_p1'),
            'D. page 2 starts with a different request');
select ok((select (r ->> 'total')::int from res where tag = 'er_p1') >= 2, 'D. the pending total counts at least our two');
select is((select r -> 'items' -> 0 ->> 'status' from res where tag = 'er_p2'), 'pending', 'D. the status filter holds on page 2');
-- aggregates against the baseline
select is((select (b.r #>> '{erasure,pending}')::int - (a.r #>> '{erasure,pending}')::int from res a, res b where a.tag = 'ov0' and b.tag = 'ov1'), 2, 'D. pending +2');
select is((select (b.r #>> '{erasure,processing}')::int - (a.r #>> '{erasure,processing}')::int from res a, res b where a.tag = 'ov0' and b.tag = 'ov1'), 1, 'D. processing +1');
select is((select (b.r #>> '{erasure,completed}')::int - (a.r #>> '{erasure,completed}')::int from res a, res b where a.tag = 'ov0' and b.tag = 'ov1'), 1, 'D. completed +1');
select is((select (b.r #>> '{erasure,cancelled}')::int - (a.r #>> '{erasure,cancelled}')::int from res a, res b where a.tag = 'ov0' and b.tag = 'ov1'), 1, 'D. cancelled +1');
select is((select (b.r ->> 'erasure_pending_blocked')::int - (a.r ->> 'erasure_pending_blocked')::int from res a, res b where a.tag = 'ov0' and b.tag = 'ov1'), 1, 'D. one more pending request that is blocked');
select is((select (b.r #>> '{exports,ready}')::int - (a.r #>> '{exports,ready}')::int from res a, res b where a.tag = 'ov0' and b.tag = 'ov1'), 1, 'D. exports ready +1');
select is((select (b.r #>> '{exports,failed}')::int - (a.r #>> '{exports,failed}')::int from res a, res b where a.tag = 'ov0' and b.tag = 'ov1'), 1, 'D. exports failed +1');
select is((select coalesce(max((e ->> 'count')::int), 0) from res b, jsonb_array_elements(b.r -> 'sla_breaches') e
            where b.tag = 'ov1' and e ->> 'subject_type' = 'grievance' and e ->> 'kind' = 'acknowledge')
          - (select coalesce(max((e ->> 'count')::int), 0) from res a, jsonb_array_elements(a.r -> 'sla_breaches') e
              where a.tag = 'ov0' and e ->> 'subject_type' = 'grievance' and e ->> 'kind' = 'acknowledge'), 1, 'D. one more recorded grievance acknowledge breach');
select ok((select r #>> '{cooling_off,source}' from res where tag = 'ov1') in ('approved_row', 'dev_default')
          and (select (r #>> '{cooling_off,days}')::int from res where tag = 'ov1') between 1 and 365, 'D. cooling-off: days and a known source');
select is((select count(*)::int from jsonb_array_elements((select r -> 'purposes' from res where tag = 'cs1'))), 9, 'D. the consent summary has all nine purposes');
select is((select (e ->> 'granted')::int from res b, jsonb_array_elements(b.r -> 'purposes') e where b.tag = 'cs1' and e ->> 'purpose' = 'marketing_sms')
          - (select (e ->> 'granted')::int from res a, jsonb_array_elements(a.r -> 'purposes') e where a.tag = 'cs0' and e ->> 'purpose' = 'marketing_sms'), 1,
          'D. marketing_sms granted +1 (user 2; user 1 withdrew)');
select is((select (e ->> 'withdrawn')::int from res b, jsonb_array_elements(b.r -> 'purposes') e where b.tag = 'cs1' and e ->> 'purpose' = 'marketing_sms')
          - (select (e ->> 'withdrawn')::int from res a, jsonb_array_elements(a.r -> 'purposes') e where a.tag = 'cs0' and e ->> 'purpose' = 'marketing_sms'), 1,
          'D. marketing_sms withdrawn +1');
select is((select (e ->> 'changes_30d')::int from res b, jsonb_array_elements(b.r -> 'purposes') e where b.tag = 'cs1' and e ->> 'purpose' = 'marketing_sms')
          - (select (e ->> 'changes_30d')::int from res a, jsonb_array_elements(a.r -> 'purposes') e where a.tag = 'cs0' and e ->> 'purpose' = 'marketing_sms'), 3,
          'D. marketing_sms changes in 30 days +3');
select is((select (e ->> 'granted')::int from res b, jsonb_array_elements(b.r -> 'purposes') e where b.tag = 'cs1' and e ->> 'purpose' = 'analytics')
          - (select (e ->> 'granted')::int from res a, jsonb_array_elements(a.r -> 'purposes') e where a.tag = 'cs0' and e ->> 'purpose' = 'analytics'), 1,
          'D. analytics granted +1');

-- ============================================================================
-- E. The audit register
-- ============================================================================
create function pg_temp.findings(p_action_for text default null) returns jsonb language sql as $f$
  select jsonb_agg(jsonb_build_object('pattern', p, 'outcome', case when p = p_action_for then 'action_needed' else 'pass' end,
                                       'note', case when p = p_action_for then 'repeat consent prompts' else 'none found' end))
    from unnest(array['false_urgency', 'basket_sneaking', 'confirm_shaming', 'forced_action', 'subscription_trap', 'interface_interference',
                      'bait_and_switch', 'drip_pricing', 'disguised_advertisement', 'nagging', 'trick_question', 'saas_billing', 'rogue_malware']) p
$f$;
grant execute on function pg_temp.findings(text) to authenticated;
insert into storage.objects (bucket_id, name) values
  ('compliance-reports', '2026/c6116000-0000-7000-8000-0000000000f1.pdf'),
  ('compliance-reports', '2026/c6116000-0000-7000-8000-0000000000f2.pdf'),
  ('compliance-reports', '2026/c6116000-0000-7000-8000-0000000000f4.pdf');

-- the view-only role (ops_admin with compliance.view added above) reads but cannot write
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6116000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select lives_ok($$select api.compliance_overview()$$, 'E. a role with compliance.view can read');
select throws_ok($$select api.compliance_record_audit(2026, 'Firm', 'external', current_date, 'checkout', 'pass', pg_temp.findings(), '2026/c6116000-0000-7000-8000-0000000000f1.pdf')$$,
                 'P0001', 'forbidden', 'E. a role with compliance.view only cannot record an audit');
select set_config('request.jwt.claims', '{"sub":"c6116000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
-- invalid input
select throws_ok($$select api.compliance_record_audit(2026, 'Firm', 'external', current_date, 'checkout', 'pass', pg_temp.findings(), '2026/c6116000-0000-7000-8000-0000000000f9.pdf')$$,
                 'P0001', 'invalid_input', 'E. a report that is not in the bucket: invalid_input');
select throws_ok($$select api.compliance_record_audit(2026, 'Firm', 'external', current_date, 'checkout', 'pass', (pg_temp.findings()) - 0, '2026/c6116000-0000-7000-8000-0000000000f1.pdf')$$,
                 'P0001', 'invalid_input', 'E. 12 findings: invalid_input');
select throws_ok($$select api.compliance_record_audit(2026, 'Firm', 'external', current_date, 'checkout', 'pass', pg_temp.findings('nagging'), '2026/c6116000-0000-7000-8000-0000000000f1.pdf')$$,
                 'P0001', 'invalid_input', 'E. result pass while a pattern needs action: invalid_input');
select throws_ok($$select api.compliance_record_audit(2026, 'Firm', 'external', current_date, 'checkout', 'pass_with_actions', pg_temp.findings(), '2026/c6116000-0000-7000-8000-0000000000f1.pdf')$$,
                 'P0001', 'invalid_input', 'E. pass_with_actions with no action: invalid_input');
select throws_ok($$select api.compliance_record_audit(2026, 'Firm', 'external', current_date, 'checkout', 'pass',
                   (select jsonb_agg(case when e ->> 'pattern' = 'nagging' then jsonb_set(e, '{pattern}', '"rank_manipulation"') else e end) from jsonb_array_elements(pg_temp.findings()) e),
                   '2026/c6116000-0000-7000-8000-0000000000f1.pdf')$$, 'P0001', 'invalid_input', 'E. a pattern outside the 13: invalid_input');
select throws_ok($$select api.compliance_record_audit(2026, 'Firm', 'external', current_date, 'checkout', 'pass',
                   (select jsonb_agg(case when e ->> 'pattern' = 'nagging' then jsonb_set(e, '{pattern}', '"drip_pricing"') else e end) from jsonb_array_elements(pg_temp.findings()) e),
                   '2026/c6116000-0000-7000-8000-0000000000f1.pdf')$$, 'P0001', 'invalid_input', 'E. a pattern twice: invalid_input');
select throws_ok($$select api.compliance_record_audit(2025, 'Firm', 'external', current_date, 'checkout', 'pass', pg_temp.findings(), '2026/c6116000-0000-7000-8000-0000000000f1.pdf')$$,
                 'P0001', 'invalid_input', 'E. a report filed under another year: invalid_input');
select throws_ok($$select api.compliance_record_audit(2026, 'Firm', 'external', current_date + 1, 'checkout', 'pass', pg_temp.findings(), '2026/c6116000-0000-7000-8000-0000000000f1.pdf')$$,
                 'P0001', 'invalid_input', 'E. an audit dated in the future: invalid_input');
select throws_ok($$select api.compliance_record_audit(2026, 'Firm', 'other', current_date, 'checkout', 'pass', pg_temp.findings(), '2026/c6116000-0000-7000-8000-0000000000f1.pdf')$$,
                 'P0001', 'invalid_input', 'E. an auditor type outside internal / external: invalid_input');
select throws_ok($$select api.compliance_record_audit(2026, 'Firm', 'external', current_date, 'checkout', 'pass', pg_temp.findings(), '2026/c6116000-0000-7000-8000-0000000000f1.pdf',
                   null, date '2027-02-01', date '2027-01-01')$$, 'P0001', 'invalid_input', 'E. displayed_from after displayed_until: invalid_input');
-- the real write
insert into res select 'rec', api.compliance_record_audit(2026, '  Meridian Test Firm ', 'external', current_date, 'checkout and cart', 'pass_with_actions',
                                                         pg_temp.findings('nagging'), '2026/c6116000-0000-7000-8000-0000000000f1.pdf',
                                                         '2026/c6116000-0000-7000-8000-0000000000f2.pdf', date '2027-01-01', date '2027-12-31');
select throws_ok($$select api.compliance_record_audit(2026, 'Other Firm', 'external', current_date, 'again', 'pass', pg_temp.findings(), '2026/c6116000-0000-7000-8000-0000000000f4.pdf')$$,
                 'P0001', 'already_recorded', 'E. the same year and auditor type again: already_recorded');
select lives_ok($$select api.compliance_record_audit(2026, 'Own Team', 'internal', current_date, 'checkout', 'pass', pg_temp.findings(), '2026/c6116000-0000-7000-8000-0000000000f4.pdf')$$,
                'E. the same year with the other auditor type is a new row');
select throws_ok($$select api.compliance_record_audit(2026, 'Own Team', 'internal', current_date, 'checkout', 'pass', pg_temp.findings(), '2026/c6116000-0000-7000-8000-0000000000f4.pdf')$$,
                 'P0001', 'already_recorded', 'E. and that one is unique too');
insert into res select 'au1', api.compliance_audit_list();
reset role;

select is((select r ->> 'auditor_name' from res where tag = 'rec'), 'Meridian Test Firm', 'E. the name is trimmed');
select is((select r ->> 'result' from res where tag = 'rec'), 'pass_with_actions', 'E. the result is stored');
select is((select (r ->> 'recorded_by_me')::boolean from res where tag = 'rec'), true, 'E. the recorder sees recorded_by_me');
select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'rec')) k),
          array['audit_year', 'auditor_name', 'auditor_type', 'certificate_ref', 'conducted_on', 'displayed_from', 'displayed_until', 'findings', 'id',
                'recorded_at', 'recorded_by_me', 'report_ref', 'result', 'scope']::text[], 'E. an audit row has exactly the allowed keys (no signer id)');
select ok(not exists (select 1 from res where tag in ('rec', 'au1') and r::text like '%c6116000-0000-7000-8000-0000000000a2%'), 'E. the recorder''s id is never returned');
select is(jsonb_array_length((select r -> 'items' from res where tag = 'au1')) - jsonb_array_length((select r -> 'items' from res where tag = 'au0')), 2, 'E. the list gained two rows');
select is((select count(*)::int from audit.audit_log where action = 'compliance.dark_pattern_audit.record' and actor_id = 'c6116000-0000-7000-8000-0000000000a2'), 2,
          'E. each successful record wrote one audit row (refusals wrote none)');
select is((select signed_off_by from compliance.dark_pattern_audit where id = (select (r ->> 'id')::uuid from res where tag = 'rec')),
          'c6116000-0000-7000-8000-0000000000a2'::uuid, 'E. the sign-off is the recorder');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and cmd in ('SELECT', 'ALL', 'UPDATE', 'DELETE')
            and (coalesce(qual, '') || coalesce(with_check, '')) like '%compliance-reports%'), 0, 'E. no select, update or delete policy for the bucket');
-- append-only
select throws_ok($$update compliance.dark_pattern_audit set scope = 'changed'$$, 'P0001', null, 'E. update is refused (append_only)');
select throws_ok($$delete from compliance.dark_pattern_audit$$, 'P0001', null, 'E. delete is refused (append_only)');
select throws_ok($$truncate compliance.dark_pattern_audit$$, 'P0001', null, 'E. truncate is refused (append_only)');

-- ============================================================================
-- F. The total cap (last: it inserts many rows)
-- ============================================================================
insert into compliance.data_export_request (user_id, status, requested_at, expires_at)
select gen_random_uuid(), 'expired', now() - interval '60 days' - (n || ' seconds')::interval, now() - interval '50 days' from generate_series(1, 1002) n;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6116000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
insert into res values ('cap', api.compliance_export_list('expired', 50));
reset role;
select is((select (r ->> 'total')::int from res where tag = 'cap'), 1000, 'F. the total is capped at 1000');
select is((select (r ->> 'total_capped')::boolean from res where tag = 'cap'), true, 'F. and flagged as capped');
select is(jsonb_array_length((select r -> 'items' from res where tag = 'cap')), 50, 'F. a page still returns the limit');

select * from finish();
rollback;
