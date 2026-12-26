-- pgTAP: KYC pre-check ticks (migration 0243, DBSCHEMA C-246): api.kyc_precheck_get, api.kyc_precheck_set. Advisory only: approve is not tested here
-- because nothing reads the ticks. Ids are hex uuids prefixed b2430000. Fixtures are rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

-- A. structure
select has_function('api', f, a::name[], 'A. api.' || f || ' exists') from (values ('kyc_precheck_get', '{uuid}'), ('kyc_precheck_set', '{uuid,text,boolean}')) x(f, a);
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. ' || p.proname || ' is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('kyc_precheck_get', 'kyc_precheck_set');
select is(has_function_privilege(r.rname, p.oid, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || p.proname)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('kyc_precheck_get', 'kyc_precheck_set');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.pronamespace = 'api'::regnamespace and a.grantee = 0 and p.proname in ('kyc_precheck_get', 'kyc_precheck_set')), 0, 'A. none is executable by PUBLIC');
select is(has_table_privilege('authenticated', 'parties.kyc_precheck', 'SELECT'), false, 'A. authenticated cannot read the table directly');
select is((select relrowsecurity from pg_class where oid = 'parties.kyc_precheck'::regclass), true, 'A. RLS is on');
select is(parties.kyc_precheck_items(), array['name_matches', 'pan_readable', 'documents_clear', 'bank_name_matches', 'pickup_address_complete', 'no_duplicate_shop'], 'A. the fixed list');
select is((select count(*)::int from pg_attribute where attrelid = 'parties.kyc_precheck'::regclass and attname = 'seller_id' and not attisdropped), 0, 'A. the table has no seller_id column (admin_delete_seller history check stays clear)');

-- B. fixtures: seller 1 kyc_pending (owner o1), seller 2 rejected, seller 3 kyc_pending created by the reviewer (own application)
insert into auth.users (id, email) select ('b2430000-0000-7000-8000-0000000000' || n)::uuid, 'pgt-0243-' || n || '@korza.internal' from unnest(array[91, 92, 93, 94]) n;
insert into identity.user_profile (user_id, display_name) values
  ('b2430000-0000-7000-8000-000000000091', 'Reviewer One'), ('b2430000-0000-7000-8000-000000000092', 'Reviewer Two')
on conflict (user_id) do update set display_name = excluded.display_name;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('b2430000-0000-7000-8000-0000000000' || x.n)::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values (91, 'ops_admin'), (92, 'ops_admin'), (93, 'support_agent')) x(n, code) join identity.role r on r.code = x.code;
insert into parties.seller (id, owner_user_id, created_by, display_name, legal_name, slug, tax_segment, home_state_code, status)
values ('5e243000-0000-7000-8000-000000000001', 'b2430000-0000-7000-8000-0000000000a1', 'b2430000-0000-7000-8000-0000000000a1', 'Zz0243 1', 'Zz0243 1', 'zz0243-1', 'B', '08', 'kyc_pending'),
       ('5e243000-0000-7000-8000-000000000002', 'b2430000-0000-7000-8000-0000000000a2', 'b2430000-0000-7000-8000-0000000000a2', 'Zz0243 2', 'Zz0243 2', 'zz0243-2', 'B', '08', 'rejected'),
       ('5e243000-0000-7000-8000-000000000003', 'b2430000-0000-7000-8000-0000000000a3', 'b2430000-0000-7000-8000-000000000091', 'Zz0243 3', 'Zz0243 3', 'zz0243-3', 'B', '08', 'kyc_pending');
create temp table res (tag text primary key, r jsonb);
grant all on res to anon, authenticated;

-- C. refusals
set local role anon;
select throws_ok($$select api.kyc_precheck_get('5e243000-0000-7000-8000-000000000001')$$, '42501', null, 'C. anon cannot call get');
reset role;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.kyc_precheck_get('5e243000-0000-7000-8000-000000000001')$$, 'P0001', 'not_authenticated', 'C. no token: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"b2430000-0000-7000-8000-000000000093","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.kyc_precheck_get('5e243000-0000-7000-8000-000000000001')$$, 'P0001', 'forbidden', 'C. support_agent is forbidden: get');
select throws_ok($$select api.kyc_precheck_set('5e243000-0000-7000-8000-000000000001', 'name_matches', true)$$, 'P0001', 'forbidden', 'C. support_agent is forbidden: set');
select set_config('request.jwt.claims', '{"sub":"b2430000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.kyc_precheck_get('5e243000-0000-7000-8000-000000000001')$$, 'P0001', 'forbidden', 'C. a reviewer at aal1 is forbidden');

-- D. reading and ticking
select set_config('request.jwt.claims', '{"sub":"b2430000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.kyc_precheck_get(null)$$, 'P0001', 'invalid_input', 'D. null seller: invalid_input');
select throws_ok($$select api.kyc_precheck_get('00000000-0000-7000-8000-000000000009')$$, 'P0001', 'not_found', 'D. unknown seller: not_found');
select is((select array_agg(k order by k) from jsonb_object_keys(api.kyc_precheck_get('5e243000-0000-7000-8000-000000000001')) k), array['editable', 'items'], 'D. get has the pinned key set');
select is((select array_agg(k order by k) from jsonb_object_keys(api.kyc_precheck_get('5e243000-0000-7000-8000-000000000001') -> 'items' -> 0) k),
          array['code', 'mine', 'ticked', 'ticked_at', 'ticked_by_name'], 'D. an item has the pinned key set (no user id)');
select is(jsonb_array_length(api.kyc_precheck_get('5e243000-0000-7000-8000-000000000001') -> 'items'), 6, 'D. six items');
select is((api.kyc_precheck_get('5e243000-0000-7000-8000-000000000001') ->> 'editable')::boolean, true, 'D. a kyc_pending application is editable');
select is((api.kyc_precheck_get('5e243000-0000-7000-8000-000000000001') -> 'items' -> 0 ->> 'ticked')::boolean, false, 'D. nothing is ticked at first');
select throws_ok($$select api.kyc_precheck_set('5e243000-0000-7000-8000-000000000001', 'nonsense', true)$$, 'P0001', 'invalid_input', 'D. an item outside the list is refused');
select throws_ok($$select api.kyc_precheck_set('5e243000-0000-7000-8000-000000000001', 'name_matches', null)$$, 'P0001', 'invalid_input', 'D. a null tick is refused');
insert into res select 't1', api.kyc_precheck_set('5e243000-0000-7000-8000-000000000001', 'name_matches', true);
select is((select r -> 'items' -> 0 ->> 'ticked' from res where tag = 't1'), 'true', 'D. the first item is ticked');
select is((select r -> 'items' -> 0 ->> 'ticked_by_name' from res where tag = 't1'), 'Reviewer One', 'D. it shows who ticked it');
select is((select r -> 'items' -> 0 ->> 'mine' from res where tag = 't1'), 'true', 'D. mine is true for the same reviewer');
select is((select r -> 'items' -> 1 ->> 'ticked' from res where tag = 't1'), 'false', 'D. the others stay unticked');
select set_config('request.jwt.claims', '{"sub":"b2430000-0000-7000-8000-000000000092","role":"authenticated","aal":"aal2"}', true);
select is(api.kyc_precheck_get('5e243000-0000-7000-8000-000000000001') -> 'items' -> 0 ->> 'mine', 'false', 'D. another reviewer sees it as not theirs');
select is(api.kyc_precheck_set('5e243000-0000-7000-8000-000000000001', 'name_matches', false) -> 'items' -> 0 ->> 'ticked', 'false', 'D. any reviewer can untick');
select is((select count(*)::int from audit.audit_log where action = 'parties.kyc_precheck.tick' and target_id = '5e243000-0000-7000-8000-000000000001'), 1, 'D. one audit row for the tick');
select is((select count(*)::int from audit.audit_log where action = 'parties.kyc_precheck.untick' and target_id = '5e243000-0000-7000-8000-000000000001'), 1, 'D. one audit row for the untick');
select api.kyc_precheck_set('5e243000-0000-7000-8000-000000000001', 'name_matches', false) is not null as again;
select is((select count(*)::int from audit.audit_log where action like 'parties.kyc_precheck.%' and target_id = '5e243000-0000-7000-8000-000000000001'), 2, 'D. a repeat with no change writes no audit row');

-- E. state and own application
select throws_ok($$select api.kyc_precheck_set('5e243000-0000-7000-8000-000000000002', 'name_matches', true)$$, 'P0001', 'invalid_state', 'E. a decided (rejected) application cannot be ticked');
select is((api.kyc_precheck_get('5e243000-0000-7000-8000-000000000002') ->> 'editable')::boolean, false, 'E. a decided application is read only');
select set_config('request.jwt.claims', '{"sub":"b2430000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.kyc_precheck_set('5e243000-0000-7000-8000-000000000003', 'name_matches', true)$$, 'P0001', 'maker_checker', 'E. a reviewer cannot tick an application they created');
select is((api.kyc_precheck_get('5e243000-0000-7000-8000-000000000003') ->> 'editable')::boolean, false, 'E. and the screen is told it is not editable for them');

-- F. a deleted seller takes its ticks with it and is not blocked by them
reset role;
insert into parties.kyc_precheck (kyc_subject_id, item_code, ticked_by) values ('5e243000-0000-7000-8000-000000000001', 'pan_readable', 'b2430000-0000-7000-8000-000000000091');
select set_config('request.jwt.claims', '{"sub":"b2430000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_delete_seller('5e243000-0000-7000-8000-000000000001', 'removing a test application', 'k-0243-del') ->> 'deleted', 'true', 'F. a seller with ticks can still be deleted');
reset role;
select is((select count(*)::int from parties.kyc_precheck where kyc_subject_id = '5e243000-0000-7000-8000-000000000001'), 0, 'F. its ticks are gone');

select * from finish();
rollback;
