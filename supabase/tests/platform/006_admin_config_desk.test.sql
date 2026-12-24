-- pgTAP: admin config desk (migration 0241, DBSCHEMA C-244): platform.config_proposal and the RPCs api.admin_config_keys, admin_config_list,
-- admin_config_proposals, admin_config_history, admin_config_propose, admin_config_decide, admin_config_withdraw.
-- Test keys: wishlist.max_items and cart.guest_max_lines (no row on any database; the test checks that first). Staff are real callers
-- (`authenticated` + request.jwt.claims with aal2). Fixtures are rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

-- A. structure and privileges
select has_function('api', f, a::name[], 'A. api.' || f || ' exists')
  from (values ('admin_config_keys', '{}'), ('admin_config_list', '{text,text,integer,bigint}'), ('admin_config_proposals', '{text,integer}'),
               ('admin_config_history', '{text}'), ('admin_config_propose', '{text,text,jsonb,text}'),
               ('admin_config_decide', '{bigint,boolean,text}'), ('admin_config_withdraw', '{bigint}')) x(f, a);
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. ' || p.proname || ' is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname like 'admin\_config\_%';
select is(has_function_privilege(r.rname, p.oid, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || p.proname)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname like 'admin\_config\_%';
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.pronamespace = 'api'::regnamespace and a.grantee = 0 and p.proname like 'admin\_config\_%'), 0,
          'A. none is executable by PUBLIC');
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'config.manage'),
          array['super_admin'], 'A. config.manage is held by super_admin only');
select is(has_table_privilege('authenticated', 'platform.config_proposal', 'SELECT'), false, 'A. authenticated cannot read config_proposal directly');
select is((select relrowsecurity from pg_class where oid = 'platform.config_proposal'::regclass), true, 'A. config_proposal has RLS on');

-- B. the key map and the value check
select is((select count(*)::int from platform.config_key_map() where key in ('env.name', 'payments.model', 'payments.pa_provider')), 0, 'B. env.name, payments.model and payments.pa_provider are not in the map');
select is((select count(*)::int from platform.config_key_map()), (select count(distinct key)::int from platform.config_key_map()), 'B. the map has no duplicate key');
select is((select count(*)::int from platform.config_key_info('env.name')), 0, 'B. env.name is unknown');
select is((select count(*)::int from platform.config_key_info('notify.provider.sms')), 1, 'B. a prefix key matches notify.provider.sms');
select is((select count(*)::int from platform.config_key_info('notify.provider.')), 0, 'B. a prefix alone is not a key');
select is(platform.config_check_value('wishlist.max_items', '50'::jsonb), null, 'B. a whole number passes');
select is(platform.config_check_value('wishlist.max_items', '-1'::jsonb), 'invalid_input', 'B. a negative number is refused');
select is(platform.config_check_value('wishlist.max_items', '1.5'::jsonb), 'invalid_input', 'B. a fraction is refused');
select is(platform.config_check_value('wishlist.max_items', '"50"'::jsonb), 'invalid_input', 'B. a string for a number is refused');
select is(platform.config_check_value('wishlist.max_items', '5000000000'::jsonb), 'invalid_input', 'B. an int above the technical cap is refused');
select is(platform.config_check_value('returns.refund_trigger', '"qc"'::jsonb), null, 'B. an allowed word passes');
select is(platform.config_check_value('returns.refund_trigger', '"banana"'::jsonb), 'invalid_input', 'B. a word outside the list is refused');
select is(platform.config_check_value('nope.key', '1'::jsonb), 'unknown_key', 'B. an unknown key is refused');
select is(platform.config_check_value('wishlist.max_items', null), 'invalid_input', 'B. a null value is refused');
select is(platform.config_check_value('notify.quiet_hours', '"22:00-07:00"'::jsonb), null, 'B. quiet hours in the right shape pass');
select is(platform.config_check_value('notify.quiet_hours', '"25:00-07:00"'::jsonb), 'invalid_input', 'B. quiet hours with a bad hour are refused');
select is((select count(*)::int from platform.config_value where key in ('wishlist.max_items', 'cart.guest_max_lines')), 0, 'B. the test keys have no row (nothing is seeded)');

-- C. staff
insert into auth.users (id, email) select ('b2410000-0000-7000-8000-0000000000' || n)::uuid, 'pgt-0241-' || n || '@korza.internal' from unnest(array[91, 92, 93, 94]) n;
insert into identity.user_profile (user_id, display_name) values
  ('b2410000-0000-7000-8000-000000000091', 'Maker One'), ('b2410000-0000-7000-8000-000000000092', 'Checker Two')
on conflict (user_id) do update set display_name = excluded.display_name;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('b2410000-0000-7000-8000-0000000000' || x.n)::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values (91, 'super_admin'), (92, 'super_admin'), (93, 'ops_admin'), (94, 'support_agent')) x(n, code) join identity.role r on r.code = x.code;

create temp table res (tag text primary key, r jsonb);
grant all on res to anon, authenticated;

-- D. refusals
set local role anon;
select throws_ok($$select api.admin_config_keys()$$, '42501', null, 'D. anon cannot call admin_config_keys');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_config_keys()$$, 'P0001', 'not_authenticated', 'D. no token gives not_authenticated');
select set_config('request.jwt.claims', '{"sub":"b2410000-0000-7000-8000-000000000093","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_config_keys()$$, 'P0001', 'forbidden', 'D. ops_admin (no config.manage) is forbidden: keys');
select throws_ok($$select api.admin_config_list()$$, 'P0001', 'forbidden', 'D. ops_admin is forbidden: list');
select throws_ok($$select api.admin_config_proposals()$$, 'P0001', 'forbidden', 'D. ops_admin is forbidden: proposals');
select throws_ok($$select api.admin_config_history('wishlist.max_items')$$, 'P0001', 'forbidden', 'D. ops_admin is forbidden: history');
select throws_ok($$select api.admin_config_propose('wishlist.max_items', 'set', '10'::jsonb, 'reason is long enough')$$, 'P0001', 'forbidden', 'D. ops_admin is forbidden: propose');
select throws_ok($$select api.admin_config_decide(1, true, null)$$, 'P0001', 'forbidden', 'D. ops_admin is forbidden: decide');
select throws_ok($$select api.admin_config_withdraw(1)$$, 'P0001', 'forbidden', 'D. ops_admin is forbidden: withdraw');
select set_config('request.jwt.claims', '{"sub":"b2410000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_config_keys()$$, 'P0001', 'forbidden', 'D. a super_admin at aal1 is forbidden');

-- E. maker proposes (from here the caller is the claims only: the api functions are SECURITY DEFINER, and the test reads tables)
reset role;
select set_config('request.jwt.claims', '{"sub":"b2410000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
select is(jsonb_typeof(api.admin_config_keys()), 'array', 'E. keys returns an array');
select is((select array_agg(k order by k) from jsonb_object_keys((api.admin_config_keys() -> 0)) k), array['allowed', 'is_prefix', 'key', 'kind', 'value_type'], 'E. key object has the pinned key set');
select throws_ok($$select api.admin_config_propose('env.name', 'set', '"prod"'::jsonb, 'trying the dev marker')$$, 'P0001', 'unknown_key', 'E. env.name cannot be proposed');
select throws_ok($$select api.admin_config_propose('payments.model', 'set', '"route"'::jsonb, 'trying the payments model')$$, 'P0001', 'unknown_key', 'E. payments.model cannot be proposed');
select throws_ok($$select api.admin_config_propose('wishlist.max_items', 'set', '10'::jsonb, 'short')$$, 'P0001', 'invalid_input', 'E. a reason under 10 characters is refused');
select throws_ok($$select api.admin_config_propose('wishlist.max_items', 'set', '"ten"'::jsonb, 'reason is long enough')$$, 'P0001', 'invalid_input', 'E. a wrong value type is refused');
select throws_ok($$select api.admin_config_propose('wishlist.max_items', 'bogus', '10'::jsonb, 'reason is long enough')$$, 'P0001', 'invalid_input', 'E. a bad action is refused');
select throws_ok($$select api.admin_config_propose('wishlist.max_items', 'end', '10'::jsonb, 'reason is long enough')$$, 'P0001', 'invalid_input', 'E. end with a value is refused');
select throws_ok($$select api.admin_config_propose('wishlist.max_items', 'set', null, 'reason is long enough')$$, 'P0001', 'invalid_input', 'E. set without a value is refused');
select throws_ok($$select api.admin_config_propose('wishlist.max_items', 'end', null, 'nothing to end here')$$, 'P0001', 'nothing_to_end', 'E. end with no row in force is refused');
insert into res select 'p1', api.admin_config_propose('wishlist.max_items', 'set', '10'::jsonb, 'Cap the wishlist for the pilot');
select is((select r ->> 'status' from res where tag = 'p1'), 'pending', 'E. propose returns pending');
select is((select count(*)::int from platform.config_value where key = 'wishlist.max_items'), 0, 'E. a proposal writes no config row');
select throws_ok($$select api.admin_config_propose('wishlist.max_items', 'set', '20'::jsonb, 'A second one for the same key')$$, 'P0001', 'already_pending', 'E. a second pending proposal for a key is refused');

-- F. the maker cannot decide, withdraw only by the maker
select throws_ok($$select api.admin_config_decide((select (r ->> 'id')::bigint from res where tag = 'p1'), true, null)$$, 'P0001', 'maker_checker', 'F. the maker cannot approve');
select throws_ok($$select api.admin_config_decide((select (r ->> 'id')::bigint from res where tag = 'p1'), false, 'I want it gone now')$$, 'P0001', 'maker_checker', 'F. the maker cannot reject');
select set_config('request.jwt.claims', '{"sub":"b2410000-0000-7000-8000-000000000092","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_config_withdraw((select (r ->> 'id')::bigint from res where tag = 'p1'))$$, 'P0001', 'forbidden', 'F. only the maker can withdraw');
select is((select (api.admin_config_proposals('pending') -> 'items' -> 0 ->> 'can_decide')::boolean), true, 'F. the checker sees can_decide');
select is((select (api.admin_config_proposals('pending') -> 'items' -> 0 ->> 'proposed_by_name')), 'Maker One', 'F. the proposal shows the maker name');
select is((select array_agg(k order by k) from jsonb_object_keys(api.admin_config_proposals('pending') -> 'items' -> 0) k),
          array['action', 'can_decide', 'can_withdraw', 'current_value', 'decided_at', 'decided_by_name', 'decision_reason', 'id', 'key', 'mine', 'proposed_at', 'proposed_by_name', 'reason', 'stale', 'status', 'value', 'value_type'],
          'F. the proposal object has the pinned key set (no user ids)');
select throws_ok($$select api.admin_config_decide((select (r ->> 'id')::bigint from res where tag = 'p1'), false, 'no')$$, 'P0001', 'invalid_input', 'F. a rejection needs a reason of 10 or more characters');
select throws_ok($$select api.admin_config_decide(999999999, true, null)$$, 'P0001', 'not_found', 'F. an unknown proposal is not_found');

-- G. approve
insert into res select 'a1', api.admin_config_decide((select (r ->> 'id')::bigint from res where tag = 'p1'), true, null);
select is((select r ->> 'status' from res where tag = 'a1'), 'approved', 'G. the checker approves');
select is((select value from platform.config_value where key = 'wishlist.max_items' and valid @> now()), '10'::jsonb, 'G. one row in force with the proposed value');
select is((select created_by from platform.config_value where key = 'wishlist.max_items' and valid @> now()), 'b2410000-0000-7000-8000-000000000091'::uuid, 'G. created_by is the maker');
select is((select approved_by from platform.config_value where key = 'wishlist.max_items' and valid @> now()), 'b2410000-0000-7000-8000-000000000092'::uuid, 'G. approved_by is the checker');
select is((select value_type from platform.config_value where key = 'wishlist.max_items' and valid @> now()), 'int', 'G. value_type comes from the map');
select throws_ok($$select api.admin_config_decide((select (r ->> 'id')::bigint from res where tag = 'p1'), true, null)$$, 'P0001', 'invalid_state', 'G. an approved proposal cannot be decided again');
select is((select count(*)::int from audit.audit_log where action = 'config.propose' and target_id = 'wishlist.max_items'), 1, 'G. one audit row for the proposal');
select is((select count(*)::int from audit.audit_log where action = 'config.approve' and target_id = 'wishlist.max_items'), 1, 'G. one audit row for the approval');

-- H. replace a value, same_value, stale, reject, withdraw
select throws_ok($$select api.admin_config_propose('wishlist.max_items', 'set', '10'::jsonb, 'Same as the value in force')$$, 'P0001', 'same_value', 'H. the same value is refused');
insert into res select 'p2', api.admin_config_propose('wishlist.max_items', 'set', '25'::jsonb, 'Raise the cap after the pilot');
select set_config('request.jwt.claims', '{"sub":"b2410000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
select is((api.admin_config_proposals('pending') -> 'items' -> 0 ->> 'current_value')::int, 10, 'H. the pending proposal shows the current value');
insert into res select 'r2', api.admin_config_decide((select (r ->> 'id')::bigint from res where tag = 'p2'), false, 'The pilot is not finished yet');
select is((select r ->> 'status' from res where tag = 'r2'), 'rejected', 'H. the checker rejects with a reason');
select is((select value from platform.config_value where key = 'wishlist.max_items' and valid @> now()), '10'::jsonb, 'H. a rejection changes nothing');
select is((select count(*)::int from audit.audit_log where action = 'config.reject' and target_id = 'wishlist.max_items'), 1, 'H. one audit row for the rejection');
insert into res select 'p3', api.admin_config_propose('wishlist.max_items', 'set', '30'::jsonb, 'Try thirty instead of twenty five');
insert into res select 'w3', api.admin_config_withdraw((select (r ->> 'id')::bigint from res where tag = 'p3'));
select is((select r ->> 'status' from res where tag = 'w3'), 'withdrawn', 'H. withdrawn');
select set_config('request.jwt.claims', '{"sub":"b2410000-0000-7000-8000-000000000092","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_config_decide((select (r ->> 'id')::bigint from res where tag = 'p3'), true, null)$$, 'P0001', 'invalid_state', 'H. a withdrawn proposal cannot be approved');

-- I. stale: a proposal written against an older row
select set_config('request.jwt.claims', '{"sub":"b2410000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
insert into res select 'p4', api.admin_config_propose('wishlist.max_items', 'set', '40'::jsonb, 'Proposal that will go stale');
-- another change lands first (direct, as the migration role would): close the row and open a newer one
update platform.config_value set valid = tstzrange(lower(valid), now(), '[)') where key = 'wishlist.max_items' and valid @> now();
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('wishlist.max_items', 'global', '12'::jsonb, 'int', tstzrange(now(), null, '[)'), 'b2410000-0000-7000-8000-000000000093', 'b2410000-0000-7000-8000-000000000094', 'fixture');
select set_config('request.jwt.claims', '{"sub":"b2410000-0000-7000-8000-000000000092","role":"authenticated","aal":"aal2"}', true);
select is((api.admin_config_proposals('pending') -> 'items' -> 0 ->> 'stale')::boolean, true, 'I. the pending proposal is flagged stale');
select throws_ok($$select api.admin_config_decide((select (r ->> 'id')::bigint from res where tag = 'p4'), true, null)$$, 'P0001', 'stale', 'I. a stale proposal cannot be approved');
insert into res select 'r4', api.admin_config_decide((select (r ->> 'id')::bigint from res where tag = 'p4'), false, 'Superseded by a newer change');
select is((select r ->> 'status' from res where tag = 'r4'), 'rejected', 'I. a stale proposal can still be rejected');

-- J. end a value
select set_config('request.jwt.claims', '{"sub":"b2410000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
insert into res select 'p5', api.admin_config_propose('wishlist.max_items', 'end', null, 'Remove the cap, no limit any more');
select set_config('request.jwt.claims', '{"sub":"b2410000-0000-7000-8000-000000000092","role":"authenticated","aal":"aal2"}', true);
insert into res select 'a5', api.admin_config_decide((select (r ->> 'id')::bigint from res where tag = 'p5'), true, null);
select is((select count(*)::int from platform.config_value where key = 'wishlist.max_items' and valid @> now() and approved_by is not null), 0, 'J. ending leaves no row in force');
select is((select count(*)::int from platform.config_value where key = 'wishlist.max_items'), 2, 'J. history keeps both rows (the first was closed, the fixture ended)');

-- K. list and history
select is((select array_agg(k order by k) from jsonb_object_keys(api.admin_config_list('wishlist', null, 50, null)) k), array['items', 'next'], 'K. list has the pinned key set');
select is((select array_agg(k order by k) from jsonb_object_keys(api.admin_config_list('wishlist', null, 50, null) -> 'items' -> 0) k),
          array['approved_by_name', 'created_at', 'created_by_name', 'id', 'key', 'known', 'reason', 'scope', 'status', 'valid_from', 'valid_to', 'value', 'value_type'],
          'K. list item has the pinned key set (no user ids)');
select is(jsonb_array_length(api.admin_config_list('wishlist', 'in_force', 50, null) -> 'items'), 0, 'K. filter in_force finds none after the end');
select is(jsonb_array_length(api.admin_config_list('wishlist', 'ended', 50, null) -> 'items'), 2, 'K. filter ended finds both');
select is(jsonb_array_length(api.admin_config_list(null, 'not_approved', 50, null) -> 'items'), 1, 'K. the legacy env.name row is listed as not_approved');
select is((api.admin_config_list(null, 'not_approved', 50, null) -> 'items' -> 0 ->> 'known')::boolean, false, 'K. env.name is shown as not known to the desk');
select is(api.admin_config_list('wishlist', null, 1, null) -> 'next' is not null, true, 'K. a short page gives a next cursor');
select throws_ok($$select api.admin_config_list(null, 'bogus', 50, null)$$, 'P0001', 'invalid_input', 'K. a bad status filter is refused');
select is((api.admin_config_history('wishlist.max_items') ->> 'known')::boolean, true, 'K. history knows the key');
select is(jsonb_array_length(api.admin_config_history('wishlist.max_items') -> 'rows'), 2, 'K. history lists both rows');
select ok(jsonb_array_length(api.admin_config_history('wishlist.max_items') -> 'proposals') >= 5, 'K. history lists the proposals');
select throws_ok($$select api.admin_config_history('')$$, 'P0001', 'invalid_input', 'K. an empty key is refused');
select is((select count(*)::int from jsonb_array_elements(api.admin_config_history('wishlist.max_items') -> 'rows') e where e::text ~ '[0-9a-f]{8}-[0-9a-f]{4}-7'), 0, 'K. no user id appears in the history rows');

select * from finish();
rollback;
