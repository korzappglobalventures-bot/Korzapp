-- pgTAP: resuming a paused product goes back to review (migration 0079, DBSCHEMA C-81).
-- Ids are hex uuids prefixed 79. S1 owner o1, S2 owner o2, moderator m (catalog_moderator, AAL2 needed). Fixtures roll back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5e790000-0000-7000-8000-000000000001', '0a790000-0000-7000-8000-000000000001', 'Resume One', 'pgt-res-one', 'B', '08', 'approved', now(), '0a790000-0000-7000-8000-0000000000a9'),
  ('5e790000-0000-7000-8000-000000000002', '0a790000-0000-7000-8000-000000000002', 'Resume Two', 'pgt-res-two', 'B', '08', 'approved', now(), '0a790000-0000-7000-8000-0000000000a9');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a790000-0000-7000-8000-000000000001', '5e790000-0000-7000-8000-000000000001'), ('0a790000-0000-7000-8000-000000000002', '5e790000-0000-7000-8000-000000000002')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), '0a790000-0000-7000-8000-000000000004'::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'catalog_moderator';
insert into catalog.category (id, slug, name) values ('ca790000-0000-7000-8000-000000000001', 'pgt-res-cat', 'Resume Category');
-- three products a seller paused (a, b, c) and one the moderator paused (d); all complete: a variant, a price and a photo
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status, version)
select ('d5790000-0000-7000-8000-00000000000' || n)::uuid, '5e790000-0000-7000-8000-000000000001', 'ca790000-0000-7000-8000-000000000001', 'Resume product ' || n, '6912', 'paused', 5 from generate_series(1, 4) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('a5790000-0000-7000-8000-00000000000' || n)::uuid, ('d5790000-0000-7000-8000-00000000000' || n)::uuid, 'R' || n, 'ready', 50000 from generate_series(1, 4) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a5790000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a790000-0000-7000-8000-0000000000a9' from generate_series(1, 4) n;
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, position, status)
select ('b5790000-0000-7000-8000-00000000000' || n)::uuid, 'product', ('d5790000-0000-7000-8000-00000000000' || n)::uuid, 'image', 'product-media/sellers/5e790000-0000-7000-8000-000000000001/products/a579000' || n || '-0000-7000-8000-000000000001.webp', 0, 'ready' from generate_series(1, 4) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, paused_reason)
select ('e5790000-0000-7000-8000-00000000000' || n)::uuid, ('d5790000-0000-7000-8000-00000000000' || n)::uuid, '5e790000-0000-7000-8000-000000000001', 'res-l' || n, 'paused', case when n = 4 then 'compliance' else 'seller' end from generate_series(1, 4) n;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000001","role":"authenticated"}', true);

-- A. the bypass is closed: edit while paused, resume, and the product is NOT for sale
select is(api.seller_update_product('d5790000-0000-7000-8000-000000000001', 5, '{"title":"A brand new title"}', 'r-u-1') ->> 'title', 'A brand new title', 'a paused product can still be edited');
select is(api.seller_change_product_status('d5790000-0000-7000-8000-000000000001', 'resume', 6, 'r-st-1') ->> 'status', 'in_review', 'resume sends it to review');
select is(api.seller_get_product('d5790000-0000-7000-8000-000000000001') ->> 'listing_status', 'in_review', 'the listing is in review, not live');
select is((api.seller_get_product('d5790000-0000-7000-8000-000000000001') ->> 'can_edit')::boolean, false, 'and the seller cannot edit it while it waits');
select is(api.seller_change_product_status('d5790000-0000-7000-8000-000000000001', 'resume', 6, 'r-st-1') ->> 'status', 'in_review', 'the same key replays');
select throws_ok($$select api.seller_change_product_status('d5790000-0000-7000-8000-000000000001', 'resume', 7, 'r-st-1b')$$, 'P0001', 'invalid_state', 'a product in review cannot be resumed again');
select is((select count(*)::int from jsonb_array_elements(api.list_products() -> 'items') x where x ->> 'title' = 'A brand new title'), 0, 'the public catalog does not show it');
reset role;
select is((select count(*)::int from platform.outbox_event where aggregate_type = 'product' and aggregate_id = 'd5790000-0000-7000-8000-000000000001' and event_type = 'product.submitted'), 1, 'one product.submitted event');
select is((select count(*)::int from audit.audit_log where action = 'catalog.product.resume' and target_id = 'd5790000-0000-7000-8000-000000000001'), 1, 'one audit row for the resume');
select is((select (params ->> 'resubmission')::boolean from notify.seller_notification where kind = 'product_in_review' and entity_id = 'd5790000-0000-7000-8000-000000000001'), true, 'the seller inbox says it was sent for review again');

-- B. the moderator decides
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select ok((select count(*) from jsonb_array_elements(api.moderation_queue() -> 'items') x where x ->> 'title' = 'A brand new title') = 1, 'the product is in the moderation queue');
select is(api.review_product('d5790000-0000-7000-8000-000000000001', 'approve', null, 7, 'r-rv-1') ->> 'status', 'published', 'the moderator approves it');
select is((select count(*)::int from jsonb_array_elements(api.list_products() -> 'items') x where x ->> 'title' = 'A brand new title'), 1, 'now it is for sale again');
-- a rejection sends it back to the seller to fix
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.seller_change_product_status('d5790000-0000-7000-8000-000000000002', 'resume', 5, 'r-st-2') ->> 'status', 'in_review', 'a second product is resumed');
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select is(api.review_product('d5790000-0000-7000-8000-000000000002', 'reject', 'Photo is blurry', 6, 'r-rv-2') ->> 'status', 'rejected', 'the moderator rejects it');
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.seller_get_product('d5790000-0000-7000-8000-000000000002') ->> 'can_edit')::boolean, true, 'a rejected product can be fixed');

-- C. other rules
select throws_ok($$select api.seller_change_product_status('d5790000-0000-7000-8000-000000000004', 'resume', 5, 'r-st-4')$$, 'P0001', 'invalid_state', 'a product the moderator paused cannot be resumed by the seller');
select throws_ok($$select api.seller_change_product_status('d5790000-0000-7000-8000-000000000003', 'resume', 4, 'r-st-3')$$, 'P0001', 'stale_version', 'a stale version is refused');
reset role;
delete from catalog.media where id = 'b5790000-0000-7000-8000-000000000003';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.seller_change_product_status('d5790000-0000-7000-8000-000000000003', 'resume', 5, 'r-st-5')$$, 'P0001', 'incomplete', 'an incomplete product (no photo) cannot be resumed');
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.seller_change_product_status('d5790000-0000-7000-8000-000000000003', 'pause', 5, 'r-st-6')$$, 'P0001', 'not_found', 'another seller cannot touch it');
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.seller_change_product_status('d5790000-0000-7000-8000-000000000003', 'archive', 5, 'r-st-7') ->> 'status', 'archived', 'archiving a paused product still works');
reset role;

select * from finish();
rollback;
