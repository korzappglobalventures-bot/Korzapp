-- pgTAP: seller brand rename and delete (migration 0235, DBSCHEMA C-238). Rolled back. Ids prefixed 26.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('52610000-0000-7000-8000-000000000001', '0a261000-0000-7000-8000-0000000000a1', 'Bnd 1', 'Bnd 1 Pvt Ltd', 'bnd-s1', 'A', '08AAAAA2611A1Z5', '08', 'approved', 'enabled', now(), '0a261000-0000-7000-8000-0000000000a9'),
  ('52610000-0000-7000-8000-000000000002', '0a261000-0000-7000-8000-0000000000a2', 'Bnd 2', 'Bnd 2 Pvt Ltd', 'bnd-s2', 'A', '08AAAAA2612A1Z5', '08', 'approved', 'enabled', now(), '0a261000-0000-7000-8000-0000000000a9');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a261000-0000-7000-8000-0000000000a1', '52610000-0000-7000-8000-000000000001'), ('0a261000-0000-7000-8000-0000000000a2', '52610000-0000-7000-8000-000000000002')) u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into catalog.category (id, slug, name, path) values ('72610000-0000-7000-8000-000000000001', 'bnd-cat', 'Bnd Category', 'bnd-cat');
insert into catalog.brand (id, name, seller_id, verified) values
  ('b2610000-0000-7000-8000-000000000001', 'Mine Free', '52610000-0000-7000-8000-000000000001', false),
  ('b2610000-0000-7000-8000-000000000002', 'Mine Used', '52610000-0000-7000-8000-000000000001', false),
  ('b2610000-0000-7000-8000-000000000003', 'Mine Verified', '52610000-0000-7000-8000-000000000001', true),
  ('b2610000-0000-7000-8000-000000000004', 'Theirs', '52610000-0000-7000-8000-000000000002', false),
  ('b2610000-0000-7000-8000-000000000005', 'Platform One', null, true);
insert into catalog.product (id, seller_id, category_id, brand_id, title, hsn_code, status) values
  ('d2610000-0000-7000-8000-000000000001', '52610000-0000-7000-8000-000000000001', '72610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000002', 'Pot', '6913', 'draft');

select is(has_function_privilege('anon', 'api.seller_rename_brand(uuid,uuid,text,text)', 'EXECUTE'), false, 'anon cannot rename');
select is(has_function_privilege('anon', 'api.seller_delete_brand(uuid,uuid,text)', 'EXECUTE'), false, 'anon cannot delete');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a261000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
insert into res select 'mine', api.seller_my_brands('52610000-0000-7000-8000-000000000001');
select throws_ok($$select api.seller_my_brands('52610000-0000-7000-8000-000000000002')$$, 'P0001', 'not_found', 'another shop: not_found');
select throws_ok($$select api.seller_rename_brand('52610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000001', 'x', 'k1')$$, 'P0001', 'invalid_input', 'one character refused');
select throws_ok($$select api.seller_rename_brand('52610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000001', 'Fine', null)$$, 'P0001', 'invalid_input', 'key required');
select throws_ok($$select api.seller_rename_brand('52610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000004', 'Fine', 'k1')$$, 'P0001', 'not_found', 'another shop''s brand: not_found');
select throws_ok($$select api.seller_rename_brand('52610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000005', 'Fine', 'k1')$$, 'P0001', 'not_found', 'platform brand: not_found');
select throws_ok($$select api.seller_rename_brand('52610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000003', 'Fine', 'k1')$$, 'P0001', 'brand_verified', 'verified brand: refused');
select throws_ok($$select api.seller_rename_brand('52610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000001', '  theirs ', 'k1')$$, 'P0001', 'brand_name_taken', 'name held by another shop (ignoring case and spacing)');
select throws_ok($$select api.seller_rename_brand('52610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000001', 'platform  one', 'k1')$$, 'P0001', 'brand_name_taken', 'name held by a platform brand');
insert into res select 'rn', api.seller_rename_brand('52610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000002', '  Mine   Renamed ', 'k2');
select throws_ok($$select api.seller_delete_brand('52610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000002', 'k3')$$, 'P0001', 'brand_in_use', 'a brand in use cannot be deleted');
select throws_ok($$select api.seller_delete_brand('52610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000003', 'k3')$$, 'P0001', 'brand_verified', 'verified: refused');
select throws_ok($$select api.seller_delete_brand('52610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000004', 'k3')$$, 'P0001', 'not_found', 'another shop: not_found');
insert into res select 'del', api.seller_delete_brand('52610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000001', 'k4');
insert into res select 'delreplay', api.seller_delete_brand('52610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000001', 'k4');
reset role;

select is((select r -> 0 ->> 'products' from res where tag = 'mine' ), '0', 'unused brand counted 0');
select is((select jsonb_array_length(r) from res where tag = 'mine'), 3, 'only the shop''s own brands listed');
select is((select name from catalog.brand where id = 'b2610000-0000-7000-8000-000000000002'), 'Mine Renamed', 'renamed, spacing cleaned');
select is((select verified from catalog.brand where id = 'b2610000-0000-7000-8000-000000000002'), false, 'rename does not touch verified');
select is((select brand_id::text from catalog.product where id = 'd2610000-0000-7000-8000-000000000001'), 'b2610000-0000-7000-8000-000000000002', 'the product keeps its brand');
select is((select count(*)::int from catalog.brand where id = 'b2610000-0000-7000-8000-000000000001'), 0, 'unused brand deleted');
select is((select r ->> 'deleted' from res where tag = 'del'), 'true', 'delete answer');
select is((select count(*)::int from audit.audit_log where action in ('catalog.brand.rename', 'catalog.brand.delete') and target_id like 'b2610000%'), 2, 'one audit row each');

-- a commission batch pointing at the brand also blocks deletion
insert into catalog.brand (id, name, seller_id, verified) values ('b2610000-0000-7000-8000-000000000006', 'Batched', '52610000-0000-7000-8000-000000000001', false);
insert into pricing.commission_batch (kind, target_id, proposed_bps, reason, created_by) values ('brand', 'b2610000-0000-7000-8000-000000000006', 100, 'test batch', '0a261000-0000-7000-8000-0000000000a9');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a261000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.seller_delete_brand('52610000-0000-7000-8000-000000000001', 'b2610000-0000-7000-8000-000000000006', 'k5')$$, 'P0001', 'brand_in_use', 'a commission batch blocks deletion');
reset role;

select * from finish();
rollback;
