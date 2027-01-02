-- pgTAP: a staff member with NO identity.user_profile row (migration 0305, DBSCHEMA C-305).
-- Before 0305 api.admin_staff_list returned profile_status = null for such a person (the admin app then rejected the whole page) and
-- api.admin_staff_detail raised not_found. Callers are real roles: `set local role authenticated` plus request.jwt.claims (aal2).
-- Ids use the 'e3050000' prefix. Everything is rolled back; nothing is created on the database for good.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- 01 SA   super_admin, profile + MFA           02 NOPROF ops_admin + finance_maker, NO profile row
-- 03 PLAIN no grant, profile                   04 OPS    ops_admin, profile (lacks admins.manage)
insert into auth.users (id, email)
select ('e3050000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-noprof-' || n || '@korza.internal' from generate_series(1, 4) n;
insert into identity.user_profile (user_id, display_name, phone_e164, status)
select ('e3050000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Noprof Test ' || n, '+9199999766' || lpad(n::text, 2, '0'), 'active'
  from generate_series(1, 4) n where n <> 2;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by, request_id, invite_expires_at)
select gen_random_uuid(), ('e3050000-0000-7000-8000-0000000000' || lpad(x.n::text, 2, '0'))::uuid, 'platform', r.id, 'active',
       '00000000-0000-7000-8000-000000000001'::uuid, null, null
  from (values (1, 'super_admin'), (2, 'ops_admin'), (2, 'finance_maker'), (4, 'ops_admin')) x(n, rc)
  join identity.role r on r.code = x.rc;
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at, friendly_name)
values (gen_random_uuid(), 'e3050000-0000-7000-8000-000000000001', 'totp', 'verified', now(), now(), 'pgt-noprof-1');

create function pg_temp.u(p_n int, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'e3050000-0000-7000-8000-0000000000' || lpad(p_n::text, 2, '0'),
                     'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.u(int, text) to public;
create temp table res (tag text, r jsonb);
grant all on res to public;

select is((select count(*)::int from identity.user_profile where user_id = 'e3050000-0000-7000-8000-000000000002'), 0, 'fixture: person 02 has no profile row');

-- ---------- list ----------
select pg_temp.u(1);
insert into res select 'list', api.admin_staff_list(null, null, 50);
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') i where tag = 'list' and i ->> 'user_id' like 'e3050000%'), 3,
          'the list shows the 3 fixture people with a grant (01, 02, 04), including the one with no profile');
select is((select i ->> 'profile_status' from res, jsonb_array_elements(r -> 'items') i where tag = 'list' and i ->> 'user_id' = 'e3050000-0000-7000-8000-000000000002'),
          'no_profile', 'a person with no profile row reads profile_status no_profile');
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') i where tag = 'list' and i -> 'profile_status' = 'null'::jsonb), 0,
          'no row of the list has a null profile_status');
select is((select i ->> 'profile_status' from res, jsonb_array_elements(r -> 'items') i where tag = 'list' and i ->> 'user_id' = 'e3050000-0000-7000-8000-000000000001'),
          'active', 'a person with a profile still shows the profile status');
select ok((select i -> 'display_name' = 'null'::jsonb and i -> 'masked_phone' = 'null'::jsonb
             from res, jsonb_array_elements(r -> 'items') i where tag = 'list' and i ->> 'user_id' = 'e3050000-0000-7000-8000-000000000002'),
          'name and masked phone of the person with no profile are null, not invented');
select is((select jsonb_array_length(i -> 'roles') from res, jsonb_array_elements(r -> 'items') i where tag = 'list' and i ->> 'user_id' = 'e3050000-0000-7000-8000-000000000002'),
          2, 'both roles of the person with no profile are listed');
select is(jsonb_array_length((select i -> 'roles' from res, jsonb_array_elements(r -> 'items') i where tag = 'list' and i ->> 'user_id' = 'e3050000-0000-7000-8000-000000000001')), 1,
          'unchanged: roles of a person with a profile');

-- ---------- detail ----------
insert into res select 'detail', api.admin_staff_detail('e3050000-0000-7000-8000-000000000002');
select is((select r ->> 'profile_status' from res where tag = 'detail'), 'no_profile', 'detail: a person with no profile row is found, profile_status no_profile');
select ok((select r -> 'display_name' = 'null'::jsonb and r -> 'masked_phone' = 'null'::jsonb from res where tag = 'detail'), 'detail: name and phone are null');
select is((select jsonb_array_length(r -> 'roles') from res where tag = 'detail'), 2, 'detail: both roles are returned');
select is((select (r ->> 'mfa_verified')::boolean from res where tag = 'detail'), false, 'detail: mfa_verified false');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'identity.staff.view' and target_id = 'e3050000-0000-7000-8000-000000000002'
                                                        and actor_id = 'e3050000-0000-7000-8000-000000000001'), 1, 'detail: opening the person still writes one audit row');
select pg_temp.u(1);
select is((api.admin_staff_detail('e3050000-0000-7000-8000-000000000001') ->> 'profile_status'), 'active', 'detail: a person with a profile is unchanged');
select is((api.admin_staff_detail('e3050000-0000-7000-8000-000000000001') ->> 'display_name'), 'Noprof Test 1', 'detail: the name is unchanged');
select throws_ok($$select api.admin_staff_detail('e3050000-0000-7000-8000-000000000003')$$, 'P0001', 'not_found', 'a person with no grant and no request is still not_found');
select throws_ok($$select api.admin_staff_detail(gen_random_uuid())$$, 'P0001', 'not_found', 'an unknown id is still not_found');

-- ---------- gate unchanged ----------
reset role;
select pg_temp.u(4);
select throws_ok($$select api.admin_staff_list()$$, 'P0001', 'forbidden', 'an ops_admin still lacks admins.manage (list)');
select throws_ok($$select api.admin_staff_detail('e3050000-0000-7000-8000-000000000002')$$, 'P0001', 'forbidden', 'an ops_admin still lacks admins.manage (detail)');
reset role;
select is(has_function_privilege('anon', 'api.admin_staff_list(text,text,int,jsonb)', 'EXECUTE'), false, 'anon may not call the list');
select is(has_function_privilege('authenticated', 'api.admin_staff_detail(uuid)', 'EXECUTE'), true, 'authenticated may call the detail');

select * from finish();
rollback;
