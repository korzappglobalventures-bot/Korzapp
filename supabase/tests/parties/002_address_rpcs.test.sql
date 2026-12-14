-- pgTAP: customer address RPCs (migration 0037): api.save_address, api.list_my_addresses, api.delete_my_address.
-- Spec: docs/DBSCHEMA.md section 6 (parties), 4.7 (writes through RPCs); docs/05-system-design.md section 28 step 2.
-- Everything runs as real callers: `set local role authenticated` plus request.jwt.claims. Results of successful calls go
-- to a temp table (tag -> response) so assertions can run as the migrating role. All ids are hex uuids; counts are scoped
-- to this test's own user ids (c2...) because demo seed rows may exist. Fixtures are rolled back with the transaction.
begin;
set local search_path to extensions, public;
select no_plan();

create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- ---------- grant for the one direct-table RLS isolation check below; rolled back with the test ----------
set local role r_parties;
grant usage on schema parties to authenticated;
grant select on parties.customer_address to authenticated;
reset role;

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_function('api', 'save_address', array['text','text','text','text','text','text','text','text','boolean','uuid','double precision','double precision','double precision','boolean']::name[], 'api.save_address exists');
select has_function('api', 'list_my_addresses', array[]::name[], 'api.list_my_addresses exists');
select has_function('api', 'delete_my_address', array['uuid']::name[], 'api.delete_my_address exists');

select ok((select prosecdef from pg_proc where oid = f::regprocedure), f || ' is SECURITY DEFINER')
  from unnest(array['api.save_address(text,text,text,text,text,text,text,text,boolean,uuid,double precision,double precision,double precision,boolean)',
                    'api.list_my_addresses()', 'api.delete_my_address(uuid)']) as f;
select ok(exists (select 1 from pg_proc p, unnest(p.proconfig) cfg where p.oid = f::regprocedure and cfg = 'search_path=""'),
          f || ' pins search_path to empty')
  from unnest(array['api.save_address(text,text,text,text,text,text,text,text,boolean,uuid,double precision,double precision,double precision,boolean)',
                    'api.list_my_addresses()', 'api.delete_my_address(uuid)']) as f;
select is(has_function_privilege('authenticated', f, 'EXECUTE'), true, 'authenticated can execute ' || f)
  from unnest(array['api.save_address(text,text,text,text,text,text,text,text,boolean,uuid,double precision,double precision,double precision,boolean)',
                    'api.list_my_addresses()', 'api.delete_my_address(uuid)']) as f;
select is(has_function_privilege(r, f, 'EXECUTE'), false, r || ' cannot execute ' || f)
  from unnest(array['anon', 'service_role']) as r,
       unnest(array['api.save_address(text,text,text,text,text,text,text,text,boolean,uuid,double precision,double precision,double precision,boolean)',
                    'api.list_my_addresses()', 'api.delete_my_address(uuid)']) as f;
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid = f::regprocedure and a.grantee = 0),
          f || ' is not executable by PUBLIC')
  from unnest(array['api.save_address(text,text,text,text,text,text,text,text,boolean,uuid,double precision,double precision,double precision,boolean)',
                    'api.list_my_addresses()', 'api.delete_my_address(uuid)']) as f;

-- ============================================================================
-- B. Authentication
-- ============================================================================
set local role anon;
select throws_ok($$select api.list_my_addresses()$$, '42501', null, 'B. anon cannot list addresses');
select throws_ok($$select api.save_address('A','+919876500001','1 Road',null,null,'Jaipur','08','302001')$$, '42501', null, 'B. anon cannot save an address');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.list_my_addresses()$$, 'P0001', 'forbidden', 'B. a session without a subject cannot list');
select throws_ok($$select api.save_address('A','+919876500001','1 Road',null,null,'Jaipur','08','302001')$$, 'P0001', 'forbidden', 'B. a session without a subject cannot save');
select throws_ok($$select api.delete_my_address('ad200000-0000-7000-8000-000000000001')$$, 'P0001', 'forbidden', 'B. a session without a subject cannot delete');
reset role;

-- ============================================================================
-- C. Validation (user A = c2...01); nothing is written by a rejected call
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.save_address('  ','+919876500001','1 Road',null,null,'Jaipur','08','302001')$$, 'P0001', 'invalid_input', 'C. blank name');
select throws_ok($$select api.save_address(null,'+919876500001','1 Road',null,null,'Jaipur','08','302001')$$, 'P0001', 'invalid_input', 'C. null name');
select throws_ok($$select api.save_address(repeat('n',121),'+919876500001','1 Road',null,null,'Jaipur','08','302001')$$, 'P0001', 'invalid_input', 'C. name over 120 characters');
select throws_ok($$select api.save_address('Asha','+919876500001','',null,null,'Jaipur','08','302001')$$, 'P0001', 'invalid_input', 'C. blank line1');
select throws_ok($$select api.save_address('Asha','+919876500001','1 Road',repeat('x',121),null,'Jaipur','08','302001')$$, 'P0001', 'invalid_input', 'C. line2 over 120 characters');
select throws_ok($$select api.save_address('Asha','+919876500001','1 Road',null,repeat('x',121),'Jaipur','08','302001')$$, 'P0001', 'invalid_input', 'C. landmark over 120 characters');
select throws_ok($$select api.save_address('Asha','+919876500001','1 Road',null,null,' ','08','302001')$$, 'P0001', 'invalid_input', 'C. blank city');
select throws_ok($$select api.save_address('Asha','9876500001','1 Road',null,null,'Jaipur','08','302001')$$, 'P0001', 'invalid_phone', 'C. phone without +91');
select throws_ok($$select api.save_address('Asha','+915876500001','1 Road',null,null,'Jaipur','08','302001')$$, 'P0001', 'invalid_phone', 'C. phone not starting 6-9');
select throws_ok($$select api.save_address('Asha','+91987650000','1 Road',null,null,'Jaipur','08','302001')$$, 'P0001', 'invalid_phone', 'C. phone too short');
select throws_ok($$select api.save_address('Asha',null,'1 Road',null,null,'Jaipur','08','302001')$$, 'P0001', 'invalid_phone', 'C. null phone');
select throws_ok($$select api.save_address('Asha','+919876500001','1 Road',null,null,'Jaipur','08','012345')$$, 'P0001', 'invalid_pincode', 'C. pincode starting 0');
select throws_ok($$select api.save_address('Asha','+919876500001','1 Road',null,null,'Jaipur','08','30200')$$, 'P0001', 'invalid_pincode', 'C. pincode of 5 digits');
select throws_ok($$select api.save_address('Asha','+919876500001','1 Road',null,null,'Jaipur','08','30200A')$$, 'P0001', 'invalid_pincode', 'C. pincode with a letter');
select throws_ok($$select api.save_address('Asha','+919876500001','1 Road',null,null,'Jaipur','00','302001')$$, 'P0001', 'invalid_state', 'C. state 00');
select throws_ok($$select api.save_address('Asha','+919876500001','1 Road',null,null,'Jaipur','25','302001')$$, 'P0001', 'invalid_state', 'C. state 25 (retired)');
select throws_ok($$select api.save_address('Asha','+919876500001','1 Road',null,null,'Jaipur','99','302001')$$, 'P0001', 'invalid_state', 'C. state 99 (centre jurisdiction)');
select throws_ok($$select api.save_address('Asha','+919876500001','1 Road',null,null,'Jaipur','8','302001')$$, 'P0001', 'invalid_state', 'C. one-digit state');
select throws_ok($$select api.save_address('Asha','+919876500001','1 Road',null,null,'Jaipur',null,'302001')$$, 'P0001', 'invalid_state', 'C. null state');
reset role;
select is((select count(*)::int from parties.customer_address where user_id = 'c2000000-0000-7000-8000-000000000001'), 0, 'C. rejected calls wrote no address');
select is((select count(*)::int from parties.customer_profile where user_id = 'c2000000-0000-7000-8000-000000000001'), 0, 'C. rejected calls created no profile');

-- ============================================================================
-- D. Create, default handling, update (user A)
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'a1', api.save_address('  Zed Home ', '+919876500001', ' 1 Main Road ', '   ', null, ' Jaipur ', '08', '302001', false);
reset role;
select is((select (r ->> 'is_default')::boolean from res where tag = 'a1'), true, 'D. the first address becomes the default even with make_default false');
select matches((select r ->> 'address_id' from res where tag = 'a1'), '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', 'D. an address id is returned');
select is((select default_address_id::text from parties.customer_profile where user_id = 'c2000000-0000-7000-8000-000000000001'),
          (select r ->> 'address_id' from res where tag = 'a1'), 'D. customer_profile.default_address_id points at it');
select is((select concat_ws('|', name, line1, coalesce(line2, '<null>'), coalesce(landmark, '<null>'), city, state_code, pincode, phone_e164)
             from parties.customer_address where id = (select (r ->> 'address_id')::uuid from res where tag = 'a1')),
          'Zed Home|1 Main Road|<null>|<null>|Jaipur|08|302001|+919876500001', 'D. values are trimmed and a blank line2 is stored as null');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'a2', api.save_address('Amy', '+919876500002', '2 Lake Road', 'Near park', 'Blue gate', 'Delhi', '07', '110001', false);
insert into res select 'a3', api.save_address('Bob', '+919876500003', '3 Hill Road', null, null, 'Pune', '27', '411001');
insert into res select 'list1', api.list_my_addresses();
reset role;
select is((select (r ->> 'is_default')::boolean from res where tag = 'a2'), false, 'D. a second address with make_default false is not the default');
select is((select (r ->> 'is_default')::boolean from res where tag = 'a3'), true, 'D. make_default (default true) moves the default');
select is((select r ->> 'default_address_id' from res where tag = 'list1'), (select r ->> 'address_id' from res where tag = 'a3'), 'D. list reports the new default id');
select is((select jsonb_array_length(r -> 'items') from res where tag = 'list1'), 3, 'D. list shows the three live addresses');
select is((select array_agg(i ->> 'name' order by ord) from res, jsonb_array_elements(r -> 'items') with ordinality as t(i, ord) where tag = 'list1'),
          array['Bob', 'Amy', 'Zed Home'], 'D. list order: default first, then by name');
select is((select (r -> 'items' -> 0 ->> 'is_default')::boolean from res where tag = 'list1'), true, 'D. only the first item is flagged default');
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') i where tag = 'list1' and (i ->> 'is_default')::boolean), 1, 'D. exactly one item is the default');
select is((select r -> 'items' -> 1 ->> 'line2' from res where tag = 'list1'), 'Near park', 'D. list carries line2');
select is((select r -> 'items' -> 1 ->> 'landmark' from res where tag = 'list1'), 'Blue gate', 'D. list carries landmark');
select is((select (select array_agg(k order by k) from jsonb_object_keys(r -> 'items' -> 0) k) from res where tag = 'list1'),
          array['address_id','city','has_geo','is_default','landmark','line1','line2','name','phone_e164','pincode','state_code'],
          'D. item shape: the documented keys (0091 adds has_geo) and nothing else');

-- update own address
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'a2u', api.save_address('Amy Two', '+919876500009', '22 Lake Road', null, null, 'Delhi', '07', '110002', false,
                                               (select (r ->> 'address_id')::uuid from res where tag = 'a2'));
insert into res select 'a3u', api.save_address('Bob', '+919876500003', '3 Hill Road', null, null, 'Mumbai', '27', '400001', false,
                                               (select (r ->> 'address_id')::uuid from res where tag = 'a3'));
reset role;
select is((select r ->> 'address_id' from res where tag = 'a2u'), (select r ->> 'address_id' from res where tag = 'a2'), 'D. an update keeps the address id');
select is((select (r ->> 'is_default')::boolean from res where tag = 'a2u'), false, 'D. updating a non-default address with make_default false leaves it non-default');
select is((select concat_ws('|', name, phone_e164, line1, line2 is null, pincode) from parties.customer_address
            where id = (select (r ->> 'address_id')::uuid from res where tag = 'a2')),
          'Amy Two|+919876500009|22 Lake Road|t|110002', 'D. the update changed the stored values');
select is((select (r ->> 'is_default')::boolean from res where tag = 'a3u'), true, 'D. updating the current default with make_default false keeps it the default');
select is((select default_address_id::text from parties.customer_profile where user_id = 'c2000000-0000-7000-8000-000000000001'),
          (select r ->> 'address_id' from res where tag = 'a3'), 'D. the default pointer is unchanged');
select is((select count(*)::int from parties.customer_address where user_id = 'c2000000-0000-7000-8000-000000000001' and deleted_at is null), 3,
          'D. updates created no new rows');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'a2d', api.save_address('Amy Two', '+919876500009', '22 Lake Road', null, null, 'Delhi', '07', '110002', true,
                                               (select (r ->> 'address_id')::uuid from res where tag = 'a2'));
reset role;
select is((select default_address_id::text from parties.customer_profile where user_id = 'c2000000-0000-7000-8000-000000000001'),
          (select r ->> 'address_id' from res where tag = 'a2'), 'D. an update with make_default true moves the default');

-- not_found
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.save_address('X','+919876500001','1 Road',null,null,'Jaipur','08','302001',true,'ad200000-0000-7000-8000-0000000000ff')$$,
                 'P0001', 'not_found', 'D. updating an unknown address id is not_found');
reset role;

-- ============================================================================
-- E. Isolation: user B (c2...02)
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'b_list0', api.list_my_addresses();
select throws_ok(format($$select api.save_address('Hijack','+919876500001','1 Road',null,null,'Jaipur','08','302001',true,%L)$$,
                        (select r ->> 'address_id' from res where tag = 'a1')),
                 'P0001', 'not_found', 'E. updating another user''s address is not_found');
select is((select count(*)::int from parties.customer_address), (select count(*)::int from parties.customer_address where user_id = 'c2000000-0000-7000-8000-000000000002'),
          'E. B sees only B''s rows through RLS (none of A''s)');
reset role;
select is((select jsonb_array_length(r -> 'items') from res where tag = 'b_list0'), 0, 'E. B''s list is empty while A has three addresses');
select is((select r -> 'default_address_id' from res where tag = 'b_list0'), 'null'::jsonb, 'E. B has no default');
select is((select name from parties.customer_address where id = (select (r ->> 'address_id')::uuid from res where tag = 'a1')), 'Zed Home',
          'E. the rejected hijack changed nothing');

-- B cannot delete A's address
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'b_del_foreign', to_jsonb(api.delete_my_address((select (r ->> 'address_id')::uuid from res where tag = 'a1')));
insert into res select 'b1', api.save_address('Bea', '+919876500004', '4 Road', null, null, 'Surat', '24', '395003');
insert into res select 'b_list1', api.list_my_addresses();
reset role;
select is((select r from res where tag = 'b_del_foreign'), 'false'::jsonb, 'E. deleting another user''s address returns false');
select is((select deleted_at is null from parties.customer_address where id = (select (r ->> 'address_id')::uuid from res where tag = 'a1')), true,
          'E. A''s address is untouched');
select is((select jsonb_array_length(r -> 'items') from res where tag = 'b_list1'), 1, 'E. B''s own list has one address');
select is((select r -> 'items' -> 0 ->> 'name' from res where tag = 'b_list1'), 'Bea', 'E. and it is B''s');

-- ============================================================================
-- F. Delete (user A)
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'del_nondefault', to_jsonb(api.delete_my_address((select (r ->> 'address_id')::uuid from res where tag = 'a1')));
insert into res select 'del_default', to_jsonb(api.delete_my_address((select (r ->> 'address_id')::uuid from res where tag = 'a2')));
insert into res select 'del_again', to_jsonb(api.delete_my_address((select (r ->> 'address_id')::uuid from res where tag = 'a2')));
insert into res select 'del_null', to_jsonb(api.delete_my_address(null));
insert into res select 'del_unknown', to_jsonb(api.delete_my_address('ad200000-0000-7000-8000-0000000000ff'));
insert into res select 'a_list2', api.list_my_addresses();
select throws_ok(format($$select api.save_address('Zed','+919876500001','1 Road',null,null,'Jaipur','08','302001',true,%L)$$,
                        (select r ->> 'address_id' from res where tag = 'a1')),
                 'P0001', 'not_found', 'F. a deleted address cannot be updated (not_found)');
reset role;
select is((select r from res where tag = 'del_nondefault'), 'true'::jsonb, 'F. deleting a non-default address returns true');
select is((select r from res where tag = 'del_default'), 'true'::jsonb, 'F. deleting the default address returns true');
select is((select default_address_id from parties.customer_profile where user_id = 'c2000000-0000-7000-8000-000000000001'), null::uuid,
          'F. deleting the default clears customer_profile.default_address_id');
select is((select r from res where tag = 'del_again'), 'false'::jsonb, 'F. deleting twice is an idempotent false');
select is((select r from res where tag = 'del_null'), 'false'::jsonb, 'F. a null id is a false no-op');
select is((select r from res where tag = 'del_unknown'), 'false'::jsonb, 'F. an unknown id is a false no-op');
select is((select deleted_at is not null from parties.customer_address where id = (select (r ->> 'address_id')::uuid from res where tag = 'a2')), true,
          'F. the delete is soft: the row stays with deleted_at set');
select is((select jsonb_array_length(r -> 'items') from res where tag = 'a_list2'), 1, 'F. the list shows only the one remaining address');
select is((select r -> 'default_address_id' from res where tag = 'a_list2'), 'null'::jsonb, 'F. the list reports no default after the default was deleted');
select is((select (r -> 'items' -> 0 ->> 'is_default')::boolean from res where tag = 'a_list2'), false, 'F. the remaining address is not flagged default');

-- ============================================================================
-- G. Limit (user L = c2...03): 10 live addresses
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is((select count(api.save_address('L' || g, '+919876500010', g || ' Road', null, null, 'Jaipur', '08', '302001', false))::int from generate_series(1, 10) g),
          10, 'G. ten addresses can be saved');
select throws_ok($$select api.save_address('L11','+919876500010','11 Road',null,null,'Jaipur','08','302001')$$, 'P0001', 'address_limit',
                 'G. the eleventh address raises address_limit');
insert into res select 'l_list', api.list_my_addresses();
insert into res select 'l_upd', api.save_address('L1 renamed', '+919876500010', '1 Road', null, null, 'Jaipur', '08', '302001', false,
                                                 (select (i ->> 'address_id')::uuid from res, jsonb_array_elements(r -> 'items') i where tag = 'l_list' and i ->> 'name' = 'L1'));
insert into res select 'l_del', to_jsonb(api.delete_my_address((select (i ->> 'address_id')::uuid from res, jsonb_array_elements(r -> 'items') i where tag = 'l_list' and i ->> 'name' = 'L2')));
insert into res select 'l_new', api.save_address('L12', '+919876500010', '12 Road', null, null, 'Jaipur', '08', '302001', false);
reset role;
select is((select jsonb_array_length(r -> 'items') from res where tag = 'l_list'), 10, 'G. ten items listed');
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') i where tag = 'l_list' and (i ->> 'is_default')::boolean), 1, 'G. only the first saved address is the default');
select is((select name from parties.customer_address where id = (select (r ->> 'address_id')::uuid from res where tag = 'l_upd')), 'L1 renamed',
          'G. updating an existing address works at the limit');
select is((select count(*)::int from parties.customer_address where user_id = 'c2000000-0000-7000-8000-000000000003' and deleted_at is null), 10,
          'G. after one delete and one add the user is back at ten (deleted rows do not count)');

-- ============================================================================
-- H. Integration with api.place_order (users c2...04 and c2...05)
-- ============================================================================
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('52000000-0000-7000-8000-000000000001', '0a000000-0000-7000-8000-0000000000a1', 'Addr Seller', 'Addr Seller Pvt Ltd', 'pgt-addr-s1', 'A', '08AAAAA0101A1Z5', '08', 'approved', 'enabled', now(), '0a000000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
  values ('62000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', 'AW1', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('52000000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('72000000-0000-7000-8000-000000000001', 'pgt-addr-cat', 'PGT Addr Category', 'pgt-addr-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
  values ('d2000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', '72000000-0000-7000-8000-000000000001', 'Addr vase', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
  values ('a2000000-0000-7000-8000-000000000001', 'd2000000-0000-7000-8000-000000000001', 'AV', 'ready', 60000);
insert into catalog.listing (id, product_id, seller_id, slug, status)
  values ('e2000000-0000-7000-8000-000000000001', 'd2000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', 'pgt-addr-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
  values ('a2000000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0a000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a2000000-0000-7000-8000-000000000001', '62000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', 100, '0a000000-0000-7000-8000-0000000000a2');
insert into cart.cart (id, user_id, pincode) values
  ('ca200000-0000-7000-8000-000000000004', 'c2000000-0000-7000-8000-000000000004', '302001'),
  ('ca200000-0000-7000-8000-000000000005', 'c2000000-0000-7000-8000-000000000005', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('cb200000-0000-7000-8000-000000000004', 'ca200000-0000-7000-8000-000000000004', 'a2000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb200000-0000-7000-8000-000000000005', 'ca200000-0000-7000-8000-000000000005', 'a2000000-0000-7000-8000-000000000001', '52000000-0000-7000-8000-000000000001', 1, '{}', 50000);

-- user 04: no address yet -> address_required; save one -> place_order with no address id succeeds on the saved default
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select throws_ok($$select api.place_order('k-addr-none', 'cod')$$, 'P0001', 'address_required', 'H. without a saved address place_order raises address_required');
insert into res select 'h4', api.save_address('Hema', '+919876500044', '44 Main Road', null, 'Temple', 'Jaipur', '08', '302001');
insert into res select 'h4_order', api.place_order('k-addr-ok', 'cod');
reset role;
select is((select r ->> 'status' from res where tag = 'h4_order'), 'pending_payment', 'H. place_order succeeds with the saved default address');
select is((select o.ship_to ->> 'address_id' from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'h4_order')),
          (select r ->> 'address_id' from res where tag = 'h4'), 'H. the order snapshots the saved address id');
select is((select o.ship_to ->> 'line1' || '|' || (o.ship_to ->> 'pincode') from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'h4_order')),
          '44 Main Road|302001', 'H. the order snapshots the saved address text');

-- user 05: saves, deletes the default; place_order then raises address_required, and an explicit deleted id address_not_found
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'h5', api.save_address('Ila', '+919876500055', '55 Main Road', null, null, 'Jaipur', '08', '302001');
insert into res select 'h5_del', to_jsonb(api.delete_my_address((select (r ->> 'address_id')::uuid from res where tag = 'h5')));
select throws_ok($$select api.place_order('k-addr-del', 'cod')$$, 'P0001', 'address_required', 'H. after deleting the default place_order raises address_required');
select throws_ok(format($$select api.place_order('k-addr-del2', 'cod', %L)$$, (select r ->> 'address_id' from res where tag = 'h5')),
                 'P0001', 'address_not_found', 'H. place_order with a deleted address id raises address_not_found');
reset role;
select is((select count(*)::int from oms."order" where customer_id = 'c2000000-0000-7000-8000-000000000005'), 0, 'H. no order was created for the user without an address');

select * from finish();
rollback;
