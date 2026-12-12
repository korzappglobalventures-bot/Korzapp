-- pgTAP: product photos and the moderation queue (migration 0060, DBSCHEMA C-59).
-- Users (hex uuids, rolled back): 01 owner of S1, 02 owner of S2, 04 moderator (catalog_moderator, AAL2), 05 customer.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures ----------
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5e590000-0000-7000-8000-000000000001', '0a590000-0000-7000-8000-000000000001', 'Img One', 'pgt-img-one', 'B', '08', 'approved', now(), '0a590000-0000-7000-8000-0000000000ff'),
  ('5e590000-0000-7000-8000-000000000002', '0a590000-0000-7000-8000-000000000002', 'Img Two', 'pgt-img-two', 'B', '08', 'approved', now(), '0a590000-0000-7000-8000-0000000000ff');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a590000-0000-7000-8000-000000000001', '5e590000-0000-7000-8000-000000000001'),
               ('0a590000-0000-7000-8000-000000000002', '5e590000-0000-7000-8000-000000000002')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), '0a590000-0000-7000-8000-000000000004'::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role r where r.code = 'catalog_moderator';
insert into catalog.category (id, slug, name) values ('ca590000-0000-7000-8000-000000000001', 'pgt-img-cat', 'Img Category');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status, updated_at) values
  ('d5900000-0000-7000-8000-000000000001', '5e590000-0000-7000-8000-000000000001', 'ca590000-0000-7000-8000-000000000001', 'Draft Vase',   '6912', 'draft',     now() - interval '3 hours'),
  ('d5900000-0000-7000-8000-000000000002', '5e590000-0000-7000-8000-000000000001', 'ca590000-0000-7000-8000-000000000001', 'Waiting Lamp', '6912', 'in_review', now() - interval '2 hours'),
  ('d5900000-0000-7000-8000-000000000003', '5e590000-0000-7000-8000-000000000002', 'ca590000-0000-7000-8000-000000000001', 'Waiting Rug',  '6912', 'in_review', now() - interval '1 hour'),
  ('d5900000-0000-7000-8000-000000000004', '5e590000-0000-7000-8000-000000000002', 'ca590000-0000-7000-8000-000000000001', 'Live Jug',     '6912', 'published', now());
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, mrp_paise) values
  ('c5900000-0000-7000-8000-000000000002', 'd5900000-0000-7000-8000-000000000002', 'L1', '{}', 'ready', 90000);
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('c5900000-0000-7000-8000-000000000002', 70000, 90000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001');
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, position, status) values
  (gen_random_uuid(), 'product', 'd5900000-0000-7000-8000-000000000002', 'image', 'product-media/sellers/5e590000-0000-7000-8000-000000000001/products/b5900000-0000-7000-8000-0000000000a1.webp', 0, 'ready');
insert into storage.objects (bucket_id, name) values
  ('product-media', 'sellers/5e590000-0000-7000-8000-000000000001/products/b5900000-0000-7000-8000-0000000000f1.webp'),
  ('product-media', 'sellers/5e590000-0000-7000-8000-000000000001/products/b5900000-0000-7000-8000-0000000000f2.webp'),
  ('product-media', 'sellers/5e590000-0000-7000-8000-000000000002/products/b5900000-0000-7000-8000-0000000000f3.webp');

-- ---------- structure ----------
select has_function('api', f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('seller_add_product_image', array['uuid','text','text','text']), ('seller_remove_product_image', array['uuid','text']),
               ('moderation_queue', array['integer','jsonb']), ('moderation_product', array['uuid'])) as f(n, a);
select is(has_function_privilege(r, 'api.moderation_queue(integer,jsonb)', 'EXECUTE'), e, r || ' EXECUTE queue = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select is((select count(*)::int from storage.buckets where id = 'product-media' and public and file_size_limit = 1048576
            and allowed_mime_types = array['image/webp']), 1, 'bucket product-media: public, 1 MiB, webp only');

set local role authenticated;

-- ---------- photos ----------
select set_config('request.jwt.claims', '{"sub":"0a590000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(jsonb_array_length(api.seller_get_product('d5900000-0000-7000-8000-000000000001') -> 'images'), 0, 'no photos yet');
select is(api.seller_add_product_image('d5900000-0000-7000-8000-000000000001', 'sellers/5e590000-0000-7000-8000-000000000001/products/b5900000-0000-7000-8000-0000000000f1.webp', 'A vase', 'i-1') -> 'images' -> 0 ->> 'path',
          'product-media/sellers/5e590000-0000-7000-8000-000000000001/products/b5900000-0000-7000-8000-0000000000f1.webp', 'photo recorded with the bucket in the path');
select is(api.seller_add_product_image('d5900000-0000-7000-8000-000000000001', 'sellers/5e590000-0000-7000-8000-000000000001/products/b5900000-0000-7000-8000-0000000000f2.webp', null, 'i-2') -> 'images' -> 1 ->> 'position', '1', 'the second photo is position 1');
select is(api.seller_add_product_image('d5900000-0000-7000-8000-000000000001', 'sellers/5e590000-0000-7000-8000-000000000001/products/b5900000-0000-7000-8000-0000000000f2.webp', null, 'i-2') ->> 'replayed', 'true', 'same key replays');
select throws_ok($$select api.seller_add_product_image('d5900000-0000-7000-8000-000000000001', 'sellers/5e590000-0000-7000-8000-000000000001/products/b5900000-0000-7000-8000-0000000000f2.webp', null, 'i-3')$$, 'P0001', 'invalid_input', 'the same file cannot be added twice');
select throws_ok($$select api.seller_add_product_image('d5900000-0000-7000-8000-000000000001', 'sellers/5e590000-0000-7000-8000-000000000001/products/b5900000-0000-7000-8000-0000000000e9.webp', null, 'i-4')$$, 'P0001', 'invalid_input', 'the file must exist in storage');
select throws_ok($$select api.seller_add_product_image('d5900000-0000-7000-8000-000000000001', 'sellers/5e590000-0000-7000-8000-000000000002/products/b5900000-0000-7000-8000-0000000000f3.webp', null, 'i-5')$$, 'P0001', 'invalid_input', 'a file in another seller folder is refused');
select throws_ok($$select api.seller_add_product_image('d5900000-0000-7000-8000-000000000001', '../x.webp', null, 'i-6')$$, 'P0001', 'invalid_input', 'bad path shape');
select throws_ok($$select api.seller_add_product_image('d5900000-0000-7000-8000-000000000002', 'sellers/5e590000-0000-7000-8000-000000000001/products/b5900000-0000-7000-8000-0000000000f1.webp', null, 'i-7')$$, 'P0001', 'not_editable', 'no photo changes while in review');
select set_config('request.jwt.claims', '{"sub":"0a590000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.seller_add_product_image('d5900000-0000-7000-8000-000000000001', 'sellers/5e590000-0000-7000-8000-000000000002/products/b5900000-0000-7000-8000-0000000000f3.webp', null, 'i-8')$$, 'P0001', 'not_found', 'another seller cannot add photos');
select set_config('request.jwt.claims', '{"sub":"0a590000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select set_config('t.m', api.seller_get_product('d5900000-0000-7000-8000-000000000001') -> 'images' -> 0 ->> 'id', true);
select is(jsonb_array_length(api.seller_remove_product_image(current_setting('t.m')::uuid, 'i-9') -> 'images'), 1, 'photo removed');
select set_config('request.jwt.claims', '{"sub":"0a590000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(format($$select api.seller_remove_product_image(%L, 'i-10')$$, current_setting('t.m')), 'P0001', 'not_found', 'another seller cannot remove it');

-- ---------- moderation queue ----------
select set_config('request.jwt.claims', '{"sub":"0a590000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.moderation_queue()$$, 'P0001', 'forbidden', 'a seller cannot read the queue');
select set_config('request.jwt.claims', '{"sub":"0a590000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.moderation_queue()$$, 'P0001', 'forbidden', 'moderator at aal1: forbidden');
select set_config('request.jwt.claims', '{"sub":"0a590000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select is((select array_agg(x ->> 'title' order by ord) from jsonb_array_elements(api.moderation_queue() -> 'items') with ordinality t(x, ord)
            where x ->> 'title' in ('Waiting Lamp', 'Waiting Rug')), array['Waiting Lamp', 'Waiting Rug'], 'in review only, oldest first');
select ok(api.moderation_queue()::text !~ 'Draft Vase|Live Jug', 'drafts and live products are not in the queue');
select is(api.moderation_queue() -> 'items' -> 0 -> 'seller' ->> 'display_name', 'Img One', 'the seller is named');
select is((api.moderation_queue() -> 'items' -> 0 ->> 'price_min_paise')::int, 70000, 'price shown');
select is(api.moderation_queue(1) -> 'next' ->> 'id', 'd5900000-0000-7000-8000-000000000002', 'a cursor when more remain');
select is(api.moderation_queue(1, api.moderation_queue(1) -> 'next') -> 'items' -> 0 ->> 'title', 'Waiting Rug', 'the next page continues');
select is(api.moderation_queue(1, api.moderation_queue(1) -> 'next') -> 'next', 'null'::jsonb, 'the last page has no cursor');
select throws_ok($$select api.moderation_queue(0)$$, 'P0001', 'invalid_input', 'bad limit');
select throws_ok($$select api.moderation_queue(5, '{"id":"x"}')$$, 'P0001', 'invalid_input', 'bad cursor');
select is(api.moderation_product('d5900000-0000-7000-8000-000000000002') -> 'seller' ->> 'display_name', 'Img One', 'moderation_product names the seller');
select is(jsonb_array_length(api.moderation_product('d5900000-0000-7000-8000-000000000002') -> 'images'), 1, 'and shows the photos');
select is((api.moderation_product('d5900000-0000-7000-8000-000000000002') ->> 'own_product')::boolean, false, 'not the moderator''s own product');
select throws_ok($$select api.moderation_product('d5900000-0000-7000-8000-0000000000ee')$$, 'P0001', 'not_found', 'unknown product');
select is(api.review_product('d5900000-0000-7000-8000-000000000002', 'approve', null, 1, 'm-1') ->> 'status', 'published', 'approve works with a photo, price and SKU');
select ok(api.moderation_queue()::text !~ 'Waiting Lamp', 'and it leaves the queue');

select * from finish();
rollback;
