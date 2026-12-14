-- pgTAP: api.support_staff (migration 0086, DBSCHEMA C-88). Callers are real roles (`set local role authenticated` plus
-- request.jwt.claims; staff carry aal2). Ids use the 'e8400000' prefix. The whole file is rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- 01 support_agent via user_role (named), 02 support_agent via active platform staff_membership (named), 03 support_agent whose role is
-- revoked, 04 support_agent staff_membership suspended, 05 support_agent staff_membership removed, 06 catalog_moderator (no tickets.manage),
-- 07 plain user, 08 support_agent via user_role with NO display name, 09 support_agent but profile suspended
insert into auth.users (id, email)
select ('e8400000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-sst-' || n || '@korza.internal' from generate_series(1, 9) n;
insert into identity.user_profile (user_id, display_name, status)
select ('e8400000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, case when n = 8 then null else 'Sst Agent ' || n end,
       case when n = 9 then 'suspended' else 'active' end
  from generate_series(1, 9) n;
insert into identity.user_role (user_id, role_id, granted_by, revoked_at)
select ('e8400000-0000-7000-8000-0000000000' || lpad(v.n::text, 2, '0'))::uuid, r.id, '00000000-0000-7000-8000-000000000001'::uuid,
       case when v.n = 3 then now() end
  from (values (1), (3), (7), (8), (9)) v(n), identity.role r
 where r.code = case when v.n = 7 then 'seller_owner' else 'support_agent' end and v.n <> 7;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('e8400000-0000-7000-8000-0000000000' || lpad(v.n::text, 2, '0'))::uuid, 'platform', r.id, v.st,
       '00000000-0000-7000-8000-000000000001'::uuid
  from (values (2, 'support_agent', 'active'), (4, 'support_agent', 'suspended'), (5, 'support_agent', 'removed'),
               (6, 'catalog_moderator', 'active')) v(n, rc, st)
  join identity.role r on r.code = v.rc;

create function pg_temp.as_user(p_n int, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'e8400000-0000-7000-8000-0000000000' || lpad(p_n::text, 2, '0'),
                     'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_user(int, text) to public;
create temp table res (tag text, r jsonb);
grant all on res to public;

-- A. Structure and privileges
select ok(p.prosecdef and p.proconfig @> array['search_path=""'], 'A. api.support_staff is SECURITY DEFINER, empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'support_staff';
select is(has_function_privilege(r, 'api.support_staff()', 'EXECUTE'), r = 'authenticated', 'A. ' || r || ' EXECUTE')
  from unnest(array['anon', 'service_role', 'authenticated']) r;
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where a.grantee = 0 and p.pronamespace = 'api'::regnamespace and p.proname = 'support_staff'), 0, 'A. not executable by PUBLIC');

-- B. Who may call it
select pg_temp.as_user(7);
select throws_ok($$select api.support_staff()$$, 'P0001', 'forbidden', 'B. a user without tickets.manage is refused');
select pg_temp.as_user(6);
select throws_ok($$select api.support_staff()$$, 'P0001', 'forbidden', 'B. staff without tickets.manage (catalog moderator) is refused');
select pg_temp.as_user(1, 'aal1');
select throws_ok($$select api.support_staff()$$, 'P0001', 'forbidden', 'B. a support agent on AAL1 is refused (AAL2 required)');
reset role;
select set_config('request.jwt.claims', '', true);
set local role authenticated;
select throws_ok($$select api.support_staff()$$, 'P0001', 'forbidden', 'B. no JWT subject is refused');

-- C. What it lists
select pg_temp.as_user(2);
insert into res select 'staff', api.support_staff();
reset role;
select is((select jsonb_agg(e ->> 'id' order by e ->> 'id') from res, jsonb_array_elements(r) e
            where tag = 'staff' and e ->> 'id' like 'e8400000-%'),
          '["e8400000-0000-7000-8000-000000000001","e8400000-0000-7000-8000-000000000002","e8400000-0000-7000-8000-000000000008"]'::jsonb,
          'C. lists active role holders and active platform members; not revoked, suspended, removed, wrong permission or suspended profile');
select is((select e ->> 'name' from res, jsonb_array_elements(r) e where tag = 'staff' and e ->> 'id' = 'e8400000-0000-7000-8000-000000000001'),
          'Sst Agent 1', 'C. the name is the display name');
select is((select e -> 'name' from res, jsonb_array_elements(r) e where tag = 'staff' and e ->> 'id' = 'e8400000-0000-7000-8000-000000000008'),
          'null'::jsonb, 'C. a profile without a display name has a null name (the screen shows a fallback)');
select is((select count(*)::int from res, jsonb_array_elements(r) e, jsonb_object_keys(e) k where tag = 'staff' and k not in ('id', 'name')), 0,
          'C. nothing but id and name is returned: no email, no phone');
select is((select count(*)::int from (select e ->> 'id' from res, jsonb_array_elements(r) e where tag = 'staff' group by 1 having count(*) > 1) d), 0,
          'C. a user holding the permission twice is listed once');

-- D. Everyone listed can be assigned (the list matches the assign_ticket check)
select ok(bool_and(support.user_can_manage_tickets((e ->> 'id')::uuid)), 'D. every listed id passes the assign_ticket assignee check')
  from res, jsonb_array_elements(r) e where tag = 'staff';

select * from finish();
rollback;
