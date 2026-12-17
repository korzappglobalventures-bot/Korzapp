-- pgTAP: the admin brand verify screen (migration 0185, DBSCHEMA C-185). Real callers: authenticated + jwt claims. Rolled back.
--   Staff (hex ids prefixed c0185000): a1 super_admin, a2 catalog_moderator, a3 ops_admin (no catalog.govern). Sellers e1 and e2, owners b1 and b2.
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api'::name, f, 'api.' || f || ' exists') from unnest(array['admin_brands_list', 'admin_brand_detail', 'admin_brand_set_verified']) f;
select is(has_function_privilege(r.rname, f.sig, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.sig)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected),
       (values ('api.admin_brands_list(text, text, int, jsonb)'), ('api.admin_brand_detail(uuid)'), ('api.admin_brand_set_verified(uuid, boolean, text)')) f(sig);
select is(has_function_privilege('authenticated', 'catalog.brand_admin_json(uuid)', 'EXECUTE'), false, 'the read helper has no client grant');

insert into auth.users (id, email)
select u.id::uuid, 'pgt-0185-' || right(u.id, 2) || '@korza.internal'
  from (values ('c0185000-0000-7000-8000-0000000000a1'), ('c0185000-0000-7000-8000-0000000000a2'), ('c0185000-0000-7000-8000-0000000000a3'),
               ('c0185000-0000-7000-8000-0000000000b1'), ('c0185000-0000-7000-8000-0000000000b2')) u(id);
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('c0185000-0000-7000-8000-0000000000a1', 'super_admin'), ('c0185000-0000-7000-8000-0000000000a2', 'catalog_moderator'),
               ('c0185000-0000-7000-8000-0000000000a3', 'ops_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by, created_by) values
  ('c0185000-0000-7000-8000-0000000000e1', 'c0185000-0000-7000-8000-0000000000b1', 'Zz0185 One', 'zz0185-one', 'B', '08', 'approved', now(), 'c0185000-0000-7000-8000-0000000000a1', 'c0185000-0000-7000-8000-0000000000b1'),
  ('c0185000-0000-7000-8000-0000000000e2', 'c0185000-0000-7000-8000-0000000000b2', 'Zz0185 Two', 'zz0185-two', 'B', '08', 'approved', now(), 'c0185000-0000-7000-8000-0000000000a1', 'c0185000-0000-7000-8000-0000000000b2');
insert into catalog.category (id, slug, name, restricted) values ('c0185000-0000-7000-8000-0000000000c1', 'zz0185-cat', 'Zz0185 Cat', false);
insert into catalog.brand (id, name, seller_id, verified) values
  ('c0185000-0000-7000-8000-0000000000d1', 'Zz0185 Clay', 'c0185000-0000-7000-8000-0000000000e1', false),
  ('c0185000-0000-7000-8000-0000000000d2', 'Zz0185 Wood', 'c0185000-0000-7000-8000-0000000000e1', true),
  ('c0185000-0000-7000-8000-0000000000d3', 'Zz0185 Plat%form', null, false);
insert into catalog.product (id, seller_id, category_id, brand_id, title, hsn_code, status) values
  ('c0185000-0000-7000-8000-0000000000f1', 'c0185000-0000-7000-8000-0000000000e1', 'c0185000-0000-7000-8000-0000000000c1', 'c0185000-0000-7000-8000-0000000000d2', 'Zz0185 mug one', '6912', 'published'),
  ('c0185000-0000-7000-8000-0000000000f2', 'c0185000-0000-7000-8000-0000000000e2', 'c0185000-0000-7000-8000-0000000000c1', 'c0185000-0000-7000-8000-0000000000d2', 'Zz0185 mug two', '6912', 'draft');
grant usage on schema catalog, audit to authenticated;
grant select on audit.audit_log to authenticated;
create policy t0185_read on audit.audit_log for select to authenticated using (true);

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_brands_list(null, null, 10, null)$$, 'P0001', 'not_authenticated', 'no token');
select set_config('request.jwt.claims', '{"sub":"c0185000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_brands_list(null, null, 10, null)$$, 'P0001', 'forbidden', 'ops_admin holds no catalog.govern');
select set_config('request.jwt.claims', '{"sub":"c0185000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_brand_set_verified('c0185000-0000-7000-8000-0000000000d1', true, 'Checked the name')$$, 'P0001', 'forbidden', 'aal1 is refused');
select set_config('request.jwt.claims', '{"sub":"c0185000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);

-- list
select is(api.admin_brands_list('zz0185', 'all', 50, null) ->> 'total', '3', 'all three test brands');
select is((api.admin_brands_list('zz0185', 'pending', 50, null) -> 'items' -> 0) ->> 'name', 'Zz0185 Clay', 'pending = a shop''s own, unverified');
select is(jsonb_array_length(api.admin_brands_list('zz0185', 'pending', 50, null) -> 'items'), 1, 'only one is pending');
select is((api.admin_brands_list('zz0185', 'verified', 50, null) -> 'items' -> 0) ->> 'name', 'Zz0185 Wood', 'verified filter');
select is((api.admin_brands_list('zz0185', 'platform', 50, null) -> 'items' -> 0) ->> 'name', 'Zz0185 Plat%form', 'platform filter');
select is(api.admin_brands_list('plat%', 'all', 50, null) ->> 'total', '1', 'a percent sign in the query is literal');
select is(api.admin_brands_list('zz0185 _lay', 'all', 50, null) ->> 'total', '0', 'an underscore is literal');
select is(jsonb_array_length(api.admin_brands_list('zz0185', 'all', 2, null) -> 'items'), 2, 'page of two');
select is(jsonb_array_length(api.admin_brands_list('zz0185', 'all', 2, api.admin_brands_list('zz0185', 'all', 2, null) -> 'next') -> 'items'), 1, 'second page has the rest');
select is(api.admin_brands_list('zz0185', 'all', 2, api.admin_brands_list('zz0185', 'all', 2, null) -> 'next') -> 'next', 'null'::jsonb, 'and no next');
select throws_ok($$select api.admin_brands_list(null, 'bogus', 10, null)$$, 'P0001', 'invalid_input', 'unknown filter');
select throws_ok($$select api.admin_brands_list(null, null, 10, '{"n":"a","id":"x"}')$$, 'P0001', 'invalid_input', 'bad cursor');
select is((api.admin_brand_detail('c0185000-0000-7000-8000-0000000000d2') -> 'brand') ->> 'other_shops', '1', 'one other shop uses the brand');
select is((api.admin_brand_detail('c0185000-0000-7000-8000-0000000000d2') -> 'brand') ->> 'live_products', '1', 'one live product');
select is(jsonb_array_length(api.admin_brand_detail('c0185000-0000-7000-8000-0000000000d2') -> 'products'), 2, 'detail lists the products');
select is(((api.admin_brand_detail('c0185000-0000-7000-8000-0000000000d3') -> 'brand') -> 'owner') ->> 'kind', 'platform', 'platform owner');
select throws_ok($$select api.admin_brand_detail('c0185000-0000-7000-8000-0000000000ff')$$, 'P0001', 'not_found', 'unknown brand');

-- set verified
select throws_ok($$select api.admin_brand_set_verified('c0185000-0000-7000-8000-0000000000d1', true, 'no')$$, 'P0001', 'invalid_input', 'a short reason is refused');
select throws_ok($$select api.admin_brand_set_verified('c0185000-0000-7000-8000-0000000000ff', true, 'Checked the name')$$, 'P0001', 'not_found', 'unknown brand');
select is(api.admin_brand_set_verified('c0185000-0000-7000-8000-0000000000d1', true, 'Checked the name') ->> 'verified', 'true', 'verify');
select is(api.admin_brand_set_verified('c0185000-0000-7000-8000-0000000000d1', true, 'Checked the name') ->> 'verified', 'true', 'verify again is a no-op');
select is((select count(*)::int from audit.audit_log where target_type = 'catalog.brand' and target_id = 'c0185000-0000-7000-8000-0000000000d1' and action = 'catalog.brand.verify'), 1, 'exactly one audit row');
select is(api.admin_brand_set_verified('c0185000-0000-7000-8000-0000000000d2', false, 'Name is a stranger''s mark') ->> 'verified', 'false', 'unverify');
select is((select count(*)::int from audit.audit_log where target_type = 'catalog.brand' and target_id = 'c0185000-0000-7000-8000-0000000000d2' and action = 'catalog.brand.unverify' and reason = 'Name is a stranger''s mark'), 1, 'unverify audit row with reason');
select is(jsonb_array_length(api.admin_brand_detail('c0185000-0000-7000-8000-0000000000d2') -> 'history'), 1, 'history shows it');
select is(((api.admin_brand_detail('c0185000-0000-7000-8000-0000000000d2') -> 'history') -> 0) ->> 'by_you', 'true', 'by_you flag');

select * from finish();
rollback;
