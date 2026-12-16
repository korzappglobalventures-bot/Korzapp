-- pgTAP: the read-only notifications desk (migration 0153, DBSCHEMA C-153). Real callers: `authenticated` plus request.jwt.claims (aal2 for staff).
-- Fixtures are rolled back. Ids are hex uuids prefixed 53.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- A. structure and the permission ----------
select has_function('api', f, 'api.' || f || ' exists') from unnest(array['admin_notify_overview', 'admin_notify_jobs']) f;
select is(has_function_privilege(r, 'api.admin_notify_overview(text)', 'EXECUTE'), e, r || ' EXECUTE admin_notify_overview = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) v(r, e);
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'notifications.view'),
          array['compliance_officer', 'ops_admin', 'super_admin'], 'A. three roles hold notifications.view (a draft, CLIENT-DECISIONS A 41)');

-- ---------- fixtures ----------
insert into auth.users (id, phone) select ('c5300000-0000-7000-8000-00000000000' || n)::uuid, '91991530000' || n from generate_series(1, 3) n;
insert into identity.user_profile (user_id) select ('c5300000-0000-7000-8000-00000000000' || n)::uuid from generate_series(1, 3) n on conflict do nothing;
-- staff 1 holds the key (ops_admin), staff 2 (support_agent) does not
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by) values
  ('53500000-0000-7000-8000-000000000001', 'c5300000-0000-7000-8000-000000000001', 'platform', '00000000-0000-7000-9000-000000000006', 'active', 'c5300000-0000-7000-8000-000000000003'),
  ('53500000-0000-7000-8000-000000000002', 'c5300000-0000-7000-8000-000000000002', 'platform', '00000000-0000-7000-9000-00000000000a', 'active', 'c5300000-0000-7000-8000-000000000003');
insert into notify.job (event_id, event_type, template_key, category, channel, recipient_kind, recipient_ref, user_id, vars, status, attempts, last_failure_code, suppressed_reason)
values (1, 'order.confirmed', 'order_confirmed', 'transactional', 'sms', 'user', 'c5300000-0000-7000-8000-00000000cafe', null, '{"order_no":"KZ-SECRET-1"}', 'dead', 5, 'sandbox_permanent', null),
       (2, 'order.confirmed', 'order_confirmed', 'transactional', 'sms', 'user', 'c5300000-0000-7000-8000-00000000beef', null, '{"order_no":"KZ-SECRET-2"}', 'dead', 5, 'sandbox_permanent', null),
       (3, 'order.confirmed', 'order_confirmed', 'transactional', 'sms', 'user', 'c5300000-0000-7000-8000-00000000f00d', null, '{}', 'suppressed', 0, null, 'channel_off'),
       (4, 'order.confirmed', 'order_confirmed', 'transactional', 'sms', 'user', 'c5300000-0000-7000-8000-00000000f00e', null, '{}', 'queued', 0, null, null);
update notify.job set run_after = now() - interval '10 minutes' where event_id = 4;
insert into notify.notification_log (template_key, channel, status, failure_code) values ('order_confirmed', 'sms', 'failed', 'sandbox_permanent'), ('order_confirmed', 'sms', 'suppressed', 'channel_off'), ('order_confirmed', 'sms', 'sent', null);
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- ---------- B. the gate ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c5300000-0000-7000-8000-000000000002","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_notify_overview('24h')$$, 'P0001', 'forbidden', 'B. a role without the key is refused');
select set_config('request.jwt.claims', '{"sub":"c5300000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_notify_overview('24h')$$, 'P0001', 'forbidden', 'B. without a second factor (aal1) it is refused');
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_notify_overview('24h')$$, 'P0001', 'not_authenticated', 'B. signed out is refused');

-- ---------- C. the overview ----------
select set_config('request.jwt.claims', '{"sub":"c5300000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
insert into res select 'o', api.admin_notify_overview('24h');
select is((select r -> 'queue' ->> 'queued' from res where tag = 'o'), '1', 'C. one job is queued');
select is((select r -> 'queue' ->> 'overdue' from res where tag = 'o'), '1', 'C. and it is overdue (waiting more than five minutes)');
select is((select r -> 'jobs' ->> 'dead' from res where tag = 'o'), '2', 'C. two dead jobs in the window');
select is((select r -> 'suppressed_by_reason' -> 0 ->> 'reason' from res where tag = 'o'), 'channel_off', 'C. suppressions are counted by reason');
select is((select r -> 'gates' ->> 'send_enabled' from res where tag = 'o'), 'false', 'C. the desk shows that sending is off');
select is((select r -> 'gates' -> 'providers' ->> 'sms' from res where tag = 'o'), null, 'C. and that no provider is set');
select is((select jsonb_array_length(r -> 'by_template') from res where tag = 'o'), 1, 'C. one template row');
select is((select (r -> 'by_template' -> 0 ->> 'failed') || ':' || (r -> 'by_template' -> 0 ->> 'sent') || ':' || (r -> 'by_template' -> 0 ->> 'suppressed') from res where tag = 'o'), '1:1:1', 'C. with sent, failed and suppressed counts');
select throws_ok($$select api.admin_notify_overview('forever')$$, 'P0001', 'invalid_input', 'C. an unknown window is refused');

-- ---------- D. the job list ----------
insert into res select 'd', api.admin_notify_jobs('dead', null, 1, null);
select is((select jsonb_array_length(r -> 'items') from res where tag = 'd'), 1, 'D. the page size is honoured');
select ok((select r -> 'next' from res where tag = 'd') is not null, 'D. and there is a next page');
insert into res select 'd2', api.admin_notify_jobs('dead', 'order_confirmed', 10, (select (r -> 'next')::bigint from res where tag = 'd'));
select is((select jsonb_array_length(r -> 'items') from res where tag = 'd2'), 1, 'D. the next page holds the rest');
select is((select r -> 'items' -> 0 ->> 'recipient' from res where tag = 'd'), 'user ...beef', 'D. the recipient is a kind plus four characters');
select is((select (r::text ~ '(KZ-SECRET|c5300000|9915300|vars|body|hash)') from res where tag in ('o') ), false, 'D. the overview holds no variable, id, phone, body or hash');
select is((select count(*)::int from res where tag in ('d', 'd2') and r::text ~ '(KZ-SECRET|c5300000|9915300|"vars"|body|hash)'), 0, 'D. nor does the job list');
select throws_ok($$select api.admin_notify_jobs('bogus')$$, 'P0001', 'invalid_input', 'D. an unknown status is refused');
select throws_ok($$select api.admin_notify_jobs('dead', 'Bad Template!')$$, 'P0001', 'invalid_input', 'D. a malformed template filter is refused');
select is((api.admin_notify_jobs('dead', null, 5000, null) -> 'items' -> 1 ->> 'id') is not null, true, 'D. a huge limit is capped, not an error');
reset role;

select * from finish();
rollback;
