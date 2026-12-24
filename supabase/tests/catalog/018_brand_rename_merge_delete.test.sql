-- pgTAP: admin brand rename, merge, delete (migration 0251, DBSCHEMA C-254). Rolled back.
--   Staff (c0251000-...): a1 super_admin, a2 catalog_moderator, a3 ops_admin (no catalog.govern). Sellers e1, e2 (owners b1, b2).
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api'::name, f, 'api.' || f || ' exists') from unnest(array['admin_brand_rename', 'admin_brand_merge', 'admin_brand_delete']) f;
select is(has_function_privilege(r.rname, f.sig, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.sig)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected),
       (values ('api.admin_brand_rename(uuid, text, text)'), ('api.admin_brand_merge(uuid, uuid, text)'), ('api.admin_brand_delete(uuid, text)')) f(sig);

insert into auth.users (id, email)
select u.id::uuid, 'pgt-0251-' || right(u.id, 2) || '@korza.internal'
  from (values ('c0251000-0000-7000-8000-0000000000a1'), ('c0251000-0000-7000-8000-0000000000a2'), ('c0251000-0000-7000-8000-0000000000a3'),
               ('c0251000-0000-7000-8000-0000000000b1'), ('c0251000-0000-7000-8000-0000000000b2')) u(id);
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('c0251000-0000-7000-8000-0000000000a1', 'super_admin'), ('c0251000-0000-7000-8000-0000000000a2', 'catalog_moderator'),
               ('c0251000-0000-7000-8000-0000000000a3', 'ops_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by, created_by) values
  ('c0251000-0000-7000-8000-0000000000e1', 'c0251000-0000-7000-8000-0000000000b1', 'Zz0251 One', 'zz0251-one', 'B', '08', 'approved', now(), 'c0251000-0000-7000-8000-0000000000a1', 'c0251000-0000-7000-8000-0000000000b1'),
  ('c0251000-0000-7000-8000-0000000000e2', 'c0251000-0000-7000-8000-0000000000b2', 'Zz0251 Two', 'zz0251-two', 'B', '08', 'approved', now(), 'c0251000-0000-7000-8000-0000000000a1', 'c0251000-0000-7000-8000-0000000000b2');
insert into catalog.category (id, slug, name, restricted) values ('c0251000-0000-7000-8000-0000000000c1', 'zz0251-cat', 'Zz0251 Cat', false);
insert into catalog.brand (id, name, seller_id, verified) values
  ('c0251000-0000-7000-8000-0000000000d1', 'Zz0251 Clay', 'c0251000-0000-7000-8000-0000000000e1', false),
  ('c0251000-0000-7000-8000-0000000000d2', 'Zz0251 Wood', 'c0251000-0000-7000-8000-0000000000e1', true),
  ('c0251000-0000-7000-8000-0000000000d3', 'Zz0251 Plat', null, false),
  ('c0251000-0000-7000-8000-0000000000d4', 'Zz0251 Unused', 'c0251000-0000-7000-8000-0000000000e2', false),
  ('c0251000-0000-7000-8000-0000000000d5', 'Zz0251 Cloth', 'c0251000-0000-7000-8000-0000000000e2', false);
insert into catalog.product (id, seller_id, category_id, brand_id, title, hsn_code, status) values
  ('c0251000-0000-7000-8000-0000000000f1', 'c0251000-0000-7000-8000-0000000000e1', 'c0251000-0000-7000-8000-0000000000c1', 'c0251000-0000-7000-8000-0000000000d1', 'Zz0251 mug one', '6912', 'published'),
  ('c0251000-0000-7000-8000-0000000000f2', 'c0251000-0000-7000-8000-0000000000e2', 'c0251000-0000-7000-8000-0000000000c1', 'c0251000-0000-7000-8000-0000000000d2', 'Zz0251 mug two', '6912', 'draft'),
  ('c0251000-0000-7000-8000-0000000000f3', 'c0251000-0000-7000-8000-0000000000e2', 'c0251000-0000-7000-8000-0000000000c1', 'c0251000-0000-7000-8000-0000000000d5', 'Zz0251 mug three', '6912', 'draft');
insert into catalog.media (id, owner_type, owner_id, kind, storage_path) values
  ('c0251000-0000-7000-8000-0000000000aa', 'brand', 'c0251000-0000-7000-8000-0000000000d4', 'image', 'zz0251/logo.webp');
grant usage on schema catalog, audit to authenticated;
grant select on audit.audit_log, catalog.brand, catalog.product to authenticated;
create policy t0251_read on audit.audit_log for select to authenticated using (true);

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_brand_rename('c0251000-0000-7000-8000-0000000000d1', 'New name', 'Spelling fix')$$, 'P0001', 'not_authenticated', 'rename: no token');
select set_config('request.jwt.claims', '{"sub":"c0251000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_brand_rename('c0251000-0000-7000-8000-0000000000d1', 'New name', 'Spelling fix')$$, 'P0001', 'forbidden', 'rename: ops_admin');
select throws_ok($$select api.admin_brand_merge('c0251000-0000-7000-8000-0000000000d1', 'c0251000-0000-7000-8000-0000000000d2', 'Same brand')$$, 'P0001', 'forbidden', 'merge: ops_admin');
select throws_ok($$select api.admin_brand_delete('c0251000-0000-7000-8000-0000000000d3', 'Not needed')$$, 'P0001', 'forbidden', 'delete: ops_admin');
select set_config('request.jwt.claims', '{"sub":"c0251000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_brand_delete('c0251000-0000-7000-8000-0000000000d3', 'Not needed')$$, 'P0001', 'forbidden', 'delete: aal1 refused');
select set_config('request.jwt.claims', '{"sub":"c0251000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);

-- rename
select throws_ok($$select api.admin_brand_rename('c0251000-0000-7000-8000-0000000000d1', 'New name', 'no')$$, 'P0001', 'invalid_input', 'rename: short reason');
select throws_ok($$select api.admin_brand_rename('c0251000-0000-7000-8000-0000000000d1', 'x', 'Spelling fix')$$, 'P0001', 'invalid_input', 'rename: one character');
select throws_ok($$select api.admin_brand_rename('c0251000-0000-7000-8000-0000000000ff', 'New name', 'Spelling fix')$$, 'P0001', 'not_found', 'rename: unknown');
select throws_ok($$select api.admin_brand_rename('c0251000-0000-7000-8000-0000000000d1', '  zz0251   WOOD ', 'Spelling fix')$$, 'P0001', 'brand_name_taken', 'rename: taken ignoring case and spacing');
select is(api.admin_brand_rename('c0251000-0000-7000-8000-0000000000d1', '  Zz0251   Clay Works ', 'Spelling fix') ->> 'name', 'Zz0251 Clay Works', 'rename: spaces collapsed');
select is((select array(select jsonb_object_keys(api.admin_brand_rename('c0251000-0000-7000-8000-0000000000d1', 'Zz0251 Clay Works', 'Spelling fix')) order by 1)),
          array['id', 'live_products', 'name', 'other_shops', 'owner', 'products', 'verified'], 'rename: the answer is the brand read shape');
select is((select count(*)::int from audit.audit_log where target_id = 'c0251000-0000-7000-8000-0000000000d1' and action = 'catalog.brand.rename'), 1, 'rename: one audit row, none for the same name');
select is((select before ->> 'name' || '>' || (after ->> 'name') from audit.audit_log where target_id = 'c0251000-0000-7000-8000-0000000000d1' and action = 'catalog.brand.rename'), 'Zz0251 Clay>Zz0251 Clay Works', 'rename: before and after');
select is(api.admin_brand_rename('c0251000-0000-7000-8000-0000000000d1', 'ZZ0251 CLAY WORKS', 'Case only') ->> 'name', 'ZZ0251 CLAY WORKS', 'rename: a case-only change of its own name is allowed');

-- merge
select throws_ok($$select api.admin_brand_merge('c0251000-0000-7000-8000-0000000000d1', 'c0251000-0000-7000-8000-0000000000d1', 'Same brand')$$, 'P0001', 'invalid_input', 'merge: itself');
select throws_ok($$select api.admin_brand_merge('c0251000-0000-7000-8000-0000000000d1', 'c0251000-0000-7000-8000-0000000000d2', 'x')$$, 'P0001', 'invalid_input', 'merge: short reason');
select throws_ok($$select api.admin_brand_merge('c0251000-0000-7000-8000-0000000000d1', 'c0251000-0000-7000-8000-0000000000ff', 'Same brand')$$, 'P0001', 'not_found', 'merge: unknown target');
select throws_ok($$select api.admin_brand_merge('c0251000-0000-7000-8000-0000000000ff', 'c0251000-0000-7000-8000-0000000000d2', 'Same brand')$$, 'P0001', 'not_found', 'merge: unknown source');
-- d5 (shop two, unverified) products cannot move to d1 (shop one, unverified)
select throws_ok($$select api.admin_brand_merge('c0251000-0000-7000-8000-0000000000d5', 'c0251000-0000-7000-8000-0000000000d1', 'Same brand')$$, 'P0001', 'brand_not_shared', 'merge: not into another shop''s private brand');
-- d1 (shop one) into d2 (verified, shop one): allowed
select is(api.admin_brand_merge('c0251000-0000-7000-8000-0000000000d1', 'c0251000-0000-7000-8000-0000000000d2', 'Same brand') ->> 'moved', '1', 'merge: one product moved');
select is((select array(select jsonb_object_keys(api.admin_brand_merge('c0251000-0000-7000-8000-0000000000d5', 'c0251000-0000-7000-8000-0000000000d3', 'Same brand')) order by 1)), array['brand', 'moved'], 'merge: answer key set (into a platform brand)');
reset role;
select is((select brand_id from catalog.product where id = 'c0251000-0000-7000-8000-0000000000f1'), 'c0251000-0000-7000-8000-0000000000d2'::uuid, 'merge: the product now holds the target brand');
select is((select title from catalog.product where id = 'c0251000-0000-7000-8000-0000000000f1'), 'Zz0251 mug one', 'merge: product text untouched');
select is(exists (select 1 from catalog.brand where id = 'c0251000-0000-7000-8000-0000000000d1'), false, 'merge: the source brand is gone');
set local role authenticated;
select is((select after ->> 'moved_products' from audit.audit_log where target_id = 'c0251000-0000-7000-8000-0000000000d2' and action = 'catalog.brand.merge'), '1', 'merge: audit row on the surviving brand');
select is((select before ->> 'removed_name' from audit.audit_log where target_id = 'c0251000-0000-7000-8000-0000000000d2' and action = 'catalog.brand.merge'), 'ZZ0251 CLAY WORKS', 'merge: names the removed brand');

-- delete
select throws_ok($$select api.admin_brand_delete('c0251000-0000-7000-8000-0000000000d2', 'Not needed')$$, 'P0001', 'brand_in_use', 'delete: a brand with products is refused');
select throws_ok($$select api.admin_brand_delete('c0251000-0000-7000-8000-0000000000d4', 'Not needed')$$, 'P0001', 'brand_in_use', 'delete: a brand with a media row is refused');
select throws_ok($$select api.admin_brand_delete('c0251000-0000-7000-8000-0000000000d3', 'x')$$, 'P0001', 'invalid_input', 'delete: short reason');
select throws_ok($$select api.admin_brand_delete('c0251000-0000-7000-8000-0000000000ff', 'Not needed')$$, 'P0001', 'not_found', 'delete: unknown');
select is(exists (select 1 from catalog.brand where id = 'c0251000-0000-7000-8000-0000000000d5'), false, 'merge removed d5');
select throws_ok($$select api.admin_brand_delete('c0251000-0000-7000-8000-0000000000d3', 'Not needed')$$, 'P0001', 'brand_in_use', 'delete: d3 now holds the merged product');
reset role;
insert into catalog.brand (id, name, seller_id, verified) values ('c0251000-0000-7000-8000-0000000000d6', 'Zz0251 Lonely', null, false);
set local role authenticated;
select is((select array(select jsonb_object_keys(api.admin_brand_delete('c0251000-0000-7000-8000-0000000000d6', 'Not needed')) order by 1)), array['deleted', 'name'], 'delete: unused brand, answer key set');
select is(exists (select 1 from catalog.brand where id = 'c0251000-0000-7000-8000-0000000000d6'), false, 'delete: gone');
select is((select count(*)::int from audit.audit_log where target_id = 'c0251000-0000-7000-8000-0000000000d6' and action = 'catalog.brand.delete' and reason = 'Not needed'), 1, 'delete: one audit row with the reason');
select ok(not exists (select 1 from audit.audit_log a where a.action like 'catalog.brand.%' and a.at >= now() and (coalesce(a.after, '{}'::jsonb) || coalesce(a.before, '{}'::jsonb)) ?| array['phone', 'email', 'user_id']), 'no audit row holds a personal key');

select * from finish();
rollback;
