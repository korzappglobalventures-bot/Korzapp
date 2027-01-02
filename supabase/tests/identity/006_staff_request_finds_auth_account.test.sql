-- pgTAP: Request access finds a person through the Auth account (migration 0306, DBSCHEMA C-306).
-- Before 0306 api.staff_request_grant matched only identity.user_profile.phone_e164, which nothing in the app writes, so a person who had signed
-- in (Auth account, no profile or a profile without a phone) was "not found". Callers are real roles: `set local role authenticated` plus
-- request.jwt.claims (aal2). Ids use the 'e3060000' prefix, phones +9199999655xx. Everything is rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- 01 SA super_admin (profile, phone, MFA)   02 NOPROF  Auth account with phone, NO profile row
-- 03 NOPHONE Auth account + active profile with NO phone   04 ERASED Auth account + erased profile (no phone)
-- 05 SUSP  Auth account + suspended profile, no phone        06 OTHER  has a profile WITH the phone (already fine)
-- 07 NOAUTH does not exist in auth at all (phone +919999965507)
insert into auth.users (id, email, phone)
select ('e3060000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, null, '9199999655' || lpad(n::text, 2, '0') from generate_series(1, 6) n;
insert into identity.user_profile (user_id, display_name, phone_e164, status)
values ('e3060000-0000-7000-8000-000000000001', 'Requester', '+919999965501', 'active'),
       ('e3060000-0000-7000-8000-000000000003', 'No Phone', null, 'active'),
       ('e3060000-0000-7000-8000-000000000004', null, null, 'erased'),
       ('e3060000-0000-7000-8000-000000000005', 'Susp', null, 'suspended'),
       ('e3060000-0000-7000-8000-000000000006', 'Has Phone', '+919999965506', 'active');
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by, request_id, invite_expires_at)
select gen_random_uuid(), 'e3060000-0000-7000-8000-000000000001'::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid, null, null
  from identity.role r where r.code = 'super_admin';
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at, friendly_name)
values (gen_random_uuid(), 'e3060000-0000-7000-8000-000000000001', 'totp', 'verified', now(), now(), 'pgt-306-1');

create function pg_temp.u(p_n int, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'e3060000-0000-7000-8000-0000000000' || lpad(p_n::text, 2, '0'),
                     'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.u(int, text) to public;
create temp table res (tag text, r jsonb);
grant all on res to public;

select is((select count(*)::int from identity.user_profile where user_id = 'e3060000-0000-7000-8000-000000000002'), 0, 'fixture: person 02 has no profile row');

select pg_temp.u(1);
-- A. no profile at all
insert into res select 'a', api.staff_request_grant('9999965502', 'ops_admin', 'test', 'k306-a');
select is((select (r ->> 'found')::boolean from res where tag = 'a'), true, 'A: a person with an Auth account and no profile is found');
select is((select r -> 'request' ->> 'status' from res where tag = 'a'), 'requested', 'A: a request is made');
select is((select r -> 'request' -> 'target' ->> 'user_id' from res where tag = 'a'), 'e3060000-0000-7000-8000-000000000002', 'A: it is about the Auth account of that number');
reset role;
select is((select phone_e164 from identity.user_profile where user_id = 'e3060000-0000-7000-8000-000000000002'), '+919999965502', 'A: the profile was made with the phone');
select is((select status from identity.user_profile where user_id = 'e3060000-0000-7000-8000-000000000002'), 'active', 'A: and it is active');
select is((select (after ->> 'profile_linked')::boolean from audit.audit_log where action = 'identity.staff.lookup' and after ->> 'phone_last4' = '5502'
            and actor_id = 'e3060000-0000-7000-8000-000000000001' order by id desc limit 1), true, 'A: the lookup audit row says the profile was linked');

-- B. profile without a phone
select pg_temp.u(1);
insert into res select 'b', api.staff_request_grant('+91 99999 65503', 'ops_admin', null, 'k306-b');
select is((select (r ->> 'found')::boolean from res where tag = 'b'), true, 'B: an active profile with no phone is found through the Auth phone');
reset role;
select is((select phone_e164 from identity.user_profile where user_id = 'e3060000-0000-7000-8000-000000000003'), '+919999965503', 'B: its phone is filled');
select is((select display_name from identity.user_profile where user_id = 'e3060000-0000-7000-8000-000000000003'), 'No Phone', 'B: its name is untouched');

-- C. erased and suspended profiles are never touched
select pg_temp.u(1);
insert into res select 'c', api.staff_request_grant('9999965504', 'ops_admin', null, 'k306-c');
insert into res select 'd', api.staff_request_grant('9999965505', 'ops_admin', null, 'k306-d');
select is((select (r ->> 'found')::boolean from res where tag = 'c'), false, 'C: an erased profile is not found');
select is((select (r ->> 'found')::boolean from res where tag = 'd'), false, 'D: a suspended profile is not found');
reset role;
select is((select phone_e164 from identity.user_profile where user_id = 'e3060000-0000-7000-8000-000000000004'), null, 'C: an erased profile keeps its phone empty');
select is((select phone_e164 from identity.user_profile where user_id = 'e3060000-0000-7000-8000-000000000005'), null, 'D: a suspended profile is not given a phone');

-- E. a profile that already has the phone works as before; no Auth account at all is not found and creates nothing
select pg_temp.u(1);
insert into res select 'e', api.staff_request_grant('9999965506', 'ops_admin', null, 'k306-e');
insert into res select 'f', api.staff_request_grant('9999965507', 'ops_admin', null, 'k306-f');
select is((select (r ->> 'found')::boolean from res where tag = 'e'), true, 'E: a profile that already has the phone is found as before');
select is((select (r ->> 'found')::boolean from res where tag = 'f'), false, 'F: a number with no Auth account is not found');
select throws_ok($$select api.staff_request_grant('9999965501', 'ops_admin', null, 'k306-g')$$, 'P0001', 'forbidden_self', 'G: asking for yourself is still refused');
reset role;
select is((select count(*)::int from identity.user_profile where phone_e164 = '+919999965507'), 0, 'F: nothing was created for a number with no Auth account');
select is((select count(*)::int from identity.staff_access_request where target_user_id::text like 'e3060000%'), 3, 'only the three found people have a request');

-- H. idempotent replay: the same key gives the same answer and no second request
select pg_temp.u(1);
select is(api.staff_request_grant('9999965502', 'ops_admin', 'test', 'k306-a') -> 'request' ->> 'id', (select r -> 'request' ->> 'id' from res where tag = 'a'), 'H: the same key replays the same request');
reset role;

-- I. gates unchanged
select pg_temp.u(6);
select throws_ok($$select api.staff_request_grant('9999965502', 'ops_admin', null, 'k306-x')$$, 'P0001', 'forbidden', 'I: a person without admins.manage is refused');
reset role;
select is(has_function_privilege('anon', 'api.staff_request_grant(text,text,text,text)', 'EXECUTE'), false, 'anon may not call it');

select * from finish();
rollback;
