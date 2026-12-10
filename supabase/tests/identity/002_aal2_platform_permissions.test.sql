-- pgTAP: AAL2 is required for platform-scope permissions (migration 0040, DBSCHEMA C-33).
-- Callers are simulated as PostgREST does: `authenticated` role plus request.jwt.claims (with and without the aal claim).
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the migrating role) ----------
-- P1: ops_admin through staff_membership.  P2: super_admin through user_role.
-- S1: seller owner.  S2: staff of a seller-scope role that holds one permission (test-only row, rolled back).  C1: customer.
insert into identity.role (id, code, scope) values ('ae400000-0000-7000-8000-000000000001', 'pgt_aal_seller_role', 'seller');
insert into identity.permission (role_id, code) values ('ae400000-0000-7000-8000-000000000001', 'orders.view');
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), 'a4000000-0000-7000-8000-000000000001'::uuid, 'platform', id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'ops_admin';
insert into identity.user_role (user_id, role_id, granted_by)
select 'a4000000-0000-7000-8000-000000000002'::uuid, id, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'super_admin';
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'a4000000-0000-7000-8000-000000000003'::uuid, id, 'a4000000-0000-7000-8000-0000000000c1'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'seller_owner';
insert into identity.staff_membership (id, user_id, org_scope, seller_id, role_id, status, invited_by) values
  (gen_random_uuid(), 'a4000000-0000-7000-8000-000000000004', 'seller', 'a4000000-0000-7000-8000-0000000000c1',
   'ae400000-0000-7000-8000-000000000001', 'active', '00000000-0000-7000-8000-000000000001');

-- ---------- structure ----------
select hasnt_column('identity', 'staff_membership', 'mfa_enrolled', 'mfa_enrolled is dropped (the JWT aal claim is the proof)');
select is(has_function_privilege('authenticated', 'api.holds_permission(text)', 'EXECUTE'), true, 'authenticated may call holds_permission');
select is(has_function_privilege('anon', 'api.holds_permission(text)', 'EXECUTE'), false, 'anon may not call holds_permission');
select is(has_function_privilege('authenticated', 'api.has_permission(text)', 'EXECUTE'), true, 'authenticated may still call has_permission');
select is(has_function_privilege('anon', 'api.has_permission(text)', 'EXECUTE'), false, 'anon may still not call has_permission');
select is((select prosecdef from pg_proc where oid = 'api.has_permission(text)'::regprocedure), true, 'has_permission is still security definer');
select ok((select proconfig from pg_proc where oid = 'api.has_permission(text)'::regprocedure) @> array['search_path=""'],
          'has_permission still pins an empty search_path');

set local role authenticated;

-- ---------- P1: platform admin via staff_membership ----------
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal1"}', true);
select is(api.has_permission('orders.view'), false, 'P1 at aal1 is denied a platform permission');
select is(api.holds_permission('orders.view'), true, 'P1 at aal1 still holds the role (UI routing sees it)');
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.has_permission('orders.view'), false, 'P1 with no aal claim is denied (fails closed)');
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal3"}', true);
select is(api.has_permission('orders.view'), false, 'only the exact value aal2 passes');
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select is(api.has_permission('orders.view'), true, 'P1 at aal2 is allowed');
select is(api.has_permission('config.edit'), false, 'P1 at aal2 still lacks permissions its role does not hold');

-- ---------- P2: platform admin via user_role ----------
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-7000-8000-000000000002","role":"authenticated","aal":"aal1"}', true);
select is(api.has_permission('config.edit'), false, 'P2 (user_role path) at aal1 is denied');
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-7000-8000-000000000002","role":"authenticated","aal":"aal2"}', true);
select is(api.has_permission('config.edit'), true, 'P2 (user_role path) at aal2 is allowed');

-- ---------- seller and customer paths do not change ----------
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal1"}', true);
select is(api.has_permission('orders.view'), true, 'a seller-scope role keeps its permission at aal1');
select is(api.current_seller_ids(), array['a4000000-0000-7000-8000-0000000000c1']::uuid[], 'seller staff scope is unchanged at aal1');
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-7000-8000-000000000003","role":"authenticated","aal":"aal1"}', true);
select is(api.current_seller_ids(), array['a4000000-0000-7000-8000-0000000000c1']::uuid[], 'a seller owner keeps seller scope at aal1');
select is(api.has_permission('orders.view'), false, 'a seller owner holds no platform permission at any level');
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal1"}', true);
select is(api.has_permission('orders.view'), false, 'a customer holds no permission at aal1');
select is(api.holds_permission('orders.view'), false, 'a customer does not hold an admin role');
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select is(api.has_permission('orders.view'), false, 'a customer holds no permission at aal2 either');

-- ---------- no JWT at all (worker, cron, service role never reach this as a user) ----------
select set_config('request.jwt.claims', '{}', true);
select is(api.has_permission('orders.view'), false, 'no signed-in user holds any permission');
select is(api.holds_permission('orders.view'), false, 'no signed-in user holds any role');

-- ---------- an RLS policy written like the real ones (0011/0012/0013: using ((select api.has_permission(..)))) ----------
reset role;
create table public.pgt_aal_rls (id int primary key);
alter table public.pgt_aal_rls enable row level security;
create policy staff_reads on public.pgt_aal_rls for select to authenticated using ((select api.has_permission('orders.view')));
grant select on public.pgt_aal_rls to authenticated;
insert into public.pgt_aal_rls values (1), (2);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal1"}', true);
select is((select count(*)::int from public.pgt_aal_rls), 0, 'the staff-read policy shows an aal1 admin no rows');
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from public.pgt_aal_rls), 2, 'the same policy shows an aal2 admin the rows');
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from public.pgt_aal_rls), 0, 'a customer sees no rows even at aal2');

reset role;
select * from finish();
rollback;
