-- pgTAP: permission helpers, token hook and client isolation (migration 0004).
-- docs/RULES.md section 6 (RLS, only `api` is exposed) and docs/DBSCHEMA.md section 4.7.
-- Users are simulated the way PostgREST does it: switch to the `authenticated` role and set JWT claims.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the migrating role) ----------
-- A: platform finance_checker, plus a REVOKED super_admin grant that must confer nothing.
insert into identity.user_role (user_id, role_id, granted_by)
select 'aaaaaaaa-0000-7000-8000-000000000001'::uuid, id, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'finance_checker';
insert into identity.user_role (user_id, role_id, granted_by, revoked_at)
select 'aaaaaaaa-0000-7000-8000-000000000001'::uuid, id, '00000000-0000-7000-8000-000000000001'::uuid, now()
  from identity.role where code = 'super_admin';

-- B: owner of seller C.
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'bbbbbbbb-0000-7000-8000-000000000002'::uuid, id, 'cccccccc-0000-7000-8000-00000000000c'::uuid,
       '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'seller_owner';

-- D: staff of seller E (active) and of seller F (suspended, must not count).
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by)
select gen_random_uuid(), 'dddddddd-0000-7000-8000-000000000004'::uuid, 'seller',
       'eeeeeeee-0000-7000-8000-00000000000e'::uuid, id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'seller_staff';
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by)
select gen_random_uuid(), 'dddddddd-0000-7000-8000-000000000004'::uuid, 'seller',
       'ffffffff-0000-7000-8000-00000000000f'::uuid, id, 'suspended', '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'seller_staff';

-- ---------- function privilege matrix ----------
select is(has_function_privilege(v.rname, v.fn, 'EXECUTE'), v.expected,
          v.rname || ' EXECUTE ' || v.fn || ' = ' || v.expected)
  from (values
    ('anon',               'api.has_permission(text)',                          false),
    ('authenticated',      'api.has_permission(text)',                          true),
    ('anon',               'api.current_seller_ids()',                          false),
    ('authenticated',      'api.current_seller_ids()',                          true),
    ('supabase_auth_admin','identity.custom_access_token_hook(jsonb)',          true),
    ('authenticated',      'identity.custom_access_token_hook(jsonb)',          false),
    ('anon',               'identity.custom_access_token_hook(jsonb)',          false)
  ) as v(rname, fn, expected);

-- ---------- token hook adds display-only claims ----------
select is(identity.custom_access_token_hook(jsonb_build_object('user_id', 'aaaaaaaa-0000-7000-8000-000000000001',
            'claims', '{"aud":"authenticated"}'::jsonb)) -> 'claims' -> 'roles',
          '["finance_checker"]'::jsonb, 'the hook lists only ACTIVE role codes (a revoked grant is excluded)');
select is(identity.custom_access_token_hook(jsonb_build_object('user_id', 'bbbbbbbb-0000-7000-8000-000000000002',
            'claims', '{"aud":"authenticated"}'::jsonb)) -> 'claims' -> 'seller_ids',
          '["cccccccc-0000-7000-8000-00000000000c"]'::jsonb, 'the hook lists the seller ids the user is scoped to');
select is(identity.custom_access_token_hook(jsonb_build_object('user_id', 'aaaaaaaa-0000-7000-8000-000000000001',
            'claims', '{"aud":"authenticated"}'::jsonb)) -> 'claims' ->> 'aud',
          'authenticated', 'the hook preserves the existing claims');

-- ---------- as user A (platform finance_checker) ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);

select is(api.has_permission('settlement.approve'), true, 'A (finance_checker) holds settlement.approve');
select is(api.has_permission('settlement.prepare'), false, 'A cannot also prepare a settlement (maker/checker)');
select is(api.has_permission('config.edit'), false, 'A''s REVOKED super_admin grant confers no permission');
select is(api.current_seller_ids(), '{}'::uuid[], 'platform staff have no seller scope');

-- ---------- as user B (seller owner) ----------
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-7000-8000-000000000002","role":"authenticated","aal":"aal2"}', true);
select is(api.current_seller_ids(), array['cccccccc-0000-7000-8000-00000000000c']::uuid[],
          'B sees only their own seller id, not A''s or anyone else''s');
select is(api.has_permission('settlement.approve'), false, 'B holds no platform permission');

-- ---------- as user D (seller staff) ----------
select set_config('request.jwt.claims', '{"sub":"dddddddd-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select is(api.current_seller_ids(), array['eeeeeeee-0000-7000-8000-00000000000e']::uuid[],
          'an active staff membership grants seller scope; a suspended one does not');

-- ---------- no signed-in user ----------
select set_config('request.jwt.claims', '{}', true);
select is(api.has_permission('settlement.approve'), false, 'no signed-in user holds any permission');
select is(api.current_seller_ids(), '{}'::uuid[], 'no signed-in user has any seller scope');

-- ---------- clients cannot touch module tables directly (only `api` is exposed) ----------
select throws_ok($$select 1 from identity.user_role$$, '42501', null, 'clients cannot read identity tables directly');
select throws_ok(
  $$insert into identity.user_role (user_id, role_id, granted_by)
    values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid())$$,
  '42501', null, 'clients cannot grant themselves a role by writing the table');
select throws_ok($$select 1 from platform.config_value$$, '42501', null, 'clients cannot read platform config tables');
select throws_ok($$select 1 from audit.audit_log$$, '42501', null, 'clients cannot read the audit log directly');
reset role;

-- ---------- anonymous visitors ----------
set local role anon;
select throws_ok($$select api.has_permission('settlement.approve')$$, '42501', null, 'anon cannot call the permission helper');
select throws_ok($$select 1 from identity.role$$, '42501', null, 'anon cannot read identity tables');
reset role;

select * from finish();
rollback;
