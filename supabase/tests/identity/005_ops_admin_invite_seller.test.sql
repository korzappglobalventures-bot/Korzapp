-- pgTAP: migration 0304 (DBSCHEMA C-304). An ops_admin may create a seller's account + draft application; the invited seller is the owner,
-- the ops_admin is created_by; the same person cannot approve it; other platform roles and aal1 still cannot create one.
-- Ids: e1300000-0000-7000-8000-0000000000XX. All rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- 01 OPS active ops_admin   02 MOD active catalog_moderator   03 SELLER the seller's own account (as the Edge Function makes it)   04 OPS2 second ops_admin
insert into auth.users (id, email)
select ('e1300000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-invite-' || n || '@korza.internal' from generate_series(1, 4) n;
insert into identity.user_profile (user_id, display_name, phone_e164, status)
select ('e1300000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Invite Test ' || n, '+9199999666' || lpad(n::text, 2, '0'), 'active' from generate_series(1, 4) n;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by, invite_expires_at, request_id)
select ('e1300000-0000-7000-8000-0000000000a' || x.n)::uuid, ('e1300000-0000-7000-8000-0000000000' || lpad(x.n::text, 2, '0'))::uuid, 'platform', r.id, 'active',
       'e1300000-0000-7000-8000-000000000001'::uuid, null, null
  from (values (1, 'ops_admin'), (2, 'catalog_moderator'), (4, 'ops_admin')) x(n, rc)
  join identity.role r on r.code = x.rc;

create function pg_temp.u(p_n int, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'e1300000-0000-7000-8000-0000000000' || lpad(p_n::text, 2, '0'),
                     'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.u(int, text) to public;

-- A. the grant
select is((select count(*)::int from identity.permission p join identity.role r on r.id = p.role_id where r.code = 'ops_admin' and p.code = 'sellers.onboard_assisted'), 1,
          'A. ops_admin holds sellers.onboard_assisted');
select is((select count(*)::int from identity.permission p join identity.role r on r.id = p.role_id where r.code in ('field_agent', 'super_admin') and p.code = 'sellers.onboard_assisted'), 2,
          'A. field_agent and super_admin still hold it');
select is((select count(*)::int from identity.permission p join identity.role r on r.id = p.role_id where r.code = 'catalog_moderator' and p.code = 'sellers.onboard_assisted'), 0,
          'A. catalog_moderator does not');

-- B. the live check
select pg_temp.u(1);
select is(api.has_permission('sellers.onboard_assisted'), true, 'B. an ops_admin at aal2 passes the check the Edge Function makes');
select pg_temp.u(1, 'aal1');
select is(api.has_permission('sellers.onboard_assisted'), false, 'B. the same ops_admin at aal1 does not (platform roles need 2FA)');
select pg_temp.u(2);
select is(api.has_permission('sellers.onboard_assisted'), false, 'B. a catalog_moderator at aal2 does not');

-- C. create the application for the seller's own account
select pg_temp.u(2);
select throws_ok($$select api.create_seller_application('Invite Store Mod', 'B', '08', 'k-inv-mod', 'e1300000-0000-7000-8000-000000000003')$$, 'P0001', 'forbidden',
                 'C. a catalog_moderator cannot create a seller for someone else');
select pg_temp.u(1, 'aal1');
select throws_ok($$select api.create_seller_application('Invite Store Aal1', 'B', '08', 'k-inv-aal1', 'e1300000-0000-7000-8000-000000000003')$$, 'P0001', 'forbidden',
                 'C. an ops_admin at aal1 cannot either');
select pg_temp.u(1);
select set_config('t.s1', api.create_seller_application('Invite Store One', 'B', '08', 'k-inv-1', 'e1300000-0000-7000-8000-000000000003') ->> 'seller_id', true);
reset role;
select is((select owner_user_id from parties.seller where id = current_setting('t.s1')::uuid), 'e1300000-0000-7000-8000-000000000003'::uuid, 'C. the invited seller owns the store');
select is((select created_by from parties.seller where id = current_setting('t.s1')::uuid), 'e1300000-0000-7000-8000-000000000001'::uuid, 'C. the ops_admin is recorded as its creator');
select is((select status from parties.seller where id = current_setting('t.s1')::uuid), 'applied', 'C. the application starts as applied, not approved');
select is((select count(*)::int from identity.user_role ur join identity.role r on r.id = ur.role_id
            where ur.user_id = 'e1300000-0000-7000-8000-000000000003' and r.code = 'seller_owner' and ur.seller_id = current_setting('t.s1')::uuid), 1, 'C. the seller has the owner role on that store');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller_application.create' and target_id = current_setting('t.s1') and actor_id = 'e1300000-0000-7000-8000-000000000001'), 1,
          'C. one audit row names the ops_admin');
select pg_temp.u(1);
select throws_ok($$select api.create_seller_application('Invite Store Again', 'B', '08', 'k-inv-2', 'e1300000-0000-7000-8000-000000000003')$$, 'P0001', 'already_has_store',
                 'C. a second store for the same owner is refused');

-- D. the inviter cannot approve their own invitation (maker-checker, unchanged)
select throws_ok($$select api.review_seller(current_setting('t.s1')::uuid, 'approve', null, 1, 'k-inv-approve')$$, 'P0001', 'maker_checker',
                 'D. the ops_admin who invited the seller cannot approve it');

select * from finish();
rollback;
