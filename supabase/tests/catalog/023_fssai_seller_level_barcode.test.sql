-- pgTAP: shop-level FSSAI and the variant barcode (0279, C-279). Rolled back.
-- Users (hex uuids): 01 owner of S1 (approved), 02 owner of S2 (approved). Fixtures are this file's own rows.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the migrating role) ----------
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5e790000-0000-7000-8000-000000000001', '0a790000-0000-7000-8000-000000000001', 'Fss One', 'pgt-fss-one', 'B', '08', 'approved', now(), '0a790000-0000-7000-8000-0000000000a2'),
  ('5e790000-0000-7000-8000-000000000002', '0a790000-0000-7000-8000-000000000002', 'Fss Two', 'pgt-fss-two', 'B', '08', 'approved', now(), '0a790000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('f7900000-0000-7000-8000-0000000000f1', '5e790000-0000-7000-8000-000000000001', 'Main', '{"line1":"1 Road"}'::jsonb, '302001');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a790000-0000-7000-8000-000000000001', '5e790000-0000-7000-8000-000000000001'),
               ('0a790000-0000-7000-8000-000000000002', '5e790000-0000-7000-8000-000000000002')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into catalog.category (id, slug, name, required_licences, restricted) values
  ('ca790000-0000-7000-8000-000000000001', 'pgt-fss-food', 'Fss Food', array['fssai'], false),
  ('ca790000-0000-7000-8000-000000000002', 'pgt-fss-toy',  'Fss Toy',  array['bis'], false),
  ('ca790000-0000-7000-8000-000000000003', 'pgt-fss-plain', 'Fss Plain', '{}', false),
  ('ca790000-0000-7000-8000-000000000004', 'pgt-fss-both', 'Fss Both', array['fssai', 'bis'], false);
-- a legacy product-level attribute with the code fssai_number on the food category (it must not double the shop row)
insert into catalog.attribute (id, category_id, code, label, type, required) values
  ('a7790000-0000-7000-8000-000000000001', 'ca790000-0000-7000-8000-000000000001', 'fssai_number', 'Old product FSSAI', 'text', false);

-- ---------- structure and privileges ----------
select has_function('api'::name, 'seller_save_fssai'::name, array['uuid', 'text', 'date'], 'api.seller_save_fssai exists');
select is(has_function_privilege('authenticated', 'api.seller_save_fssai(uuid,text,date)', 'EXECUTE'), true, 'authenticated may call it');
select is(has_function_privilege('anon', 'api.seller_save_fssai(uuid,text,date)', 'EXECUTE'), false, 'anon may not');
select is(has_function_privilege('service_role', 'api.seller_save_fssai(uuid,text,date)', 'EXECUTE'), false, 'service_role may not');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where a.grantee = 0 and p.proname = 'seller_save_fssai'), 0, 'not executable by PUBLIC');
select has_column('catalog'::name, 'sku'::name, 'barcode'::name, 'catalog.sku.barcode exists');

create function pg_temp.missing(p text) returns jsonb language sql as $$ select api.seller_get_product(current_setting(p)::uuid) -> 'missing' $$;
-- ---------- products (as owner 01) ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select set_config('t.food', api.seller_create_product('5e790000-0000-7000-8000-000000000001', 'Fss Atta', 'ca790000-0000-7000-8000-000000000001', null, '1101', false, 'IN', '{}', 'f-c-1') ->> 'product_id', true);
select set_config('t.toy',  api.seller_create_product('5e790000-0000-7000-8000-000000000001', 'Fss Toy',  'ca790000-0000-7000-8000-000000000002', null, '9503', false, 'IN', '{}', 'f-c-2') ->> 'product_id', true);
select set_config('t.both', api.seller_create_product('5e790000-0000-7000-8000-000000000001', 'Fss Both', 'ca790000-0000-7000-8000-000000000004', null, '1101', false, 'IN', '{}', 'f-c-3') ->> 'product_id', true);
select set_config('t.plain', api.seller_create_product('5e790000-0000-7000-8000-000000000001', 'Fss Pot', 'ca790000-0000-7000-8000-000000000003', null, '6912', false, 'IN', '{}', 'f-c-4') ->> 'product_id', true);

-- ============================================================================
-- A. the gap
-- ============================================================================
select ok(pg_temp.missing('t.food') @> '["licence_fssai"]'::jsonb, 'a food product with no FSSAI on file: gap licence_fssai');
select ok(not (pg_temp.missing('t.food') @> '["category_licence"]'::jsonb), 'and not the all-purpose licence gap any more');
select ok(pg_temp.missing('t.toy') @> '["category_licence"]'::jsonb, 'another required licence still gives category_licence');
select ok(not (pg_temp.missing('t.toy') @> '["licence_fssai"]'::jsonb), 'and no FSSAI gap where FSSAI is not required');
select ok(pg_temp.missing('t.both') @> '["category_licence", "licence_fssai"]'::jsonb, 'fssai plus another licence: both gaps');
select ok(not (pg_temp.missing('t.plain') @> '["licence_fssai"]'::jsonb) and not (pg_temp.missing('t.plain') @> '["category_licence"]'::jsonb), 'a plain category has neither');

-- ============================================================================
-- B. the owner records the number
-- ============================================================================
select throws_ok($$select api.seller_save_fssai(null, '1234567890123', null)$$, 'P0001', 'invalid_input', '13 digits is refused');
select throws_ok($$select api.seller_save_fssai(null, '1234567890123A', null)$$, 'P0001', 'invalid_input', 'letters are refused');
select throws_ok($$select api.seller_save_fssai(null, '12345678901234', current_date - 1)$$, 'P0001', 'invalid_input', 'a past expiry is refused');
select throws_ok($$select api.seller_save_fssai('5e790000-0000-7000-8000-000000000002', '12345678901234', null)$$, 'P0001', 'not_found', 'not the owner of that shop: not_found');
select is(api.seller_save_fssai(null, '1234 5678 9012 34', current_date + 400) ->> 'status', 'unverified', 'saved, spaces ignored, not verified yet');
reset role;
select is((select number_text from parties.seller_licence where seller_id = '5e790000-0000-7000-8000-000000000001' and code = 'fssai'), '12345678901234', 'the number is stored without spaces');
select is((select entered_by from parties.seller_licence where seller_id = '5e790000-0000-7000-8000-000000000001' and code = 'fssai'), '0a790000-0000-7000-8000-000000000001'::uuid, 'entered by the owner');
select is((select count(*)::int from audit.audit_log where action = 'parties.seller_licence.self_save' and target_id = '5e790000-0000-7000-8000-000000000001'), 1, 'one audit row');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select ok(not (pg_temp.missing('t.food') @> '["licence_fssai"]'::jsonb), 'the gap is gone once a number is on file (verified or not)');
select ok(pg_temp.missing('t.both') @> '["category_licence"]'::jsonb and not (pg_temp.missing('t.both') @> '["licence_fssai"]'::jsonb), 'the other licence of "both" still blocks');

-- ============================================================================
-- C. verification, change and expiry
-- ============================================================================
reset role;
update parties.seller_licence set verified_by = '0a790000-0000-7000-8000-0000000000a2', verified_at = now()
 where seller_id = '5e790000-0000-7000-8000-000000000001' and code = 'fssai';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.seller_save_fssai(null, '12345678901234', current_date + 400) ->> 'status', 'verified', 'saving the same number and date keeps the verification');
select is(api.seller_save_fssai(null, '12345678901235', current_date + 400) ->> 'status', 'unverified', 'a changed number clears the verification');
reset role;
select is((select verified_at from parties.seller_licence where seller_id = '5e790000-0000-7000-8000-000000000001' and code = 'fssai'), null::timestamptz, 'verified_at is empty again');
-- expired on file: the gap returns
update parties.seller_licence set expires_on = current_date - 1 where seller_id = '5e790000-0000-7000-8000-000000000001' and code = 'fssai';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select ok(pg_temp.missing('t.food') @> '["licence_fssai"]'::jsonb, 'an expired number is the same as none: gap again');

-- ============================================================================
-- D. what the customer sees: verified and unexpired only, first row, no double
-- ============================================================================
reset role;
update catalog.product set status = 'published', attributes = '{"fssai_number": "99999999999999"}'::jsonb
 where id = current_setting('t.food')::uuid;
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at)
values ('e7790000-0000-7000-8000-000000000001', current_setting('t.food')::uuid, '5e790000-0000-7000-8000-000000000001', 'pgt-fss-atta', 'live', now());
update parties.seller_licence set expires_on = current_date + 100 where seller_id = '5e790000-0000-7000-8000-000000000001' and code = 'fssai';
create function pg_temp.rows() returns jsonb language sql as $$ select api.get_product_attributes(current_setting('t.food')::uuid) -> 'attributes' $$;
select is(pg_temp.rows() -> 0 ->> 'code', 'fssai_number', 'unverified: the legacy product-level value is the only fssai row (none from the shop)');
select is(pg_temp.rows() -> 0 ->> 'value', '99999999999999', 'and it is the product value, not the shop number');
update parties.seller_licence set verified_by = '0a790000-0000-7000-8000-0000000000a2', verified_at = now() where seller_id = '5e790000-0000-7000-8000-000000000001' and code = 'fssai';
select is(jsonb_array_length(pg_temp.rows()), 1, 'verified: one row, the shop row replaces the legacy product value');
select is(pg_temp.rows() -> 0 ->> 'value', '12345678901235', 'it carries the shop number');
select is(pg_temp.rows() -> 0 ->> 'label', 'FSSAI licence number', 'with its label');
select is(pg_temp.rows() -> 0 ->> 'label_hi', 'FSSAI लाइसेंस नंबर', 'and its Hindi label');
update parties.seller_licence set expires_on = current_date - 1 where seller_id = '5e790000-0000-7000-8000-000000000001' and code = 'fssai';
select is(pg_temp.rows() -> 0 ->> 'value', '99999999999999', 'verified but expired: the shop row is not shown');

-- ============================================================================
-- D2. who entered the number (0280): staff see a yes or no, the shop's own view does not carry it
-- ============================================================================
create function pg_temp.fssai_row(p_seller uuid) returns jsonb language sql as $$
  select e from jsonb_array_elements(parties.licence_checklist(p_seller, null)) e where e ->> 'code' = 'fssai' $$;
select is(pg_temp.fssai_row('5e790000-0000-7000-8000-000000000001') -> 'entered_by_shop', 'true'::jsonb, 'a number the owner typed: entered_by_shop is true');
update parties.seller_licence set entered_by = '0a790000-0000-7000-8000-0000000000a2' where seller_id = '5e790000-0000-7000-8000-000000000001' and code = 'fssai';
select is(pg_temp.fssai_row('5e790000-0000-7000-8000-000000000001') -> 'entered_by_shop', 'false'::jsonb, 'a number staff entered: false');
select is(pg_temp.fssai_row('5e790000-0000-7000-8000-000000000002'), null::jsonb, 'a shop with no licence has no row');
update parties.seller_licence set entered_by = '0a790000-0000-7000-8000-000000000001' where seller_id = '5e790000-0000-7000-8000-000000000001' and code = 'fssai';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select ok(not (api.seller_my_licences() -> 'checklist' -> 0 ? 'entered_by_shop'), 'the shop''s own licence view does not carry it');
reset role;

-- ============================================================================
-- E. barcode
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a790000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select set_config('t.sku1', (api.seller_save_sku(current_setting('t.plain')::uuid, null, null,
  '{"seller_sku":"POT-1","stock_type":"ready","mrp_paise":10000,"barcode":"8901234567890"}', 'b-s-1') -> 'skus' -> 0 ->> 'sku_id'), true);
select is(api.seller_get_product(current_setting('t.plain')::uuid) -> 'skus' -> 0 ->> 'barcode', '8901234567890', 'a variant carries its barcode');
select throws_ok($$select api.seller_save_sku(current_setting('t.plain')::uuid, null, null, '{"seller_sku":"POT-2","stock_type":"ready","mrp_paise":10000,"barcode":"123"}', 'b-s-2')$$, 'P0001', 'invalid_input', '3 digits is refused');
select throws_ok($$select api.seller_save_sku(current_setting('t.plain')::uuid, null, null, '{"seller_sku":"POT-2","stock_type":"ready","mrp_paise":10000,"barcode":"89012345678AB"}', 'b-s-3')$$, 'P0001', 'invalid_input', 'letters are refused');
select throws_ok($$select api.seller_save_sku(current_setting('t.plain')::uuid, null, null, '{"seller_sku":"POT-2","stock_type":"ready","mrp_paise":10000,"barcode":8901234567890}', 'b-s-4')$$, 'P0001', 'invalid_input', 'a JSON number is refused');
select throws_ok($$select api.seller_save_sku(current_setting('t.plain')::uuid, null, null, '{"seller_sku":"POT-2","stock_type":"ready","mrp_paise":10000,"barcode":"8901234567890"}', 'b-s-5')$$, 'P0001', 'duplicate_barcode', 'the same barcode on a second variant of the product is refused');
select lives_ok($$select api.seller_save_sku(current_setting('t.plain')::uuid, null, null, '{"seller_sku":"POT-3","stock_type":"ready","mrp_paise":10000,"barcode":"12345670"}', 'b-s-6')$$, 'an 8-digit barcode is accepted');
select lives_ok($$select api.seller_save_sku(current_setting('t.plain')::uuid, null, null, '{"seller_sku":"POT-4","stock_type":"ready","mrp_paise":10000}', 'b-s-7')$$, 'a variant with no barcode is accepted');
select lives_ok($$select api.seller_save_sku(current_setting('t.plain')::uuid, null, null, '{"seller_sku":"POT-5","stock_type":"ready","mrp_paise":10000,"barcode":""}', 'b-s-8')$$, 'an empty barcode means none');
select lives_ok($$select api.seller_save_sku(current_setting('t.toy')::uuid, null, null, '{"seller_sku":"TOY-1","stock_type":"ready","mrp_paise":10000,"barcode":"8901234567890"}', 'b-s-9')$$, 'the same barcode on another product is fine');
-- update path
select is(api.seller_save_sku(current_setting('t.plain')::uuid, current_setting('t.sku1')::uuid, 1, '{"barcode":"9780306406157"}', 'b-u-1') -> 'skus' -> 0 ->> 'barcode', '9780306406157', 'a barcode can be changed');
select is(api.seller_save_sku(current_setting('t.plain')::uuid, current_setting('t.sku1')::uuid, 2, '{"barcode":null}', 'b-u-2') -> 'skus' -> 0 -> 'barcode', 'null'::jsonb, 'and cleared with null');
select throws_ok(format($$select api.seller_save_sku(%L, %L, 3, '{"barcode":"12345670"}', 'b-u-3')$$, current_setting('t.plain'), current_setting('t.sku1')), 'P0001', 'duplicate_barcode', 'changing to a barcode another variant of the product has is refused');

select * from finish();
rollback;
