-- pgTAP: product photo order (migration 0075, DBSCHEMA C-76): api.seller_reorder_product_images.
-- Ids are hex uuids prefixed 76. S1 owner o1, S2 owner o2. Fixtures roll back.
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5e760000-0000-7000-8000-000000000001', '0a760000-0000-7000-8000-000000000001', 'Img One', 'pgt-img-one', 'B', '08', 'approved', now(), '0a760000-0000-7000-8000-0000000000a9'),
  ('5e760000-0000-7000-8000-000000000002', '0a760000-0000-7000-8000-000000000002', 'Img Two', 'pgt-img-two', 'B', '08', 'approved', now(), '0a760000-0000-7000-8000-0000000000a9');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a760000-0000-7000-8000-000000000001', '5e760000-0000-7000-8000-000000000001'), ('0a760000-0000-7000-8000-000000000002', '5e760000-0000-7000-8000-000000000002')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into catalog.category (id, slug, name) values ('ca760000-0000-7000-8000-000000000001', 'pgt-img-cat', 'Img Category');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d5760000-0000-7000-8000-000000000001', '5e760000-0000-7000-8000-000000000001', 'ca760000-0000-7000-8000-000000000001', 'Img product', '6912', 'draft'),
  ('d5760000-0000-7000-8000-000000000002', '5e760000-0000-7000-8000-000000000001', 'ca760000-0000-7000-8000-000000000001', 'Img live', '6912', 'published');
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, position, status)
select ('b5760000-0000-7000-8000-00000000000' || n)::uuid, 'product', 'd5760000-0000-7000-8000-000000000001', 'image',
       'product-media/sellers/5e760000-0000-7000-8000-000000000001/products/a576000' || n || '-0000-7000-8000-000000000001.webp', n - 1, 'ready' from generate_series(1, 3) n;
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, position, status) values
  ('b5760000-0000-7000-8000-0000000000f1', 'product', 'd5760000-0000-7000-8000-000000000002', 'image', 'product-media/x/live.webp', 0, 'ready');

select has_function('api', 'seller_reorder_product_images', array['uuid','uuid[]','text'], 'the RPC exists');
select is(has_function_privilege('anon', 'api.seller_reorder_product_images(uuid,uuid[],text)', 'EXECUTE'), false, 'anon cannot call it');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a760000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.seller_get_product('d5760000-0000-7000-8000-000000000001') -> 'images' -> 0 ->> 'id', 'b5760000-0000-7000-8000-000000000001', 'the first photo is the main one');
select is(api.seller_reorder_product_images('d5760000-0000-7000-8000-000000000001',
  array['b5760000-0000-7000-8000-000000000003', 'b5760000-0000-7000-8000-000000000001', 'b5760000-0000-7000-8000-000000000002']::uuid[], 'k-reorder-1') -> 'images' -> 0 ->> 'id',
  'b5760000-0000-7000-8000-000000000003', 'the new first photo is the main one');
select is(api.seller_get_product('d5760000-0000-7000-8000-000000000001') -> 'images' -> 2 ->> 'id', 'b5760000-0000-7000-8000-000000000002', 'and the order is saved');
select is(api.seller_reorder_product_images('d5760000-0000-7000-8000-000000000001',
  array['b5760000-0000-7000-8000-000000000003', 'b5760000-0000-7000-8000-000000000001', 'b5760000-0000-7000-8000-000000000002']::uuid[], 'k-reorder-1') -> 'images' -> 0 ->> 'id',
  'b5760000-0000-7000-8000-000000000003', 'the same key replays');
select throws_ok($$select api.seller_reorder_product_images('d5760000-0000-7000-8000-000000000001', array['b5760000-0000-7000-8000-000000000001']::uuid[], 'k-reorder-2')$$, 'P0001', 'invalid_input', 'a missing photo is refused');
select throws_ok($$select api.seller_reorder_product_images('d5760000-0000-7000-8000-000000000001', array['b5760000-0000-7000-8000-000000000001','b5760000-0000-7000-8000-000000000001','b5760000-0000-7000-8000-000000000002']::uuid[], 'k-reorder-3')$$, 'P0001', 'invalid_input', 'a repeated photo is refused');
select throws_ok($$select api.seller_reorder_product_images('d5760000-0000-7000-8000-000000000001', array['b5760000-0000-7000-8000-000000000001','b5760000-0000-7000-8000-000000000002','b5760000-0000-7000-8000-0000000000f1']::uuid[], 'k-reorder-4')$$, 'P0001', 'invalid_input', 'a photo of another product is refused');
select throws_ok($$select api.seller_reorder_product_images('d5760000-0000-7000-8000-000000000001', array[]::uuid[], 'k-reorder-5')$$, 'P0001', 'invalid_input', 'an empty list is refused');
select throws_ok($$select api.seller_reorder_product_images('d5760000-0000-7000-8000-000000000002', array['b5760000-0000-7000-8000-0000000000f1']::uuid[], 'k-reorder-6')$$, 'P0001', 'not_editable', 'a published product cannot be reordered');
select set_config('request.jwt.claims', '{"sub":"0a760000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.seller_reorder_product_images('d5760000-0000-7000-8000-000000000001', array['b5760000-0000-7000-8000-000000000003','b5760000-0000-7000-8000-000000000001','b5760000-0000-7000-8000-000000000002']::uuid[], 'k-reorder-7')$$, 'P0001', 'not_found', 'another seller cannot reorder it');
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.seller_reorder_product_images('d5760000-0000-7000-8000-000000000001', array['b5760000-0000-7000-8000-000000000003']::uuid[], 'k-reorder-8')$$, 'P0001', 'not_authenticated', 'signed out is refused');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'catalog.media.reorder' and target_id = 'd5760000-0000-7000-8000-000000000001'), 1, 'one audit row for the one real reorder');

select * from finish();
rollback;
