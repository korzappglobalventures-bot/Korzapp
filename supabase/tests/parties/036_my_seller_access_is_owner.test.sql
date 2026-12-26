-- pgTAP: is_owner and sellers on api.my_seller_access (migration 0273, DBSCHEMA C-273). Ids prefixed 5273. Fixtures roll back.
-- S1, S2, S3: o1 owns S1 and holds a seller_owner role at S2, which o2 owns; st1 is staff (seller_staff) at S1; ag1 is an agent at S1; mix1 is staff at S1 and the OWNER of S3; o2 owns S2 only.
begin;
set local search_path to extensions, public;
select no_plan();

insert into auth.users (id, email) select ('52730000-0000-7000-8000-0000000000' || n)::uuid, 'pgt-0273-' || n || '@korza.internal' from unnest(array['a1','a2','b1','d1','e1','ff']) n;
insert into identity.user_profile (user_id, display_name) select ('52730000-0000-7000-8000-0000000000' || n)::uuid, 'P ' || n from unnest(array['a1','a2','b1','d1','e1','ff']) n;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, home_state_code, status, cod_status, approved_at, approved_by)
select ('52730000-0000-7000-8000-00000000000' || x.n)::uuid, x.owner::uuid, 'Own ' || x.n, 'Own ' || x.n, 'own0273-' || x.n, 'B', '08', 'approved', 'enabled', now(), '52730000-0000-7000-8000-0000000000ff'
  from (values (1, '52730000-0000-7000-8000-0000000000a1'), (2, '52730000-0000-7000-8000-0000000000a2'), (3, '52730000-0000-7000-8000-0000000000b1')) x(n, owner);
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('52730000-0000-7000-8000-0000000000a1', 'seller_owner', '52730000-0000-7000-8000-000000000001'),
               ('52730000-0000-7000-8000-0000000000a1', 'seller_owner', '52730000-0000-7000-8000-000000000002'),
               ('52730000-0000-7000-8000-0000000000a2', 'seller_owner', '52730000-0000-7000-8000-000000000002'),
               ('52730000-0000-7000-8000-0000000000b1', 'seller_owner', '52730000-0000-7000-8000-000000000003'),
               ('52730000-0000-7000-8000-0000000000b1', 'seller_staff', '52730000-0000-7000-8000-000000000001'),
               ('52730000-0000-7000-8000-0000000000e1', 'seller_staff', '52730000-0000-7000-8000-000000000001'),
               ('52730000-0000-7000-8000-0000000000d1', 'seller_delivery_agent', '52730000-0000-7000-8000-000000000001')) as u(uid, code, sid)
  join identity.role r on r.code = u.code;

select is(has_function_privilege('anon', 'api.my_seller_access()', 'EXECUTE'), false, 'anon cannot call it');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.pronamespace = 'api'::regnamespace and a.grantee = 0 and p.proname = 'my_seller_access'), 0, 'not executable by PUBLIC');

set local role authenticated;
-- the owner of two shops
select set_config('request.jwt.claims', '{"sub":"52730000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is((api.my_seller_access() ->> 'is_owner')::boolean, true, 'the owner: is_owner true');
select is((api.my_seller_access() ->> 'seller_count')::int, 2, 'the owner: seller_count unchanged');
select is((api.my_seller_access() ->> 'agent_only')::boolean, false, 'the owner: agent_only unchanged');
select is((select array_agg(k order by k) from jsonb_object_keys(api.my_seller_access()) k), array['agent_only', 'is_owner', 'seller_count', 'sellers'], 'the answer has exactly four keys');
select is((select array_agg(k order by k) from jsonb_object_keys(api.my_seller_access() -> 'sellers' -> 0) k), array['is_owner', 'seller_id'], 'a seller entry has exactly seller_id and is_owner (no owner id, no name)');
select is((select array_agg((x ->> 'is_owner')::boolean order by (x ->> 'seller_id')) from jsonb_array_elements(api.my_seller_access() -> 'sellers') x), array[true, false], 'the owner of S1 holds an owner ROLE at S2 but S2 belongs to someone else, so it is not theirs (the money rule reads owner_user_id)');
-- staff (not owner)
select set_config('request.jwt.claims', '{"sub":"52730000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select is((api.my_seller_access() ->> 'is_owner')::boolean, false, 'staff: is_owner false');
select is((select array_agg((x ->> 'is_owner')::boolean) from jsonb_array_elements(api.my_seller_access() -> 'sellers') x), array[false], 'staff: the one shop is not theirs');
select is((api.my_seller_access() ->> 'agent_only')::boolean, false, 'staff: not agent-only');
-- delivery agent
select set_config('request.jwt.claims', '{"sub":"52730000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select is((api.my_seller_access() ->> 'is_owner')::boolean, false, 'agent: is_owner false');
select is((api.my_seller_access() ->> 'agent_only')::boolean, true, 'agent: agent_only true');
-- staff at S1 who owns S3: owner overall, per-shop answers differ
select set_config('request.jwt.claims', '{"sub":"52730000-0000-7000-8000-0000000000b1","role":"authenticated"}', true);
select is((api.my_seller_access() ->> 'is_owner')::boolean, true, 'mixed: owns one shop, so is_owner true');
select is((select array_agg((x ->> 'is_owner')::boolean order by (x ->> 'seller_id')) from jsonb_array_elements(api.my_seller_access() -> 'sellers') x), array[false, true], 'mixed: staff at S1 (false), owner of S3 (true)');
-- nobody
select set_config('request.jwt.claims', '{"sub":"52730000-0000-7000-8000-0000000000ff","role":"authenticated"}', true);
select is(api.my_seller_access(), '{"seller_count": 0, "agent_only": false, "is_owner": false, "sellers": []}'::jsonb, 'someone with no shop: no owner, no shops');
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.my_seller_access()$$, 'P0001', 'not_authenticated', 'no token: not_authenticated');
reset role;

select * from finish();
rollback;
