-- pgTAP: notification preferences, consent, quiet hours and the privacy hooks (migration 0152, DBSCHEMA C-152). Fixtures are rolled back.
-- Ids are hex uuids prefixed 52. Real callers: `authenticated` plus request.jwt.claims. Fake low-entropy phone numbers only.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- A. structure ----------
select has_table('notify', 'preference', 'notify.preference exists');
select has_function('api', f, 'api.' || f || ' exists') from unnest(array['my_notification_prefs', 'set_my_notification_prefs']) f;
select is(has_function_privilege(r, 'api.set_my_notification_prefs(text[])', 'EXECUTE'), e, r || ' EXECUTE set_my_notification_prefs = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) v(r, e);
select is(has_function_privilege('authenticated', 'notify.strip_personal_data(uuid)', 'EXECUTE'), false, 'the erasure hook is not callable by clients');
select is((select enabled from platform.feature_flag where key = 'notify.marketing_off'), false, 'the marketing kill switch is seeded off');
select is(has_table_privilege('authenticated', 'notify.preference', 'SELECT'), false, 'no table grant on preferences');

-- ---------- fixtures ----------
insert into auth.users (id, phone, email)
select ('c5200000-0000-7000-8000-00000000000' || n)::uuid, '91991520000' || n, 'pgt-n52-' || n || '@korza.internal' from generate_series(1, 3) n;
insert into identity.user_profile (user_id) select ('c5200000-0000-7000-8000-00000000000' || n)::uuid from generate_series(1, 3) n on conflict do nothing;
create function pg_temp.cfg(p_key text, p_val jsonb, p_type text) returns void language sql as $f$
  insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
  values (p_key, 'global', p_val, p_type, tstzrange(now() - interval '1 minute', null, '[)'), '52000000-0000-7000-8000-0000000000f1', '52000000-0000-7000-8000-0000000000f2', 'pgTAP')
$f$;
create function pg_temp.plan(p_uid int, p_cat text, p_chain text[]) returns jsonb language sql as $f$
  select notify.channel_plan(('c5200000-0000-7000-8000-00000000000' || p_uid)::uuid, p_cat, p_chain)
$f$;
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- ---------- B. the person's own settings ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c5200000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.my_notification_prefs() -> 'channels'), '["whatsapp","sms"]'::jsonb, 'B. the default order is WhatsApp then SMS');
select is((api.my_notification_prefs() ->> 'has_phone')::boolean, true, 'B. the screen is told a phone exists (never the number)');
select ok((api.my_notification_prefs())::text !~ '9915200', 'B. and the response holds no phone');
select is((api.set_my_notification_prefs(array['sms', 'whatsapp']) -> 'channels'), '["sms","whatsapp"]'::jsonb, 'B. the order can be changed');
select is((api.my_notification_prefs() ->> 'version')::int, 1, 'B. version 1 after the first change');
select is((api.set_my_notification_prefs(array['sms', 'whatsapp']) ->> 'version')::int, 1, 'B. the same list again changes nothing (version stays 1)');
select is((api.set_my_notification_prefs(array['sms']) ->> 'version')::int, 2, 'B. a real change is version 2');
select throws_ok($$select api.set_my_notification_prefs(array['sms', 'sms'])$$, 'P0001', 'invalid_input', 'B. a duplicate channel is refused');
select throws_ok($$select api.set_my_notification_prefs(array['pigeon'])$$, 'P0001', 'invalid_input', 'B. an unknown channel is refused');
select throws_ok($$select api.set_my_notification_prefs(array[]::text[])$$, 'P0001', 'invalid_input', 'B. an empty list is refused (a person always stays reachable)');
select throws_ok($$select api.set_my_notification_prefs(null)$$, 'P0001', 'invalid_input', 'B. null is refused');
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.my_notification_prefs()$$, 'P0001', 'not_authenticated', 'B. a signed-out caller is refused');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'notify.preference.change' and actor_id = 'c5200000-0000-7000-8000-000000000001'), 2, 'B. each real change is audited and the no-op is not (two changes)');

-- ---------- C. channel_plan ----------
select is(pg_temp.plan(2, 'transactional', '{whatsapp,sms}') -> 'chain', '["whatsapp","sms"]'::jsonb, 'C. no preference: the rule chain as it is');
select is(pg_temp.plan(1, 'transactional', '{whatsapp,sms}') -> 'chain', '["sms"]'::jsonb, 'C. a person who chose sms only gets sms');
insert into notify.preference (user_id, channel_order) values ('c5200000-0000-7000-8000-000000000002', '{email}');
select is(pg_temp.plan(2, 'transactional', '{whatsapp,sms}') -> 'chain', '["whatsapp","sms"]'::jsonb, 'C. transactional: a choice that matches nothing on the rule falls back to the rule (never lose an order message)');
select is(pg_temp.plan(2, 'legal', '{whatsapp,sms}') ->> 'suppress', null, 'C. legal: always allowed');
select is(pg_temp.plan(2, 'marketing', '{whatsapp,sms}') ->> 'suppress', 'channel_not_chosen', 'C. marketing: a choice that matches nothing means no message');
select is(pg_temp.plan(3, 'marketing', '{whatsapp,sms}') ->> 'suppress', 'opted_out', 'C. marketing without a consent row is opted_out');
insert into compliance.consent_record (user_id, purpose, status, channel, source, proof)
values ('c5200000-0000-7000-8000-000000000003', 'marketing_sms', 'granted', 'account_page', 'user', '{}');
select is(pg_temp.plan(3, 'marketing', '{whatsapp,sms}') -> 'chain', '["sms"]'::jsonb, 'C. marketing needs a granted ledger row per channel: only sms');
insert into compliance.consent_record (user_id, purpose, status, channel, source, proof)
values ('c5200000-0000-7000-8000-000000000003', 'marketing_sms', 'withdrawn', 'account_page', 'user', '{}');
select is(pg_temp.plan(3, 'marketing', '{whatsapp,sms}') ->> 'suppress', 'opted_out', 'C. withdrawing consent stops marketing at once (the latest ledger row wins)');
insert into compliance.consent_record (user_id, purpose, status, channel, source, proof)
values ('c5200000-0000-7000-8000-000000000003', 'marketing_sms', 'granted', 'account_page', 'user', '{}');
update platform.feature_flag set enabled = true where key = 'notify.marketing_off';
select is(pg_temp.plan(3, 'marketing', '{whatsapp,sms}') ->> 'suppress', 'marketing_off', 'C. the marketing kill switch stops marketing even with consent');
select is(pg_temp.plan(3, 'transactional', '{sms}') ->> 'suppress', null, 'C. and never touches transactional messages');
update platform.feature_flag set enabled = false where key = 'notify.marketing_off';

-- ---------- D. quiet hours (marketing only; no row means none) ----------
select is(notify.quiet_hours_end('2026-12-16 22:00:00+05:30'), null, 'D. no config row: no quiet hours');
select pg_temp.cfg('notify.quiet_hours', '"21:00-09:00"', 'text');
select is(notify.quiet_hours_end('2026-12-16 22:00:00+05:30'), '2026-12-17 09:00:00+05:30'::timestamptz, 'D. 22:00 IST is inside 21:00-09:00: wait until 09:00 tomorrow');
select is(notify.quiet_hours_end('2026-12-17 08:59:00+05:30'), '2026-12-17 09:00:00+05:30'::timestamptz, 'D. 08:59 IST waits until 09:00 the same day (the window wraps midnight)');
select is(notify.quiet_hours_end('2026-12-17 09:00:00+05:30'), null, 'D. 09:00 IST is outside');
select is(notify.quiet_hours_end('2026-12-16 12:00:00+05:30'), null, 'D. midday is outside');
select is(notify.quiet_hours_end('2026-12-16 15:30:00+00'), '2026-12-17 09:00:00+05:30'::timestamptz, 'D. the window is read in India time whatever the input zone');
update platform.config_value set value = '"13:00-14:00"' where key = 'notify.quiet_hours';
select is(notify.quiet_hours_end('2026-12-16 13:30:00+05:30'), '2026-12-16 14:00:00+05:30'::timestamptz, 'D. a window inside one day works');
update platform.config_value set value = '"25:00-09:00"' where key = 'notify.quiet_hours';
select is(notify.quiet_hours_end('2026-12-16 22:00:00+05:30'), null, 'D. a malformed value means no window (never a guessed one)');
update platform.config_value set value = '"10:00-10:00"' where key = 'notify.quiet_hours';
select is(notify.quiet_hours_end('2026-12-16 10:00:00+05:30'), null, 'D. an empty window means none');

-- ---------- E. the preference reaches the job ----------
select pg_temp.cfg('notify.send_enabled', 'true', 'bool'); select pg_temp.cfg('notify.provider.sms', '"sandbox"', 'text'); select pg_temp.cfg('notify.provider.whatsapp', '"sandbox"', 'text');
select notify.enqueue_job(7001, 'shipment.packed', 'order_packed', 'transactional', '{whatsapp,sms}', 'user', 'c5200000-0000-7000-8000-000000000001', 'c5200000-0000-7000-8000-000000000001', 'shipment', 'e1', '{"order_no":"KZ-1","shop":"A"}', 'en');
select is((select channel from notify.job where event_id = 7001), 'sms', 'E. a person who chose sms gets an sms job');
select notify.enqueue_job(7002, 'promo.x', 'order_packed', 'marketing', '{whatsapp,sms}', 'user', 'c5200000-0000-7000-8000-000000000003', 'c5200000-0000-7000-8000-000000000003', null, null, '{}', 'en');
select is((select status || ':' || channel from notify.job where event_id = 7002), 'queued:sms', 'E. a consented marketing job is queued on the consented channel');
select ok((select run_after >= now() - interval '1 minute' from notify.job where event_id = 7002), 'E. (and not delayed: the quiet-hours window is the empty one)');
select notify.enqueue_job(7003, 'promo.x', 'order_packed', 'marketing', '{whatsapp,sms}', 'user', 'c5200000-0000-7000-8000-000000000002', 'c5200000-0000-7000-8000-000000000002', null, null, '{}', 'en');
select is((select suppressed_reason from notify.job where event_id = 7003), 'channel_not_chosen', 'E. a marketing job with no consent or choice is recorded as suppressed with its reason');
update platform.config_value set value = '"00:00-23:59"' where key = 'notify.quiet_hours';
select notify.enqueue_job(7004, 'promo.x', 'order_packed', 'marketing', '{whatsapp,sms}', 'user', 'c5200000-0000-7000-8000-000000000003', 'c5200000-0000-7000-8000-000000000003', null, null, '{}', 'en');
select ok((select run_after > now() from notify.job where event_id = 7004), 'E. inside quiet hours a marketing job is delayed, not dropped');
select notify.enqueue_job(7005, 'shipment.packed', 'order_packed', 'transactional', '{whatsapp,sms}', 'user', 'c5200000-0000-7000-8000-000000000003', 'c5200000-0000-7000-8000-000000000003', null, null, '{}', 'en');
select ok((select run_after <= now() from notify.job where event_id = 7005), 'E. quiet hours never delay a transactional message');

-- ---------- F. export ----------
select notify.write_log((select j from notify.job j where event_id = 7001), 1, 'sent', null, 'sandbox', 'm1', 1, '\x0a0b'::bytea, 0);
select is((notify.export_json('c5200000-0000-7000-8000-000000000001') -> 'channel_order'), '["sms"]'::jsonb, 'F. the export lists the chosen channels');
select is((notify.export_json('c5200000-0000-7000-8000-000000000001') -> 'messages' -> 0 ->> 'template'), 'order_packed', 'F. and what was sent');
select is((notify.export_json('c5200000-0000-7000-8000-000000000001'))::text !~ '(recipient_hash|0a0b|9915200|body)', true, 'F. never a hash, a number or a body');

-- ---------- G. erasure (the real function, with the real request) ----------
insert into compliance.erasure_request (id, user_id, due_at) values ('e5200000-0000-7000-8000-000000000001', 'c5200000-0000-7000-8000-000000000001', now() - interval '1 minute');
select is(compliance.erase_user('e5200000-0000-7000-8000-000000000001'), true, 'G. the person is erased');
select is((select count(*)::int from notify.preference where user_id = 'c5200000-0000-7000-8000-000000000001'), 0, 'G. the preference row is gone');
select is((select count(*)::int from notify.job where user_id = 'c5200000-0000-7000-8000-000000000001' or recipient_ref = 'c5200000-0000-7000-8000-000000000001'), 0, 'G. no job points at the person any more');
select is((select count(*)::int from notify.notification_log where user_id = 'c5200000-0000-7000-8000-000000000001'), 0, 'G. no log row points at the person any more');
select is((select count(*)::int from notify.notification_log where job_id = (select id from notify.job where event_id = 7001) and recipient_hash is null), 1, 'G. the log row stays (counts survive) without the hash');
select is((select recipient_ref like 'erased-%' and vars = '{}'::jsonb and entity_id is null from notify.job where event_id = 7001), true, 'G. the job is anonymised: variables and entity cleared');
select is((select status || ':' || suppressed_reason from notify.job where event_id = 7001), 'suppressed:user_erased', 'G. the message that was still waiting for them is cancelled, not sent to nobody');

-- a message still waiting for an erased person is cancelled
insert into compliance.erasure_request (id, user_id, due_at) values ('e5200000-0000-7000-8000-000000000002', 'c5200000-0000-7000-8000-000000000003', now() - interval '1 minute');
select is(compliance.erase_user('e5200000-0000-7000-8000-000000000002'), true, 'G. a second person is erased');
select is((select count(*)::int from notify.job where event_id in (7002, 7004, 7005) and status = 'suppressed' and suppressed_reason = 'user_erased'), 3, 'G. their waiting messages are cancelled (user_erased)');

-- the export builder includes the section
insert into compliance.data_export_request (id, user_id, status) values ('d5200000-0000-7000-8000-000000000001', 'c5200000-0000-7000-8000-000000000002', 'building');
select is((compliance.build_export('d5200000-0000-7000-8000-000000000001') -> 'notifications' -> 'channel_order'), '["email"]'::jsonb, 'G. the data export carries a notifications section');
select is((select prosrc like '%returns.strip_personal_data%' and prosrc like '%notify.strip_personal_data%' from pg_proc where oid = 'compliance.erase_user(uuid)'::regprocedure), true, 'G. erase_user still has the earlier steps (returns, staff access) as well as this one');
select is((select prosrc like '%credit_notes%' and prosrc like '%staff_access%' and prosrc like '%notify.export_json%' from pg_proc where oid = 'compliance.build_export(uuid)'::regprocedure), true, 'G. build_export still has the earlier sections as well as this one');

select * from finish();
rollback;
