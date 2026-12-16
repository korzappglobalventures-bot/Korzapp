-- pgTAP: the seller's listing tools (migration 0057, DBSCHEMA C-58): create / update / SKU / price / stock / submit / status / moderator review.
-- Users (hex uuids, rolled back): 01 owner of S1 (approved, has a warehouse), 02 owner of S2 (approved, no warehouse), 03 owner of S3 (applied),
-- 04 moderator (catalog_moderator, AAL2 needed), 05 customer.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the migrating role) ----------
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5e580000-0000-7000-8000-000000000001', '0a580000-0000-7000-8000-000000000001', 'Write One',   'pgt-write-one',   'B', '08', 'approved', now(), '0a580000-0000-7000-8000-0000000000ff'),
  ('5e580000-0000-7000-8000-000000000002', '0a580000-0000-7000-8000-000000000002', 'Write Two',   'pgt-write-two',   'B', '08', 'approved', now(), '0a580000-0000-7000-8000-0000000000ff');
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status) values
  ('5e580000-0000-7000-8000-000000000003', '0a580000-0000-7000-8000-000000000003', 'Write Three', 'pgt-write-three', 'B', '08', 'applied');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('f5800000-0000-7000-8000-0000000000f1', '5e580000-0000-7000-8000-000000000001', 'Main', '{"line1":"1 Road"}'::jsonb, '302001');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a580000-0000-7000-8000-000000000001', '5e580000-0000-7000-8000-000000000001'),
               ('0a580000-0000-7000-8000-000000000002', '5e580000-0000-7000-8000-000000000002'),
               ('0a580000-0000-7000-8000-000000000003', '5e580000-0000-7000-8000-000000000003')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), '0a580000-0000-7000-8000-000000000004'::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role r where r.code = 'catalog_moderator';
insert into catalog.category (id, slug, name, restricted) values
  ('ca580000-0000-7000-8000-000000000001', 'pgt-write-cat', 'Write Category', false),
  ('ca580000-0000-7000-8000-000000000002', 'pgt-write-gated', 'Gated Category', true);

-- ---------- structure and privileges ----------
select has_function('api', f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('seller_get_product', array['uuid']), ('seller_create_product', array['uuid','text','uuid','text','text','boolean','text','jsonb','text','uuid']),
               ('seller_update_product', array['uuid','integer','jsonb','text']), ('seller_save_sku', array['uuid','uuid','integer','jsonb','text']),
               ('seller_set_price', array['uuid','bigint','bigint','text']), ('seller_set_stock', array['uuid','integer','integer','text']),
               ('seller_submit_product', array['uuid','integer','text']), ('seller_change_product_status', array['uuid','text','integer','text']),
               ('review_product', array['uuid','text','text','integer','text'])) as f(n, a);
select is(has_function_privilege(r, 'api.seller_create_product(uuid,text,uuid,text,text,boolean,text,jsonb,text,uuid)', 'EXECUTE'), e, r || ' EXECUTE create = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select is(has_function_privilege('authenticated', 'catalog.lock_product(uuid)', 'EXECUTE'), false, 'helpers are not callable by clients');

set local role authenticated;

-- ============================================================================
-- A. create / update
-- ============================================================================
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select set_config('t.p', api.seller_create_product('5e580000-0000-7000-8000-000000000001', 'Blue Pot', 'ca580000-0000-7000-8000-000000000001',
  'Hand made', '6912', true, 'IN', '{"material":"clay"}', 'w-c-1') ->> 'product_id', true);
select ok(current_setting('t.p') ~ '^[0-9a-f-]{36}$', 'product created');
select is(api.seller_get_product(current_setting('t.p')::uuid) ->> 'status', 'draft', 'starts as draft');
select is((api.seller_get_product(current_setting('t.p')::uuid) ->> 'version')::int, 1, 'version 1');
select is(api.seller_get_product(current_setting('t.p')::uuid) -> 'missing', '["sku", "image"]'::jsonb, 'a draft with no SKU or photo cannot be submitted');
select is(api.seller_create_product('5e580000-0000-7000-8000-000000000001', 'Blue Pot', 'ca580000-0000-7000-8000-000000000001',
  'Hand made', '6912', true, 'IN', '{"material":"clay"}', 'w-c-1') ->> 'replayed', 'true', 'same key replays');
select throws_ok($$select api.seller_create_product('5e580000-0000-7000-8000-000000000001', 'Other', 'ca580000-0000-7000-8000-000000000001', null, '6912', false, 'IN', '{}', 'w-c-1')$$, 'P0001', 'idempotency_conflict', 'same key, different body');
select throws_ok($$select api.seller_create_product('5e580000-0000-7000-8000-000000000001', 'ab', 'ca580000-0000-7000-8000-000000000001', null, '6912', false, 'IN', '{}', 'w-c-2')$$, 'P0001', 'invalid_input', 'title too short');
select throws_ok($$select api.seller_create_product('5e580000-0000-7000-8000-000000000001', 'Good Title', 'ca580000-0000-7000-8000-000000000001', null, '12', false, 'IN', '{}', 'w-c-3')$$, 'P0001', 'invalid_input', 'bad HSN');
select throws_ok($$select api.seller_create_product('5e580000-0000-7000-8000-000000000001', 'Good Title', 'ca580000-0000-7000-8000-0000000000ee', null, '6912', false, 'IN', '{}', 'w-c-4')$$, 'P0001', 'invalid_input', 'unknown category');
select throws_ok($$select api.seller_create_product('5e580000-0000-7000-8000-000000000002', 'Not Mine', 'ca580000-0000-7000-8000-000000000001', null, '6912', false, 'IN', '{}', 'w-c-5')$$, 'P0001', 'not_found', 'another seller: not_found');
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select api.seller_create_product('5e580000-0000-7000-8000-000000000003', 'Early Bird', 'ca580000-0000-7000-8000-000000000001', null, '6912', false, 'IN', '{}', 'w-c-6')$$, 'P0001', 'seller_not_active', 'a seller who is not approved cannot list');
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(format($$select api.seller_get_product(%L)$$, current_setting('t.p')), 'P0001', 'not_found', 'another seller cannot read it');
select throws_ok(format($$select api.seller_update_product(%L, 1, '{"title":"Hijack"}', 'w-u-0')$$, current_setting('t.p')), 'P0001', 'not_found', 'nor edit it');

select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.seller_update_product(current_setting('t.p')::uuid, 1, '{"title":"Blue Clay Pot","description":null}', 'w-u-1') ->> 'title', 'Blue Clay Pot', 'title updated');
select throws_ok(format($$select api.seller_update_product(%L, 1, '{"title":"Stale Title"}', 'w-u-2')$$, current_setting('t.p')), 'P0001', 'stale_version', 'stale version');
select throws_ok(format($$select api.seller_update_product(%L, 2, '{"status":"published"}', 'w-u-3')$$, current_setting('t.p')), 'P0001', 'invalid_input', 'status is not editable');
select throws_ok(format($$select api.seller_update_product(%L, 2, '{"hsn_code":"x"}', 'w-u-4')$$, current_setting('t.p')), 'P0001', 'invalid_input', 'bad HSN');

-- ============================================================================
-- B. SKUs, price, stock
-- ============================================================================
select set_config('t.k1', (api.seller_save_sku(current_setting('t.p')::uuid, null, null,
  '{"seller_sku":"POT-1","stock_type":"ready","mrp_paise":100000,"weight_g":900,"dims_mm":[100,100,150],"handling_flags":["fragile"]}', 'w-k-1') -> 'skus' -> 0 ->> 'sku_id'), true);
select ok(current_setting('t.k1') ~ '^[0-9a-f-]{36}$', 'SKU created');
select is(api.seller_get_product(current_setting('t.p')::uuid) -> 'missing', '["price:POT-1", "image"]'::jsonb, 'an unpriced active SKU blocks submit');
select throws_ok(format($$select api.seller_save_sku(%L, null, null, '{"seller_sku":"POT-1","stock_type":"ready","mrp_paise":5}', 'w-k-2')$$, current_setting('t.p')), 'P0001', 'duplicate_sku', 'duplicate seller_sku');
select throws_ok(format($$select api.seller_save_sku(%L, null, null, '{"seller_sku":"POT-2","stock_type":"made_to_order","lead_time_days":30,"mrp_paise":5}', 'w-k-3')$$, current_setting('t.p')), 'P0001', 'invalid_input', 'lead time over the 21-day cap');
select throws_ok(format($$select api.seller_save_sku(%L, null, null, '{"seller_sku":"POT-2","stock_type":"made_to_order","mrp_paise":5}', 'w-k-4')$$, current_setting('t.p')), 'P0001', 'invalid_input', 'made to order needs a lead time');
select throws_ok(format($$select api.seller_save_sku(%L, null, null, '{"seller_sku":"POT-2","stock_type":"ready","mrp_paise":5,"handling_flags":["spicy"]}', 'w-k-5')$$, current_setting('t.p')), 'P0001', 'invalid_input', 'unknown handling flag');
select set_config('t.k2', (api.seller_save_sku(current_setting('t.p')::uuid, null, null,
  '{"seller_sku":"POT-MTO","stock_type":"made_to_order","lead_time_days":5,"mrp_paise":80000,"active":false}', 'w-k-6') -> 'skus' -> 1 ->> 'sku_id'), true);
select is(api.seller_save_sku(current_setting('t.p')::uuid, current_setting('t.k1')::uuid, 1, '{"weight_g":950}', 'w-k-7') -> 'skus' -> 0 ->> 'weight_g', '950', 'SKU edited');
select throws_ok(format($$select api.seller_save_sku(%L, %L, 1, '{"weight_g":1}', 'w-k-8')$$, current_setting('t.p'), current_setting('t.k1')), 'P0001', 'stale_version', 'stale SKU version');
select throws_ok(format($$select api.seller_save_sku(%L, %L, 2, '{"mrp_paise":1}', 'w-k-9')$$, current_setting('t.p'), current_setting('t.k1')), 'P0001', 'invalid_input', 'MRP changes go through set_price');

select is(api.seller_set_price(current_setting('t.k1')::uuid, 49900, 100000, 'w-pr-1') -> 'skus' -> 0 ->> 'selling_paise', '49900', 'price set');
select is(api.seller_get_product(current_setting('t.p')::uuid) -> 'missing', '["image"]'::jsonb, 'only the photo blocks submit now');
select is(api.seller_set_price(current_setting('t.k1')::uuid, 45000, 100000, 'w-pr-2') -> 'skus' -> 0 ->> 'selling_paise', '45000', 'price changed');
select throws_ok(format($$select api.seller_set_price(%L, 120000, 100000, 'w-pr-3')$$, current_setting('t.k1')), 'P0001', 'invalid_input', 'selling price above MRP');
select throws_ok(format($$select api.seller_set_price(%L, 0, 100000, 'w-pr-4')$$, current_setting('t.k1')), 'P0001', 'invalid_input', 'zero price');
reset role;
select is((select count(*)::int from pricing.price where sku_id = current_setting('t.k1')::uuid), 1, 'a price changed in the same transaction updates the open row');
select is((select count(*)::int from pricing.price_history where sku_id = current_setting('t.k1')::uuid), 2, 'both changes are in the history');
select is((select mrp_paise from catalog.sku where id = current_setting('t.k1')::uuid), 100000::bigint, 'the SKU MRP follows set_price');
-- age the open row so the next change closes it instead of rewriting it
update pricing.price set valid = tstzrange(now() - interval '2 hours', null, '[)') where sku_id = current_setting('t.k1')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.seller_set_price(current_setting('t.k1')::uuid, 44000, 100000, 'w-pr-5') -> 'skus' -> 0 ->> 'selling_paise', '44000', 'price changed again');
reset role;
select is((select count(*)::int from pricing.price where sku_id = current_setting('t.k1')::uuid), 2, 'the old row was closed and a new one opened');
select is((select count(*)::int from pricing.price where sku_id = current_setting('t.k1')::uuid and upper_inf(valid)), 1, 'exactly one open price row');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000001","role":"authenticated"}', true);

select is(api.seller_set_stock(current_setting('t.k1')::uuid, 10, 3, 'w-s-1') -> 'skus' -> 0 -> 'stock' ->> 'on_hand', '10', 'stock received');
select is(api.seller_get_product(current_setting('t.p')::uuid) -> 'skus' -> 0 -> 'stock' ->> 'low_stock_threshold', '3', 'low stock threshold saved');
select is(api.seller_set_stock(current_setting('t.k1')::uuid, 4, null, 'w-s-2') -> 'skus' -> 0 -> 'stock' ->> 'available', '4', 'stock reduced through a correction');
select throws_ok(format($$select api.seller_set_stock(%L, 5, null, 'w-s-3')$$, current_setting('t.k2')), 'P0001', 'no_stock_for_made_to_order', 'no stock for made-to-order');
select throws_ok(format($$select api.seller_set_stock(%L, -1, null, 'w-s-4')$$, current_setting('t.k1')), 'P0001', 'invalid_input', 'negative stock');
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(format($$select api.seller_set_stock(%L, 5, null, 'w-s-5')$$, current_setting('t.k1')), 'P0001', 'not_found', 'another seller cannot set stock');
select throws_ok(format($$select api.seller_set_price(%L, 100, 200, 'w-pr-6')$$, current_setting('t.k1')), 'P0001', 'not_found', 'nor price');
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000001","role":"authenticated"}', true);

-- ============================================================================
-- C. submit, moderator review, status changes (product versions: 2 after the title edit)
-- ============================================================================
reset role;
insert into storage.objects (bucket_id, name) values
  ('product-media', 'sellers/5e580000-0000-7000-8000-000000000001/products/b5800000-0000-7000-8000-0000000000f1.webp');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.seller_add_product_image(current_setting('t.p')::uuid, 'sellers/5e580000-0000-7000-8000-000000000001/products/b5800000-0000-7000-8000-0000000000f1.webp', 'Blue pot', 'w-i-1') -> 'missing', '[]'::jsonb, 'a photo clears the last blocker');
select throws_ok(format($$select api.seller_submit_product(%L, 1, 'w-sb-0')$$, current_setting('t.p')), 'P0001', 'stale_version', 'stale version');
select is(api.seller_submit_product(current_setting('t.p')::uuid, 2, 'w-sb-1') ->> 'status', 'in_review', 'draft -> in_review');
select is(api.seller_get_product(current_setting('t.p')::uuid) ->> 'listing_status', 'in_review', 'a listing row exists');
select throws_ok(format($$select api.seller_update_product(%L, 3, '{"title":"Late Edit"}', 'w-u-5')$$, current_setting('t.p')), 'P0001', 'not_editable', 'no edits while in review');
select throws_ok(format($$select api.seller_submit_product(%L, 3, 'w-sb-2')$$, current_setting('t.p')), 'P0001', 'not_editable', 'cannot submit twice');
select is(api.seller_set_stock(current_setting('t.k1')::uuid, 6, null, 'w-s-6') -> 'skus' -> 0 -> 'stock' ->> 'on_hand', '6', 'stock can still be corrected while in review');

select throws_ok(format($$select api.review_product(%L, 'approve', null, 3, 'w-r-0')$$, current_setting('t.p')), 'P0001', 'forbidden', 'a seller cannot moderate');
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal1"}', true);
select throws_ok(format($$select api.review_product(%L, 'approve', null, 3, 'w-r-1')$$, current_setting('t.p')), 'P0001', 'forbidden', 'moderator at aal1: forbidden');
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.review_product(%L, 'reject', ' ', 3, 'w-r-2')$$, current_setting('t.p')), 'P0001', 'reason_required', 'reject needs a reason');
select throws_ok(format($$select api.review_product(%L, 'approve', null, 1, 'w-r-3')$$, current_setting('t.p')), 'P0001', 'stale_version', 'stale version');
select is(api.review_product(current_setting('t.p')::uuid, 'reject', 'Photos missing', 3, 'w-r-4') ->> 'status', 'rejected', 'rejected');
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.seller_get_product(current_setting('t.p')::uuid) ->> 'review_reason', 'Photos missing', 'the seller sees the reason');
select is((api.seller_get_product(current_setting('t.p')::uuid) ->> 'can_edit')::boolean, true, 'a rejected product can be edited');
select is(api.seller_update_product(current_setting('t.p')::uuid, 4, '{"description":"Now with photos"}', 'w-u-6') ->> 'description', 'Now with photos', 'edited after rejection');
select is(api.seller_submit_product(current_setting('t.p')::uuid, 5, 'w-sb-3') ->> 'status', 'in_review', 'resubmitted');
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select is(api.review_product(current_setting('t.p')::uuid, 'approve', null, 6, 'w-r-5') ->> 'status', 'published', 'approved');
select throws_ok(format($$select api.review_product(%L, 'approve', null, 7, 'w-r-6')$$, current_setting('t.p')), 'P0001', 'not_reviewable', 'only products in review can be reviewed');
select is((select count(*)::int from jsonb_array_elements(api.list_products() -> 'items') x where x ->> 'title' = 'Blue Clay Pot'), 1, 'the public catalog now shows it');

select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.seller_get_product(current_setting('t.p')::uuid) ->> 'listing_status', 'live', 'the listing is live');
select throws_ok(format($$select api.seller_change_product_status(%L, 'archive', 7, 'w-st-0')$$, current_setting('t.p')), 'P0001', 'invalid_state', 'a live product must be paused before archiving');
select is(api.seller_change_product_status(current_setting('t.p')::uuid, 'pause', 7, 'w-st-1') ->> 'status', 'paused', 'paused');
select is(api.seller_get_product(current_setting('t.p')::uuid) ->> 'listing_status', 'paused', 'listing paused');
select is(api.seller_change_product_status(current_setting('t.p')::uuid, 'resume', 8, 'w-st-2') ->> 'status', 'in_review', 'resume sends it back to review (0079), not straight to published');
select is(api.seller_get_product(current_setting('t.p')::uuid) ->> 'listing_status', 'in_review', 'and the listing waits for the moderator');
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select is(api.review_product(current_setting('t.p')::uuid, 'approve', null, 9, 'w-r-9') ->> 'status', 'published', 'the moderator approves the resumed product');
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.seller_change_product_status(current_setting('t.p')::uuid, 'pause', 10, 'w-st-3') ->> 'status', 'paused', 'paused again');
select is(api.seller_change_product_status(current_setting('t.p')::uuid, 'archive', 11, 'w-st-4') ->> 'status', 'archived', 'archived');
select is(api.seller_get_product(current_setting('t.p')::uuid) ->> 'listing_status', 'delisted', 'listing delisted');
select throws_ok(format($$select api.seller_set_price(%L, 100, 200, 'w-pr-7')$$, current_setting('t.k1')), 'P0001', 'not_editable', 'an archived product is closed to price changes');
select throws_ok($$select api.seller_change_product_status('00000000-0000-7000-8000-000000000000', 'pause', 1, 'w-st-5')$$, 'P0001', 'not_found', 'unknown product');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok(format($$select api.seller_get_product(%L)$$, current_setting('t.p')), 'P0001', 'not_authenticated', 'no user: not_authenticated');

-- gated categories cannot be self-published
select set_config('request.jwt.claims', '{"sub":"0a580000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select set_config('t.g', api.seller_create_product('5e580000-0000-7000-8000-000000000001', 'Gated Thing', 'ca580000-0000-7000-8000-000000000002', null, '6912', false, 'IN', '{}', 'w-g-1') ->> 'product_id', true);
select is(api.seller_get_product(current_setting('t.g')::uuid) -> 'missing', '["sku", "image", "category_licence"]'::jsonb, 'a gated category blocks submit');

select * from finish();
rollback;
