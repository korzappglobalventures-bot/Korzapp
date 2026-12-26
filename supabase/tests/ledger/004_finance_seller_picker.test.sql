-- pgTAP: the Finance desk shop picker (migration 0274, DBSCHEMA C-274): api.admin_finance_sellers. Ids prefixed d2740000. Fixtures roll back.
-- Callers: 91 finance_maker, 92 finance_checker, 93 support_agent (no finance key), 94 plain user. Fixture shops are found by the name prefix 'Zz0274'.
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api', 'admin_finance_sellers', array['text', 'integer'], 'A. api.admin_finance_sellers exists');
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. it is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'admin_finance_sellers';
select is(has_function_privilege(r.rname, 'api.admin_finance_sellers(text,int)', 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE')
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.pronamespace = 'api'::regnamespace and a.grantee = 0 and p.proname = 'admin_finance_sellers'), 0, 'A. not executable by PUBLIC');
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'sellers.view' and r.code in ('finance_maker', 'finance_checker')), null,
          'A. the finance roles still do NOT hold sellers.view');

insert into auth.users (id, email) select ('d2740000-0000-7000-8000-0000000000' || n)::uuid, 'pgt-0274-' || n || '@korza.internal' from unnest(array[91, 92, 93, 94]) n;
insert into identity.user_profile (user_id, display_name) select ('d2740000-0000-7000-8000-0000000000' || n)::uuid, 'Pgt 0274 ' || n from unnest(array[91, 92, 93, 94]) n;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('d2740000-0000-7000-8000-0000000000' || x.n)::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values (91, 'finance_maker'), (92, 'finance_checker'), (93, 'support_agent')) x(n, code) join identity.role r on r.code = x.code;
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, approved_at, approved_by)
select ('5e274000-0000-7000-8000-00000000000' || x.n)::uuid, 'd2740000-0000-7000-8000-000000000094', 'Zz0274 ' || x.nm, 'Zz0274 ' || x.nm, 'zz0274-' || x.n, 'A', '08AAAAA27' || x.n || '0A1Z5', '08', x.st, now(), 'd2740000-0000-7000-8000-0000000000a9'
  from (values (1, 'Alpha', 'approved'), (2, 'Bravo_Two', 'live'), (3, 'Charlie', 'closed')) x(n, nm, st);
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, home_state_code, status)
values ('5e274000-0000-7000-8000-000000000004', 'd2740000-0000-7000-8000-000000000094', 'Zz0274 Delta', 'Zz0274 Delta', 'zz0274-4', 'B', '08', 'kyc_pending');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode, is_pickup, active)
values ('5e274000-0000-7000-8000-0000000000b1', '5e274000-0000-7000-8000-000000000001', 'Main', '{"city":"Kota"}'::jsonb, '324001', true, true);

-- B. refusals
set local role anon;
select throws_ok($$select api.admin_finance_sellers('zz0274')$$, '42501', null, 'B. anon cannot call it');
reset role;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_finance_sellers('zz0274')$$, 'P0001', 'not_authenticated', 'B. no token: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"d2740000-0000-7000-8000-000000000093","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_finance_sellers('zz0274')$$, 'P0001', 'forbidden', 'B. support_agent has no finance key: forbidden');
select set_config('request.jwt.claims', '{"sub":"d2740000-0000-7000-8000-000000000094","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_finance_sellers('zz0274')$$, 'P0001', 'forbidden', 'B. a plain user: forbidden');
select set_config('request.jwt.claims', '{"sub":"d2740000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_finance_sellers('zz0274')$$, 'P0001', 'forbidden', 'B. a finance maker at aal1: forbidden');

-- C. the finance roles at aal2
select set_config('request.jwt.claims', '{"sub":"d2740000-0000-7000-8000-000000000091","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_finance_sellers('z')$$, 'P0001', 'invalid_input', 'C. a one-letter search is refused');
select throws_ok($$select api.admin_finance_sellers('zz0274', 0)$$, 'P0001', 'invalid_input', 'C. a limit under 1 is refused');
select throws_ok(format($q$select api.admin_finance_sellers(%L)$q$, repeat('x', 81)), 'P0001', 'invalid_input', 'C. a search over 80 characters is refused');
select is((select array_agg(i ->> 'display_name' order by ord) from jsonb_array_elements(api.admin_finance_sellers('Zz0274') -> 'items') with ordinality t(i, ord)),
          array['Zz0274 Alpha', 'Zz0274 Bravo_Two', 'Zz0274 Charlie'], 'C. a maker finds the shops past KYC by name, sorted, and not the one still in KYC');
select is((select array_agg(k order by k) from jsonb_object_keys(api.admin_finance_sellers('Zz0274') -> 'items' -> 0) k), array['city', 'display_name', 'seller_id'],
          'C. an item has exactly id, name and city (no tax identifier, bank value, owner or status)');
select is((select array_agg(k order by k) from jsonb_object_keys(api.admin_finance_sellers('Zz0274')) k), array['items'], 'C. the answer has one key');
select ok(not (api.admin_finance_sellers('Zz0274')::text ~ '08AAAAA27|d2740000-0000-7000-8000-000000000094'), 'C. no GSTIN and no owner id anywhere');
select is(api.admin_finance_sellers('Zz0274') -> 'items' -> 0 ->> 'city', 'Kota', 'C. the city is the pickup warehouse city');
select is(jsonb_array_length(api.admin_finance_sellers('kota') -> 'items'), 1, 'C. a search by city works');
select is(jsonb_array_length(api.admin_finance_sellers('zz0274', 2) -> 'items'), 2, 'C. the limit applies');
select is(jsonb_array_length(api.admin_finance_sellers('Zz0274', 500) -> 'items'), 3, 'C. a large limit is capped, not refused');
select is(jsonb_array_length(api.admin_finance_sellers('Bravo_') -> 'items'), 1, 'C. an underscore is literal');
select is(jsonb_array_length(api.admin_finance_sellers('Bravo%') -> 'items'), 0, 'C. a percent sign is literal');
select is(jsonb_array_length(api.admin_finance_sellers('zz0274 delta') -> 'items'), 0, 'C. a shop still in KYC is not found');
select ok(jsonb_array_length(api.admin_finance_sellers() -> 'items') <= 10, 'C. no query lists at most the default ten');
select set_config('request.jwt.claims', '{"sub":"d2740000-0000-7000-8000-000000000092","role":"authenticated","aal":"aal2"}', true);
select is(jsonb_array_length(api.admin_finance_sellers('Zz0274') -> 'items'), 3, 'C. a finance checker finds them too');

select * from finish();
rollback;
