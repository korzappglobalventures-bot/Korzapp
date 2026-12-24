-- pgTAP: seller field visits (migration 0244, DBSCHEMA C-247): api.admin_field_visits, api.admin_field_visit_add, compliance.export_field_visits,
-- compliance.strip_field_visit_personal_data, and the two shared functions that call them. Ids are hex uuids prefixed b2440000. Fixtures are rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

-- A. structure and key
select has_function('api', f, a::name[], 'A. api.' || f || ' exists') from (values ('admin_field_visits', '{uuid}'), ('admin_field_visit_add', '{uuid,date,text,text}')) x(f, a);
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. ' || p.proname || ' is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('admin_field_visits', 'admin_field_visit_add');
select is(has_function_privilege(r.rname, p.oid, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || p.proname)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('admin_field_visits', 'admin_field_visit_add');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.pronamespace in ('api'::regnamespace, 'compliance'::regnamespace) and a.grantee = 0
            and p.proname in ('admin_field_visits', 'admin_field_visit_add', 'export_field_visits', 'strip_field_visit_personal_data')), 0, 'A. none is executable by PUBLIC');
select is(has_function_privilege('authenticated', 'compliance.export_field_visits(uuid)', 'EXECUTE'), false, 'A. the export hook is not callable by clients');
select is(has_function_privilege('authenticated', 'compliance.strip_field_visit_personal_data(uuid)', 'EXECUTE'), false, 'A. the erasure hook is not callable by clients');
select is(has_table_privilege('authenticated', 'parties.seller_field_visit', 'SELECT'), false, 'A. no direct table read');
select is((select relrowsecurity from pg_class where oid = 'parties.seller_field_visit'::regclass), true, 'A. RLS is on');
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'sellers.field_visit'),
          array['field_agent', 'ops_admin', 'super_admin'], 'A. sellers.field_visit is held by field_agent, ops_admin and super_admin');
select ok(position('compliance.export_field_visits' in pg_get_functiondef('compliance.build_export(uuid)'::regprocedure)) > 0, 'A. build_export calls the export hook');
select ok(position('compliance.strip_field_visit_personal_data' in pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure)) > 0, 'A. erase_user calls the erasure hook');

-- B. fixtures: seller 1 approved (owner o1), seller 2 kyc_pending
insert into auth.users (id, email) select ('b2440000-0000-7000-8000-0000000000' || n)::uuid, 'pgt-0244-' || n || '@korza.internal' from unnest(array[91, 92, 93, 94, 95]) n;
insert into identity.user_profile (user_id, display_name) values
  ('b2440000-0000-7000-8000-000000000091', 'Agent One'), ('b2440000-0000-7000-8000-000000000092', 'Ops Two')
on conflict (user_id) do update set display_name = excluded.display_name;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('b2440000-0000-7000-8000-0000000000' || x.n)::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values (91, 'field_agent'), (92, 'ops_admin'), (93, 'support_agent'), (94, 'catalog_moderator')) x(n, code) join identity.role r on r.code = x.code;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('5e244000-0000-7000-8000-000000000001', 'b2440000-0000-7000-8000-0000000000a1', 'Zz0244 1', 'Zz0244 1', 'zz0244-1', 'B', '08', 'approved', now(), 'b2440000-0000-7000-8000-0000000000a9');
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, home_state_code, status)
values ('5e244000-0000-7000-8000-000000000002', 'b2440000-0000-7000-8000-0000000000a2', 'Zz0244 2', 'Zz0244 2', 'zz0244-2', 'B', '08', 'kyc_pending');
create temp table res (tag text primary key, r jsonb);
grant all on res to anon, authenticated;

-- C. refusals (the api functions are SECURITY DEFINER, so the caller is the claims; the anon call proves the grant)
set local role anon;
select throws_ok($$select api.admin_field_visits('5e244000-0000-7000-8000-000000000001')$$, '42501', null, 'C. anon cannot call list');
reset role;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_field_visits('5e244000-0000-7000-8000-000000000001')$$, 'P0001', 'not_authenticated', 'C. no token: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"b2440000-0000-7000-8000-000000000093","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_field_visits('5e244000-0000-7000-8000-000000000001')$$, 'P0001', 'forbidden', 'C. support_agent is forbidden: list');
select throws_ok($$select api.admin_field_visit_add('5e244000-0000-7000-8000-000000000001', current_date, 'ok', 'Visited the workshop')$$, 'P0001', 'forbidden', 'C. support_agent is forbidden: add');
select set_config('request.jwt.claims', '{"sub":"b2440000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_field_visit_add('5e244000-0000-7000-8000-000000000001', current_date, 'ok', 'Visited the workshop')$$, 'P0001', 'forbidden', 'C. a field agent at aal1 is forbidden');

-- D. add and list
select set_config('request.jwt.claims', '{"sub":"b2440000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_field_visit_add(null, current_date, 'ok', 'Visited the workshop')$$, 'P0001', 'invalid_input', 'D. null seller');
select throws_ok($$select api.admin_field_visit_add('5e244000-0000-7000-8000-000000000001', current_date + 2, 'ok', 'Visited the workshop')$$, 'P0001', 'invalid_input', 'D. a future date is refused');
select throws_ok($$select api.admin_field_visit_add('5e244000-0000-7000-8000-000000000001', current_date - 400, 'ok', 'Visited the workshop')$$, 'P0001', 'invalid_input', 'D. a date over 366 days back is refused');
select throws_ok($$select api.admin_field_visit_add('5e244000-0000-7000-8000-000000000001', current_date, 'great', 'Visited the workshop')$$, 'P0001', 'invalid_input', 'D. an outcome outside the list is refused');
select throws_ok($$select api.admin_field_visit_add('5e244000-0000-7000-8000-000000000001', current_date, 'ok', 'ab')$$, 'P0001', 'invalid_input', 'D. a note under 3 characters is refused');
select throws_ok(format($q$select api.admin_field_visit_add('5e244000-0000-7000-8000-000000000001', current_date, 'ok', %L)$q$, repeat('x', 1001)), 'P0001', 'invalid_input', 'D. a note over 1000 characters is refused');
select throws_ok($$select api.admin_field_visit_add('00000000-0000-7000-8000-000000000009', current_date, 'ok', 'Visited the workshop')$$, 'P0001', 'not_found', 'D. unknown seller');
select throws_ok($$select api.admin_field_visit_add('5e244000-0000-7000-8000-000000000002', current_date, 'ok', 'Visited the workshop')$$, 'P0001', 'invalid_state', 'D. a seller still in KYC cannot be logged');
select is(jsonb_array_length(api.admin_field_visits('5e244000-0000-7000-8000-000000000001') -> 'items'), 0, 'D. no visits at first');
select is((api.admin_field_visits('5e244000-0000-7000-8000-000000000001') ->> 'can_add')::boolean, true, 'D. a field agent can add');
insert into res select 'v1', api.admin_field_visit_add('5e244000-0000-7000-8000-000000000001', current_date - 3, 'follow_up', '  Workshop is small, owner asked for a second visit  ');
insert into res select 'v2', api.admin_field_visit_add('5e244000-0000-7000-8000-000000000001', current_date, 'ok', 'All good, photos match the listings');
select is((select array_agg(k order by k) from jsonb_object_keys(api.admin_field_visits('5e244000-0000-7000-8000-000000000001')) k), array['can_add', 'items'], 'D. list has the pinned key set');
select is((select array_agg(k order by k) from jsonb_object_keys(api.admin_field_visits('5e244000-0000-7000-8000-000000000001') -> 'items' -> 0) k),
          array['by_me', 'by_name', 'created_at', 'id', 'note', 'outcome', 'visited_on'], 'D. an item has the pinned key set (no user id)');
select is(api.admin_field_visits('5e244000-0000-7000-8000-000000000001') -> 'items' -> 0 ->> 'outcome', 'ok', 'D. newest visit date first');
select is(api.admin_field_visits('5e244000-0000-7000-8000-000000000001') -> 'items' -> 1 ->> 'note', 'Workshop is small, owner asked for a second visit', 'D. the note is trimmed');
select is(api.admin_field_visits('5e244000-0000-7000-8000-000000000001') -> 'items' -> 0 ->> 'by_name', 'Agent One', 'D. it shows who logged it');
select is((api.admin_field_visits('5e244000-0000-7000-8000-000000000001') -> 'items' -> 0 ->> 'by_me')::boolean, true, 'D. by_me is true for the same person');
select set_config('request.jwt.claims', '{"sub":"b2440000-0000-7000-8000-000000000092","role":"authenticated","aal":"aal2"}', true);
select is((api.admin_field_visits('5e244000-0000-7000-8000-000000000001') -> 'items' -> 0 ->> 'by_me')::boolean, false, 'D. by_me is false for another person');
select is((api.admin_field_visits('5e244000-0000-7000-8000-000000000001') ->> 'can_add')::boolean, true, 'D. ops_admin can add too');
select is((select count(*)::int from audit.audit_log where action = 'parties.field_visit.add' and target_id = '5e244000-0000-7000-8000-000000000001'), 2, 'D. one audit row per visit');
select is((select bool_and(not (after::text ~ 'workshop|photos|second visit')) from audit.audit_log where action = 'parties.field_visit.add' and target_id = '5e244000-0000-7000-8000-000000000001'), true, 'D. the audit row holds no note');

-- E. no direct write path for clients
select is(has_table_privilege('authenticated', 'parties.seller_field_visit', 'INSERT'), false, 'E. clients cannot insert directly');

-- F. privacy: export for the owner, erasure blanks the note, the shared functions carry the hooks
insert into compliance.data_export_request (id, user_id, status) values ('e2440000-0000-7000-8000-0000000000f1', 'b2440000-0000-7000-8000-0000000000a1', 'building');
create temp table built (j jsonb);
insert into built select compliance.build_export('e2440000-0000-7000-8000-0000000000f1');
select is(jsonb_array_length((select j -> 'field_visits' from built)), 2, 'F. the owner export holds both visits');
select is((select array_agg(k order by k) from jsonb_object_keys((select j -> 'field_visits' -> 0 from built)) k), array['logged_at', 'note', 'outcome', 'visited_on'], 'F. an exported visit has no staff id or name');
select ok(not ((select j -> 'field_visits' from built)::text ~ 'Agent One|Ops Two|b2440000'), 'F. nothing names the staff member');
select is(compliance.export_field_visits('b2440000-0000-7000-8000-0000000000e9'), '[]'::jsonb, 'F. a person who owns no seller gets an empty list');
select compliance.strip_field_visit_personal_data('b2440000-0000-7000-8000-0000000000a1');
select is((select count(*)::int from parties.seller_field_visit where seller_id = '5e244000-0000-7000-8000-000000000001' and note = '[removed]'), 2, 'F. the notes are blanked');
select is((select count(*)::int from parties.seller_field_visit where seller_id = '5e244000-0000-7000-8000-000000000001' and outcome in ('ok', 'follow_up')), 2, 'F. dates and outcomes stay');

select * from finish();
rollback;
