-- pgTAP: the notification send pipeline (migration 0150, DBSCHEMA C-150): templates and their validation, the default-off gates, idempotent job creation,
-- channel choice and suppression codes, claiming with a lease, retry with backoff, dead letter and the one fallback job, the complainant-copy rule,
-- the retention purge. Fixtures are rolled back. Ids are hex uuids prefixed 15. Fake low-entropy phone numbers only.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- A. structure and privileges ----------
select has_table('notify', t, 'notify.' || t || ' exists') from unnest(array['template', 'job', 'notification_log']) t;
select has_function('notify', f, 'notify.' || f || ' exists') from unnest(array['enqueue_job', 'claim_jobs', 'job_contact', 'job_finish', 'get_template', 'channel_state', 'purge_old_jobs']) f;
select is(has_function_privilege(r, 'notify.claim_jobs(integer)', 'EXECUTE'), e, r || ' EXECUTE claim_jobs = ' || e)
  from (values ('anon', false), ('authenticated', false), ('service_role', false), ('r_worker', true)) v(r, e);
select is(has_function_privilege('authenticated', 'notify.job_contact(bigint)', 'EXECUTE'), false, 'the contact reader is not callable by clients');
select is(has_function_privilege('authenticated', 'notify.enqueue_job(bigint,text,text,text,text[],text,text,uuid,text,text,jsonb,text,timestamptz,bigint)', 'EXECUTE'), false, 'the job writer is not callable by clients');
select ok((select relrowsecurity from pg_class where oid = 'notify.job'::regclass), 'RLS is on for notify.job');
select is((select count(*)::int from information_schema.role_table_grants where table_schema = 'notify' and table_name in ('job', 'template', 'notification_log')
            and grantee in ('anon', 'authenticated')), 0, 'no client has a table grant');
select is((select enabled from platform.feature_flag where key = 'notify.disabled'), false, 'the kill switch is seeded off');
select is((select count(*)::int from notify.job), 0, 'no job exists on shipping');

-- ---------- fixtures ----------
insert into auth.users (id, phone, email)
select ('15000000-0000-7000-8000-00000000000' || n)::uuid, case when n = 3 then null else '91991500000' || n end, 'pgt-n15-' || n || '@korza.internal' from generate_series(1, 4) n;
insert into identity.user_profile (user_id, status)
select ('15000000-0000-7000-8000-00000000000' || n)::uuid, case when n = 4 then 'erased' else 'active' end from generate_series(1, 4) n
on conflict (user_id) do update set status = excluded.status;
create function pg_temp.cfg(p_key text, p_val jsonb, p_type text) returns void language sql as $f$
  insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
  values (p_key, 'global', p_val, p_type, tstzrange(now() - interval '1 minute', null, '[)'), '15000000-0000-7000-8000-0000000000f1', '15000000-0000-7000-8000-0000000000f2', 'pgTAP')
$f$;
create function pg_temp.enq(p_event bigint, p_uid int, p_chain text[] default '{whatsapp,sms}', p_key text default 'order_packed') returns bigint language sql as $f$
  select notify.enqueue_job(p_event, 'shipment.packed', p_key, 'transactional', p_chain, 'user', ('15000000-0000-7000-8000-00000000000' || p_uid), ('15000000-0000-7000-8000-00000000000' || p_uid)::uuid,
                            'shipment', 'e' || p_event, '{"order_no":"KZ-1","shop":"Asha"}'::jsonb, 'en')
$f$;

-- ---------- B. templates ----------
select throws_ok($$insert into notify.template (template_key, channel, locale, category, body, variables) values ('t_bad_one', 'sms', 'en', 'transactional', 'Hi {{a}}', '{b}')$$, 'P0001', 'template_placeholder_mismatch', 'B. a used placeholder that is not declared is refused');
select throws_ok($$insert into notify.template (template_key, channel, locale, category, body, variables) values ('t_bad_two', 'sms', 'en', 'transactional', 'Hi', '{a}')$$, 'P0001', 'template_placeholder_mismatch', 'B. a declared variable that is not used is refused');
select throws_ok($$insert into notify.template (template_key, channel, locale, category, body, variables) values ('t_bad_three', 'sms', 'en', 'transactional', 'Hi {{a}', '{a}')$$, 'P0001', 'template_placeholder_malformed', 'B. a broken brace pair is refused');
select throws_ok($$insert into notify.template (template_key, channel, locale, category, body, variables) values ('t_bad_four', 'sms', 'en', 'transactional', 'Hi {{A_b}}', '{}')$$, 'P0001', 'template_placeholder_malformed', 'B. an invalid placeholder name is refused');
select throws_ok($$insert into notify.template (template_key, channel, locale, category, body, variables) values ('t_bad_five', 'sms', 'en', 'transactional', E'Hi\x07 there', '{}')$$, 'P0001', 'template_body_invalid', 'B. control characters are refused');
select throws_ok($$insert into notify.template (template_key, channel, locale, category, body, variables) values ('t_bad_six', 'sms', 'en', 'transactional', 'Hi {{a}} {{a2}}', '{a,a,a2}')$$, 'P0001', 'template_variables_invalid', 'B. a duplicate variable is refused');
select lives_ok($$insert into notify.template (template_key, channel, locale, category, body, variables) values ('t_good_one', 'sms', 'en', 'transactional', 'Hi {{a}}, {{a}} again', '{a}')$$, 'B. a valid draft is accepted');
select throws_ok($$insert into notify.template (template_key, channel, locale, category, body, variables, status, created_by, approved_by)
  values ('t_good_two', 'sms', 'en', 'transactional', 'Hi', '{}', 'approved', '15000000-0000-7000-8000-0000000000f1', '15000000-0000-7000-8000-0000000000f2')$$,
  '23514', null, 'B. an SMS template cannot be approved without a DLT template id');
select throws_ok($$insert into notify.template (template_key, channel, locale, category, body, variables, status, provider_template_id, created_by, approved_by)
  values ('t_good_three', 'whatsapp', 'en', 'transactional', 'Hi', '{}', 'approved', 'wa-1', '15000000-0000-7000-8000-0000000000f1', '15000000-0000-7000-8000-0000000000f1')$$,
  '23514', null, 'B. maker and checker must differ');
insert into notify.template (template_key, channel, locale, category, body, variables, status, provider_template_id, created_by, approved_by)
values ('t_appr_one', 'whatsapp', 'en', 'transactional', 'Approved text', '{}', 'approved', 'wa-1', '15000000-0000-7000-8000-0000000000f1', '15000000-0000-7000-8000-0000000000f2');
select throws_ok($$update notify.template set body = 'Changed' where template_key = 't_appr_one'$$, 'P0001', 'template_frozen', 'B. an approved wording is frozen (a change is a new version)');
select is(notify.get_template('t_good_one', 'sms', 'en', false), null, 'B. a draft is hidden from a real provider');
select is((notify.get_template('t_good_one', 'sms', 'hi', true) ->> 'locale'), 'en', 'B. a missing Hindi wording falls back to English');
select is((notify.get_template('t_appr_one', 'whatsapp', 'en', false) ->> 'status'), 'approved', 'B. an approved template is served to a real provider');
select is((select count(*)::int from notify.template where status = 'approved' and template_key not like 't\_%'), 0, 'B. no starter template is approved on shipping');

-- ---------- C. sending is off by default: a job is recorded as suppressed, once ----------
select is(notify.channel_state('sms'), null, 'C. no config row: sms is off');
select pg_temp.enq(1001, 1);
select is((select suppressed_reason from notify.job where event_id = 1001), 'channel_off', 'C. with sending off a job is suppressed (channel_off), not queued');
select is(pg_temp.enq(1001, 1), null, 'C. the same event, template, channel and recipient again creates nothing');
select is((select count(*)::int from notify.job where event_id = 1001), 1, 'C. exactly one job row');
select is((select status || ':' || failure_code from notify.notification_log where job_id = (select id from notify.job where event_id = 1001)), 'suppressed:channel_off', 'C. the suppression is logged');
select throws_ok($$select pg_temp.enq(1002, 1, '{fax}')$$, 'P0001', 'invalid_input', 'C. an unknown channel is refused');
select throws_ok($$select notify.enqueue_job(1003, 'x.y', 'order_packed', 'transactional', '{sms}', 'user', 'abc', null, null, null, '{"a":{"b":1}}'::jsonb, 'en')$$, 'P0001', 'invalid_input', 'C. a nested variable is refused');

-- ---------- D. switching on (approved config rows): channel choice ----------
select pg_temp.cfg('notify.send_enabled', 'true', 'bool');
select pg_temp.cfg('notify.provider.sms', '"sandbox"', 'text');
select is(notify.channel_state('sms'), 'sandbox', 'D. an approved send_enabled and provider row turn sms on');
select is(notify.channel_state('whatsapp'), null, 'D. whatsapp stays off without its own row');
select is(notify.channel_state('email'), null, 'D. email stays off without its own row');
select pg_temp.cfg('notify.provider.whatsapp', '"msg91"', 'text');
select is(notify.channel_state('whatsapp'), null, 'D. a provider name that is not "sandbox" is ignored (no real provider is buildable)');
select pg_temp.enq(2001, 1);
select is((select channel || ':' || coalesce(array_to_string(channel_chain, ','), '') from notify.job where event_id = 2001), 'sms:', 'D. whatsapp off: the first usable channel is sms and the chain is empty');
update platform.config_value set value = '"sandbox"' where key = 'notify.provider.whatsapp';
select pg_temp.enq(2002, 1);
select is((select channel || ':' || array_to_string(channel_chain, ',') from notify.job where event_id = 2002), 'whatsapp:sms', 'D. both on: whatsapp first, sms kept as the fallback');
select pg_temp.enq(2003, 3);
select is((select suppressed_reason from notify.job where event_id = 2003), 'no_contact', 'D. a person with no phone gets no_contact');
select pg_temp.enq(2004, 4);
select is((select suppressed_reason from notify.job where event_id = 2004), 'user_erased', 'D. an erased person gets user_erased');
select pg_temp.enq(2005, 2, '{email}');
select is((select status from notify.job where event_id = 2005), 'suppressed', 'D. an email-only chain with no email channel on is suppressed');
select is(notify.has_contact('user', '15000000-0000-7000-8000-000000000001', 'sms'), true, 'D. has_contact reads the verified phone from auth.users');
select is(notify.has_contact('user', 'not-a-uuid', 'sms'), false, 'D. a malformed reference has no contact');

-- ---------- E. claiming ----------
select is((select count(*)::int from notify.claim_jobs(50)), 2, 'E. only the jobs that are due and queued are claimed (2001 and 2002)');
select is((select attempts || ':' || status from notify.job where event_id = 2002), '1:sending', 'E. the claim counts the attempt and leases the job');
select is((select count(*)::int from notify.claim_jobs(50)), 0, 'E. a leased job is not claimed twice');
select is((select c ->> 'value' from (select notify.job_contact((select id from notify.job where event_id = 2002)) c) x), '+919915000001', 'E. the contact is returned for a sending job, E.164');
select is(notify.job_contact((select id from notify.job where event_id = 1001)), null, 'E. and for no job that is not being sent');
update notify.job set leased_until = now() - interval '1 second' where event_id = 2002;
select is((select count(*)::int from notify.claim_jobs(50)), 1, 'E. a lease that ran out (worker died) makes the job claimable again');
select is((select attempts from notify.job where event_id = 2002), 2, 'E. and the attempt is counted');
update notify.job set run_after = now() + interval '1 hour', status = 'queued', leased_until = null where event_id = 2001;
select is((select count(*)::int from notify.claim_jobs(50)), 0, 'E. a job whose run_after is in the future waits');

-- ---------- F. results: ignored, retry with backoff, dead letter, one fallback, sent ----------
select is(notify.job_finish((select id from notify.job where event_id = 2002), 1, 'sent', false, 'sandbox', 'm1', null, 1, null, 0, false), 'ignored', 'F. a stale attempt number is ignored');
select is(notify.job_finish((select id from notify.job where event_id = 2002), 2, 'failed', true, 'sandbox', null, 'sandbox_transient', 1, null, 0, false), 'queued', 'F. a transient failure is queued for a retry');
select ok((select run_after > now() + interval '10 seconds' and run_after < now() + interval '1 hour' and last_failure_code = 'sandbox_transient' and leased_until is null from notify.job where event_id = 2002), 'F. with a backoff delay');
select is(notify.backoff_seconds(1) between 24 and 36, true, 'F. backoff attempt 1 is about 30 s (jitter 0.8 to 1.2)');
select is(notify.backoff_seconds(3) between 96 and 144, true, 'F. backoff attempt 3 is about 120 s');
select is(notify.backoff_seconds(30) <= 4320, true, 'F. backoff is capped (3600 s plus jitter)');
select is(notify.job_finish((select id from notify.job where event_id = 2002), 2, 'sent', false, 'sandbox', 'm1', null, 1, null, 0, false), 'ignored', 'F. a job that is queued again cannot be finished by the old attempt');
-- exhaust the attempts: attempt 5 of 5 is final, the dead job leaves ONE fallback on sms
update notify.job set status = 'sending', attempts = 5, leased_until = now() + interval '1 minute' where event_id = 2002;
select is(notify.job_finish((select id from notify.job where event_id = 2002 and channel = 'whatsapp'), 5, 'failed', true, 'sandbox', null, 'sandbox_transient', 1, null, 0, false), 'dead', 'F. the last attempt makes the job dead');
select is((select count(*)::int from notify.job where event_id = 2002), 2, 'F. and creates exactly one fallback job');
select is((select channel || ':' || (fallback_of is not null)::text || ':' || cardinality(channel_chain)::text from notify.job where event_id = 2002 and channel = 'sms'), 'sms:true:0', 'F. the fallback is on sms, linked to the dead job, with nothing left to fall back to');
-- a permanent failure is dead at once
select pg_temp.enq(3001, 1, '{sms}');
update notify.job set status = 'sending', attempts = 1, leased_until = now() + interval '1 minute' where event_id = 3001;
select is(notify.job_finish((select id from notify.job where event_id = 3001), 1, 'failed', false, 'sandbox', null, 'Bad Code!', 1, null, 0, false), 'dead', 'F. a permanent failure is dead on the first attempt');
select is((select last_failure_code from notify.job where event_id = 3001), 'unknown', 'F. a failure code outside the safe pattern is stored as unknown');
select is((select count(*)::int from notify.job where event_id = 3001), 1, 'F. no chain, so no fallback');
-- sent
select pg_temp.enq(3002, 1, '{sms}');
update notify.job set status = 'sending', attempts = 1, leased_until = now() + interval '1 minute' where event_id = 3002;
select is(notify.job_finish((select id from notify.job where event_id = 3002), 1, 'sent', false, 'sandbox', 'sbx-1', null, 1, '\x0102'::bytea, 0, false), 'sent', 'F. sent');
select is((select status || ':' || provider || ':' || provider_message_id from notify.job where event_id = 3002), 'sent:sandbox:sbx-1', 'F. the job records provider and message id');
select is((select status || ':' || encode(recipient_hash, 'hex') from notify.notification_log where job_id = (select id from notify.job where event_id = 3002) and attempt = 1), 'sent:0102', 'F. the log keeps a hash and never a contact');
select is((select count(*)::int from notify.notification_log l where to_jsonb(l)::text like '%9915000%'), 0, 'F. no phone number is anywhere in the log');
-- contact vanished at send time
select pg_temp.enq(3003, 1, '{sms}');
update notify.job set status = 'sending', attempts = 1, leased_until = now() + interval '1 minute' where event_id = 3003;
select is(notify.job_finish((select id from notify.job where event_id = 3003), 1, 'no_contact', false, null, null, null, null, null, null, false), 'suppressed', 'F. a contact that vanished suppresses the job');
-- a missing template is a permanent failure, never a retry loop
select pg_temp.enq(3004, 1, '{sms}');
update notify.job set status = 'sending', attempts = 1, leased_until = now() + interval '1 minute' where event_id = 3004;
select is(notify.job_finish((select id from notify.job where event_id = 3004), 1, 'template_missing', true, null, null, null, null, null, null, false), 'dead', 'F. template_missing is dead even if the caller says retryable');
select throws_ok($$select notify.job_finish(1, 1, 'maybe', false, null, null, null, null, null, null, false)$$, 'P0001', 'invalid_input', 'F. an unknown outcome is refused');

-- ---------- G. a crash loop ends: attempts used up ----------
select pg_temp.enq(4001, 1, '{sms}');
update notify.job set status = 'sending', attempts = 5, leased_until = now() - interval '1 second' where event_id = 4001;
select is((select count(*)::int from notify.claim_jobs(50) where id = (select id from notify.job where event_id = 4001)), 0, 'G. a job that used all its attempts is not handed out again');
select is((select status || ':' || last_failure_code from notify.job where event_id = 4001), 'dead:attempts_used_up', 'G. it is made dead with a reason');

-- ---------- H. switching off while jobs wait: they are suppressed, not sent later ----------
select pg_temp.enq(5001, 1, '{sms}');
update platform.feature_flag set enabled = true where key = 'notify.disabled';
select is(notify.channel_state('sms'), null, 'H. the kill switch turns every channel off');
select is((select count(*)::int from notify.claim_jobs(50)), 0, 'H. nothing is handed to a sender');
select is((select suppressed_reason from notify.job where event_id = 5001), 'channel_off', 'H. the waiting job is suppressed (channel_off)');
update platform.feature_flag set enabled = false where key = 'notify.disabled';

-- ---------- I. the per-recipient hourly limit ----------
select pg_temp.cfg('notify.rate_per_recipient_hour', '2', 'int');
select is((select count(*)::int from notify.job where recipient_ref = '15000000-0000-7000-8000-000000000002' and status <> 'suppressed'), 0, 'I. (person 2 has no jobs yet)');
select pg_temp.enq(6001, 2, '{sms}'); select pg_temp.enq(6002, 2, '{sms}');
select pg_temp.enq(6003, 2, '{sms}');
select is((select suppressed_reason from notify.job where event_id = 6003), 'rate_limited', 'I. the third job within the hour is rate_limited');
select is(notify.cfg_int('notify.rate_per_recipient_hour', 10, 1, 1000), 2, 'I. the limit comes from the approved config row');

-- ---------- J. retention purge ----------
update notify.job set created_at = now() - interval '40 days' where event_id in (3001, 3002, 3003);
update notify.job set created_at = now() - interval '40 days' where event_id = 2002 and channel = 'whatsapp';
select ok(notify.purge_old_jobs() >= 3, 'J. old terminal jobs are purged');
select is((select count(*)::int from notify.job where event_id = 2002 and channel = 'whatsapp'), 1, 'J. a dead job that still has a fallback child is kept');
select is((select count(*)::int from notify.job where event_id = 3002), 0, 'J. an old sent job is gone');
select is((select count(*)::int from notify.notification_log where job_id is not null and template_key = 'order_packed' and status = 'sent'), 1, 'J. its log row stays');

select * from finish();
rollback;
