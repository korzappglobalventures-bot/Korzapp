-- pgTAP: checkout uses the seller's delivery settings (migration 0109, DBSCHEMA C-114): api.checkout_preview(p_address_id) and
-- api.place_order(..., p_delivery). Spec: PRD 5.9 (Part A: serviceability and the customer's choice; no fee, no promise date).
-- Everything runs as real callers (set local role authenticated + request.jwt.claims). Results are kept in temp tables so assertions can run as
-- the migrating role. Fixtures are inserted inside the test transaction and rolled back.
--
-- Sellers (all COD enabled, segment A):
--   S1 SELF, one active zone [302001], cut-off 17:00, slots Morning 10:00-12:00 and Evening 17:30-19:30
--   S2 SELF, no zone row at all (serves every pincode: zones_not_set)
--   S3 SELF, one zone, inactive (serves nothing by SELF)
--   S4 SELF + PICKUP, one active zone [110001]
--   S5 PICKUP only
-- Customers: cu1 (302001) buys from S1+S2+S4+S5; cu2 (110001) from S1; cu3 (302001) from S3; cu4 (302001) from S1+S3; cu5 and cu6 (110001) from S2.
begin;
set local search_path to extensions, public;
select no_plan();

create temp table res (tag text primary key, r jsonb);
create temp table kv  (k text primary key, v text);
grant all on res, kv to authenticated;

-- ============================================================================
-- A. Fixtures
-- ============================================================================
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
select ('5e104100-0000-7000-8000-00000000000' || n)::uuid, '0a104100-0000-7000-8000-000000000001', 'Zone Seller ' || n, 'Zone Seller ' || n || ' Pvt Ltd', 'pgt-zs-' || n,
       'A', '08AAAAA010' || n || 'A1Z5', '08', 'approved', 'enabled', now(), '0a104100-0000-7000-8000-0000000000ff'
  from generate_series(1, 5) n;
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('f1041000-0000-7000-8000-00000000000' || n)::uuid, ('5e104100-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '302001'
  from generate_series(1, 5) n;
insert into parties.seller_delivery_settings (seller_id, modes, self_fee_paise, cutoff_time, slots) values
  ('5e104100-0000-7000-8000-000000000001', '{SELF}', 0, '17:00',
   '[{"label":"Morning","from":"10:00","to":"12:00"},{"label":"Evening","from":"17:30","to":"19:30"}]'::jsonb),
  ('5e104100-0000-7000-8000-000000000002', '{SELF}', 0, null, null),
  ('5e104100-0000-7000-8000-000000000003', '{SELF}', 0, null, null),
  ('5e104100-0000-7000-8000-000000000004', '{SELF,PICKUP}', 0, null, null),
  ('5e104100-0000-7000-8000-000000000005', '{PICKUP}', null, null, null);
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active) values
  ('2e104100-0000-7000-8000-000000000001', '5e104100-0000-7000-8000-000000000001', 'Zone 1', '{302001}', true),
  ('2e104100-0000-7000-8000-000000000003', '5e104100-0000-7000-8000-000000000003', 'Zone 3', '{302001}', false),
  ('2e104100-0000-7000-8000-000000000004', '5e104100-0000-7000-8000-000000000004', 'Zone 4', '{110001}', true);
-- the owner of S1 (for the seller read)
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select '0a104100-0000-7000-8000-000000000001'::uuid, r.id, '5e104100-0000-7000-8000-000000000001'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role r where r.code = 'seller_owner';

insert into catalog.category (id, slug, name, path) values ('71041000-0000-7000-8000-000000000001', 'pgt-zone-cat', 'PGT Zone Category', 'pgt-zone-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('d1041000-0000-7000-8000-00000000000' || n)::uuid, ('5e104100-0000-7000-8000-00000000000' || n)::uuid, '71041000-0000-7000-8000-000000000001', 'Zone item ' || n, '6913', 'published'
  from generate_series(1, 5) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('a1041000-0000-7000-8000-00000000000' || n)::uuid, ('d1041000-0000-7000-8000-00000000000' || n)::uuid, 'Z' || n, 'ready', 10000 from generate_series(1, 5) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('e1041000-0000-7000-8000-00000000000' || n)::uuid, ('d1041000-0000-7000-8000-00000000000' || n)::uuid, ('5e104100-0000-7000-8000-00000000000' || n)::uuid, 'pgt-zl-' || n, 'live'
  from generate_series(1, 5) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a1041000-0000-7000-8000-00000000000' || n)::uuid, 10000, 10000, tstzrange(now() - interval '1 day', null, '[)'), '0a104100-0000-7000-8000-0000000000a2' from generate_series(1, 5) n;
select inventory.receive_stock(('a1041000-0000-7000-8000-00000000000' || n)::uuid, ('f1041000-0000-7000-8000-00000000000' || n)::uuid,
                               ('5e104100-0000-7000-8000-00000000000' || n)::uuid, 100, '0a104100-0000-7000-8000-0000000000a2')
  from generate_series(1, 5) n;

insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad104100-0000-7000-8000-000000000001', 'c1041000-0000-7000-8000-000000000001', 'U1 Home', '+919999900001', '1 Main Road', 'Jaipur', '08', '302001'),
  ('ad104100-0000-7000-8000-000000000002', 'c1041000-0000-7000-8000-000000000002', 'U2 Home', '+919999900002', '2 Main Road', 'Delhi',  '07', '110001'),
  ('ad104100-0000-7000-8000-000000000003', 'c1041000-0000-7000-8000-000000000003', 'U3 Home', '+919999900003', '3 Main Road', 'Jaipur', '08', '302001'),
  ('ad104100-0000-7000-8000-000000000004', 'c1041000-0000-7000-8000-000000000004', 'U4 Home', '+919999900004', '4 Main Road', 'Jaipur', '08', '302001'),
  ('ad104100-0000-7000-8000-000000000005', 'c1041000-0000-7000-8000-000000000005', 'U5 Home', '+919999900005', '5 Main Road', 'Delhi',  '07', '110001'),
  ('ad104100-0000-7000-8000-000000000006', 'c1041000-0000-7000-8000-000000000006', 'U6 Home', '+919999900006', '6 Main Road', 'Delhi',  '07', '110001'),
  ('ad104100-0000-7000-8000-0000000000d1', 'c1041000-0000-7000-8000-000000000001', 'U1 Gone', '+919999900001', '7 Old Road',  'Jaipur', '08', '302001');
update parties.customer_address set deleted_at = now() where id = 'ad104100-0000-7000-8000-0000000000d1';
insert into cart.cart (id, user_id, pincode)
select ('ca104100-0000-7000-8000-00000000000' || n)::uuid, ('c1041000-0000-7000-8000-00000000000' || n)::uuid, '302001' from generate_series(1, 6) n;
-- cart lines: (cart, seller)
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select gen_random_uuid(), ('ca104100-0000-7000-8000-00000000000' || c)::uuid, ('a1041000-0000-7000-8000-00000000000' || s)::uuid,
       ('5e104100-0000-7000-8000-00000000000' || s)::uuid, 1, '{}', 10000
  from (values (1, 1), (1, 2), (1, 4), (1, 5), (2, 1), (3, 3), (4, 1), (4, 3), (5, 2), (6, 2)) v(c, s);

-- the earliest bookable day of S1 right now (it depends on the time of day the test runs)
insert into kv select 'e1', parties.delivery_offer('5e104100-0000-7000-8000-000000000001', '302001') ->> 'earliest_day';
insert into kv select 'e1p1', ((select v from kv where k = 'e1')::date + 1)::text;
insert into kv select 'e1m1', ((select v from kv where k = 'e1')::date - 1)::text;
insert into kv select 'e1p4', ((select v from kv where k = 'e1')::date + 4)::text;

create function pg_temp.sel(p_tag text, p_n int) returns jsonb language sql as $$
  select e from res, jsonb_array_elements(r -> 'delivery' -> 'sellers') e
   where tag = p_tag and e ->> 'seller_id' = '5e104100-0000-7000-8000-00000000000' || p_n
$$;
create function pg_temp.ship(p_tag text, p_n int) returns oms.shipment language sql as $$
  select s from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = p_tag)
                                 and s.seller_id = ('5e104100-0000-7000-8000-00000000000' || p_n)::uuid
$$;

-- ============================================================================
-- B. Structure and privileges
-- ============================================================================
select has_function('api', 'place_order', array['text', 'text', 'uuid', 'bigint', 'jsonb']::name[], 'B. place_order takes the delivery choice as a 5th argument');
select has_function('api', 'checkout_preview', array['uuid']::name[], 'B. checkout_preview takes the address id');
select is((select count(*)::int from pg_proc where proname = 'place_order' and pronamespace = 'api'::regnamespace), 1, 'B. exactly one place_order (the 4-argument one is gone)');
select is((select count(*)::int from pg_proc where proname = 'checkout_preview' and pronamespace = 'api'::regnamespace), 1, 'B. exactly one checkout_preview (the zero-argument one is gone)');
select is(pg_get_userbyid(p.proowner)::text, 'postgres', 'B. ' || p.proname || ' is owned by the migrating role')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('place_order', 'checkout_preview');
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'B. ' || p.proname || ' is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('place_order', 'checkout_preview');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, 'B. ' || r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(rname, expected)
 cross join (values ('api.place_order(text,text,uuid,bigint,jsonb)'), ('api.checkout_preview(uuid)')) f(fn);
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                       where p.pronamespace = 'api'::regnamespace and a.grantee = 0 and p.proname in ('place_order', 'checkout_preview')),
          'B. neither is executable by PUBLIC');
-- calls with the old argument lists still resolve
select is(pg_get_function_arguments('api.place_order(text,text,uuid,bigint,jsonb)'::regprocedure),
          'p_idempotency_key text, p_payment_method text DEFAULT ''cod''::text, p_address_id uuid DEFAULT NULL::uuid, p_expected_total_paise bigint DEFAULT NULL::bigint, p_delivery jsonb DEFAULT NULL::jsonb',
          'B. every new argument has a default, so 1- to 4-argument calls keep working');

-- ============================================================================
-- C. Preview (cu1: S1 + S2 + S4 + S5, address 302001)
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1041000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'old', api.checkout_preview();
insert into res select 'nul', api.checkout_preview(null);
insert into res select 'prev1', api.checkout_preview('ad104100-0000-7000-8000-000000000001');
select throws_ok($$select api.checkout_preview('ad104100-0000-7000-8000-000000000002')$$, 'P0001', 'not_found', 'C. another customer''s address is not_found');
select throws_ok($$select api.checkout_preview('ad104100-0000-7000-8000-0000000000ff')$$, 'P0001', 'not_found', 'C. an unknown address is not_found (the same answer)');
select throws_ok($$select api.checkout_preview('ad104100-0000-7000-8000-0000000000d1')$$, 'P0001', 'not_found', 'C. a deleted address is not_found');
reset role;
-- the same message AND the same detail for the three
create temp table errs (k text primary key, m text, d text);
grant all on errs to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1041000-0000-7000-8000-000000000001","role":"authenticated"}', true);
do $$ declare m text; d text; begin
  begin perform api.checkout_preview('ad104100-0000-7000-8000-000000000002'); exception when others then get stacked diagnostics m = message_text, d = pg_exception_detail; insert into errs values ('other', m, d); end;
  begin perform api.checkout_preview('ad104100-0000-7000-8000-0000000000ff'); exception when others then get stacked diagnostics m = message_text, d = pg_exception_detail; insert into errs values ('unknown', m, d); end;
end $$;
reset role;
select is((select m || '|' || coalesce(d, '') from errs where k = 'other'), (select m || '|' || coalesce(d, '') from errs where k = 'unknown'),
          'C. someone else''s address and an unknown one give an identical error (message and detail)');

select is((select r -> 'delivery' from res where tag = 'old'), null::jsonb, 'C. with no argument the preview has no delivery block (the cart page is unchanged)');
select is((select r -> 'delivery' from res where tag = 'nul'), null::jsonb, 'C. with a null address it is the same');
select is((select r - 'delivery' from res where tag = 'prev1'), (select r from res where tag = 'old'), 'C. with an address, everything else in the preview is the old answer');
select is((select r -> 'delivery' ->> 'ok' from res where tag = 'prev1'), 'true', 'C. every shop can be served: delivery.ok');
select is((select jsonb_array_length(r -> 'delivery' -> 'sellers') from res where tag = 'prev1'), 4, 'C. one entry per shop in the cart');
select is((select r -> 'delivery' ->> 'pincode' from res where tag = 'prev1'), '302001', 'C. the pincode comes from the address');
select is(pg_temp.sel('prev1', 1) -> 'offered', '["SELF"]'::jsonb, 'C. S1 inside its zone: SELF');
select is(jsonb_array_length(pg_temp.sel('prev1', 1) -> 'slots'), 2, 'C. S1 lists its two slots');
select is(pg_temp.sel('prev1', 1) ->> 'seller_name', 'Zone Seller 1', 'C. the shop name is there for the screen');
select is(pg_temp.sel('prev1', 2) -> 'zones_not_set', 'true'::jsonb, 'C. S2 (no zone rows) serves everywhere and says so');
select is(pg_temp.sel('prev1', 4) -> 'offered', '["PICKUP"]'::jsonb, 'C. S4 outside its zone: PICKUP only');
select is(pg_temp.sel('prev1', 4) ->> 'self_reason', 'outside_zone', 'C. ... and the reason');
select is(pg_temp.sel('prev1', 5) ->> 'recommended', 'PICKUP', 'C. S5 recommended PICKUP');

-- ============================================================================
-- D. place_order refusals (cu1, cart of four shops). Nothing may be created, claimed or reserved by any of them.
-- ============================================================================
insert into kv select 'stock_before', sum(reserved)::text from inventory.stock where seller_id::text like '5e104100%';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1041000-0000-7000-8000-000000000001","role":"authenticated"}', true);
-- shape
select throws_ok($$select api.place_order('k-d1', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '[]'::jsonb)$$, 'P0001', 'invalid_input', 'D. an array is not a delivery choice');
select throws_ok($$select api.place_order('k-d2', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '"SELF"'::jsonb)$$, 'P0001', 'invalid_input', 'D. a string is not a delivery choice');
select throws_ok($$select api.place_order('k-d3', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"abc":{"mode":"SELF"}}'::jsonb)$$, 'P0001', 'invalid_input', 'D. a key that is not a seller id');
select throws_ok($$select api.place_order('k-d4', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000001":"SELF"}'::jsonb)$$, 'P0001', 'invalid_input', 'D. an entry that is not an object');
select throws_ok($$select api.place_order('k-d5', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000001":{}}'::jsonb)$$, 'P0001', 'invalid_input', 'D. an empty entry');
select throws_ok($$select api.place_order('k-d6', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000001":{"mode":"SELF","fee":0}}'::jsonb)$$, 'P0001', 'invalid_input', 'D. an unknown key in an entry');
select throws_ok($$select api.place_order('k-d7', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000001":{"mode":"DRONE"}}'::jsonb)$$, 'P0001', 'invalid_input', 'D. an unknown mode');
select throws_ok($$select api.place_order('k-d8', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000001":{"mode":5}}'::jsonb)$$, 'P0001', 'invalid_input', 'D. a mode that is not a string');
select throws_ok($$select api.place_order('k-d9', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000001":{"slot":{"day":"2030-01-01","index":1,"x":1}}}'::jsonb)$$, 'P0001', 'invalid_input', 'D. an unknown key in a slot');
select throws_ok($$select api.place_order('k-d10', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000001":{"slot":{"day":"2030-01-01","index":7}}}'::jsonb)$$, 'P0001', 'invalid_input', 'D. a slot index outside 1..6');
select throws_ok($$select api.place_order('k-d11', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000001":{"slot":{"day":"2030-01-01","index":"1"}}}'::jsonb)$$, 'P0001', 'invalid_input', 'D. a slot index that is a string');
select throws_ok($$select api.place_order('k-d12', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000001":{"slot":null}}'::jsonb)$$, 'P0001', 'invalid_input', 'D. a null slot (leave the key out instead)');
select throws_ok($$select api.place_order('k-d13', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000001":{"slot":{"day":20301201,"index":1}}}'::jsonb)$$, 'P0001', 'invalid_input', 'D. a slot day that is not a string');
-- size cap
select throws_ok(format($q$select api.place_order('k-d14', 'cod', 'ad104100-0000-7000-8000-000000000001', null, %L::jsonb)$q$,
                        (select jsonb_object_agg(gen_random_uuid()::text, jsonb_build_object('mode', 'SELF')) from generate_series(1, 60))::text),
                 'P0001', 'invalid_input', 'D. a payload over 2048 characters');
-- keys that are not in the cart, and more keys than shops
select throws_ok($$select api.place_order('k-d15', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-0000000000ee":{"mode":"SELF"}}'::jsonb)$$, 'P0001', 'invalid_input', 'D. a seller that is not in the cart is invalid_input, not ignored');
select throws_ok($$select api.place_order('k-d16', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000003":{"mode":"SELF"}}'::jsonb)$$, 'P0001', 'invalid_input', 'D. a real seller that is not in THIS cart is invalid_input');
select throws_ok($$select api.place_order('k-d17', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000001":{"mode":"SELF"},"5e104100-0000-7000-8000-000000000002":{"mode":"SELF"},"5e104100-0000-7000-8000-000000000004":{"mode":"PICKUP"},"5e104100-0000-7000-8000-000000000005":{"mode":"PICKUP"},"5e104100-0000-7000-8000-0000000000ee":{"mode":"SELF"}}'::jsonb)$$,
                 'P0001', 'invalid_input', 'D. more entries than shops in the cart');
-- modes that are not offered
select throws_ok($$select api.place_order('k-d20', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000001":{"mode":"HYPERLOCAL"}}'::jsonb)$$, 'P0001', 'delivery_choice_invalid', 'D. HYPERLOCAL is never offered');
select throws_ok($$select api.place_order('k-d21', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000001":{"mode":"PICKUP"}}'::jsonb)$$, 'P0001', 'delivery_choice_invalid', 'D. S1 has no pickup');
select throws_ok($$select api.place_order('k-d22', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000004":{"mode":"SELF"}}'::jsonb)$$, 'P0001', 'delivery_choice_invalid', 'D. S4 does not deliver to 302001 by SELF');
select throws_ok($$select api.place_order('k-d23', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000002":{"mode":"COURIER"}}'::jsonb)$$, 'P0001', 'delivery_choice_invalid', 'D. COURIER is never offered');
-- slots
select throws_ok($$select api.place_order('k-d30', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000005":{"mode":"PICKUP","slot":{"day":"2030-01-01","index":1}}}'::jsonb)$$, 'P0001', 'invalid_input', 'D. a slot with PICKUP');
select throws_ok($$select api.place_order('k-d31', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000005":{"slot":{"day":"2030-01-01","index":1}}}'::jsonb)$$, 'P0001', 'invalid_input', 'D. a slot where the recommended mode is PICKUP');
select throws_ok(format($q$select api.place_order('k-d32', 'cod', 'ad104100-0000-7000-8000-000000000001', null, %L::jsonb)$q$,
                        jsonb_build_object('5e104100-0000-7000-8000-000000000001', jsonb_build_object('slot', jsonb_build_object('day', (select v from kv where k = 'e1p1'), 'index', 3)))::text),
                 'P0001', 'delivery_slot_invalid', 'D. a slot that is not in the seller''s list');
select throws_ok(format($q$select api.place_order('k-d33', 'cod', 'ad104100-0000-7000-8000-000000000001', null, %L::jsonb)$q$,
                        jsonb_build_object('5e104100-0000-7000-8000-000000000001', jsonb_build_object('slot', jsonb_build_object('day', (select v from kv where k = 'e1m1'), 'index', 1)))::text),
                 'P0001', 'delivery_slot_invalid', 'D. a day earlier than the cut-off allows');
select throws_ok(format($q$select api.place_order('k-d34', 'cod', 'ad104100-0000-7000-8000-000000000001', null, %L::jsonb)$q$,
                        jsonb_build_object('5e104100-0000-7000-8000-000000000001', jsonb_build_object('slot', jsonb_build_object('day', (select v from kv where k = 'e1p4'), 'index', 1)))::text),
                 'P0001', 'delivery_slot_invalid', 'D. a day beyond the booking window');
select throws_ok($$select api.place_order('k-d35', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000001":{"slot":{"day":"2026-02-30","index":1}}}'::jsonb)$$, 'P0001', 'delivery_slot_invalid', 'D. an impossible date');
select throws_ok(format($q$select api.place_order('k-d36', 'cod', 'ad104100-0000-7000-8000-000000000001', null, %L::jsonb)$q$,
                        jsonb_build_object('5e104100-0000-7000-8000-000000000002', jsonb_build_object('slot', jsonb_build_object('day', (select v from kv where k = 'e1p1'), 'index', 1)))::text),
                 'P0001', 'delivery_slot_invalid', 'D. S2 has no slots at all');
reset role;
select is((select count(*)::int from oms."order" where customer_id = 'c1041000-0000-7000-8000-000000000001'), 0, 'D. none of the refusals created an order');
select is((select count(*)::int from platform.idempotency_key where scope = 'place_order:c1041000-0000-7000-8000-000000000001'), 0, 'D. nor left an idempotency claim');
select is((select sum(reserved)::text from inventory.stock where seller_id::text like '5e104100%'), (select v from kv where k = 'stock_before'), 'D. nor reserved any stock');
select is((select status from cart.cart where id = 'ca104100-0000-7000-8000-000000000001'), 'active', 'D. the cart is still active');

-- ============================================================================
-- E. place_order success: S1 SELF with a slot, S2 default, S4 PICKUP chosen, S5 default
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1041000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'ok1', api.place_order('k-zone-ok', 'cod', 'ad104100-0000-7000-8000-000000000001', null,
  jsonb_build_object('5e104100-0000-7000-8000-000000000001', jsonb_build_object('slot', jsonb_build_object('day', (select v from kv where k = 'e1p1'), 'index', 1)),
                     '5e104100-0000-7000-8000-000000000004', jsonb_build_object('mode', 'PICKUP')));
reset role;
select is((select jsonb_array_length(r -> 'shipments') from res where tag = 'ok1'), 4, 'E. four shipments, one per shop');
select is((pg_temp.ship('ok1', 1)).delivery_mode, 'SELF', 'E. S1: SELF (recommended)');
select is((pg_temp.ship('ok1', 2)).delivery_mode, 'SELF', 'E. S2: SELF (no zones set)');
select is((pg_temp.ship('ok1', 4)).delivery_mode, 'PICKUP', 'E. S4: PICKUP (chosen, and the only one offered)');
select is((pg_temp.ship('ok1', 5)).delivery_mode, 'PICKUP', 'E. S5: PICKUP (recommended)');
select is((pg_temp.ship('ok1', 1)).slot, parties.ist_range((select v from kv where k = 'e1p1')::date, '10:00', '12:00'), 'E. S1: the slot is stored (Morning on the chosen day, IST)');
select is((pg_temp.ship('ok1', 1)).slot_label, 'Morning', 'E. S1: the label is stored');
select is((pg_temp.ship('ok1', 2)).slot, null::tstzrange, 'E. S2: no slot chosen, none stored');
select is((pg_temp.ship('ok1', 4)).slot_label, null, 'E. S4: no label');
select is((select s ->> 'slot' from res, jsonb_array_elements(r -> 'shipments') s where tag = 'ok1' and s ->> 'seller_id' = '5e104100-0000-7000-8000-000000000002'), null, 'E. the response shows no slot for S2');
select is((select s -> 'slot' ->> 'label' from res, jsonb_array_elements(r -> 'shipments') s where tag = 'ok1' and s ->> 'seller_id' = '5e104100-0000-7000-8000-000000000001'), 'Morning',
          'E. the response shows the slot for S1');
select is((select count(*)::int from oms.order_item i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'ok1') and i.delivery_mode = 'PICKUP'), 2,
          'E. the item snapshot carries the same modes (S4, S5)');
-- the preview and the order agree: for each shop, the shipment mode is the preview's recommended mode (S4's explicit PICKUP is also its only offer)
select is((select count(*)::int from generate_series(1, 5) n
            where pg_temp.sel('prev1', n) is not null and (pg_temp.ship('ok1', n)).delivery_mode is distinct from pg_temp.sel('prev1', n) ->> 'recommended'),
          0, 'E. preview and place_order agree on every shop');
select is((select o.grand_total_paise from oms."order" o where o.id = (select (r ->> 'order_id')::uuid from res where tag = 'ok1')), 40000::bigint, 'E. no fee, no change in total: 4 x 10000');

-- the customer's order and the seller's order show it
insert into kv select 'ship1', (pg_temp.ship('ok1', 1)).id::text;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1041000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'my1', api.get_my_order((select (r ->> 'order_id')::uuid from res where tag = 'ok1'));
select set_config('request.jwt.claims', '{"sub":"0a104100-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'sel1', api.get_seller_order((select v from kv where k = 'ship1')::uuid);
reset role;
select is((select s -> 'slot' ->> 'label' from res, jsonb_array_elements(r -> 'shipments') s where tag = 'my1' and s ->> 'delivery_mode' = 'SELF' and jsonb_typeof(s -> 'slot') = 'object'), 'Morning', 'E. get_my_order shows the slot');
select is((select s -> 'slot' ->> 'day' from res, jsonb_array_elements(r -> 'shipments') s where tag = 'my1' and jsonb_typeof(s -> 'slot') = 'object'), (select v from kv where k = 'e1p1'), 'E. ... on its IST day');
select is((select s -> 'slot' ->> 'from' from res, jsonb_array_elements(r -> 'shipments') s where tag = 'my1' and jsonb_typeof(s -> 'slot') = 'object'), '10:00', 'E. ... with its IST start time');
select is((select r -> 'slot' ->> 'label' from res where tag = 'sel1'), 'Morning', 'E. get_seller_order shows the slot');
select is((select r ->> 'delivery_mode' from res where tag = 'sel1'), 'SELF', 'E. ... and the mode');
select is((select r -> 'items' -> 0 ->> 'title' from res where tag = 'sel1'), 'Zone item 1', 'E. ... the rest of the seller order is unchanged');

-- replay
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1041000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'replay', api.place_order('k-zone-ok', 'cod', 'ad104100-0000-7000-8000-000000000001', null,
  jsonb_build_object('5e104100-0000-7000-8000-000000000001', jsonb_build_object('slot', jsonb_build_object('day', (select v from kv where k = 'e1p1'), 'index', 1)),
                     '5e104100-0000-7000-8000-000000000004', jsonb_build_object('mode', 'PICKUP')));
select throws_ok($$select api.place_order('k-zone-ok', 'cod', 'ad104100-0000-7000-8000-000000000001', null, '{"5e104100-0000-7000-8000-000000000004":{"mode":"PICKUP"}}'::jsonb)$$,
                 'P0001', 'idempotency_conflict', 'E. the same key with a different choice is idempotency_conflict');
select throws_ok($$select api.place_order('k-zone-ok', 'cod', 'ad104100-0000-7000-8000-000000000001')$$, 'P0001', 'idempotency_conflict', 'E. ... and so is the same key with no choice');
reset role;
select is((select r ->> 'order_id' from res where tag = 'replay'), (select r ->> 'order_id' from res where tag = 'ok1'), 'E. the same key and the same choice replays the same order');
select is((select r ->> 'replayed' from res where tag = 'replay'), 'true', 'E. ... marked replayed');
select is((select count(*)::int from oms."order" where customer_id = 'c1041000-0000-7000-8000-000000000001'), 1, 'E. one order only');

-- ============================================================================
-- F. Nothing offered for the address (cu2: S1 only, address 110001, S1 has no PICKUP)
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1041000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'prev2', api.checkout_preview('ad104100-0000-7000-8000-000000000002');
select throws_ok($$select api.place_order('k-f1', 'cod', 'ad104100-0000-7000-8000-000000000002')$$, 'P0001', 'delivery_mode_unavailable', 'F. outside the only zone and no pickup: place_order refuses');
do $$ declare d text; begin
  begin perform api.place_order('k-f2', 'cod', 'ad104100-0000-7000-8000-000000000002'); exception when others then get stacked diagnostics d = pg_exception_detail; insert into kv values ('f_detail', d); end;
end $$;
select throws_ok($$select api.place_order('k-f3', 'cod', 'ad104100-0000-7000-8000-000000000002', null, '{"5e104100-0000-7000-8000-000000000001":{"mode":"SELF"}}'::jsonb)$$,
                 'P0001', 'delivery_mode_unavailable', 'F. naming SELF explicitly does not get past it: no silent fallback, no override');
reset role;
select is((select r -> 'delivery' ->> 'ok' from res where tag = 'prev2'), 'false', 'F. the preview says the shop cannot be served');
select is(pg_temp.sel('prev2', 1) ->> 'reason', 'outside_zone', 'F. ... and why');
select is(pg_temp.sel('prev2', 1) -> 'offered', '[]'::jsonb, 'F. ... with nothing offered');
select is((select v from kv where k = 'f_detail'), 'seller 5e104100-0000-7000-8000-000000000001', 'F. the refusal names the seller in the detail');
select is((select count(*)::int from oms."order" where customer_id = 'c1041000-0000-7000-8000-000000000002'), 0, 'F. no order was created');

-- cu3: every zone switched off
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1041000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'prev3', api.checkout_preview('ad104100-0000-7000-8000-000000000003');
select throws_ok($$select api.place_order('k-f4', 'cod', 'ad104100-0000-7000-8000-000000000003')$$, 'P0001', 'delivery_mode_unavailable', 'F. a seller whose zones are all inactive serves nothing by SELF');
reset role;
select is(pg_temp.sel('prev3', 3) ->> 'reason', 'all_zones_inactive', 'F. the preview says all zones are inactive');

-- cu4: one shop fine, one not: the whole order is refused, the shop is named
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1041000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'prev4', api.checkout_preview('ad104100-0000-7000-8000-000000000004');
do $$ declare d text; begin
  begin perform api.place_order('k-f5', 'cod', 'ad104100-0000-7000-8000-000000000004'); exception when others then get stacked diagnostics d = pg_exception_detail; insert into kv values ('f5_detail', d); end;
end $$;
reset role;
select is((select r -> 'delivery' ->> 'ok' from res where tag = 'prev4'), 'false', 'F. two shops, one not served: delivery.ok is false');
select is(pg_temp.sel('prev4', 1) ->> 'recommended', 'SELF', 'F. ... the served shop still shows its offer');
select is(pg_temp.sel('prev4', 3) ->> 'recommended', null, 'F. ... the other shows none');
select is((select v from kv where k = 'f5_detail'), 'seller 5e104100-0000-7000-8000-000000000003', 'F. the refusal names the unserved shop');
select is((select count(*)::int from oms."order" where customer_id = 'c1041000-0000-7000-8000-000000000004'), 0, 'F. no partial order for the served shop');
select is((select status from cart.cart where id = 'ca104100-0000-7000-8000-000000000004'), 'active', 'F. the cart is untouched');

-- ============================================================================
-- G. A seller with SELF on and no zone rows keeps working (today's behaviour), at any pincode
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1041000-0000-7000-8000-000000000005","role":"authenticated"}', true);
insert into res select 'ok5', api.place_order('k-g1', 'cod', 'ad104100-0000-7000-8000-000000000005');
select set_config('request.jwt.claims', '{"sub":"c1041000-0000-7000-8000-000000000006","role":"authenticated"}', true);
select throws_ok(format($q$select api.place_order('k-g2', 'cod', 'ad104100-0000-7000-8000-000000000006', null, %L::jsonb)$q$,
                        jsonb_build_object('5e104100-0000-7000-8000-000000000002', jsonb_build_object('mode', 'SELF', 'slot', jsonb_build_object('day', (select v from kv where k = 'e1p1'), 'index', 1)))::text),
                 'P0001', 'delivery_slot_invalid', 'G. a slot for a seller who set no slots is refused');
insert into res select 'ok6', api.place_order('k-g3', 'cod', 'ad104100-0000-7000-8000-000000000006', null, '{"5e104100-0000-7000-8000-000000000002":{"mode":"SELF"}}'::jsonb);
reset role;
select is((pg_temp.ship('ok5', 2)).delivery_mode, 'SELF', 'G. no zone rows: SELF at 110001 as before');
select is((pg_temp.ship('ok6', 2)).delivery_mode, 'SELF', 'G. an explicit SELF with no slot is accepted');
select is((pg_temp.ship('ok6', 2)).slot, null::tstzrange, 'G. ... and stores no slot');

select * from finish();
rollback;
