-- pgTAP: a seller's per-product cash-on-delivery toggle (0287, C-287). Rolled back.
-- Users: 01 owner of S1 (approved, SELF, cod enabled, segment A, home state 08), 02 owner of S2 (a stranger to S1's product).
-- Customer c1 with address ad1 in the same state/pincode as S1's warehouse. Product P1 published with one SKU, priced and stocked;
-- product P2 published and archived later, to prove the toggle is refused once archived.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the migrating role) ----------
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('5e860000-0000-7000-8000-000000000001', '0a860000-0000-7000-8000-000000000001', 'Cod One', 'Cod One Pvt Ltd', 'pgt-cod-one', 'A', '08AAAAA0086A1Z5', '08', 'approved', 'enabled', now(), '0a860000-0000-7000-8000-0000000000a2'),
  ('5e860000-0000-7000-8000-000000000002', '0a860000-0000-7000-8000-000000000002', 'Cod Two', 'Cod Two Pvt Ltd', 'pgt-cod-two', 'A', '08AAAAA0087A1Z5', '08', 'approved', 'enabled', now(), '0a860000-0000-7000-8000-0000000000a2');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a860000-0000-7000-8000-000000000001', '5e860000-0000-7000-8000-000000000001'),
               ('0a860000-0000-7000-8000-000000000002', '5e860000-0000-7000-8000-000000000002')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('6e860000-0000-7000-8000-000000000001', '5e860000-0000-7000-8000-000000000001', 'W1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('5e860000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('7e860000-0000-7000-8000-000000000001', 'pgt-cod-cat', 'PGT Cod Cat', 'pgt-cod-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('de860000-0000-7000-8000-000000000001', '5e860000-0000-7000-8000-000000000001', '7e860000-0000-7000-8000-000000000001', 'Cod item one', '6913', 'published'),
  ('de860000-0000-7000-8000-000000000002', '5e860000-0000-7000-8000-000000000001', '7e860000-0000-7000-8000-000000000001', 'Cod item two', '6913', 'draft');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('ae860000-0000-7000-8000-000000000001', 'de860000-0000-7000-8000-000000000001', 'A1', 'ready', 50000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('ee860000-0000-7000-8000-000000000001', 'de860000-0000-7000-8000-000000000001', '5e860000-0000-7000-8000-000000000001', 'pgt-cod-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('ae860000-0000-7000-8000-000000000001', 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a860000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('ae860000-0000-7000-8000-000000000001', '6e860000-0000-7000-8000-000000000001', '5e860000-0000-7000-8000-000000000001', 50, '0a860000-0000-7000-8000-0000000000a2');

insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad860000-0000-7000-8000-000000000001', 'c1860000-0000-7000-8000-000000000001', 'C1 Home', '+919999986001', '1 Main Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values
  ('ca860000-0000-7000-8000-000000000001', 'c1860000-0000-7000-8000-000000000001', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('cb860000-0000-7000-8000-000000000001', 'ca860000-0000-7000-8000-000000000001', 'ae860000-0000-7000-8000-000000000001', '5e860000-0000-7000-8000-000000000001', 1, '{}', 40000);

create function pg_temp.pcod(n int) returns boolean language sql security definer as $$
  select cod_allowed from catalog.product where id = ('de860000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.pver(n int) returns int language sql security definer as $$
  select version from catalog.product where id = ('de860000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.audit_n(n int) returns int language sql security definer as $$
  select count(*)::int from audit.audit_log where target_type = 'catalog.product'
    and target_id = ('de860000-0000-7000-8000-' || lpad(n::text, 12, '0'))::text and action = 'catalog.product.cod_allowed' $$;

-- ---------- structure and privileges ----------
select has_function('api'::name, 'seller_set_product_cod'::name, array['uuid', 'boolean', 'text'], 'api.seller_set_product_cod exists');
select is(has_function_privilege('authenticated', 'api.seller_set_product_cod(uuid,boolean,text)', 'EXECUTE'), true, 'authenticated may call it');
select is(has_function_privilege('anon', 'api.seller_set_product_cod(uuid,boolean,text)', 'EXECUTE'), false, 'anon may not');
select is(has_function_privilege('service_role', 'api.seller_set_product_cod(uuid,boolean,text)', 'EXECUTE'), false, 'service_role may not');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where a.grantee = 0 and p.proname = 'seller_set_product_cod'), 0, 'not executable by PUBLIC');
select has_column('catalog'::name, 'product'::name, 'cod_allowed'::name, 'catalog.product has cod_allowed');
select is(pg_temp.pcod(1), true, 'on by default, so nothing live changes');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a860000-0000-7000-8000-000000000001","role":"authenticated"}', true);

-- ============================================================================
-- A. the owner turns it off, then on, with no re-review and no version bump
-- ============================================================================
select is((api.seller_set_product_cod('de860000-0000-7000-8000-000000000001', false, 'cod-a-1') ->> 'cod_allowed')::boolean, false, 'A. off');
select is(pg_temp.pver(1), 1, 'A. a payment preference does not bump catalog.product.version');
select is((api.seller_set_product_cod('de860000-0000-7000-8000-000000000001', false, 'cod-a-2') ->> 'cod_allowed')::boolean, false, 'A. off again (no change, no new audit row)');
select is(pg_temp.audit_n(1), 1, 'A. exactly one audit row for the one real change so far');
select is((api.seller_set_product_cod('de860000-0000-7000-8000-000000000001', true, 'cod-a-3') ->> 'cod_allowed')::boolean, true, 'A. back on');
select is(pg_temp.audit_n(1), 2, 'A. and a second audit row for turning it back on');
select is((api.seller_set_product_cod('de860000-0000-7000-8000-000000000001', true, 'cod-a-3') ->> 'cod_allowed')::boolean, true, 'A. the same key replays the same answer');
select is(pg_temp.audit_n(1), 2, 'A. and does not write again');
select throws_ok($$select api.seller_set_product_cod('de860000-0000-7000-8000-000000000001', false, 'cod-a-3')$$, 'P0001', 'idempotency_conflict',
                 'A. the same key with a different value is refused');

-- off again, for the place_order checks below
select api.seller_set_product_cod('de860000-0000-7000-8000-000000000001', false, 'cod-a-4');

-- ============================================================================
-- B. a draft product's toggle works too (not gated by can_edit, unlike seller_update_product)
-- ============================================================================
select is((api.seller_set_product_cod('de860000-0000-7000-8000-000000000002', false, 'cod-b-1') ->> 'cod_allowed')::boolean, false, 'B. works on a draft product');

-- ============================================================================
-- C. refused once archived, refused for another shop's product, refused with no token
-- ============================================================================
select is(api.seller_change_product_status('de860000-0000-7000-8000-000000000002', 'archive', 1, 'cod-c-arch') ->> 'status', 'archived', 'C. product two archived');
select throws_ok($$select api.seller_set_product_cod('de860000-0000-7000-8000-000000000002', true, 'cod-c-1')$$, 'P0001', 'not_editable',
                 'C. an archived product cannot have its COD toggle changed');
select set_config('request.jwt.claims', '{"sub":"0a860000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.seller_set_product_cod('de860000-0000-7000-8000-000000000001', true, 'cod-c-2')$$, 'P0001', null,
                 'C. another shop cannot touch it (not_found, the stranger answer)');
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.seller_set_product_cod('de860000-0000-7000-8000-000000000001', true, 'cod-c-3')$$, 'P0001', 'not_authenticated',
                 'C. no token: not_authenticated');
reset role;

-- ============================================================================
-- D. checkout_preview names the product before place_order is even tried
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1860000-0000-7000-8000-000000000001","role":"authenticated"}', true);
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
insert into res select 'prev', api.checkout_preview('ad860000-0000-7000-8000-000000000001');
reset role;
select is((select jsonb_array_length(r -> 'switches' -> 'cod_blocked_products') from res where tag = 'prev'), 1,
          'D. checkout_preview names one COD-blocked product');
select is((select r -> 'switches' -> 'cod_blocked_products' -> 0 ->> 'title' from res where tag = 'prev'), 'Cod item one',
          'D. with its title');
select is((select r -> 'lines' -> 0 ->> 'cod_allowed' from res where tag = 'prev'), 'false', 'D. the cart line itself carries cod_allowed false');

-- ============================================================================
-- E. place_order: COD refused for this product, prepaid still works, COD works again once switched back on
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1860000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.place_order('cod-e-1', 'cod', 'ad860000-0000-7000-8000-000000000001')$$, 'P0001', 'cod_not_available',
                 'E. a COD order carrying this product is refused');
insert into res select 'ok_prepaid', api.place_order('cod-e-2', 'prepaid', 'ad860000-0000-7000-8000-000000000001');
reset role;
select is((select r ->> 'status' from res where tag = 'ok_prepaid'), 'pending_payment', 'E. prepaid is unaffected and the order is placed');
select is((select count(*)::int from oms."order" where customer_id = 'c1860000-0000-7000-8000-000000000001' and payment_method = 'cod'), 0,
          'E. no COD order for this customer exists');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a860000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.seller_set_product_cod('de860000-0000-7000-8000-000000000001', true, 'cod-e-3');
reset role;
-- the cart's own item was converted by the successful prepaid order; a fresh cart line for the re-check
insert into cart.cart (id, user_id, pincode) values ('ca860000-0000-7000-8000-000000000002', 'c1860000-0000-7000-8000-000000000001', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('cb860000-0000-7000-8000-000000000002', 'ca860000-0000-7000-8000-000000000002', 'ae860000-0000-7000-8000-000000000001', '5e860000-0000-7000-8000-000000000001', 1, '{}', 40000);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1860000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'ok_cod', api.place_order('cod-e-4', 'cod', 'ad860000-0000-7000-8000-000000000001');
reset role;
select is((select r ->> 'status' from res where tag = 'ok_cod'), 'pending_payment', 'E. with COD switched back on, a COD order for this product succeeds');

select * from finish();
rollback;
