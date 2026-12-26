-- pgTAP: delivery modes and fees for the product page (migration 0222, DBSCHEMA C-225). Everything is read through api.product_delivery_options and compared with the
-- one rule (parties.delivery_offer / parties.delivery_fee). Rolled back. Ids are hex uuids prefixed 225 (a2250000 ...).
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- A. structure ----------
select has_function('api', 'product_delivery_options', array['uuid', 'text'], 'A. api.product_delivery_options exists');
select is(has_function_privilege(r.rname, 'api.product_delivery_options(uuid, text)', 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE')
  from (values ('anon', true), ('authenticated', true), ('service_role', false)) r(rname, expected);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a where p.proname = 'product_delivery_options' and p.pronamespace = 'api'::regnamespace and a.grantee = 0), 0, 'A. not executable by PUBLIC');
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false) and p.provolatile = 's', 'A. SECURITY DEFINER, empty search_path, stable')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'product_delivery_options';

-- ---------- fixtures ----------
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('a2250000-0000-7000-8000-000000000001', '0a225000-0000-7000-8000-0000000000a1', 'Opt Shop', 'Opt Shop Pvt Ltd', 'opt-s1', 'A', '08AAAAA2251A1Z5', '08', 'approved', 'enabled', now(), '0a225000-0000-7000-8000-0000000000a2'),
  ('a2250000-0000-7000-8000-000000000002', '0a225000-0000-7000-8000-0000000000a1', 'Opt Zone Shop', 'Opt Zone Pvt Ltd', 'opt-s2', 'A', '08AAAAA2252A1Z5', '08', 'approved', 'enabled', now(), '0a225000-0000-7000-8000-0000000000a2'),
  ('a2250000-0000-7000-8000-000000000003', '0a225000-0000-7000-8000-0000000000a1', 'Opt Hidden', 'Opt Hidden Pvt Ltd', 'opt-s3', 'A', '08AAAAA2253A1Z5', '08', 'warned', 'enabled', now(), '0a225000-0000-7000-8000-0000000000a2'),
  ('a2250000-0000-7000-8000-000000000004', '0a225000-0000-7000-8000-0000000000a1', 'Opt Rider Only', 'Opt Rider Pvt Ltd', 'opt-s4', 'A', '08AAAAA2254A1Z5', '08', 'approved', 'enabled', now(), '0a225000-0000-7000-8000-0000000000a2');
insert into auth.users (id, phone) values ('0a225000-0000-7000-8000-0000000000a1', '919922500099');
insert into parties.seller_delivery_settings (seller_id, modes, self_fee_paise, self_free_above_paise) values
  ('a2250000-0000-7000-8000-000000000001', '{SELF,PICKUP,HYPERLOCAL,COURIER}', 5000, 100000),
  ('a2250000-0000-7000-8000-000000000002', '{SELF,PICKUP}', 4000, null),
  ('a2250000-0000-7000-8000-000000000003', '{SELF}', 1000, null),
  ('a2250000-0000-7000-8000-000000000004', '{HYPERLOCAL}', null, null);
insert into parties.self_delivery_zone (id, seller_id, name, polygon, pincodes, fee_paise, active)
values ('b2250000-0000-7000-8000-000000000001', 'a2250000-0000-7000-8000-000000000002', 'Near', null, '{302001}', 3000, true);

-- ---------- B. refusals ----------
set local role anon;
select throws_ok($$select api.product_delivery_options(null, '302001')$$, 'P0001', 'invalid_input', 'B. null seller: invalid_input');
select throws_ok($$select api.product_delivery_options('a2250000-0000-7000-8000-000000000001', null)$$, 'P0001', 'invalid_input', 'B. null pincode: invalid_input');
select throws_ok($$select api.product_delivery_options('a2250000-0000-7000-8000-000000000001', '12345')$$, 'P0001', 'invalid_input', 'B. five digits: invalid_input');
select throws_ok($$select api.product_delivery_options('a2250000-0000-7000-8000-000000000001', '012345')$$, 'P0001', 'invalid_input', 'B. a leading zero: invalid_input');
select throws_ok($$select api.product_delivery_options('a2250000-0000-7000-8000-000000000001', '30200a')$$, 'P0001', 'invalid_input', 'B. a letter: invalid_input');

-- ---------- C. the shop with no zone rows: SELF everywhere, PICKUP; rider and courier not switched on ----------
create temp table got as select api.product_delivery_options('a2250000-0000-7000-8000-000000000001', '302001') as j;
grant select on got to anon;
select is((select array_agg(k order by k) from jsonb_object_keys((select j from got)) k), array['modes', 'pincode', 'reason', 'recommended', 'seller_id'], 'C. exactly seller_id, pincode, modes, recommended, reason');
select is((select array_agg(k order by k) from jsonb_object_keys((select j -> 'modes' -> 0 from got)) k), array['fee_paise', 'free_above_paise', 'mode'], 'C. a mode has exactly mode, fee_paise, free_above_paise');
select is((select jsonb_agg(m ->> 'mode') from got, jsonb_array_elements(j -> 'modes') m), '["SELF", "PICKUP"]'::jsonb, 'C. SELF then PICKUP; HYPERLOCAL and COURIER are in the shop settings but not switched on, so not listed');
select is((select (j -> 'modes' -> 0 ->> 'fee_paise')::int from got), 5000, 'C. the SELF fee is the shop''s flat fee');
select is((select (j -> 'modes' -> 0 ->> 'free_above_paise')::int from got), 100000, 'C. the SELF free-above amount is given');
select is((select (j -> 'modes' -> 1 ->> 'fee_paise')::int from got), 0, 'C. pickup is free');
select is((select j -> 'modes' -> 1 -> 'free_above_paise' from got), 'null'::jsonb, 'C. free_above is null outside SELF');
select is((select j ->> 'recommended' from got), 'SELF', 'C. the recommended mode is the rule''s');
reset role;
select is((select jsonb_agg(m ->> 'mode') from got, jsonb_array_elements(j -> 'modes') m), parties.delivery_offer('a2250000-0000-7000-8000-000000000001', '302001') -> 'offered', 'C. the list equals the rule''s offered list');
select is((select (m ->> 'fee_paise')::bigint from got, jsonb_array_elements(j -> 'modes') m where m ->> 'mode' = 'SELF'),
          parties.delivery_fee('a2250000-0000-7000-8000-000000000001', '302001', 'SELF', 0), 'C. the SELF fee equals the rule''s');

-- ---------- D. zones: the zone fee applies inside, nothing by SELF outside ----------
set local role anon;
select is((select m ->> 'fee_paise' from jsonb_array_elements(api.product_delivery_options('a2250000-0000-7000-8000-000000000002', '302001') -> 'modes') m where m ->> 'mode' = 'SELF'), '3000', 'D. inside the zone the zone fee applies');
select is((select jsonb_agg(m ->> 'mode') from jsonb_array_elements(api.product_delivery_options('a2250000-0000-7000-8000-000000000002', '110001') -> 'modes') m), '["PICKUP"]'::jsonb, 'D. outside the zone only pickup is listed');
select is((api.product_delivery_options('a2250000-0000-7000-8000-000000000002', '110001') -> 'modes' -> 0 ->> 'fee_paise'), '0', 'D. outside the zone the pickup fee is 0');

-- ---------- E. nothing to offer, hidden and unknown shops ----------
select is(api.product_delivery_options('a2250000-0000-7000-8000-000000000004', '302001') -> 'modes', '[]'::jsonb, 'E. a rider-only shop with the rider chain off lists nothing');
select ok((api.product_delivery_options('a2250000-0000-7000-8000-000000000004', '302001') ->> 'reason') like 'hyperlocal%', 'E. and says why, in the rule''s own words (hyperlocal_only on a fresh database, hyperlocal_no_pickup_point where the chain is on)');
select is(api.product_delivery_options('a2250000-0000-7000-8000-000000000003', '302001'), jsonb_build_object('seller_id', 'a2250000-0000-7000-8000-000000000003', 'pincode', '302001', 'modes', '[]'::jsonb, 'recommended', null, 'reason', null),
          'E. a shop that is not approved answers like a shop with nothing to offer');
select is(api.product_delivery_options(gen_random_uuid(), '302001') -> 'modes', '[]'::jsonb, 'E. an unknown seller lists nothing');
reset role;

select * from finish();
rollback;
