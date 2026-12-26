-- pgTAP: the field agent's own seller list (migration 0271, DBSCHEMA C-271): api.field_agent_sellers, api.field_agent_seller.
-- Ids are hex uuids prefixed c2710000. Fixtures are rolled back. The list is searched by the fixtures' name prefix so other rows on a shared database do not matter.
begin;
set local search_path to extensions, public;
select no_plan();

-- A. structure
select has_function('api', f, a::name[], 'A. api.' || f || ' exists') from (values ('field_agent_sellers', '{int,jsonb,text}'), ('field_agent_seller', '{uuid}')) x(f, a);
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. ' || p.proname || ' is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('field_agent_sellers', 'field_agent_seller');
select is(has_function_privilege(r.rname, p.oid, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || p.proname)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('field_agent_sellers', 'field_agent_seller');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.pronamespace = 'api'::regnamespace and a.grantee = 0
            and p.proname in ('field_agent_sellers', 'field_agent_seller')), 0, 'A. none is executable by PUBLIC');
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'sellers.view' and r.code = 'field_agent'), null,
          'A. field_agent still does NOT hold sellers.view');

-- B. fixtures: 91 field agent, 92 support agent, 93 plain user; four visible sellers (one with a city) and one still in KYC
insert into auth.users (id, email) select ('c2710000-0000-7000-8000-0000000000' || n)::uuid, 'pgt-0271-' || n || '@korza.internal' from unnest(array[91, 92, 93]) n;
insert into identity.user_profile (user_id, display_name) select ('c2710000-0000-7000-8000-0000000000' || n)::uuid, 'Pgt 0271 ' || n from unnest(array[91, 92, 93]) n;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('c2710000-0000-7000-8000-0000000000' || x.n)::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values (91, 'field_agent'), (92, 'support_agent')) x(n, code) join identity.role r on r.code = x.code;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
select ('5e271000-0000-7000-8000-00000000000' || x.n)::uuid, 'c2710000-0000-7000-8000-0000000000a1', 'Zz0271 ' || x.nm, 'Zz0271 ' || x.nm, 'zz0271-' || x.n, 'B', '08', x.st, now(), 'c2710000-0000-7000-8000-0000000000a9'
  from (values (1, 'Alpha', 'approved'), (2, 'Bravo', 'live'), (3, 'Charlie', 'closed'), (4, 'Delta', 'suspended')) x(n, nm, st);
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, home_state_code, status)
values ('5e271000-0000-7000-8000-000000000005', 'c2710000-0000-7000-8000-0000000000a2', 'Zz0271 Echo', 'Zz0271 Echo', 'zz0271-5', 'B', '08', 'kyc_pending');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode, is_pickup, active)
values ('5e271000-0000-7000-8000-0000000000b1', '5e271000-0000-7000-8000-000000000002', 'Main', '{"city":"Kota","line1":"1 Test Road"}'::jsonb, '324001', true, true);
create temp table res (tag text primary key, r jsonb);
grant all on res to anon, authenticated;

-- C. refusals
set local role anon;
select throws_ok($$select api.field_agent_sellers()$$, '42501', null, 'C. anon cannot call the list');
reset role;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.field_agent_sellers()$$, 'P0001', 'not_authenticated', 'C. no token: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"c2710000-0000-7000-8000-000000000092","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.field_agent_sellers()$$, 'P0001', 'forbidden', 'C. support_agent is forbidden: list');
select throws_ok($$select api.field_agent_seller('5e271000-0000-7000-8000-000000000001')$$, 'P0001', 'forbidden', 'C. support_agent is forbidden: one seller');
select set_config('request.jwt.claims', '{"sub":"c2710000-0000-7000-8000-000000000093","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.field_agent_sellers()$$, 'P0001', 'forbidden', 'C. a user with no key is forbidden');
select set_config('request.jwt.claims', '{"sub":"c2710000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.field_agent_sellers()$$, 'P0001', 'forbidden', 'C. a field agent at aal1 is forbidden');

-- D. the field agent at aal2
select set_config('request.jwt.claims', '{"sub":"c2710000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.field_agent_sellers(0)$$, 'P0001', 'invalid_input', 'D. a limit under 1 is refused');
select throws_ok($$select api.field_agent_sellers(25, '{"name":"x"}')$$, 'P0001', 'invalid_input', 'D. a cursor without an id is refused');
select throws_ok($$select api.field_agent_sellers(25, '{"name":"x","id":"nope"}')$$, 'P0001', 'invalid_input', 'D. a cursor with a bad id is refused');
select throws_ok(format($q$select api.field_agent_sellers(25, null, %L)$q$, repeat('x', 81)), 'P0001', 'invalid_input', 'D. a search over 80 characters is refused');
select is(jsonb_array_length(api.field_agent_sellers(50, null, 'Zz0271') -> 'items'), 4, 'D. the four sellers past KYC are listed and the one in KYC is not');
select is((select array_agg(i ->> 'display_name' order by ord) from jsonb_array_elements(api.field_agent_sellers(50, null, 'Zz0271') -> 'items') with ordinality t(i, ord)),
          array['Zz0271 Alpha', 'Zz0271 Bravo', 'Zz0271 Charlie', 'Zz0271 Delta'], 'D. sorted by name');
select is((select array_agg(k order by k) from jsonb_object_keys(api.field_agent_sellers(50, null, 'Zz0271') -> 'items' -> 0) k), array['city', 'display_name', 'seller_id', 'status'],
          'D. an item has exactly id, name, city and status (no tax identifier, phone or owner)');
select is((select array_agg(k order by k) from jsonb_object_keys(api.field_agent_sellers(50, null, 'Zz0271')) k), array['items', 'next'], 'D. the page has the pinned key set');
select is(api.field_agent_sellers(50, null, 'Zz0271') -> 'items' -> 1 ->> 'city', 'Kota', 'D. the city is the pickup warehouse city');
select is(api.field_agent_sellers(50, null, 'Zz0271') -> 'items' -> 2 ->> 'status', 'closed', 'D. status is shown');
select is(api.field_agent_sellers(50, null, 'Zz0271') -> 'next', 'null'::jsonb, 'D. no next page when all fit');
select is(jsonb_array_length(api.field_agent_sellers(50, null, 'kota') -> 'items'), 1, 'D. a search by city finds the shop (case-insensitive)');
select is(jsonb_array_length(api.field_agent_sellers(50, null, 'zz0271 echo') -> 'items'), 0, 'D. a seller still in KYC is not found');
select is(jsonb_array_length(api.field_agent_sellers(50, null, '%') -> 'items'), 0, 'D. a percent sign is a literal, not a wildcard');
-- paging, two at a time
insert into res select 'p1', api.field_agent_sellers(2, null, 'Zz0271');
select is(jsonb_array_length((select r -> 'items' from res where tag = 'p1')), 2, 'D. page one has two');
select ok((select r -> 'next' from res where tag = 'p1') <> 'null'::jsonb, 'D. page one has a next cursor');
insert into res select 'p2', api.field_agent_sellers(2, (select r -> 'next' from res where tag = 'p1'), 'Zz0271');
select is((select array_agg(i ->> 'display_name' order by ord) from jsonb_array_elements((select r -> 'items' from res where tag = 'p2')) with ordinality t(i, ord)),
          array['Zz0271 Charlie', 'Zz0271 Delta'], 'D. page two continues after the cursor');
select is((select r -> 'next' from res where tag = 'p2'), 'null'::jsonb, 'D. and ends');

-- E. one seller
select is(api.field_agent_seller('5e271000-0000-7000-8000-000000000002') ->> 'display_name', 'Zz0271 Bravo', 'E. one seller by id');
select is((select array_agg(k order by k) from jsonb_object_keys(api.field_agent_seller('5e271000-0000-7000-8000-000000000002')) k), array['city', 'display_name', 'seller_id', 'status'], 'E. one seller has the pinned key set');
select throws_ok($$select api.field_agent_seller('5e271000-0000-7000-8000-000000000005')$$, 'P0001', 'not_found', 'E. a seller still in KYC is not_found');
select throws_ok($$select api.field_agent_seller('00000000-0000-7000-8000-000000000009')$$, 'P0001', 'not_found', 'E. an unknown id is not_found');
select throws_ok($$select api.field_agent_seller(null)$$, 'P0001', 'invalid_input', 'E. null is invalid_input');

-- F. the visit log works for a field agent with this alone (it never needed sellers.view)
select is((api.admin_field_visits('5e271000-0000-7000-8000-000000000001') ->> 'can_add')::boolean, true, 'F. the visit panel read answers the field agent');
select ok((api.admin_field_visit_add('5e271000-0000-7000-8000-000000000001', current_date, 'ok', 'Visited the shop')) ? 'id', 'F. and a visit can be logged');
select throws_ok($$select api.admin_seller_detail('5e271000-0000-7000-8000-000000000001')$$, 'P0001', 'forbidden', 'F. but the directory detail stays closed to a field agent');

select * from finish();
rollback;
