-- pgTAP: a live product's photo file cannot be deleted through storage (migration 0095, DBSCHEMA C-97): catalog.media_in_live_use and the product_media_delete policy.
-- Ids are hex uuids prefixed 95. S1 owner o1. P1 published, P2 draft, P3 paused. Fixtures roll back.
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('catalog', 'media_in_live_use', array['text'], 'the helper exists');
select is(has_function_privilege('anon', 'catalog.media_in_live_use(text)', 'EXECUTE'), false, 'anon cannot call it');
select is(has_function_privilege('authenticated', 'catalog.media_in_live_use(text)', 'EXECUTE'), true, 'authenticated can (a policy runs as the caller)');
select ok(exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'product_media_delete' and qual like '%media_in_live_use%'), 'the delete policy asks the helper');

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('56950000-0000-7000-8000-000000000001', '0a950000-0000-7000-8000-0000000000a1', 'Med 1', 'Med 1 Pvt Ltd', 'med-s1', 'A', '08AAAAA9501A1Z5', '08', 'approved', 'enabled', now(), '0a950000-0000-7000-8000-0000000000a2');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select '0a950000-0000-7000-8000-0000000000a1'::uuid, r.id, '56950000-0000-7000-8000-000000000001'::uuid, '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'seller_owner';
insert into catalog.category (id, slug, name, path) values ('76950000-0000-7000-8000-000000000001', 'med-cat', 'Med Category', 'med-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('d6950000-0000-7000-8000-00000000000' || v.n)::uuid, '56950000-0000-7000-8000-000000000001', '76950000-0000-7000-8000-000000000001', 'Med ' || v.n, '6913', v.s
  from (values (1, 'published'), (2, 'draft'), (3, 'paused')) as v(n, s);
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, status, position)
select ('b6950000-0000-7000-8000-00000000000' || n)::uuid, 'product', ('d6950000-0000-7000-8000-00000000000' || n)::uuid, 'image',
       'product-media/sellers/56950000-0000-7000-8000-000000000001/products/e6950000-0000-7000-8000-00000000000' || n || '.webp', 'ready', 0
  from generate_series(1, 3) n;
insert into storage.objects (bucket_id, name)
select 'product-media', 'sellers/56950000-0000-7000-8000-000000000001/products/e6950000-0000-7000-8000-00000000000' || n || '.webp' from generate_series(1, 4) n;

select is(catalog.media_in_live_use('sellers/56950000-0000-7000-8000-000000000001/products/e6950000-0000-7000-8000-000000000001.webp'), true, 'a published product photo is in live use');
select is(catalog.media_in_live_use('sellers/56950000-0000-7000-8000-000000000001/products/e6950000-0000-7000-8000-000000000002.webp'), false, 'a draft product photo is not');
select is(catalog.media_in_live_use('sellers/56950000-0000-7000-8000-000000000001/products/e6950000-0000-7000-8000-000000000003.webp'), false, 'a paused product photo is not');
select is(catalog.media_in_live_use('sellers/56950000-0000-7000-8000-000000000001/products/e6950000-0000-7000-8000-000000000004.webp'), false, 'an unreferenced file is not');

create temp table gone (name text);
grant all on gone to authenticated;
-- the real policy: delete through storage as the owner (the storage API sets this flag; direct deletes are otherwise blocked by a trigger)
set local storage.allow_delete_query = 'true';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a950000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
with d as (delete from storage.objects where bucket_id = 'product-media' and name like 'sellers/56950000-0000-7000-8000-000000000001/products/e6950000-0000-7000-8000-00000000000%' returning name)
  insert into gone select name from d;
reset role;
select is((select count(*)::int from storage.objects where bucket_id = 'product-media' and name = 'sellers/56950000-0000-7000-8000-000000000001/products/e6950000-0000-7000-8000-000000000001.webp'), 1, 'the live photo file is still there');
select is((select count(*)::int from storage.objects where bucket_id = 'product-media' and name like 'sellers/56950000-0000-7000-8000-000000000001/products/e6950000-0000-7000-8000-00000000000%'), 1, 'and it is the only file left: draft, paused and unreferenced files were deletable');

select * from finish();
rollback;
