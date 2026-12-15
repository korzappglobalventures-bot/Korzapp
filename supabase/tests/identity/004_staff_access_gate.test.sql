-- pgTAP: the live permission check is what makes session revocation unnecessary (migration 0112 / 0115, DBSCHEMA C-119).
--   A. a suspended or removed person fails api.has_permission for EVERY permission of the role on the very next call, with the same valid aal2 token
--   B. an INVITED person holds nothing before activating, for every permission
--   C. controls: an active member holds every permission at aal2 and none at aal1
-- Callers are real roles (`set local role authenticated` + request.jwt.claims). Ids: e1150000-0000-7000-8000-0000000000XX. All rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- 01 SA active super_admin (acts)   02 OPS active ops_admin (will be suspended through the real RPC)   03 SUSP suspended   04 REM removed
-- 05 INV invited   06 ACT active (control)   07 SUPER2 active super_admin (removed through the real two-person flow)   08 SA2 the second approver
insert into auth.users (id, email)
select ('e1150000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-gate-' || n || '@korza.internal' from generate_series(1, 8) n;
insert into identity.user_profile (user_id, display_name, phone_e164, status)
select ('e1150000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Gate Test ' || n, '+9199999555' || lpad(n::text, 2, '0'), 'active' from generate_series(1, 8) n;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by, invite_expires_at, request_id)
select ('e1150000-0000-7000-8000-0000000000a' || x.n)::uuid, ('e1150000-0000-7000-8000-0000000000' || lpad(x.n::text, 2, '0'))::uuid, 'platform', r.id, x.st,
       'e1150000-0000-7000-8000-000000000001'::uuid, case when x.st = 'invited' then now() + interval '2 days' end, case when x.st = 'invited' then gen_random_uuid() end
  from (values (1, 'super_admin', 'active'), (2, 'ops_admin', 'active'), (3, 'ops_admin', 'suspended'), (4, 'ops_admin', 'removed'),
               (5, 'ops_admin', 'invited'), (6, 'ops_admin', 'active'), (7, 'super_admin', 'active'), (8, 'super_admin', 'active')) x(n, rc, st)
  join identity.role r on r.code = x.rc;
-- verified TOTP factors for the two super_admins, so the "last usable super_admin" guard never blocks the removal below
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at, friendly_name)
select gen_random_uuid(), ('e1150000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'totp', 'verified', now(), now(), 'pgt' || n from unnest(array[1, 7, 8]) n;

-- every permission code of the two roles under test, collected as the migrating role
create temp table codes as
  select distinct p.code from identity.permission p join identity.role r on r.id = p.role_id where r.code in ('ops_admin', 'super_admin');
create temp table ops_codes as
  select p.code from identity.permission p join identity.role r on r.id = p.role_id where r.code = 'ops_admin';
grant select on codes to public;
grant select on ops_codes to public;
select cmp_ok((select count(*)::int from codes), '>', 5, 'the roles under test hold several permissions (this is a real sweep, not one key)');

create function pg_temp.u(p_n int, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'e1150000-0000-7000-8000-0000000000' || lpad(p_n::text, 2, '0'),
                     'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.u(int, text) to public;
create temp table res (tag text, r jsonb);
grant all on res to public;

-- ============================================================================
-- C. Controls: an active member
-- ============================================================================
select is((select count(*)::int from ops_codes o join codes c using (code)), (select count(*)::int from ops_codes), 'C. (fixture sanity) the code list covers ops_admin');
select pg_temp.u(6);
select is((select count(*)::int from codes c where api.has_permission(c.code)),
          (select count(*)::int from ops_codes),
          'C. an active ops_admin at aal2 holds exactly the ops_admin permissions');
select pg_temp.u(6, 'aal1');
select is((select count(*)::int from codes c where api.has_permission(c.code)), 0, 'C. the same person at aal1 holds nothing (the AAL2 rule)');
reset role;

-- ============================================================================
-- B. An invited person holds nothing before activating
-- ============================================================================
select pg_temp.u(5);
select is((select count(*)::int from codes c where api.has_permission(c.code)), 0, 'B. an INVITED person fails every permission, even with a valid aal2 token');
select is(api.holds_permission('orders.view'), false, 'B. and holds_permission (the UI hint) says no too');
select is((api.my_staff_invitation() ->> 'pending')::boolean, true, 'B. the invitation is the ONLY thing they can see');
select throws_ok($$select api.admin_staff_list()$$, 'P0001', 'forbidden', 'B. an admin RPC is refused for them');
select throws_ok($$select api.staff_request_grant('9999955506', 'ops_admin', null, 'k-inv')$$, 'P0001', 'forbidden', 'B. so is a write');
reset role;

-- ============================================================================
-- A. Suspended and removed: refused on the very next call
-- ============================================================================
select pg_temp.u(3);
select is((select count(*)::int from codes c where api.has_permission(c.code)), 0, 'A. a person who is already SUSPENDED fails every permission at aal2');
reset role;
select pg_temp.u(4);
select is((select count(*)::int from codes c where api.has_permission(c.code)), 0, 'A. a person who is already REMOVED fails every permission at aal2');
reset role;

-- the real thing: the same token, before and after the real RPC
select pg_temp.u(2);
select cmp_ok((select count(*)::int from codes c where api.has_permission(c.code)), '>', 5, 'A. before: the active member passes many permissions with this token');
select throws_ok($$select api.staff_suspend('e1150000-0000-7000-8000-0000000000a2', 'x', 1, 'k-self')$$, 'P0001', 'forbidden', 'A. (an ops_admin cannot suspend anybody: no admins.manage)');
reset role;
select pg_temp.u(1);
insert into res select 'sus', api.staff_suspend('e1150000-0000-7000-8000-0000000000a2', 'gate test', 1, 'k-gate-sus');
select is((select r ->> 'executed' from res where tag = 'sus'), 'true', 'A. the super_admin suspends the member (one step for a non-super_admin)');
reset role;
select pg_temp.u(2);    -- the very same claims, aal2, no new sign-in
select is((select count(*)::int from codes c where api.has_permission(c.code)), 0, 'A. NEXT CALL, same aal2 token: the suspended member fails every permission');
select is(api.holds_permission('orders.view'), false, 'A. and holds_permission says no');
reset role;

select pg_temp.u(7);
select cmp_ok((select count(*)::int from codes c where api.has_permission(c.code)), '>', 20, 'A. before: an active super_admin passes many permissions');
reset role;
select pg_temp.u(1);
insert into res select 'rem', api.staff_remove('e1150000-0000-7000-8000-0000000000a7', null, 'second approver needed', 1, 'k-gate-rem');
select is((select r ->> 'executed' from res where tag = 'rem'), 'false', 'A. removing an ACTIVE super_admin is NOT one step (it needs a second person)');
reset role;
-- the second person (08) approves, through the real RPC
select pg_temp.u(6);
select throws_ok(format($$select api.staff_decide_request(%L, 'approve', null, 1, 'k-gate-dec0')$$, (select r -> 'request' ->> 'id' from res where tag = 'rem')),
                 'P0001', 'forbidden', 'A. an ops_admin cannot approve it (no admins.manage)');
reset role;
select pg_temp.u(8);
select lives_ok(format($$select api.staff_decide_request(%L, 'approve', 'agreed', 1, 'k-gate-dec')$$, (select r -> 'request' ->> 'id' from res where tag = 'rem')),
                'A. a second super_admin approves the removal');
reset role;
select pg_temp.u(7);    -- the very same claims, aal2, no new sign-in
select is((select count(*)::int from codes c where api.has_permission(c.code)), 0, 'A. NEXT CALL, same aal2 token: the removed super_admin fails every permission');
reset role;
select is((select status from identity.staff_membership where id = 'e1150000-0000-7000-8000-0000000000a7'), 'removed', 'A. (the membership is removed)');

select * from finish();
rollback;
