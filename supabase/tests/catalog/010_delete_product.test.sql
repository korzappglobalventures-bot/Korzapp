-- pgTAP: permanent deletion of a never-published product (migration 0081, DBSCHEMA C-84): api.seller_delete_product.
-- Ids are hex uuids prefixed 81. S1 owner o1 (and a staff member st1 with seller_staff), S2 owner o2, customer c1. Fixtures roll back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api', 'seller_delete_product', array['uuid','integer','text'], 'the RPC exists');
select is(has_function_privilege(v.r, 'api.seller_delete_product(uuid,integer,text)', 'EXECUTE'), v.e, v.r || ' EXECUTE = ' || v.e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('56810000-0000-7000-8000-000000000001', '0a810000-0000-7000-8000-000000000001', 'Del One', 'Del One Pvt Ltd', 'del-s1', 'A', '08AAAAA8101A1Z5', '08', 'approved', 'enabled', now(), '0a810000-0000-7000-8000-0000000000a9'),
  ('56810000-0000-7000-8000-000000000002', '0a810000-0000-7000-8000-000000000002', 'Del Two', 'Del Two Pvt Ltd', 'del-s2', 'A', '08AAAAA8102A1Z5', '08', 'approved', 'enabled', now(), '0a810000-0000-7000-8000-0000000000a9');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('66810000-0000-7000-8000-000000000001', '56810000-0000-7000-8000-000000000001', 'W1', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('56810000-0000-7000-8000-000000000001', '{SELF}');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a810000-0000-7000-8000-000000000001', '56810000-0000-7000-8000-000000000001', 'seller_owner'), ('0a810000-0000-7000-8000-000000000002', '56810000-0000-7000-8000-000000000002', 'seller_owner'),
               ('0a810000-0000-7000-8000-0000000000e1', '56810000-0000-7000-8000-000000000001', 'seller_staff')) as u(uid, sid, code)
  join identity.role r on r.code = u.code;
insert into catalog.category (id, slug, name, path) values ('76810000-0000-7000-8000-000000000001', 'del-cat', 'Del Category', 'del-cat');
-- P1 draft, P2 rejected (never live), P3 draft with stock set, P4 rejected but once live, P5 published, P6 draft in a cart, P7 rejected with an order, P8 draft (staff try), P9 draft (idempotency)
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status, version)
select ('d6810000-0000-7000-8000-00000000000' || n)::uuid, '56810000-0000-7000-8000-000000000001', '76810000-0000-7000-8000-000000000001', 'Del product ' || n, '6913',
       case n when 1 then 'draft' when 2 then 'rejected' when 3 then 'draft' when 4 then 'rejected' when 5 then 'published' when 6 then 'draft' when 7 then 'rejected' else 'draft' end, 3
  from generate_series(1, 9) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('a6810000-0000-7000-8000-00000000000' || n)::uuid, ('d6810000-0000-7000-8000-00000000000' || n)::uuid, 'DEL' || n, 'ready', 50000 from generate_series(1, 9) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a6810000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a810000-0000-7000-8000-0000000000a9' from generate_series(1, 9) n;
insert into pricing.price_history (sku_id, selling_paise, changed_by)
select ('a6810000-0000-7000-8000-00000000000' || n)::uuid, 40000, '0a810000-0000-7000-8000-0000000000a9' from generate_series(1, 2) n;
insert into catalog.media (id, owner_type, owner_id, kind, storage_path, position, status)
select ('b6810000-0000-7000-8000-00000000000' || n)::uuid, 'product', ('d6810000-0000-7000-8000-00000000000' || n)::uuid, 'image',
       'product-media/sellers/56810000-0000-7000-8000-000000000001/products/c681000' || n || '-0000-7000-8000-000000000001.webp', 0, 'ready' from generate_series(1, 2) n;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
select ('e6810000-0000-7000-8000-00000000000' || n)::uuid, ('d6810000-0000-7000-8000-00000000000' || n)::uuid, '56810000-0000-7000-8000-000000000001', 'del-l' || n,
       case n when 4 then 'rejected' when 5 then 'live' when 7 then 'rejected' else 'draft' end, case n when 4 then now() when 5 then now() when 7 then now() end from generate_series(1, 9) n
 where n in (1, 2, 4, 5, 7);
update catalog.listing set published_at = null where product_id = 'd6810000-0000-7000-8000-000000000007';        -- P7 is only blocked by its order below
insert into growth.wishlist_item (user_id, product_id) select 'c6810000-0000-7000-8000-000000000009', 'd6810000-0000-7000-8000-000000000001'
 where exists (select 1 from identity.user_profile where user_id = 'c6810000-0000-7000-8000-000000000009');

-- P3: stock was set once (even to a number the seller later lowered) -> stock history
select inventory.receive_stock('a6810000-0000-7000-8000-000000000003'::uuid, '66810000-0000-7000-8000-000000000001'::uuid, '56810000-0000-7000-8000-000000000001'::uuid, 5, '0a810000-0000-7000-8000-0000000000a9');
-- P6: a variant sits in a cart
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad810000-0000-7000-8000-000000000001', 'c6810000-0000-7000-8000-000000000001', 'C1', '+919938100001', '1 Main Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values ('ca810000-0000-7000-8000-000000000001', 'c6810000-0000-7000-8000-000000000001', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values ('cb810000-0000-7000-8000-000000000006', 'ca810000-0000-7000-8000-000000000001', 'a6810000-0000-7000-8000-000000000006', '56810000-0000-7000-8000-000000000001', 1, '{}', 40000);

-- P7: an order exists. It is bought while live, then set back to a rejected draft by the migrator so only the order line blocks it.
update catalog.product set status = 'published' where id = 'd6810000-0000-7000-8000-000000000007';
update catalog.listing set status = 'live', published_at = now() where product_id = 'd6810000-0000-7000-8000-000000000007';
select inventory.receive_stock('a6810000-0000-7000-8000-000000000007'::uuid, '66810000-0000-7000-8000-000000000001'::uuid, '56810000-0000-7000-8000-000000000001'::uuid, 5, '0a810000-0000-7000-8000-0000000000a9');
delete from cart.cart_item;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values ('cb810000-0000-7000-8000-000000000007', 'ca810000-0000-7000-8000-000000000001', 'a6810000-0000-7000-8000-000000000007', '56810000-0000-7000-8000-000000000001', 1, '{}', 40000);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6810000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.place_order('k-del-1', 'cod', 'ad810000-0000-7000-8000-000000000001') is not null as ordered;
reset role;
update catalog.product set status = 'rejected' where id = 'd6810000-0000-7000-8000-000000000007';
update catalog.listing set status = 'rejected', published_at = null where product_id = 'd6810000-0000-7000-8000-000000000007';
select ok(exists (select 1 from oms.order_item where product_id = 'd6810000-0000-7000-8000-000000000007'), 'fixture: product 7 has an order line');
-- P6 needs its cart line back (the order consumed the cart)
delete from cart.cart_item;
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values ('cb810000-0000-7000-8000-000000000016', 'ca810000-0000-7000-8000-000000000001', 'a6810000-0000-7000-8000-000000000006', '56810000-0000-7000-8000-000000000001', 1, '{}', 40000);

set local role authenticated;
-- ---------- who may delete ----------
select set_config('request.jwt.claims', '{"sub":"0a810000-0000-7000-8000-0000000000e1","role":"authenticated"}', true);
select throws_ok($$select api.seller_delete_product('d6810000-0000-7000-8000-000000000008', 3, 'k-del-staff-1')$$, 'P0001', 'forbidden', 'staff cannot delete: owner only');
select set_config('request.jwt.claims', '{"sub":"0a810000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.seller_delete_product('d6810000-0000-7000-8000-000000000008', 3, 'k-del-other-1')$$, 'P0001', 'not_found', 'another seller''s owner: not_found');
select set_config('request.jwt.claims', '{"sub":"c6810000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.seller_delete_product('d6810000-0000-7000-8000-000000000008', 3, 'k-del-cust-1')$$, 'P0001', 'not_found', 'a customer: not_found');
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.seller_delete_product('d6810000-0000-7000-8000-000000000008', 3, 'k-del-anon-1')$$, 'P0001', 'not_authenticated', 'signed out');
select set_config('request.jwt.claims', '{"sub":"0a810000-0000-7000-8000-000000000001","role":"authenticated"}', true);

-- ---------- what may not be deleted ----------
select throws_ok($$select api.seller_delete_product(null, 3, 'k-del-bad-0001')$$, 'P0001', 'invalid_input', 'null product');
select throws_ok($$select api.seller_delete_product('d6810000-0000-7000-8000-000000000008', 3, 'short')$$, 'P0001', 'invalid_input', 'a key of at least 8 characters');
select throws_ok($$select api.seller_delete_product('d6810000-0000-7000-8000-000000000008', 9, 'k-del-stale-1')$$, 'P0001', 'stale_version', 'a stale version');
select throws_ok($$select api.seller_delete_product('d6810000-0000-7000-8000-000000000005', 3, 'k-del-live-001')$$, 'P0001', 'invalid_state', 'a published product is archive-only');
select throws_ok($$select api.seller_delete_product('d6810000-0000-7000-8000-000000000004', 3, 'k-del-wasl-001')$$, 'P0001', 'was_published', 'a rejected product that was once live cannot be deleted');
select throws_ok($$select api.seller_delete_product('d6810000-0000-7000-8000-000000000007', 3, 'k-del-ord-0001')$$, 'P0001', 'has_orders', 'a product with an order line cannot be deleted');
select throws_ok($$select api.seller_delete_product('d6810000-0000-7000-8000-000000000006', 3, 'k-del-cart-001')$$, 'P0001', 'in_cart', 'a variant in a cart blocks it');
select throws_ok($$select api.seller_delete_product('d6810000-0000-7000-8000-000000000003', 3, 'k-del-stk-0001')$$, 'P0001', 'has_stock_history', 'a variant whose stock was ever set blocks it (inventory movements are append-only)');
reset role;
select is((select count(*)::int from catalog.product where id in ('d6810000-0000-7000-8000-000000000003', 'd6810000-0000-7000-8000-000000000004', 'd6810000-0000-7000-8000-000000000005', 'd6810000-0000-7000-8000-000000000006', 'd6810000-0000-7000-8000-000000000007')), 5, 'none of the refused products was touched');

-- ---------- a draft goes, with everything of it ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a810000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.seller_delete_product('d6810000-0000-7000-8000-000000000001', 3, 'k-del-draft-01') ->> 'deleted', 'true', 'a draft is deleted');
select is(api.seller_delete_product('d6810000-0000-7000-8000-000000000001', 3, 'k-del-draft-01') ->> 'deleted', 'true', 'the same key replays');
select is(api.seller_delete_product('d6810000-0000-7000-8000-000000000001', 3, 'k-del-draft-01') -> 'image_paths' ->> 0, 'sellers/56810000-0000-7000-8000-000000000001/products/c6810001-0000-7000-8000-000000000001.webp', 'the answer lists the photo files to remove from storage');
select throws_ok($$select api.seller_delete_product('d6810000-0000-7000-8000-000000000001', 3, 'k-del-draft-02')$$, 'P0001', 'not_found', 'it is gone');
select is(api.seller_delete_product('d6810000-0000-7000-8000-000000000002', 3, 'k-del-rej-0001') ->> 'deleted', 'true', 'a rejected product that never went live is deleted too');
reset role;
select is((select count(*)::int from catalog.product where id in ('d6810000-0000-7000-8000-000000000001', 'd6810000-0000-7000-8000-000000000002')), 0, 'the products are gone');
select is((select count(*)::int from catalog.sku where product_id in ('d6810000-0000-7000-8000-000000000001', 'd6810000-0000-7000-8000-000000000002')), 0, 'and their variants');
select is((select count(*)::int from pricing.price where sku_id in ('a6810000-0000-7000-8000-000000000001', 'a6810000-0000-7000-8000-000000000002')), 0, 'and their prices');
select is((select count(*)::int from pricing.price_history where sku_id in ('a6810000-0000-7000-8000-000000000001', 'a6810000-0000-7000-8000-000000000002')), 0, 'and their price history');
select is((select count(*)::int from catalog.media where owner_id in ('d6810000-0000-7000-8000-000000000001', 'd6810000-0000-7000-8000-000000000002')), 0, 'and their photo rows');
select is((select count(*)::int from catalog.listing where product_id in ('d6810000-0000-7000-8000-000000000001', 'd6810000-0000-7000-8000-000000000002')), 0, 'and their listings');
select is((select count(*)::int from audit.audit_log where action = 'catalog.product.delete' and target_id in ('d6810000-0000-7000-8000-000000000001', 'd6810000-0000-7000-8000-000000000002')), 2, 'one audit row per deletion');
select is((select before ->> 'title' from audit.audit_log where action = 'catalog.product.delete' and target_id = 'd6810000-0000-7000-8000-000000000001'), 'Del product 1', 'which keeps the title');
select is((select count(*)::int from catalog.product where id = 'd6810000-0000-7000-8000-000000000008'), 1, 'other products are untouched');

select * from finish();
rollback;
