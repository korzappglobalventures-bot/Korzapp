-- pgTAP: admin control for a seller's self-delivery COD eligibility (migration 0290, DBSCHEMA C-290): api.admin_set_seller_cod_status.
-- Ids are hex uuids prefixed b2900000. Users: 01 owner of seller a1, a1 super_admin, a2 ops_admin, a3 support_agent. All rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api', 'admin_set_seller_cod_status', array['uuid', 'text', 'text', 'text'], 'exists');
select is(has_function_privilege(r.n, 'api.admin_set_seller_cod_status(uuid,text,text,text)', 'EXECUTE'), r.e, r.n)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(n, e);

insert into auth.users (id, email)
select ('b2900000-0000-7000-8000-0000000000' || u)::uuid, 'pgt-0290-' || u || '@korza.internal' from unnest(array['01','a1','a2','a3']) u;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('b2900000-0000-7000-8000-0000000000' || u.k)::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('a1', 'super_admin'), ('a2', 'ops_admin'), ('a3', 'support_agent')) u(k, code)
  join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, created_by, display_name, legal_name, slug, tax_segment, home_state_code, status, cod_status, approved_at, approved_by)
values ('b2900000-0000-7000-8000-000000000a01', 'b2900000-0000-7000-8000-000000000001', 'b2900000-0000-7000-8000-0000000000a2',
        'Zz0290 1', 'Zz0290 1', 'zz0290-1', 'B', '08', 'approved', 'disabled', now(), 'b2900000-0000-7000-8000-0000000000a1');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'b2900000-0000-7000-8000-000000000001'::uuid, r.id, 'b2900000-0000-7000-8000-000000000a01'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role r where r.code = 'seller_owner';

set local role authenticated;
-- who may not
select set_config('request.jwt.claims', '{"sub":"b2900000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_set_seller_cod_status('b2900000-0000-7000-8000-000000000a01', 'enabled', 'testing', 'k-290-01')$$,
  'P0001', 'forbidden', 'support cannot set it');
select set_config('request.jwt.claims', '{"sub":"b2900000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_set_seller_cod_status('b2900000-0000-7000-8000-000000000a01', 'enabled', 'testing', 'k-290-02')$$,
  'P0001', 'forbidden', 'without 2FA refused');
select set_config('request.jwt.claims', '{"sub":"b2900000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_set_seller_cod_status('b2900000-0000-7000-8000-000000000a01', 'enabled', 'testing', 'k-290-03')$$,
  'P0001', 'maker_checker', 'the staff member who created this seller cannot decide its own cod_status');
-- bad input
select throws_ok($$select api.admin_set_seller_cod_status('b2900000-0000-7000-8000-000000000a01', 'maybe', 'testing', 'k-290-04')$$,
  'P0001', 'invalid_input', 'unknown status value refused');
select throws_ok($$select api.admin_set_seller_cod_status('b2900000-0000-7000-8000-000000000a01', 'enabled', 'x', 'k-290-05')$$,
  'P0001', 'invalid_input', 'reason too short');
select throws_ok($$select api.admin_set_seller_cod_status('b2900000-0000-7000-8000-000000000999', 'enabled', 'testing', 'k-290-06')$$,
  'P0001', 'not_found', 'unknown seller');

-- the real flip: a1 (super_admin) did not create or own this seller, so it may decide
select set_config('request.jwt.claims', '{"sub":"b2900000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_set_seller_cod_status('b2900000-0000-7000-8000-000000000a01', 'enabled', 'Ops approved self-delivery cash collection', 'k-290-07') ->> 'cod_status',
  'enabled', 'enabled');
select is(api.admin_set_seller_cod_status('b2900000-0000-7000-8000-000000000a01', 'enabled', 'Ops approved self-delivery cash collection', 'k-290-07') ->> 'cod_status',
  'enabled', 'same key replays');
select is(api.admin_set_seller_cod_status('b2900000-0000-7000-8000-000000000a01', 'blocked', 'Abuse signal', 'k-290-08') ->> 'cod_status',
  'blocked', 'blocked again');
reset role;

select is((select cod_status from parties.seller where id = 'b2900000-0000-7000-8000-000000000a01'), 'blocked', 'the row carries the last value');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller.cod_status' and target_id = 'b2900000-0000-7000-8000-000000000a01'), 2,
  'audited once per real change, not the replay');

select * from finish();
rollback;
