-- pgTAP: staff access management (migration 0112, DBSCHEMA C-116): identity.staff_access_request, api.admin_staff_list / _detail / admin_roles_list /
-- admin_staff_requests, api.staff_request_grant / staff_decide_request / staff_cancel_request / staff_suspend / staff_restore / staff_remove,
-- api.my_staff_invitation, api.activate_staff_membership.
-- Callers are real roles: `set local role authenticated` plus request.jwt.claims (staff carry aal2). Ids use the 'e1120000' prefix. Phones are fake (+919999977701 ...).
-- Everything is rolled back; nothing is created on the database for good.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures ----------
-- 01 SA1 super_admin (membership, MFA)   02 SA2 super_admin (membership, MFA)   03 OPS ops_admin (membership)   04 T1 plain user   05 T2 plain user
-- 06 LEG super_admin through user_role (MFA)   07 INACT profile suspended   08 SA4 super_admin (membership, NO MFA)   09 SA5 super_admin (membership, NO MFA)
-- 10 T3 plain user, no email
-- A clean slate for the "last super_admin" rules: other super_admin grants on the database are set aside inside this rolled-back transaction.
delete from identity.staff_membership m using identity.role r where r.id = m.role_id and r.code = 'super_admin';
update identity.user_role ur set revoked_at = now() from identity.role r where r.id = ur.role_id and r.code = 'super_admin' and ur.revoked_at is null;

insert into auth.users (id, email)
select ('e1120000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, case when n = 10 then null else 'pgt-staff-' || n || '@korza.internal' end
  from generate_series(1, 10) n;
insert into identity.user_profile (user_id, display_name, phone_e164, status)
select ('e1120000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Staff Test ' || n, '+9199999777' || lpad(n::text, 2, '0'),
       case when n = 7 then 'suspended' else 'active' end
  from generate_series(1, 10) n;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by, request_id, invite_expires_at)
select ('e1120000-0000-7000-8000-0000000000a' || x.k)::uuid, ('e1120000-0000-7000-8000-0000000000' || lpad(x.n::text, 2, '0'))::uuid, 'platform', r.id, 'active',
       '00000000-0000-7000-8000-000000000001'::uuid, null, null
  from (values (1, 1, 'super_admin'), (2, 2, 'super_admin'), (3, 3, 'ops_admin'), (8, 8, 'super_admin'), (9, 9, 'super_admin')) x(k, n, rc)
  join identity.role r on r.code = x.rc;
insert into identity.user_role (user_id, role_id, granted_by)
select 'e1120000-0000-7000-8000-000000000006'::uuid, id, '00000000-0000-7000-8000-000000000001'::uuid from identity.role where code = 'super_admin';
-- verified TOTP factors for 01, 02, 06 only
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at, friendly_name)
select gen_random_uuid(), ('e1120000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'totp', 'verified', now(), now(), 'pgt' || n
  from unnest(array[1, 2, 6]) n;

create function pg_temp.u(p_n int, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'e1120000-0000-7000-8000-0000000000' || lpad(p_n::text, 2, '0'),
                     'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.u(int, text) to public;
create temp table res (tag text, r jsonb);
grant all on res to public;
create temp table fx (k text, v text);
grant all on fx to public;

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_table('identity', 'staff_access_request', 'the request table exists');
select is(relrowsecurity, true, 'RLS is on for the request table') from pg_class where oid = 'identity.staff_access_request'::regclass;
select is(has_table_privilege('authenticated', 'identity.staff_access_request', 'SELECT'), false, 'authenticated has no direct read on the request table');
select is(has_table_privilege('anon', 'identity.staff_access_request', 'SELECT'), false, 'anon has no direct read on the request table');
select is(has_function_privilege('anon', f, 'EXECUTE'), false, 'anon may not call ' || f)
  from unnest(array['api.admin_staff_list(text,text,int,jsonb)', 'api.admin_staff_detail(uuid)', 'api.admin_roles_list()', 'api.admin_staff_requests(text,int,jsonb)',
                    'api.staff_request_grant(text,text,text,text)', 'api.staff_decide_request(uuid,text,text,int,text)', 'api.staff_cancel_request(uuid,int,text)',
                    'api.staff_suspend(uuid,text,int,text)', 'api.staff_restore(uuid,text,int,text)', 'api.staff_remove(uuid,bigint,text,int,text)',
                    'api.my_staff_invitation()', 'api.activate_staff_membership()']) f;
select is(has_function_privilege('authenticated', f, 'EXECUTE'), true, 'authenticated may call ' || f)
  from unnest(array['api.admin_staff_list(text,text,int,jsonb)', 'api.staff_request_grant(text,text,text,text)', 'api.my_staff_invitation()', 'api.activate_staff_membership()']) f;
select is(has_function_privilege('authenticated', f, 'EXECUTE'), false, 'authenticated may not call the helper ' || f)
  from unnest(array['identity.staff_apply_change(text,uuid,bigint,uuid,text,uuid)', 'identity.staff_usable_super_admins(uuid)', 'identity.staff_role_rows()',
                    'identity.staff_create_request(text,uuid,uuid,uuid,bigint,uuid,text)', 'identity.staff_config_int(text,int,int,int)']) f;
select ok((select proconfig from pg_proc where oid = 'api.staff_request_grant(text,text,text,text)'::regprocedure) @> array['search_path=""'], 'the writes pin an empty search_path');
select ok(pg_get_functiondef('api.has_permission(text)'::regprocedure) like '%aal2%', 'has_permission still demands aal2 (not replaced)');
select ok(pg_get_functiondef('api.holds_permission(text)'::regprocedure) not like '%aal%', 'holds_permission is untouched (no aal condition)');
select ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'api' and p.proname in ('admin_staff_list', 'admin_staff_detail', 'admin_roles_list', 'admin_staff_requests', 'staff_request_grant',
                         'staff_decide_request', 'staff_cancel_request', 'staff_suspend', 'staff_restore', 'staff_remove', 'activate_staff_membership')
                         and pg_get_functiondef(p.oid) like '%holds_permission%'), 'no staff function gates on holds_permission');
select ok(exists (select 1 from pg_indexes where schemaname = 'identity' and indexname = 'staff_membership_platform_live'), 'the live-grant index covers suspended rows');

-- ============================================================================
-- B. Who may call (each refusal path)
-- ============================================================================
reset role;
select set_config('request.jwt.claims', '{}', true);
set local role authenticated;
select throws_ok($$select api.admin_staff_list()$$, 'P0001', 'not_authenticated', 'no user: list refused');
select throws_ok($$select api.staff_request_grant('9999977704', 'ops_admin', null, 'k-anon')$$, 'P0001', 'not_authenticated', 'no user: request refused');
select throws_ok($$select api.my_staff_invitation()$$, 'P0001', 'not_authenticated', 'no user: invitation check refused');
select throws_ok($$select api.activate_staff_membership()$$, 'P0001', 'not_authenticated', 'no user: activation refused');
reset role;
select pg_temp.u(1, 'aal1');
select throws_ok($$select api.admin_staff_list()$$, 'P0001', 'forbidden', 'a super_admin at aal1 is refused (list)');
select throws_ok($$select api.admin_roles_list()$$, 'P0001', 'forbidden', 'a super_admin at aal1 is refused (matrix)');
select throws_ok($$select api.staff_request_grant('9999977704', 'ops_admin', null, 'k-aal1')$$, 'P0001', 'forbidden', 'a super_admin at aal1 is refused (request)');
select throws_ok($$select api.staff_suspend('e1120000-0000-7000-8000-0000000000a3', 'r', 1, 'k-aal1s')$$, 'P0001', 'forbidden', 'a super_admin at aal1 is refused (suspend)');
select throws_ok($$select api.staff_decide_request(gen_random_uuid(), 'approve', null, 1, 'k-aal1d')$$, 'P0001', 'forbidden', 'a super_admin at aal1 is refused (decide)');
reset role;
select pg_temp.u(3, 'aal2');
select throws_ok($$select api.admin_staff_list()$$, 'P0001', 'forbidden', 'an ops_admin at aal2 lacks admins.manage (list)');
select throws_ok($$select api.admin_staff_detail('e1120000-0000-7000-8000-000000000001')$$, 'P0001', 'forbidden', 'an ops_admin at aal2 lacks admins.manage (detail)');
select throws_ok($$select api.staff_request_grant('9999977704', 'ops_admin', null, 'k-ops')$$, 'P0001', 'forbidden', 'an ops_admin cannot request a grant');
select throws_ok($$select api.staff_remove('e1120000-0000-7000-8000-0000000000a8', null, 'r', 1, 'k-ops2')$$, 'P0001', 'forbidden', 'an ops_admin cannot remove anybody');
reset role;
select pg_temp.u(4, 'aal2');
select throws_ok($$select api.admin_staff_requests()$$, 'P0001', 'forbidden', 'a plain user cannot list requests');

-- ============================================================================
-- C. Reads
-- ============================================================================
reset role;
select pg_temp.u(1);
insert into res select 'list', api.admin_staff_list(null, null, 50);
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') i where tag = 'list' and i ->> 'user_id' like 'e1120000%'), 6, 'the list shows the 6 people with a platform grant (01, 02, 03, 06, 08, 09)');
select ok((select r::text from res where tag = 'list') !~ '9999977[0-9]{3}', 'the list never carries a full phone number');
select ok((select r::text from res where tag = 'list') !~* 'email|factor|secret|token', 'the list carries no email, factor or secret');
select is((select i ->> 'masked_phone' from res, jsonb_array_elements(r -> 'items') i where tag = 'list' and i ->> 'user_id' = 'e1120000-0000-7000-8000-000000000001'),
          '+91 ******7701', 'the phone is masked to the last four digits');
select is((select (i ->> 'mfa_verified')::boolean from res, jsonb_array_elements(r -> 'items') i where tag = 'list' and i ->> 'user_id' = 'e1120000-0000-7000-8000-000000000001'),
          true, 'mfa_verified is a boolean read from the factor state (01 yes)');
select is((select (i ->> 'mfa_verified')::boolean from res, jsonb_array_elements(r -> 'items') i where tag = 'list' and i ->> 'user_id' = 'e1120000-0000-7000-8000-000000000008'),
          false, 'mfa_verified (08 no)');
select is((select i -> 'roles' -> 0 ->> 'source' from res, jsonb_array_elements(r -> 'items') i where tag = 'list' and i ->> 'user_id' = 'e1120000-0000-7000-8000-000000000006'),
          'legacy', 'a grant made by hand in user_role is labelled legacy');
select is((select count(*)::int from jsonb_array_elements(api.admin_staff_list('active', 'ops_admin', 50) -> 'items') i where i ->> 'user_id' like 'e1120000%'), 1, 'the role filter works');
select is((select count(*)::int from jsonb_array_elements(api.admin_staff_list('suspended', null, 50) -> 'items') i where i ->> 'user_id' like 'e1120000%'), 0, 'the status filter works');
select is(jsonb_array_length(api.admin_staff_list(null, null, 2) -> 'items'), 2, 'the page size is honoured');
select isnt(api.admin_staff_list(null, null, 2) -> 'next', null, 'a full page carries a next cursor');
select throws_ok($$select api.admin_staff_list('bogus')$$, 'P0001', 'invalid_input', 'an unknown status filter is invalid');
select throws_ok($$select api.admin_staff_list(null, null, 0)$$, 'P0001', 'invalid_input', 'limit 0 is invalid');
insert into res select 'roles', api.admin_roles_list();
select ok((select r -> 'roles' @> '[{"code":"super_admin"}]' from res where tag = 'roles'), 'the matrix lists super_admin');
select is((select (r ->> 'draft')::boolean from res where tag = 'roles'), true, 'the matrix says it is a draft');
select is((select (r ->> 'invite_expiry_days')::int from res where tag = 'roles'), 3, 'the matrix call also tells the screen how long an invitation lasts');
select is((select (r ->> 'request_expiry_days')::int from res where tag = 'roles'), 7, 'and how long a request lasts');
select ok((select r -> 'permission_keys' @> '["admins.manage"]' from res where tag = 'roles'), 'admins.manage is among the keys');
select is((select count(*)::int from res, jsonb_array_elements(r -> 'roles') x where tag = 'roles' and x ->> 'code' in ('customer', 'seller_owner')), 0, 'only platform roles are listed');
select throws_ok($$select api.admin_staff_detail('e1120000-0000-7000-8000-000000000005')$$, 'P0001', 'not_found', 'a person with no platform grant and no request is not_found');
select throws_ok($$select api.admin_staff_detail(gen_random_uuid())$$, 'P0001', 'not_found', 'an unknown id is not_found');
insert into res select 'detail', api.admin_staff_detail('e1120000-0000-7000-8000-000000000003');
select ok((select r::text from res where tag = 'detail') !~ '9999977[0-9]{3}', 'the detail never carries a full phone number');
select ok((select r::text from res where tag = 'detail') !~* 'secret|token|factor_id|"email"', 'the detail carries no secret, token, factor id or email');
select is((select r ->> 'can_enrol' from res where tag = 'detail'), 'true', 'can_enrol is true when an email exists (a boolean, never the email)');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'identity.staff.view' and target_id = 'e1120000-0000-7000-8000-000000000003'), 1, 'opening a detail wrote an audit row');

-- ============================================================================
-- D. Requesting a grant
-- ============================================================================
select pg_temp.u(1);
insert into res select 'rq1', api.staff_request_grant('99999 77704', 'ops_admin', 'new ops colleague', 'k-rq1');
select is((select r ->> 'found' from res where tag = 'rq1'), 'true', 'a phone typed with a space is found by exact match after normalising');
select is((select r -> 'request' ->> 'status' from res where tag = 'rq1'), 'requested', 'the request is waiting');
select is((select r -> 'request' ->> 'kind' from res where tag = 'rq1'), 'grant', 'its kind is grant');
select is((select r ->> 'invite_expiry_days' from res where tag = 'rq1'), '3', 'the screen is told the invite lasts 3 days (default)');
select ok((select r::text from res where tag = 'rq1') !~ '9999977[0-9]{3}', 'the answer carries no full phone number');
select is((select (r -> 'request' ->> 'expires_at')::timestamptz between now() + interval '6 days 23 hours' and now() + interval '7 days 1 hour' from res where tag = 'rq1'), true, 'a request lasts 7 days by default');
insert into res select 'rq1b', api.staff_request_grant('99999 77704', 'ops_admin', 'new ops colleague', 'k-rq1');
select is((select r ->> 'replayed' from res where tag = 'rq1b'), 'true', 'the same idempotency key replays the first answer');
select is((select r -> 'request' ->> 'id' from res where tag = 'rq1b'), (select r -> 'request' ->> 'id' from res where tag = 'rq1'), 'and it is the same request');
select throws_ok($$select api.staff_request_grant('9999977704', 'ops_admin', 'another reason', 'k-rq1')$$, 'P0001', 'idempotency_conflict', 'the same key with different input is a conflict');
select throws_ok($$select api.staff_request_grant('9999977704', 'ops_admin', null, 'k-rq1c')$$, 'P0001', 'request_open', 'a second open request for the same person and role is refused');
select throws_ok($$select api.staff_request_grant('9999977705', 'seller_owner', null, 'k-bad1')$$, 'P0001', 'invalid_input', 'a seller role cannot be granted here');
select throws_ok($$select api.staff_request_grant('9999977705', 'customer', null, 'k-bad2')$$, 'P0001', 'invalid_input', 'the customer role cannot be granted here');
select throws_ok($$select api.staff_request_grant('9999977705', 'no_such_role', null, 'k-bad3')$$, 'P0001', 'invalid_input', 'an unknown role is invalid');
select throws_ok($$select api.staff_request_grant('12345', 'ops_admin', null, 'k-bad4')$$, 'P0001', 'invalid_input', 'a short or non-Indian number is invalid');
select throws_ok($$select api.staff_request_grant('9999977701', 'ops_admin', null, 'k-self')$$, 'P0001', 'forbidden_self', 'nobody requests access for themselves');
select throws_ok($$select api.staff_request_grant('9999977703', 'ops_admin', null, 'k-has')$$, 'P0001', 'already_holds', 'asking for a role the person already holds is refused');
select throws_ok($$select api.staff_request_grant('9999977706', 'super_admin', null, 'k-has2')$$, 'P0001', 'already_holds', 'a role held through a legacy user_role row counts as held');

-- an unknown number and an inactive account get the SAME answer, and the attempt is still recorded (a miss is an answer, not an exception)
insert into res select 'miss1', api.staff_request_grant('9999900099', 'ops_admin', null, 'k-miss1');
insert into res select 'miss2', api.staff_request_grant('9999977707', 'ops_admin', null, 'k-miss2');
select is((select r from res where tag = 'miss1'), '{"found": false}'::jsonb, 'an unknown number: found false');
select is((select r from res where tag = 'miss2'), (select r from res where tag = 'miss1'), 'an inactive account gives the identical answer');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'identity.staff.lookup' and actor_id = 'e1120000-0000-7000-8000-000000000001'
                 and (after ->> 'found') = 'false'), 2, 'both misses were audited (they were not rolled back)');
select is((select after ->> 'phone_last4' from audit.audit_log where action = 'identity.staff.lookup' and (after ->> 'found') = 'false' order by id limit 1), '0099',
          'a lookup audit row holds the last four digits only');
select is((select count(*)::int from audit.audit_log where action like 'identity.staff.%' and (coalesce(after::text, '') ~ '9999977[0-9]{3}' or coalesce(before::text, '') ~ '9999977[0-9]{3}')), 0,
          'no audit row holds a full phone number');
-- rate limit: 60 lookups an hour (default), tried on 09 (SA5)
insert into audit.audit_log (actor_id, actor_role, action, target_type, after)
select 'e1120000-0000-7000-8000-000000000009', 'staff_admin', 'identity.staff.lookup', 'identity.staff', '{}'::jsonb from generate_series(1, 60);
select pg_temp.u(9);
select throws_ok($$select api.staff_request_grant('9999977705', 'ops_admin', null, 'k-rate')$$, 'P0001', 'rate_limited', 'the lookup rate limit stops enumeration');
reset role;

-- ============================================================================
-- E. Deciding (two people), cancelling, expiry
-- ============================================================================
reset role;
select pg_temp.u(1);
select throws_ok(format($$select api.staff_decide_request(%L, 'approve', null, 1, 'k-self-ap')$$, (select r -> 'request' ->> 'id' from res where tag = 'rq1')),
                 'P0001', 'maker_checker', 'the requester cannot approve their own request');
reset role;
select pg_temp.u(2);
select throws_ok(format($$select api.staff_decide_request(%L, 'approve', null, 7, 'k-stale')$$, (select r -> 'request' ->> 'id' from res where tag = 'rq1')),
                 'P0001', 'stale_version', 'a wrong version is stale_version');
select throws_ok(format($$select api.staff_decide_request(%L, 'reject', null, 1, 'k-norej')$$, (select r -> 'request' ->> 'id' from res where tag = 'rq1')),
                 'P0001', 'reason_required', 'a rejection needs a reason');
select throws_ok($$select api.staff_decide_request(gen_random_uuid(), 'approve', null, 1, 'k-nf')$$, 'P0001', 'not_found', 'an unknown request is not_found');
select throws_ok(format($$select api.staff_decide_request(%L, 'maybe', null, 1, 'k-bad')$$, (select r -> 'request' ->> 'id' from res where tag = 'rq1')),
                 'P0001', 'invalid_input', 'an unknown decision is invalid');
select throws_ok(format($$select api.staff_cancel_request(%L, 1, 'k-cx-other')$$, (select r -> 'request' ->> 'id' from res where tag = 'rq1')),
                 'P0001', 'not_found', 'only the requester can cancel (anybody else sees not_found)');
insert into res select 'ap1', api.staff_decide_request((select (r -> 'request' ->> 'id')::uuid from res where tag = 'rq1'), 'approve', 'seen in person', 1, 'k-ap1');
select is((select r ->> 'status' from res where tag = 'ap1'), 'approved', 'a different person approves');
insert into res select 'ap1b', api.staff_decide_request((select (r -> 'request' ->> 'id')::uuid from res where tag = 'rq1'), 'approve', 'seen in person', 1, 'k-ap1');
select is((select r ->> 'replayed' from res where tag = 'ap1b'), 'true', 'a replay of the approval returns the first answer');
select throws_ok(format($$select api.staff_decide_request(%L, 'approve', null, 2, 'k-ap1-again')$$, (select r -> 'request' ->> 'id' from res where tag = 'rq1')),
                 'P0001', 'not_reviewable', 'a second approval of a decided request is not_reviewable (the row lock makes two at once safe)');
reset role;
select is((select status from identity.staff_membership where user_id = 'e1120000-0000-7000-8000-000000000004'), 'invited', 'approval created an INVITED membership, not an active one');
select is((select invited_by from identity.staff_membership where user_id = 'e1120000-0000-7000-8000-000000000004'), 'e1120000-0000-7000-8000-000000000001'::uuid, 'invited_by is the requester');
select ok((select invite_expires_at between now() + interval '2 days 23 hours' and now() + interval '3 days 1 hour' from identity.staff_membership where user_id = 'e1120000-0000-7000-8000-000000000004'),
          'the invitation lasts 3 days (default)');
select pg_temp.u(4);
select is(api.has_permission('orders.view'), false, 'an invited person holds no permission yet');
reset role;
select is((select count(*)::int from audit.audit_log where action in ('identity.staff.request', 'identity.staff.grant', 'identity.staff.decide') and target_id = 'e1120000-0000-7000-8000-000000000004'), 3,
          'request, grant and decision each wrote an audit row');

-- reject, cancel, expiry
select pg_temp.u(1);
insert into res select 'rq2', api.staff_request_grant('9999977705', 'catalog_moderator', null, 'k-rq2');
reset role;
select pg_temp.u(2);
insert into res select 'rj', api.staff_decide_request((select (r -> 'request' ->> 'id')::uuid from res where tag = 'rq2'), 'reject', 'not needed', 1, 'k-rj');
select is((select r ->> 'status' from res where tag = 'rj'), 'rejected', 'a request can be rejected with a reason');
reset role;
select pg_temp.u(1);
insert into res select 'rq3', api.staff_request_grant('9999977705', 'catalog_moderator', 'again', 'k-rq3');
insert into res select 'cx', api.staff_cancel_request((select (r -> 'request' ->> 'id')::uuid from res where tag = 'rq3'), 1, 'k-cx');
select is((select r ->> 'status' from res where tag = 'cx'), 'cancelled', 'the requester can cancel');
insert into res select 'rq4', api.staff_request_grant('9999977705', 'catalog_moderator', 'third', 'k-rq4');
reset role;
update identity.staff_access_request set expires_at = now() - interval '1 minute' where id = (select (r -> 'request' ->> 'id')::uuid from res where tag = 'rq4');
select pg_temp.u(2);
select throws_ok(format($$select api.staff_decide_request(%L, 'approve', null, 1, 'k-exp')$$, (select r -> 'request' ->> 'id' from res where tag = 'rq4')),
                 'P0001', 'expired', 'an expired request cannot be approved');
select is((select i ->> 'status' from jsonb_array_elements(api.admin_staff_requests('closed') -> 'items') i where i ->> 'id' = (select r -> 'request' ->> 'id' from res where tag = 'rq4')),
          'expired', 'it reads as expired in the closed list');
select is(jsonb_array_length(api.admin_staff_requests('open') -> 'items'), 0, 'nothing open is left');
reset role;
select pg_temp.u(1);
insert into res select 'rq5', api.staff_request_grant('9999977705', 'catalog_moderator', 'after expiry', 'k-rq5');
select is((select r -> 'request' ->> 'status' from res where tag = 'rq5'), 'requested', 'an expired request no longer blocks a new one for the same person and role');
insert into res select 'rq6', api.staff_request_grant('9999977705', 'finance_maker', null, 'k-rq6');
select is((select r -> 'request' ->> 'status' from res where tag = 'rq6'), 'requested', 'a different role is a different request');

-- the person a request is about can never approve it, even holding the key
reset role;
select pg_temp.u(1);
insert into res select 'rq7', api.staff_request_grant('9999977702', 'finance_maker', null, 'k-rq7');
reset role;
select pg_temp.u(2);
select throws_ok(format($$select api.staff_decide_request(%L, 'approve', null, 1, 'k-tgt')$$, (select r -> 'request' ->> 'id' from res where tag = 'rq7')),
                 'P0001', 'maker_checker', 'the target of a request cannot approve it');
select throws_ok($$select api.staff_request_grant('9999977702', 'finance_maker', null, 'k-selfreq')$$, 'P0001', 'forbidden_self', 'nobody requests a role for themselves (no self-grant, no raising your own role)');

-- ============================================================================
-- F. Invitation and activation
-- ============================================================================
reset role;
select pg_temp.u(4, 'aal1');
select is((api.my_staff_invitation() ->> 'pending')::boolean, true, 'the invited person is told an invitation is waiting (at aal1)');
select isnt(api.my_staff_invitation() ->> 'expires_at', null, 'with its expiry');
select throws_ok($$select api.activate_staff_membership()$$, 'P0001', 'aal2_required', 'activation needs an aal2 token');
reset role;
select pg_temp.u(5, 'aal2');
select is((api.my_staff_invitation() ->> 'pending')::boolean, false, 'someone else has no invitation');
select throws_ok($$select api.activate_staff_membership()$$, 'P0001', 'not_found', 'someone without an approved invitation cannot activate anything');
reset role;
-- a hand-made invited row (no approved request behind it) cannot be self-activated
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by, invite_expires_at)
select gen_random_uuid(), 'e1120000-0000-7000-8000-000000000005', 'platform', id, 'invited', 'e1120000-0000-7000-8000-000000000001', now() + interval '1 day'
  from identity.role where code = 'super_admin';
select pg_temp.u(5, 'aal2');
select throws_ok($$select api.activate_staff_membership()$$, 'P0001', 'not_found', 'an invited row with no approved request behind it is not self-activatable');
reset role;
delete from identity.staff_membership where user_id = 'e1120000-0000-7000-8000-000000000005';
-- expired invitation
update identity.staff_membership set invite_expires_at = now() - interval '1 minute' where user_id = 'e1120000-0000-7000-8000-000000000004';
select pg_temp.u(4, 'aal2');
select is((api.my_staff_invitation() ->> 'pending')::boolean, false, 'an expired invitation is not offered');
select throws_ok($$select api.activate_staff_membership()$$, 'P0001', 'not_found', 'and cannot be activated');
reset role;
update identity.staff_membership set invite_expires_at = now() + interval '2 days' where user_id = 'e1120000-0000-7000-8000-000000000004';
select pg_temp.u(4, 'aal2');
insert into res select 'act', api.activate_staff_membership();
select is((select r ->> 'activated' from res where tag = 'act'), '1', 'at aal2 the person activates their own invitation');
select is(api.has_permission('orders.view'), true, 'and now holds the permission of the role');
select throws_ok($$select api.activate_staff_membership()$$, 'P0001', 'not_found', 'a second activation finds nothing');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'identity.staff.activate' and target_id = 'e1120000-0000-7000-8000-000000000004'), 1, 'activation wrote an audit row');
-- an invitation that expired is tidied by the next request for the same person and role
update identity.staff_membership set status = 'invited', invite_expires_at = now() - interval '1 minute' where user_id = 'e1120000-0000-7000-8000-000000000004';
select pg_temp.u(1);
insert into res select 'rq8', api.staff_request_grant('9999977704', 'ops_admin', 'redo', 'k-rq8');
select is((select r -> 'request' ->> 'status' from res where tag = 'rq8'), 'requested', 'a lapsed invitation does not block a fresh request');
reset role;
select is((select status from identity.staff_membership where user_id = 'e1120000-0000-7000-8000-000000000004'), 'removed', 'and the lapsed invitation was closed');

-- ============================================================================
-- G. Suspend, restore, remove (non-super_admin)
-- ============================================================================
select pg_temp.u(1);
select throws_ok($$select api.staff_suspend('e1120000-0000-7000-8000-0000000000a1', 'x', 1, 'k-s-self')$$, 'P0001', 'forbidden_self', 'nobody suspends themselves');
select throws_ok($$select api.staff_remove('e1120000-0000-7000-8000-0000000000a1', null, 'x', 1, 'k-r-self')$$, 'P0001', 'forbidden_self', 'nobody removes themselves');
select throws_ok($$select api.staff_suspend('e1120000-0000-7000-8000-0000000000a3', null, 1, 'k-s-noreason')$$, 'P0001', 'reason_required', 'suspend needs a reason');
select throws_ok($$select api.staff_suspend('e1120000-0000-7000-8000-0000000000a3', '   ', 1, 'k-s-blank')$$, 'P0001', 'reason_required', 'a blank reason does not count');
select throws_ok($$select api.staff_remove('e1120000-0000-7000-8000-0000000000a3', null, null, 1, 'k-r-noreason')$$, 'P0001', 'reason_required', 'remove needs a reason');
select throws_ok($$select api.staff_suspend('e1120000-0000-7000-8000-0000000000a3', 'x', 9, 'k-s-stale')$$, 'P0001', 'stale_version', 'a stale version is refused');
select throws_ok($$select api.staff_suspend(gen_random_uuid(), 'x', 1, 'k-s-nf')$$, 'P0001', 'not_found', 'an unknown membership is not_found');
select throws_ok($$select api.staff_remove(null, null, 'x', 1, 'k-r-none')$$, 'P0001', 'invalid_input', 'remove needs exactly one target');
select throws_ok($$select api.staff_remove('e1120000-0000-7000-8000-0000000000a3', 1, 'x', 1, 'k-r-both')$$, 'P0001', 'invalid_input', 'remove with both targets is invalid');
insert into res select 'sus', api.staff_suspend('e1120000-0000-7000-8000-0000000000a3', 'left the team', 1, 'k-sus');
select is((select r ->> 'executed' from res where tag = 'sus'), 'true', 'suspending a non-super_admin is one step');
insert into res select 'susb', api.staff_suspend('e1120000-0000-7000-8000-0000000000a3', 'left the team', 1, 'k-sus');
select is((select r ->> 'replayed' from res where tag = 'susb'), 'true', 'a replay returns the first answer');
select throws_ok($$select api.staff_suspend('e1120000-0000-7000-8000-0000000000a3', 'again', 2, 'k-sus-2')$$, 'P0001', 'invalid_state', 'suspending twice is invalid_state');
reset role;
select pg_temp.u(3);
select is(api.has_permission('orders.view'), false, 'the suspended person loses access on the very next call');
reset role;
select is((select status from identity.staff_membership where id = 'e1120000-0000-7000-8000-0000000000a3'), 'suspended', 'status is suspended');
select is((select status_reason from identity.staff_membership where id = 'e1120000-0000-7000-8000-0000000000a3'), 'left the team', 'the reason is kept');
select pg_temp.u(1);
insert into res select 'rs', api.staff_restore('e1120000-0000-7000-8000-0000000000a3', 'back from leave', 2, 'k-rs');
select is((select r ->> 'executed' from res where tag = 'rs'), 'false', 'restore is never one step: it opens a request');
select is((select r -> 'request' ->> 'kind' from res where tag = 'rs'), 'restore', 'of kind restore');
select throws_ok(format($$select api.staff_decide_request(%L, 'approve', null, 1, 'k-rs-self')$$, (select r -> 'request' ->> 'id' from res where tag = 'rs')),
                 'P0001', 'maker_checker', 'the requester cannot approve the restore');
select throws_ok($$select api.staff_restore('e1120000-0000-7000-8000-0000000000a1', 'x', 1, 'k-rs-notsusp')$$, 'P0001', 'forbidden_self', 'nobody restores themselves');
reset role;
select pg_temp.u(2);
insert into res select 'rsap', api.staff_decide_request((select (r -> 'request' ->> 'id')::uuid from res where tag = 'rs'), 'approve', null, 1, 'k-rsap');
select is((select r ->> 'status' from res where tag = 'rsap'), 'approved', 'a different person approves the restore');
reset role;
select is((select status from identity.staff_membership where id = 'e1120000-0000-7000-8000-0000000000a3'), 'active', 'the grant is active again');
select pg_temp.u(3);
select is(api.has_permission('orders.view'), true, 'and the access is back');
reset role;
select pg_temp.u(1);
insert into res select 'rm', api.staff_remove('e1120000-0000-7000-8000-0000000000a3', null, 'role ended', 3, 'k-rm');
select is((select r ->> 'executed' from res where tag = 'rm'), 'true', 'removing a non-super_admin is one step');
select throws_ok($$select api.staff_remove('e1120000-0000-7000-8000-0000000000a3', null, 'again', 4, 'k-rm-2')$$, 'P0001', 'invalid_state', 'removing twice is invalid_state');
reset role;
select pg_temp.u(3);
select is(api.has_permission('orders.view'), false, 'a removed person holds nothing');
reset role;
select is((select count(*)::int from audit.audit_log where target_id = 'e1120000-0000-7000-8000-000000000003' and action in ('identity.staff.suspend', 'identity.staff.restore', 'identity.staff.remove')), 3,
          'suspend, restore and remove each wrote an audit row');
select ok((select count(*) = 0 from audit.audit_log where action like 'identity.staff.%' and reason is null and action in ('identity.staff.suspend', 'identity.staff.remove')),
          'no suspend or remove audit row lacks a reason');

-- ============================================================================
-- H. super_admin rules and the last super_admin
-- ============================================================================
-- usable super_admins now: 01 (MFA), 02 (MFA), 06 legacy (MFA). 08 and 09 hold the key but have no factor.
select pg_temp.u(1);
insert into res select 'sa2', api.staff_suspend('e1120000-0000-7000-8000-0000000000a2', 'review', 1, 'k-sa2');
select is((select r ->> 'executed' from res where tag = 'sa2'), 'false', 'suspending an active super_admin opens a request instead of acting');
reset role;
select is((select status from identity.staff_membership where id = 'e1120000-0000-7000-8000-0000000000a2'), 'active', 'nothing changed yet');
select pg_temp.u(1);
select throws_ok(format($$select api.staff_decide_request(%L, 'approve', null, 1, 'k-sa2-self')$$, (select r -> 'request' ->> 'id' from res where tag = 'sa2')),
                 'P0001', 'maker_checker', 'the requester cannot approve it');
reset role;
select pg_temp.u(2);
select throws_ok(format($$select api.staff_decide_request(%L, 'approve', null, 1, 'k-sa2-tgt')$$, (select r -> 'request' ->> 'id' from res where tag = 'sa2')),
                 'P0001', 'maker_checker', 'the super_admin it is about cannot approve it');
reset role;
select pg_temp.u(8);
insert into res select 'sa2ap', api.staff_decide_request((select (r -> 'request' ->> 'id')::uuid from res where tag = 'sa2'), 'approve', null, 1, 'k-sa2ap');
select is((select r ->> 'status' from res where tag = 'sa2ap'), 'approved', 'a third super_admin approves');
reset role;
select is((select status from identity.staff_membership where id = 'e1120000-0000-7000-8000-0000000000a2'), 'suspended', 'the super_admin is suspended');
-- remove the legacy super_admin 06 (two people again): usable are now 01 only
insert into fx select 'leg', id::text from identity.user_role where user_id = 'e1120000-0000-7000-8000-000000000006' and revoked_at is null;
select pg_temp.u(1);
insert into res select 'legrm', api.staff_remove(null, (select v::bigint from fx where k = 'leg' limit 1), 'access ended', null, 'k-legrm');
select is((select r ->> 'executed' from res where tag = 'legrm'), 'false', 'removing a legacy super_admin also needs a second person');
reset role;
select pg_temp.u(9);
insert into res select 'legap', api.staff_decide_request((select (r -> 'request' ->> 'id')::uuid from res where tag = 'legrm'), 'approve', null, 1, 'k-legap');
reset role;
select ok((select revoked_at is not null from identity.user_role where user_id = 'e1120000-0000-7000-8000-000000000006'), 'the legacy grant is revoked (remove-only)');
-- one usable super_admin is left (01). Suspending it must be refused even with two other people agreeing.
select pg_temp.u(8);
insert into res select 'last', api.staff_suspend('e1120000-0000-7000-8000-0000000000a1', 'test', 1, 'k-last');
select is((select r ->> 'executed' from res where tag = 'last'), 'false', 'it opens a request');
reset role;
select pg_temp.u(9);
select throws_ok(format($$select api.staff_decide_request(%L, 'approve', null, 1, 'k-last-ap')$$, (select r -> 'request' ->> 'id' from res where tag = 'last')),
                 'P0001', 'last_super_admin', 'the last usable super_admin cannot be suspended');
reset role;
select is((select status from identity.staff_membership where id = 'e1120000-0000-7000-8000-0000000000a1'), 'active', 'and stays active');
select pg_temp.u(8);
select pg_temp.u(8);
insert into res select 'lastcx', api.staff_cancel_request((select (r -> 'request' ->> 'id')::uuid from res where tag = 'last'), 1, 'k-lastcx');
insert into res select 'last2', api.staff_remove('e1120000-0000-7000-8000-0000000000a1', null, 'test', 1, 'k-last2');
reset role;
select pg_temp.u(9);
select throws_ok(format($$select api.staff_decide_request(%L, 'approve', null, 1, 'k-last2-ap')$$, (select r -> 'request' ->> 'id' from res where tag = 'last2')),
                 'P0001', 'last_super_admin', 'nor removed');
reset role;
-- a super_admin who has no verified factor is not "usable": suspending 08 is allowed because 01 stays
select pg_temp.u(1);
insert into res select 'sa8', api.staff_suspend('e1120000-0000-7000-8000-0000000000a8', 'x', 1, 'k-sa8');
reset role;
select pg_temp.u(9);
insert into res select 'sa8ap', api.staff_decide_request((select (r -> 'request' ->> 'id')::uuid from res where tag = 'sa8'), 'approve', null, 1, 'k-sa8ap');
reset role;
select is((select status from identity.staff_membership where id = 'e1120000-0000-7000-8000-0000000000a8'), 'suspended', 'a super_admin without a factor can be suspended while a usable one remains');
-- granting super_admin needs a second person like every grant
select pg_temp.u(1);
insert into res select 'gsa', api.staff_request_grant('9999977710', 'super_admin', 'second pair of hands', 'k-gsa');
select throws_ok(format($$select api.staff_decide_request(%L, 'approve', null, 1, 'k-gsa-self')$$, (select r -> 'request' ->> 'id' from res where tag = 'gsa')),
                 'P0001', 'maker_checker', 'a super_admin grant cannot be approved by its requester');
reset role;
select pg_temp.u(9);
insert into res select 'gsaap', api.staff_decide_request((select (r -> 'request' ->> 'id')::uuid from res where tag = 'gsa'), 'approve', null, 1, 'k-gsaap');
select is((select r ->> 'status' from res where tag = 'gsaap'), 'approved', 'another super_admin approves it');
reset role;
select pg_temp.u(1);
select is((api.admin_staff_detail('e1120000-0000-7000-8000-000000000010') ->> 'can_enrol'), 'false', 'can_enrol is false when the person has no email (so the screen can warn)');
reset role;
select is((select status from identity.staff_membership where user_id = 'e1120000-0000-7000-8000-000000000010'), 'invited', 'and the new super_admin starts invited, never active');

select * from finish();
rollback;
