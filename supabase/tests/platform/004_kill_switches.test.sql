-- pgTAP: kill switches and flags (migration 0119, DBSCHEMA C-123). The checkout side (0120, C-124) is asserted in oms/003_place_order.test.sql.
-- Real callers: `authenticated` plus request.jwt.claims. Ids are hex uuids prefixed b7119000.
--   staff 321 super_admin, 322 ops_admin, 323 support_agent (holds no flags.manage), customer 301, seller owner 311
begin;
set local search_path to extensions, public;
select no_plan();

-- A. structure, privileges, seeds
select has_function('api'::name, f::name, 'api.' || f || ' exists')
  from unnest(array['flags_list', 'flag_set', 'flag_history', 'seller_switch_list', 'seller_switch_set', 'get_site_notice']) f;
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), p.proname || ' is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace
   and p.proname in ('flags_list', 'flag_set', 'flag_history', 'seller_switch_list', 'seller_switch_set', 'get_site_notice');
select is(has_function_privilege('anon', p.oid, 'EXECUTE'), p.proname = 'get_site_notice', p.proname || ': anon EXECUTE only for the public notice')
  from pg_proc p where p.pronamespace = 'api'::regnamespace
   and p.proname in ('flags_list', 'flag_set', 'flag_history', 'seller_switch_list', 'seller_switch_set', 'get_site_notice');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.pronamespace = 'api'::regnamespace and a.grantee = 0
            and p.proname in ('flags_list', 'flag_set', 'flag_history', 'seller_switch_list', 'seller_switch_set', 'get_site_notice')), 0, 'none is executable by PUBLIC');
select is(has_function_privilege('authenticated', 'platform.flag_on(text)', 'EXECUTE'), false, 'the read helpers are not callable by clients');
select is((select count(*)::int from identity.permission where code = 'flags.manage'), 2, 'flags.manage is held by two roles');
select is((select count(*)::int from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'flags.manage' and r.code in ('super_admin', 'ops_admin')), 2,
          'super_admin and ops_admin hold flags.manage');
select is((select array_agg(key order by key) from platform.feature_flag where key in ('checkout.disabled', 'cod.disabled', 'banner.maintenance') and enabled = false and version = 0),
          array['banner.maintenance', 'checkout.disabled', 'cod.disabled'], 'the three seeded flags are off at version 0 (nothing changes on shipping)');
select is((select count(*)::int from platform.seller_switch), 0, 'no per-seller switch exists on shipping');

-- B. fixtures
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated, anon;
create function pg_temp.u(n int) returns uuid language sql immutable as $f$ select ('b7119000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid $f$;
insert into auth.users (id, email) select pg_temp.u(n), 'pgt-0119-' || n || '@korza.internal' from unnest(array[301, 311, 321, 322, 323]) n;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), pg_temp.u(x.n), 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values (321, 'super_admin'), (322, 'ops_admin'), (323, 'support_agent')) x(n, code) join identity.role r on r.id is not null and r.code = x.code;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  (pg_temp.u(1), pg_temp.u(311), 'Zz0119 One', 'Zz0119 One Pvt', 'zz0119-one', 'A', '08AAAAA1190A1Z5', '08', 'approved', 'enabled', now(), pg_temp.u(321));
insert into parties.seller_delivery_settings (seller_id, modes) values (pg_temp.u(1), '{SELF,PICKUP}');

-- C. permission and AAL2
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7119000-0000-7000-8000-000000000323","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.flags_list()$$, 'P0001', 'forbidden', 'a support agent (no flags.manage) is refused');
select throws_ok($$select api.flag_set('cod.disabled', true, 0, 'x')$$, 'P0001', 'forbidden', 'flag_set refuses a support agent');
select throws_ok($$select api.seller_switch_set('cod', 'b7119000-0000-7000-8000-000000000001', true, 'x')$$, 'P0001', 'forbidden', 'seller_switch_set refuses a support agent');
select set_config('request.jwt.claims', '{"sub":"b7119000-0000-7000-8000-000000000321","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.flags_list()$$, 'P0001', 'forbidden', 'super_admin at aal1 is refused (AAL2 rule)');
select set_config('request.jwt.claims', '{"sub":"b7119000-0000-7000-8000-000000000301","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.flags_list()$$, 'P0001', 'forbidden', 'a customer is refused');
reset role;
set local role anon;
select throws_ok($$select api.flags_list()$$, '42501', null, 'anon cannot execute flags_list');
reset role;

-- D. the list
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7119000-0000-7000-8000-000000000321","role":"authenticated","aal":"aal2"}', true);
insert into res select 'list0', api.flags_list();
select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'list0')) k), array['flags', 'seller_switches'], 'flags_list: fixed top-level key set');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'flags' -> 0 from res where tag = 'list0')) k),
          array['changed_by_me', 'description', 'enabled', 'key', 'kind', 'payload', 'updated_at', 'version'], 'flags_list: fixed key set per flag (no staff id)');

-- E. flag_set: validation, version check, audit
select throws_ok($$select api.flag_set('cod.disabled', true, 0, '   ')$$, 'P0001', 'invalid_input', 'a blank reason is refused');
select throws_ok($$select api.flag_set('cod.disabled', true, null, 'x')$$, 'P0001', 'invalid_input', 'a missing version is refused');
select throws_ok($$select api.flag_set('no.such', true, 0, 'x')$$, 'P0001', 'not_found', 'an unknown key is not_found (no new flag can be created from the desk)');
select throws_ok($$select api.flag_set('cod.disabled', true, 5, 'x')$$, 'P0001', 'version_conflict', 'a stale version is refused');
select throws_ok($$select api.flag_set('cod.disabled', true, 0, 'x', '{"en":"a"}')$$, 'P0001', 'invalid_input', 'only the banner may carry text');
insert into res select 'set1', api.flag_set('cod.disabled', true, 0, 'gateway incident');
select is((select (r ->> 'version')::int from res where tag = 'set1'), 1, 'flag_set bumps the version');
select is((select (r ->> 'enabled')::boolean from res where tag = 'set1'), true, 'and applies the switch');
select throws_ok($$select api.flag_set('cod.disabled', false, 0, 'again')$$, 'P0001', 'version_conflict', 'the same stale version cannot overwrite a colleague (lost update)');
reset role;
select is((select count(*)::int from audit.audit_log where target_type = 'feature_flag' and target_id = 'cod.disabled' and action = 'flag.set'
            and reason = 'gateway incident' and (before ->> 'enabled')::boolean = false and (after ->> 'enabled')::boolean = true
            and actor_id = pg_temp.u(321)), 1, 'one audit row with reason, old and new state');
select is(platform.flag_on('cod.disabled'), true, 'platform.flag_on reads the applied switch');
select is(platform.flag_on('no.such'), false, 'platform.flag_on: an unknown flag is "not applied"');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7119000-0000-7000-8000-000000000322","role":"authenticated","aal":"aal2"}', true);
insert into res select 'set2', api.flag_set('cod.disabled', false, 1, 'incident over');
select is((select (r ->> 'changed_by_me')::boolean from res where tag = 'set2'), true, 'a second operator can resume with one person (no maker-checker)');
insert into res select 'list1', api.flags_list();
select is((select (e ->> 'changed_by_me')::boolean from res, jsonb_array_elements(r -> 'flags') e where tag = 'list1' and e ->> 'key' = 'cod.disabled'), true, 'changed_by_me is true for the caller');
select is((select e ->> 'enabled' from res, jsonb_array_elements(r -> 'flags') e where tag = 'list1' and e ->> 'key' = 'cod.disabled'), 'false', 'resumed');

-- F. banner text
select throws_ok($$select api.flag_set('banner.maintenance', true, 0, 'x')$$, 'P0001', 'invalid_input', 'the banner cannot be switched on without text');
select throws_ok($$select api.flag_set('banner.maintenance', true, 0, 'x', '{"hi":"नमस्ते"}')$$, 'P0001', 'invalid_input', 'English text is required');
select throws_ok($$select api.flag_set('banner.maintenance', true, 0, 'x', jsonb_build_object('en', repeat('a', 281)))$$, 'P0001', 'invalid_input', 'more than 280 characters is refused');
select throws_ok($$select api.flag_set('banner.maintenance', true, 0, 'x', '{"en":"a","fr":"b"}')$$, 'P0001', 'invalid_input', 'an unknown language key is refused');
reset role;
set local role anon;
insert into res select 'notice0', api.get_site_notice();
select is((select r ->> 'active' from res where tag = 'notice0'), 'false', 'anon: no banner while the flag is off');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7119000-0000-7000-8000-000000000321","role":"authenticated","aal":"aal2"}', true);
select api.flag_set('banner.maintenance', true, 0, 'planned work', '{"en":"We are updating the site tonight.","hi":"आज रात साइट अपडेट होगी।"}');
reset role;
set local role anon;
insert into res select 'notice1', api.get_site_notice();
select is((select r from res where tag = 'notice1'), '{"active":true,"text":{"en":"We are updating the site tonight.","hi":"आज रात साइट अपडेट होगी।"}}'::jsonb,
          'anon reads the banner: fixed key set, text only, no flag internals');
reset role;
-- switching off keeps the text for next time but hides it
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7119000-0000-7000-8000-000000000321","role":"authenticated","aal":"aal2"}', true);
select api.flag_set('banner.maintenance', false, 1, 'done');
reset role;
select is((select payload ->> 'en' from platform.feature_flag where key = 'banner.maintenance'), 'We are updating the site tonight.', 'the text is kept when the banner is switched off');
set local role anon;
select is((select api.get_site_notice() ->> 'active'), 'false', 'and no longer shown');
reset role;

-- G. per-seller switches
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7119000-0000-7000-8000-000000000321","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.seller_switch_set('bad', 'b7119000-0000-7000-8000-000000000001', true, 'x')$$, 'P0001', 'invalid_input', 'an unknown switch is refused');
select throws_ok($$select api.seller_switch_set('cod', 'b7119000-0000-7000-8000-0000000000ff', true, 'x')$$, 'P0001', 'not_found', 'an unknown seller is not_found');
select throws_ok($$select api.seller_switch_set('cod', 'b7119000-0000-7000-8000-000000000001', true, '')$$, 'P0001', 'invalid_input', 'a reason is required');
insert into res select 'sw1', api.seller_switch_set('cod', 'b7119000-0000-7000-8000-000000000001', true, 'chargebacks');
select is((select (r ->> 'changed')::boolean from res where tag = 'sw1'), true, 'applying the switch changes state');
insert into res select 'sw2', api.seller_switch_set('cod', 'b7119000-0000-7000-8000-000000000001', true, 'chargebacks');
select is((select (r ->> 'changed')::boolean from res where tag = 'sw2'), false, 'applying it twice is idempotent');
select is((select jsonb_array_length(api.seller_switch_list('cod') -> 'items')), 1, 'the list shows the seller');
select is((select api.seller_switch_list('cod') -> 'items' -> 0 ->> 'seller_name'), 'Zz0119 One', 'with the shop name and reason only');
select is((select jsonb_array_length(api.seller_switch_list('self_delivery') -> 'items')), 0, 'the other family is separate');
select is((select (api.flags_list() -> 'seller_switches' ->> 'cod')::int), 1, 'flags_list counts it');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'seller_switch.apply' and target_id = 'cod:' || pg_temp.u(1)::text and reason = 'chargebacks'), 1,
          'one audit row (the idempotent repeat wrote none)');
select is(platform.seller_switch_on('cod', pg_temp.u(1)), true, 'platform.seller_switch_on reads it');

-- H. SELF per seller inside the one delivery rule
select is(parties.delivery_offer(pg_temp.u(1), '302001') -> 'offered', '["SELF", "PICKUP"]'::jsonb, 'before: SELF and PICKUP are offered');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7119000-0000-7000-8000-000000000321","role":"authenticated","aal":"aal2"}', true);
select api.seller_switch_set('self_delivery', 'b7119000-0000-7000-8000-000000000001', true, 'riders unavailable');
reset role;
select is(parties.delivery_offer(pg_temp.u(1), '302001') -> 'offered', '["PICKUP"]'::jsonb, 'switched off: SELF is not offered, PICKUP still is');
select is(parties.delivery_offer(pg_temp.u(1), '302001') ->> 'recommended', 'PICKUP', 'and PICKUP is recommended');
update parties.seller_delivery_settings set modes = '{SELF}' where seller_id = pg_temp.u(1);
select is(parties.delivery_offer(pg_temp.u(1), '302001') ->> 'reason', 'switched_off', 'a SELF-only shop gets reason switched_off (place_order then raises delivery_mode_unavailable)');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7119000-0000-7000-8000-000000000321","role":"authenticated","aal":"aal2"}', true);
select api.seller_switch_set('self_delivery', 'b7119000-0000-7000-8000-000000000001', false, 'riders back');
reset role;
select is(parties.delivery_offer(pg_temp.u(1), '302001') -> 'offered', '["SELF"]'::jsonb, 'lifted: SELF is offered again');

-- I. history (reads the audit rows)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b7119000-0000-7000-8000-000000000321","role":"authenticated","aal":"aal2"}', true);
select is((select jsonb_array_length(api.flag_history('cod.disabled') -> 'items')), 2, 'history of cod.disabled: both changes, newest first');
select is((select api.flag_history('cod.disabled') -> 'items' -> 0 ->> 'reason'), 'incident over', 'newest first');
select is((select jsonb_array_length(api.flag_history('seller_switch:self_delivery') -> 'items')), 2, 'history of the self_delivery family: apply and lift');
select is((select api.flag_history('cod.disabled', 1) ->> 'next_after') is not null, true, 'paging: a next cursor when there are more rows');
select throws_ok($$select api.flag_history('nothing')$$, 'P0001', 'not_found', 'history of an unknown key is not_found');
reset role;

-- J. a read error fails safe (the table is renamed inside this rolled-back transaction)
alter table platform.feature_flag rename to feature_flag_gone;
select is(platform.flag_on('cod.disabled'), false, 'flag_on: a read error means "not applied" (today''s behaviour)');
select is((select api.get_site_notice() ->> 'active'), 'false', 'get_site_notice: a read error means no banner');
alter table platform.feature_flag_gone rename to feature_flag;
alter table platform.seller_switch rename to seller_switch_gone;
select is(platform.seller_switch_on('cod', pg_temp.u(1)), false, 'seller_switch_on: a read error means "not applied"');
alter table platform.seller_switch_gone rename to seller_switch;

select * from finish();
rollback;
