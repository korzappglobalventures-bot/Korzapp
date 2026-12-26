-- pgTAP: Hindi category names (migration 0250, DBSCHEMA C-253). Real callers: authenticated + jwt claims. Rolled back.
--   Staff (c0250000-...): a1 catalog_moderator, a2 ops_admin (no catalog.govern).
begin;
set local search_path to extensions, public;
select no_plan();

select has_column('catalog'::name, 'category'::name, 'name_hi'::name, 'category has name_hi');
select has_function('api'::name, 'admin_category_set_name_hi'::name, 'RPC exists');
select is(has_function_privilege(r.rname, 'api.admin_category_set_name_hi(uuid, text, text)', 'EXECUTE'), r.expected, r.rname || ' EXECUTE')
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected);

insert into auth.users (id, email)
select u.id::uuid, 'pgt-0250-' || right(u.id, 2) || '@korza.internal'
  from (values ('c0250000-0000-7000-8000-0000000000a1'), ('c0250000-0000-7000-8000-0000000000a2')) u(id);
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('c0250000-0000-7000-8000-0000000000a1', 'catalog_moderator'), ('c0250000-0000-7000-8000-0000000000a2', 'ops_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;
insert into catalog.category (id, slug, name, active) values
  ('c0250000-0000-7000-8000-0000000000c1', 'zz0250-root', 'Zz0250 Root', true),
  ('c0250000-0000-7000-8000-0000000000c2', 'zz0250-off', 'Zz0250 Off', false);
grant usage on schema catalog, audit to authenticated;
grant select on audit.audit_log to authenticated;
create policy t0250_read on audit.audit_log for select to authenticated using (true);

-- public read: the new key, null while unset, only active categories
set local role anon;
select is((select (c ->> 'name_hi') is null from jsonb_array_elements(api.list_categories() -> 'categories') c where c ->> 'slug' = 'zz0250-root'), true, 'unset: null');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_category_set_name_hi('c0250000-0000-7000-8000-0000000000c1', 'x', null)$$, 'P0001', 'not_authenticated', 'no token');
select set_config('request.jwt.claims', '{"sub":"c0250000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_category_set_name_hi('c0250000-0000-7000-8000-0000000000c1', 'कुछ', null)$$, 'P0001', 'forbidden', 'ops_admin holds no catalog.govern');
select set_config('request.jwt.claims', '{"sub":"c0250000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_category_set_name_hi('c0250000-0000-7000-8000-0000000000c1', 'कुछ', null)$$, 'P0001', 'forbidden', 'aal1 is refused');
select set_config('request.jwt.claims', '{"sub":"c0250000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);

select throws_ok($$select api.admin_category_set_name_hi('c0250000-0000-7000-8000-0000000000c1', 'क', null)$$, 'P0001', 'invalid_input', 'one character is too short');
select throws_ok($$select api.admin_category_set_name_hi('c0250000-0000-7000-8000-0000000000c1', repeat('क', 81), null)$$, 'P0001', 'invalid_input', 'too long');
select throws_ok($$select api.admin_category_set_name_hi('c0250000-0000-7000-8000-0000000000ff', 'मिट्टी', null)$$, 'P0001', 'not_found', 'unknown category');
select is(api.admin_category_set_name_hi('c0250000-0000-7000-8000-0000000000c1', '  मिट्टी के बर्तन ', 'translation') #>> '{category,name_hi}', 'मिट्टी के बर्तन', 'set (trimmed)');
select is((select array(select jsonb_object_keys(api.admin_category_set_name_hi('c0250000-0000-7000-8000-0000000000c1', 'मिट्टी के बर्तन', null)))), array['category'], 'the answer has one key');
select is((select count(*)::int from audit.audit_log where target_id = 'c0250000-0000-7000-8000-0000000000c1' and action = 'catalog.category.name_hi'), 1, 'one audit row; the same value again writes none');
select is((select after ->> 'name_hi' from audit.audit_log where target_id = 'c0250000-0000-7000-8000-0000000000c1' and action = 'catalog.category.name_hi'), 'मिट्टी के बर्तन', 'audit holds after');
select is((select (api.admin_categories_list() -> 'categories') @> '[{"slug":"zz0250-root","name_hi":"मिट्टी के बर्तन"}]'::jsonb), true, 'admin tree carries it');
select is(api.admin_category_set_name_hi('c0250000-0000-7000-8000-0000000000c1', '   ', null) #>> '{category,name_hi}', null, 'blank clears it');
select is((select before ->> 'name_hi' from audit.audit_log where target_id = 'c0250000-0000-7000-8000-0000000000c1' and action = 'catalog.category.name_hi' order by at desc, id desc limit 1), 'मिट्टी के बर्तन', 'clear audit holds before');
reset role;
select api.admin_category_set_name_hi('c0250000-0000-7000-8000-0000000000c1', 'x', null) where false;
update catalog.category set name_hi = 'मिट्टी' where id = 'c0250000-0000-7000-8000-0000000000c1';
set local role anon;
select is((select c ->> 'name_hi' from jsonb_array_elements(api.list_categories() -> 'categories') c where c ->> 'slug' = 'zz0250-root'), 'मिट्टी', 'the storefront read returns it');
select is(exists (select 1 from jsonb_array_elements(api.list_categories() -> 'categories') c where c ->> 'slug' = 'zz0250-off'), false, 'inactive stays hidden');
reset role;
select throws_ok($$update catalog.category set name_hi = 'क' where id = 'c0250000-0000-7000-8000-0000000000c1'$$, '23514', null, 'the table refuses a one-character name');

select * from finish();
rollback;
