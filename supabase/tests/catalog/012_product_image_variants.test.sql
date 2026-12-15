-- pgTAP: product photo variants (migration 0117, DBSCHEMA C-121): the name shapes, storage policies, the add RPC's variant check, remove / reorder with variants,
-- the live guard on variant files, the orphan sweep rule. Ids are hex uuids prefixed a7. S1 owner o1, S2 owner o2, agent ag1. Fixtures roll back.
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('56a70000-0000-7000-8000-000000000001', '0aa70000-0000-7000-8000-0000000000a1', 'Var 1', 'Var 1 Pvt Ltd', 'var-s1', 'A', '08AAAAA9701A1Z5', '08', 'approved', 'enabled', now(), '0aa70000-0000-7000-8000-0000000000a2'),
       ('56a70000-0000-7000-8000-000000000002', '0aa70000-0000-7000-8000-0000000000b1', 'Var 2', 'Var 2 Pvt Ltd', 'var-s2', 'A', '08AAAAA9702A1Z5', '08', 'approved', 'enabled', now(), '0aa70000-0000-7000-8000-0000000000a2');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0aa70000-0000-7000-8000-0000000000a1', 'seller_owner', '56a70000-0000-7000-8000-000000000001'), ('0aa70000-0000-7000-8000-0000000000b1', 'seller_owner', '56a70000-0000-7000-8000-000000000002'),
               ('0aa70000-0000-7000-8000-0000000000d1', 'seller_delivery_agent', '56a70000-0000-7000-8000-000000000001')) as u(uid, code, sid)
  join identity.role r on r.code = u.code;
insert into catalog.category (id, slug, name, path) values ('76a70000-0000-7000-8000-000000000001', 'var-cat', 'Var Category', 'var-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d6a70000-0000-7000-8000-000000000001', '56a70000-0000-7000-8000-000000000001', '76a70000-0000-7000-8000-000000000001', 'Var Draft', '6913', 'draft'),
  ('d6a70000-0000-7000-8000-000000000002', '56a70000-0000-7000-8000-000000000001', '76a70000-0000-7000-8000-000000000001', 'Var Live', '6913', 'published');

-- the published product's photo: original with variants, all three files present
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, status, position)
values ('b6a70000-0000-7000-8000-000000000002', 'product', 'd6a70000-0000-7000-8000-000000000002', 'image', 'product-media/sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2_640-1280-1450.webp', 'ready', 0);
insert into storage.objects (bucket_id, name) values
  ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2_640-1280-1450.webp'),
  ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2-640.webp'),
  ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2-1280.webp'),
  -- a removed draft photo: only its files are left
  ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000c3_640-900.webp'),
  ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000c3-640.webp'),
  -- draft photo to add: original with two variants, one with a missing variant, one with a variant as wide as the original
  ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d1_640-1280-1450.webp'),
  ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d1-640.webp'),
  ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d1-1280.webp'),
  ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d2_640-1280-1450.webp'),
  ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d2-640.webp'),
  ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d3_640-640.webp'),
  ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d3-640.webp'),
  ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d4.webp');

-- ---------- the base of a name ----------
select is(catalog.product_media_base('sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2.webp'), 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2', 'base: a plain photo');
select is(catalog.product_media_base('sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2_640-1280-1450.webp'), 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2', 'base: an original with variants');
select is(catalog.product_media_base('sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2-640.webp'), 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2', 'base: a variant file');
select is(catalog.product_media_base('sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2_640.webp'), null, 'base: a flag with one number is not a name');
select is(catalog.product_media_base('sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2-64.webp'), null, 'base: a two digit variant is not a name');
select is(catalog.product_media_base('sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2_1-2-3-4.webp'), null, 'base: a flag with four numbers is not a name');
select is(catalog.product_media_base('other/x.webp'), null, 'base: anything else is null');
select is(has_function_privilege('authenticated', 'catalog.product_media_base(text)', 'EXECUTE'), false, 'the helper is internal');

-- ---------- storage policies ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0aa70000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select lives_ok($$insert into storage.objects (bucket_id, name) values ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000e1.webp')$$, 'owner uploads a plain photo');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000e2-640.webp')$$, 'owner uploads a variant file');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000e2_640-1280-1450.webp')$$, 'owner uploads a flagged original');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000e3-64.webp')$$, '42501', null, 'a two digit variant is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000e3_640.webp')$$, '42501', null, 'a one number flag is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000e3-640.png')$$, '42501', null, 'another extension is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-media', 'sellers/56a70000-0000-7000-8000-000000000002/products/e6a70000-0000-7000-8000-0000000000e4-640.webp')$$, '42501', null, 'a variant in another seller folder is refused');
select set_config('request.jwt.claims', '{"sub":"0aa70000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-media', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000e5-640.webp')$$, '42501', null, 'a delivery agent cannot upload a variant');

-- ---------- the add RPC ----------
select set_config('request.jwt.claims', '{"sub":"0aa70000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is(api.seller_add_product_image('d6a70000-0000-7000-8000-000000000001', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d1_640-1280-1450.webp', 'Vase', 'v-1') -> 'images' -> 0 ->> 'path',
          'product-media/sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d1_640-1280-1450.webp', 'a flagged original with its variants present is recorded under its own name');
select throws_ok($$select api.seller_add_product_image('d6a70000-0000-7000-8000-000000000001', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d2_640-1280-1450.webp', null, 'v-2')$$, 'P0001', 'invalid_input', 'a listed variant that is not in storage is refused');
select throws_ok($$select api.seller_add_product_image('d6a70000-0000-7000-8000-000000000001', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d3_640-640.webp', null, 'v-3')$$, 'P0001', 'invalid_input', 'a variant as wide as the original is refused');
select throws_ok($$select api.seller_add_product_image('d6a70000-0000-7000-8000-000000000001', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d1-640.webp', null, 'v-4')$$, 'P0001', 'invalid_input', 'a variant file cannot be recorded on its own');
select is(api.seller_add_product_image('d6a70000-0000-7000-8000-000000000001', 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d4.webp', null, 'v-5') -> 'images' -> 1 ->> 'position', '1', 'an old plain name still works');

-- remove (the row), reorder: unchanged RPCs with variants present
select is(jsonb_array_length(api.seller_reorder_product_images('d6a70000-0000-7000-8000-000000000001',
  array[(select (i->>'id')::uuid from jsonb_array_elements(api.seller_get_product('d6a70000-0000-7000-8000-000000000001') -> 'images') i where i->>'path' like '%d4.webp'), (select (i->>'id')::uuid from jsonb_array_elements(api.seller_get_product('d6a70000-0000-7000-8000-000000000001') -> 'images') i where i->>'path' ~ 'd1_640')], 'var-key-6') -> 'images'), 2, 'reorder works with a flagged photo');
select is(jsonb_array_length(api.seller_remove_product_image((select (i->>'id')::uuid from jsonb_array_elements(api.seller_get_product('d6a70000-0000-7000-8000-000000000001') -> 'images') i where i->>'path' ~ 'd1_640'), 'var-key-7') -> 'images'), 1, 'remove drops the flagged photo row');

-- the client then deletes the original and its variants: allowed for a draft product's files
reset role;
set local storage.allow_delete_query = 'true';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0aa70000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
create temp table gone (name text);
grant all on gone to authenticated;
with d as (delete from storage.objects where bucket_id = 'product-media' and name like 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d1%' returning name) insert into gone select name from d;
select is((select count(*)::int from gone), 3, 'the removed photo and both variants are deletable');

-- ---------- the live guard covers variants ----------
reset role;
select is(catalog.media_in_live_use('sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2_640-1280-1450.webp'), true, 'guard: the live original');
select is(catalog.media_in_live_use('sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2-640.webp'), true, 'guard: a live 640 variant');
select is(catalog.media_in_live_use('sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2-1280.webp'), true, 'guard: a live 1280 variant');
select is(catalog.media_in_live_use('sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000c3-640.webp'), false, 'guard: a variant of an unreferenced photo is not');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0aa70000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
delete from gone;
with d as (delete from storage.objects where bucket_id = 'product-media' and name like 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2%' returning name) insert into gone select name from d;
select is((select count(*)::int from gone), 0, 'the owner cannot delete the live photo or its variants through storage');
reset role;
select is((select count(*)::int from storage.objects where bucket_id = 'product-media' and name like 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2%'), 3, 'all three live files are still there');

-- ---------- the orphan sweep ----------
select is((select referenced from platform.storage_sweep_objects('product-media', 7) where name = 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2-640.webp'), true, 'sweep: a variant of a referenced photo is referenced');
select is((select referenced from platform.storage_sweep_objects('product-media', 7) where name = 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000a2_640-1280-1450.webp'), true, 'sweep: the referenced original is referenced');
select is((select referenced from platform.storage_sweep_objects('product-media', 7) where name = 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000c3-640.webp'), false, 'sweep: a variant of a removed photo is not referenced');
select is((select referenced from platform.storage_sweep_objects('product-media', 7) where name = 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000c3_640-900.webp'), false, 'sweep: the removed original is not referenced');
select is((select referenced from platform.storage_sweep_objects('product-media', 7) where name = 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000d4.webp'), true, 'sweep: an old plain photo recorded on a product is referenced');
select is((select referenced from platform.storage_sweep_objects('product-media', 7) where name = 'sellers/56a70000-0000-7000-8000-000000000001/products/e6a70000-0000-7000-8000-0000000000e1.webp'), false, 'sweep: an unrecorded plain upload is not referenced');
select throws_ok($$select count(*) from platform.storage_sweep_objects('kyc-documents', 7)$$, 'P0001', 'bucket_not_allowed', 'sweep: a bucket outside the allowlist is still refused');
select throws_ok($$select count(*) from platform.storage_sweep_objects('maker-evidence', 7)$$, 'P0001', 'bucket_not_allowed', 'sweep: maker evidence is still refused');

select * from finish();
rollback;
