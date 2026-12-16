-- pgTAP: the seller brand picker (migration 0177, DBSCHEMA C-173): api.seller_brands, api.seller_create_brand, brand on create / update / read.
-- Users (hex uuids, rolled back): 01 owner of S1, 02 owner of S2 (both approved).
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5e5b0000-0000-7000-8000-000000000001', '0a5b0000-0000-7000-8000-000000000001', 'Brand One', 'pgt-brand-one', 'B', '08', 'approved', now(), '0a5b0000-0000-7000-8000-0000000000ff'),
  ('5e5b0000-0000-7000-8000-000000000002', '0a5b0000-0000-7000-8000-000000000002', 'Brand Two', 'pgt-brand-two', 'B', '08', 'approved', now(), '0a5b0000-0000-7000-8000-0000000000ff');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a5b0000-0000-7000-8000-000000000001', '5e5b0000-0000-7000-8000-000000000001'),
               ('0a5b0000-0000-7000-8000-000000000002', '5e5b0000-0000-7000-8000-000000000002')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into catalog.category (id, slug, name, restricted) values ('ca5b0000-0000-7000-8000-000000000001', 'pgt-brand-cat', 'Brand Category', false);
insert into catalog.brand (id, name, seller_id, verified) values
  ('b5b00000-0000-7000-8000-000000000001', 'Platform Brand', null, false),
  ('b5b00000-0000-7000-8000-000000000002', 'Verified One', '5e5b0000-0000-7000-8000-000000000001', true);

-- ---------- structure and privileges ----------
select has_function('api', 'seller_brands', array['uuid'], 'api.seller_brands exists');
select has_function('api', 'seller_create_brand', array['uuid','text','text'], 'api.seller_create_brand exists');
select is(has_function_privilege(r, 'api.seller_create_brand(uuid,text,text)', 'EXECUTE'), e, r || ' EXECUTE create brand = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select is(has_function_privilege('authenticated', 'catalog.brand_selectable(uuid,uuid)', 'EXECUTE'), false, 'the helper is not callable by clients');
select ok(exists (select 1 from pg_indexes where schemaname = 'catalog' and indexname = 'brand_name_norm_key'), 'names are unique ignoring case and spacing');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a5b0000-0000-7000-8000-000000000001","role":"authenticated"}', true);

-- ---------- create ----------
select set_config('t.b1', api.seller_create_brand('5e5b0000-0000-7000-8000-000000000001', '  Clay   House ', 'b-1') ->> 'id', true);
select ok(current_setting('t.b1') ~ '^[0-9a-f-]{36}$', 'a brand is created');
select is(api.seller_create_brand('5e5b0000-0000-7000-8000-000000000001', 'Clay House', 'b-1b') ->> 'name', 'Clay House', 'the name is trimmed and collapsed');
select is(api.seller_create_brand('5e5b0000-0000-7000-8000-000000000001', 'clay house', 'b-2') ->> 'id', current_setting('t.b1'), 'same name, any case, new key: the same brand back');
select is(api.seller_create_brand('5e5b0000-0000-7000-8000-000000000001', 'Clay House', 'b-1') ->> 'replayed', 'true', 'same key replays');
select is(api.seller_create_brand('5e5b0000-0000-7000-8000-000000000001', 'Clay House', 'b-1') ->> 'verified', 'false', 'a new brand is unverified');
select throws_ok($$select api.seller_create_brand('5e5b0000-0000-7000-8000-000000000001', 'Other Name', 'b-1')$$, 'P0001', 'idempotency_conflict', 'same key, different name');
select throws_ok($$select api.seller_create_brand('5e5b0000-0000-7000-8000-000000000001', 'platform brand', 'b-3')$$, 'P0001', 'brand_name_taken', 'a platform brand name is taken');
select throws_ok($$select api.seller_create_brand('5e5b0000-0000-7000-8000-000000000001', 'x', 'b-4')$$, 'P0001', 'invalid_input', 'too short');
select throws_ok(format($$select api.seller_create_brand('5e5b0000-0000-7000-8000-000000000001', %L, 'b-5')$$, repeat('a', 61)), 'P0001', 'invalid_input', 'too long');
select throws_ok(format($$select api.seller_create_brand('5e5b0000-0000-7000-8000-000000000001', %L, 'b-6')$$, 'Bad' || chr(7) || 'Name'), 'P0001', 'invalid_input', 'control character');
select throws_ok($$select api.seller_create_brand('5e5b0000-0000-7000-8000-000000000001', null, 'b-7')$$, 'P0001', 'invalid_input', 'null name');
select throws_ok($$select api.seller_create_brand('5e5b0000-0000-7000-8000-000000000002', 'Not Mine', 'b-8')$$, 'P0001', 'not_found', 'another seller id: not_found');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'catalog.brand.create' and target_id = current_setting('t.b1')), 1, 'one audit row, written once');
set local role authenticated;

select set_config('request.jwt.claims', '{"sub":"0a5b0000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.seller_create_brand('5e5b0000-0000-7000-8000-000000000002', 'CLAY HOUSE', 'b-9')$$, 'P0001', 'brand_name_taken', 'another seller cannot take a held name');

-- ---------- the list ----------
select is(jsonb_array_length(api.seller_brands('5e5b0000-0000-7000-8000-000000000002')), 2, 'seller 2 sees the platform brand and the verified one, not seller 1''s unverified brand');
select is(api.seller_brands('5e5b0000-0000-7000-8000-000000000002') -> 0 ->> 'name', 'Platform Brand', 'sorted by name');
select throws_ok($$select api.seller_brands('5e5b0000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'not another seller''s list');
select set_config('request.jwt.claims', '{"sub":"0a5b0000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(jsonb_array_length(api.seller_brands('5e5b0000-0000-7000-8000-000000000001')), 3, 'seller 1 sees three');
select is(api.seller_brands('5e5b0000-0000-7000-8000-000000000001') -> 0 ->> 'name', 'Clay House', 'own brands come first');
select is(api.seller_brands('5e5b0000-0000-7000-8000-000000000001') -> 0 ->> 'own', 'true', 'and say so');

-- ---------- on a product ----------
select set_config('t.p', api.seller_create_product('5e5b0000-0000-7000-8000-000000000001', 'Branded Pot', 'ca5b0000-0000-7000-8000-000000000001',
  null, '6912', false, 'IN', '{}', 'bp-1', current_setting('t.b1')::uuid) ->> 'product_id', true);
select is(api.seller_get_product(current_setting('t.p')::uuid) -> 'brand' ->> 'name', 'Clay House', 'create with an own brand');
select is(api.seller_get_product(current_setting('t.p')::uuid) -> 'brand' ->> 'verified', 'false', 'the read says it is unverified');
reset role;
select is((select b.brand_id::text from catalog.product b where b.id = current_setting('t.p')::uuid), current_setting('t.b1'), 'stored on the product');
set local role authenticated;
select is(api.seller_create_product('5e5b0000-0000-7000-8000-000000000001', 'Plain Pot', 'ca5b0000-0000-7000-8000-000000000001',
  null, '6912', false, 'IN', '{}', 'bp-2') -> 'brand', 'null'::jsonb, 'the old nine-argument call still works: no brand');
select throws_ok($$select api.seller_create_product('5e5b0000-0000-7000-8000-000000000001', 'Bad Brand', 'ca5b0000-0000-7000-8000-000000000001', null, '6912', false, 'IN', '{}', 'bp-3', 'b5b00000-0000-7000-8000-0000000000ee')$$,
  'P0001', 'invalid_input', 'unknown brand');
select is(api.seller_update_product(current_setting('t.p')::uuid, 1, '{"brand_id":"b5b00000-0000-7000-8000-000000000002"}', 'bu-1') -> 'brand' ->> 'name', 'Verified One', 'update to a verified brand');
select is((api.seller_get_product(current_setting('t.p')::uuid) ->> 'version')::int, 2, 'version moved');
select is(api.seller_update_product(current_setting('t.p')::uuid, 2, '{"brand_id":"b5b00000-0000-7000-8000-000000000001"}', 'bu-2') -> 'brand' ->> 'name', 'Platform Brand', 'update to a platform brand');
select is(api.seller_update_product(current_setting('t.p')::uuid, 3, '{"brand_id":null}', 'bu-3') -> 'brand', 'null'::jsonb, 'null clears the brand');
select throws_ok(format($$select api.seller_update_product(%L, 4, '{"brand_id":"nope"}', 'bu-4')$$, current_setting('t.p')), 'P0001', 'invalid_input', 'not a uuid');
select throws_ok(format($$select api.seller_update_product(%L, 4, '{"brand_id":5}', 'bu-5')$$, current_setting('t.p')), 'P0001', 'invalid_input', 'a number');
select throws_ok(format($$select api.seller_update_product(%L, 4, '{"brand_id":"b5b00000-0000-7000-8000-0000000000ee"}', 'bu-6')$$, current_setting('t.p')), 'P0001', 'invalid_input', 'unknown brand');
select set_config('request.jwt.claims', '{"sub":"0a5b0000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select set_config('t.p2', api.seller_create_product('5e5b0000-0000-7000-8000-000000000002', 'Two Pot', 'ca5b0000-0000-7000-8000-000000000001',
  null, '6912', false, 'IN', '{}', 'bp-4') ->> 'product_id', true);
select throws_ok(format($$select api.seller_update_product(%L, 1, jsonb_build_object('brand_id', %L), 'bu-7')$$, current_setting('t.p2'), current_setting('t.b1')),
  'P0001', 'invalid_input', 'seller 2 cannot use seller 1''s unverified brand');
select throws_ok(format($$select api.seller_create_product('5e5b0000-0000-7000-8000-000000000002', 'Two Pot B', 'ca5b0000-0000-7000-8000-000000000001', null, '6912', false, 'IN', '{}', 'bp-5', %L)$$, current_setting('t.b1')),
  'P0001', 'invalid_input', 'nor on create');
select is(api.seller_update_product(current_setting('t.p2')::uuid, 1, '{"brand_id":"b5b00000-0000-7000-8000-000000000002"}', 'bu-8') -> 'brand' ->> 'name', 'Verified One', 'a verified brand of another seller is usable');

-- ---------- the cap ----------
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason) values
  ('catalog.brand_max_per_seller', 'global', '3', 'int', tstzrange(now() - interval '1 hour', null, '[)'), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'test');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a5b0000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select ok(api.seller_create_brand('5e5b0000-0000-7000-8000-000000000001', 'Second Own', 'c-1') ->> 'id' is not null, 'second own brand fits a cap of 3 (Verified One counts as held)') ;
select throws_ok($$select api.seller_create_brand('5e5b0000-0000-7000-8000-000000000001', 'Third Own', 'c-2')$$, 'P0001', 'brand_limit', 'the cap is enforced');
select is(api.seller_create_brand('5e5b0000-0000-7000-8000-000000000001', 'second own', 'c-3') ->> 'name', 'Second Own', 'asking again for a held name is not a new brand');

select * from finish();
rollback;
