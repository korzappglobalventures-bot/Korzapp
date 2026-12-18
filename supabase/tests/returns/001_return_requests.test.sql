-- pgTAP: return requests, seller answers and staff decisions (migration 0121, DBSCHEMA C-125, docs/RETURNS-PLAN.md slice R1).
-- Fixtures are rows inserted as the migrating role; every caller is real (`set local role authenticated` plus request.jwt.claims). Ids use the 'f1210000'
-- prefix. Seller S1 (owner so1, delivery agent ag1) and seller S2 (owner so2); customers c1, c2; staff ops_admin st1 (a plain user nostaff has no role).
-- Order O1 (c1, S1) is delivered 2 days ago with five items: I1 ready x3, I2 made-to-order, I3 customised, I4 perishable, I5 no window row.
-- O3 (c1) is out for delivery; O4 (c1) was delivered 20 days ago; O2 (c2, S2) is delivered. Fixtures roll back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

insert into auth.users (id, email, phone)
select ('f1210000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-ret-' || n || '@korza.internal', '+9199912100' || lpad(n::text, 2, '0')
  from generate_series(1, 8) n;
-- 01 c1, 02 c2, 03 so1, 04 so2, 05 ag1, 06 st1 (ops_admin), 07 nostaff
insert into identity.user_profile (user_id, display_name)
select ('f1210000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Ret User ' || n from generate_series(1, 8) n;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('f1210000-0000-7000-8000-000000000011', 'f1210000-0000-7000-8000-000000000003', 'Ret Seller 1', 'pgt-ret-s1', 'B', '08', 'approved', now(), '00000000-0000-7000-8000-0000000000ff'),
       ('f1210000-0000-7000-8000-000000000012', 'f1210000-0000-7000-8000-000000000004', 'Ret Seller 2', 'pgt-ret-s2', 'B', '08', 'approved', now(), '00000000-0000-7000-8000-0000000000ff');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('f1210000-0000-7000-8000-000000000003', 'seller_owner', 'f1210000-0000-7000-8000-000000000011'),
               ('f1210000-0000-7000-8000-000000000004', 'seller_owner', 'f1210000-0000-7000-8000-000000000012'),
               ('f1210000-0000-7000-8000-000000000005', 'seller_delivery_agent', 'f1210000-0000-7000-8000-000000000011')) u(uid, code, sid)
  join identity.role r on r.code = u.code;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), 'f1210000-0000-7000-8000-000000000006'::uuid, 'platform', r.id, 'active', 'f1210000-0000-7000-8000-000000000003'::uuid
  from identity.role r where r.code = 'ops_admin';
insert into catalog.category (id, slug, name, path) values ('f1210000-0000-7000-8000-000000000021', 'pgt-ret-cat', 'Ret Category', 'pgt-ret-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('f1210000-0000-7000-8000-0000000000d1', 'f1210000-0000-7000-8000-000000000011', 'f1210000-0000-7000-8000-000000000021', 'Ret lamp', '6913', 'published'),
       ('f1210000-0000-7000-8000-0000000000d2', 'f1210000-0000-7000-8000-000000000012', 'f1210000-0000-7000-8000-000000000021', 'Ret lamp 2', '6913', 'published');

-- orders: O1 c1/S1 delivered 2 d ago; O2 c2/S2 delivered; O3 c1/S1 out for delivery; O4 c1/S1 delivered 20 d ago
insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
select ('f1210000-0000-7000-8000-00000000003' || n)::uuid, 'RETTEST-O' || n, c::uuid, 'confirmed', 'cod', '08',
       '{"name":"Test Customer","line1":"1 Main Road","city":"Jaipur","pincode":"302001","phone_e164":"+919912100001"}'::jsonb, 10000, 10000, '{}', 'rettest:o' || n, now() + interval '15 minutes'
  from (values (1, 'f1210000-0000-7000-8000-000000000001'), (2, 'f1210000-0000-7000-8000-000000000002'), (3, 'f1210000-0000-7000-8000-000000000001'), (4, 'f1210000-0000-7000-8000-000000000001')) v(n, c);
insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, delivered_at)
values ('f1210000-0000-7000-8000-000000000041', 'f1210000-0000-7000-8000-000000000031', 'f1210000-0000-7000-8000-000000000011', 'SELF', 'delivered', 'prepaid', now() - interval '2 days'),
       ('f1210000-0000-7000-8000-000000000042', 'f1210000-0000-7000-8000-000000000032', 'f1210000-0000-7000-8000-000000000012', 'SELF', 'delivered', 'prepaid', now() - interval '2 days'),
       ('f1210000-0000-7000-8000-000000000043', 'f1210000-0000-7000-8000-000000000033', 'f1210000-0000-7000-8000-000000000011', 'SELF', 'out_for_delivery', 'prepaid', null),
       ('f1210000-0000-7000-8000-000000000044', 'f1210000-0000-7000-8000-000000000034', 'f1210000-0000-7000-8000-000000000011', 'SELF', 'delivered', 'prepaid', now() - interval '20 days');
-- items. n: 1 ready x3 (window 7); 2 made-to-order (7); 3 customised (7); 4 perishable (returnable false, 7); 5 no window; 6 on O2; 7 on O3; 8 on O4 (7)
insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, customisation_values, seller_legal_name, seller_tax_id,
                            tax_segment, hsn, gst_rate_bps, place_of_supply_state, mrp_paise, unit_price_paise, taxable_value_paise,
                            line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version, stock_type, return_policy, delivery_mode)
select ('f1210000-0000-7000-8000-0000000005' || lpad(v.n::text, 2, '0'))::uuid, v.o::uuid, v.ln::smallint,
       case when v.n = 6 then 'f1210000-0000-7000-8000-000000000012' else 'f1210000-0000-7000-8000-000000000011' end::uuid,
       case when v.n = 6 then 'f1210000-0000-7000-8000-0000000000d2' else 'f1210000-0000-7000-8000-0000000000d1' end::uuid, gen_random_uuid(), v.q,
       jsonb_build_object('en', 'Item ' || v.n, 'hi', 'वस्तु ' || v.n), v.cust, 'x', 'y', 'B', '6911', 0, '08', 1000, 1000, 1000, 1000 * v.q, 0, 7, 'v1', v.st, v.rp, 'SELF'
  from (values
    (1, 'f1210000-0000-7000-8000-000000000031', 1, 3, '{}'::jsonb, 'ready',         '{"window_days":7,"returnable":true,"reasons":[]}'::jsonb),
    (2, 'f1210000-0000-7000-8000-000000000031', 2, 1, '{}'::jsonb, 'made_to_order', '{"window_days":7,"returnable":true,"reasons":[]}'::jsonb),
    (3, 'f1210000-0000-7000-8000-000000000031', 3, 1, '{"size":{"label":"Size","type":"choice","value":"L","value_label":"L","price_delta_paise":0}}'::jsonb, 'ready', '{"window_days":7,"returnable":true,"reasons":[]}'::jsonb),
    (4, 'f1210000-0000-7000-8000-000000000031', 4, 1, '{}'::jsonb, 'ready',         '{"window_days":7,"returnable":false,"reasons":[]}'::jsonb),
    (5, 'f1210000-0000-7000-8000-000000000031', 5, 1, '{}'::jsonb, 'ready',         '{"window_days":null,"returnable":true,"reasons":[]}'::jsonb),
    (6, 'f1210000-0000-7000-8000-000000000032', 1, 1, '{}'::jsonb, 'ready',         '{"window_days":7,"returnable":true,"reasons":[]}'::jsonb),
    (7, 'f1210000-0000-7000-8000-000000000033', 1, 1, '{}'::jsonb, 'ready',         '{"window_days":7,"returnable":true,"reasons":[]}'::jsonb),
    (8, 'f1210000-0000-7000-8000-000000000034', 1, 1, '{}'::jsonb, 'ready',         '{"window_days":7,"returnable":true,"reasons":[]}'::jsonb)
  ) v(n, o, ln, q, cust, st, rp);
insert into oms.shipment_item (shipment_id, order_item_id, qty)
select case when i.order_id = 'f1210000-0000-7000-8000-000000000031' then 'f1210000-0000-7000-8000-000000000041'
            when i.order_id = 'f1210000-0000-7000-8000-000000000032' then 'f1210000-0000-7000-8000-000000000042'
            when i.order_id = 'f1210000-0000-7000-8000-000000000033' then 'f1210000-0000-7000-8000-000000000043'
            else 'f1210000-0000-7000-8000-000000000044' end::uuid, i.id, i.qty
  from oms.order_item i where i.id::text like 'f1210000-0000-7000-8000-0000000005%';
-- a photo that really exists in storage (c1's folder), a second, a stranger's path
insert into storage.objects (bucket_id, name)
values ('return-evidence', 'customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000a1.webp'),
       ('return-evidence', 'customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000a2.webp'),
       ('return-evidence', 'customers/f1210000-0000-7000-8000-000000000002/returns/f1210000-0000-7000-8000-0000000000a3.webp'),
       ('return-evidence', 'customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000a4.webp');

-- ============================================================================
-- A. Structure
-- ============================================================================
select has_table('returns', 'return_request', 'A. returns.return_request exists');
select has_table('returns', 'return_line', 'A. returns.return_line exists');
select has_table('returns', 'return_event', 'A. returns.return_event exists');
select has_table('returns', 'return_evidence', 'A. returns.return_evidence exists');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'returns' and c.relkind = 'r' and c.relrowsecurity), 9, 'A. RLS is on for all nine tables (four from R1, four from R2, one from R3)');
select is(has_table_privilege('authenticated', 'returns.return_request', 'SELECT'), false, 'A. no client can read the table directly');
select is(has_table_privilege('authenticated', 'returns.return_line', 'INSERT'), false, 'A. no client can write a line directly');
select is(has_function_privilege('authenticated', 'returns.step(uuid,text,text,text)', 'EXECUTE'), false, 'A. the step writer is not callable by clients');
select is(has_function_privilege('anon', 'api.request_return(uuid,jsonb,text,text,text[],text)', 'EXECUTE'), false, 'A. anon cannot request a return');
select is(has_function_privilege('authenticated', 'api.request_return(uuid,jsonb,text,text,text[],text)', 'EXECUTE'), true, 'A. signed-in users can');
select is((select count(*)::int from oms.transition where machine = 'return'), 3 + 7 + 4 + 2, 'A. sixteen edges of the return machine (3 seeded, 7 in R1, 4 in R2, 2 in R3)');
select is((select count(*)::int from identity.permission where code in ('returns.view', 'returns.manage')), 6, 'A. both keys seeded to three roles');
select is((select public from storage.buckets where id = 'return-evidence'), false, 'A. the evidence bucket is private');

-- ============================================================================
-- B. Switch off: nothing can be requested
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'elig_off', api.return_eligibility('f1210000-0000-7000-8000-000000000031');
select is((select r ->> 'enabled' from res where tag = 'elig_off'), 'false', 'B. eligibility says enabled=false with no row');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":1,"reason_code":"broken"}]', 'pickup', null, null, 'key-off-0001')$$,
  'P0001', 'returns_not_available', 'B. request_return raises returns_not_available');
reset role;

-- turn it on, with reasons, in force and approved (the same shape a client approves in production)
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('returns.enabled', 'global', 'true'::jsonb, 'bool', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP'),
       ('returns.reason_codes', 'global', '[{"code":"changed_mind","kind":"change_of_mind","en":"I changed my mind","hi":"मन बदल गया"},{"code":"broken","kind":"fault","en":"It arrived broken"},{"code":"bad row","kind":"fault","en":"x"},{"code":"nokind","kind":"zzz","en":"x"}]'::jsonb, 'json',
        tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
select is(jsonb_array_length(returns.reasons()), 2, 'B. only the two well formed reasons survive');
select is(returns.reasons() -> 1 ->> 'hi', 'It arrived broken', 'B. a missing Hindi label falls back to English');
-- an unapproved row is not read
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('returns.photos_required', 'global', '"never"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', 'pgTAP draft');
select is(returns.photos_rule(), 'faults', 'B. an unapproved photos row is ignored: the default is faults');

-- ============================================================================
-- C. Eligibility
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'elig', api.return_eligibility('f1210000-0000-7000-8000-000000000031');
select is((select r ->> 'enabled' from res where tag = 'elig'), 'true', 'C. enabled');
select is((select jsonb_array_length(r -> 'shipments') from res where tag = 'elig'), 1, 'C. one delivered shipment');
select is((select l ->> 'qty_available' from res, jsonb_array_elements(r -> 'shipments' -> 0 -> 'lines') l where tag = 'elig' and l ->> 'order_item_id' = 'f1210000-0000-7000-8000-000000000501'), '3', 'C. all 3 units of I1 are available');
select is((select l ->> 'blocked_change_of_mind' from res, jsonb_array_elements(r -> 'shipments' -> 0 -> 'lines') l where tag = 'elig' and l ->> 'order_item_id' = 'f1210000-0000-7000-8000-000000000501'), null, 'C. I1: change of mind allowed');
select is((select l ->> 'blocked_change_of_mind' from res, jsonb_array_elements(r -> 'shipments' -> 0 -> 'lines') l where tag = 'elig' and l ->> 'order_item_id' = 'f1210000-0000-7000-8000-000000000502'), 'non_returnable', 'C. I2 made-to-order: no change of mind');
select is((select l ->> 'blocked_fault' from res, jsonb_array_elements(r -> 'shipments' -> 0 -> 'lines') l where tag = 'elig' and l ->> 'order_item_id' = 'f1210000-0000-7000-8000-000000000502'), null, 'C. ... but a fault is allowed');
select is((select l ->> 'blocked_change_of_mind' from res, jsonb_array_elements(r -> 'shipments' -> 0 -> 'lines') l where tag = 'elig' and l ->> 'order_item_id' = 'f1210000-0000-7000-8000-000000000503'), 'non_returnable', 'C. I3 customised: no change of mind');
select is((select l ->> 'blocked_change_of_mind' from res, jsonb_array_elements(r -> 'shipments' -> 0 -> 'lines') l where tag = 'elig' and l ->> 'order_item_id' = 'f1210000-0000-7000-8000-000000000504'), 'non_returnable', 'C. I4 perishable: no change of mind');
select is((select l ->> 'blocked_fault' from res, jsonb_array_elements(r -> 'shipments' -> 0 -> 'lines') l where tag = 'elig' and l ->> 'order_item_id' = 'f1210000-0000-7000-8000-000000000505'), 'no_window', 'C. I5 with no window row: nothing is returnable');
select throws_ok($$select api.return_eligibility('f1210000-0000-7000-8000-000000000032')$$, 'P0001', 'not_found', 'C. someone else''s order is not found');
insert into res select 'elig3', api.return_eligibility('f1210000-0000-7000-8000-000000000033');
select is((select jsonb_array_length(r -> 'shipments') from res where tag = 'elig3'), 0, 'C. an order still out for delivery lists no shipment');
reset role;

-- ============================================================================
-- D. Requesting
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[]', 'pickup', null, null, 'key-d-00001')$$, 'P0001', 'invalid_input', 'D. no lines is invalid');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":1,"reason_code":"changed_mind"}]', 'courier', null, null, 'key-d-00002')$$, 'P0001', 'invalid_input', 'D. a bad choice is invalid');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":0,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-d-00003')$$, 'P0001', 'invalid_input', 'D. quantity 0 is invalid');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":1,"reason_code":"nope"}]', 'pickup', null, null, 'key-d-00004')$$, 'P0001', 'reason_invalid', 'D. a reason that is not on the list');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000502","qty":1,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-d-00005')$$, 'P0001', 'non_returnable', 'D. made-to-order: not for change of mind');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000503","qty":1,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-d-00006')$$, 'P0001', 'non_returnable', 'D. customised: not for change of mind');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000504","qty":1,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-d-00007')$$, 'P0001', 'non_returnable', 'D. perishable: not for change of mind');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000505","qty":1,"reason_code":"broken"}]', 'pickup', null, '{"customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000a1.webp"}', 'key-d-00008')$$, 'P0001', 'no_window', 'D. no window row: refused even for a fault');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000043', '[{"order_item_id":"f1210000-0000-7000-8000-000000000507","qty":1,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-d-00009')$$, 'P0001', 'not_delivered', 'D. not delivered yet');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000044', '[{"order_item_id":"f1210000-0000-7000-8000-000000000508","qty":1,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-d-00010')$$, 'P0001', 'window_closed', 'D. 20 days after delivery with a 7 day window');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000044', '[{"order_item_id":"f1210000-0000-7000-8000-000000000508","qty":1,"reason_code":"broken"}]', 'pickup', null, '{"customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000a1.webp"}', 'key-d-00011')$$, 'P0001', 'window_closed', 'D. a fault is also refused after the window while the flag row is absent');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000042', '[{"order_item_id":"f1210000-0000-7000-8000-000000000506","qty":1,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-d-00012')$$, 'P0001', 'not_found', 'D. someone else''s shipment looks like no shipment');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000506","qty":1,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-d-00013')$$, 'P0001', 'item_invalid', 'D. an item that is not in that shipment');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":4,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-d-00014')$$, 'P0001', 'quantity_exceeded', 'D. more than was delivered');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":1,"reason_code":"broken"}]', 'pickup', null, null, 'key-d-00015')$$, 'P0001', 'photos_required', 'D. a fault needs a photo (rule faults)');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":1,"reason_code":"broken"}]', 'pickup', null, '{"customers/f1210000-0000-7000-8000-000000000002/returns/f1210000-0000-7000-8000-0000000000a3.webp"}', 'key-d-00016')$$, 'P0001', 'photo_invalid', 'D. a photo from someone else''s folder');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":1,"reason_code":"broken"}]', 'pickup', null, '{"customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000ff.webp"}', 'key-d-00017')$$, 'P0001', 'photo_invalid', 'D. a photo that was never uploaded');
-- nothing was written by the refused calls
reset role;
select is((select count(*)::int from returns.return_request), 0, 'D. every refusal rolled back: no request row');

-- good request: 2 of I1 (change of mind) and I2 (fault, with a photo)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'req1', api.request_return('f1210000-0000-7000-8000-000000000041',
  '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":2,"reason_code":"changed_mind"},{"order_item_id":"f1210000-0000-7000-8000-000000000502","qty":1,"reason_code":"broken"}]',
  'pickup', '  too small  ', '{"customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000a1.webp"}', 'key-good-0001');
select is((select r ->> 'status' from res where tag = 'req1'), 'return_requested', 'D. the request is made');
select is((select r ->> 'duplicate' from res where tag = 'req1'), 'false', 'D. ... fresh');
insert into res select 'req1b', api.request_return('f1210000-0000-7000-8000-000000000041',
  '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":2,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-good-0001');
select is((select r ->> 'return_id' from res where tag = 'req1b'), (select r ->> 'return_id' from res where tag = 'req1'), 'D. the same key replays the same request');
select is((select r ->> 'duplicate' from res where tag = 'req1b'), 'true', 'D. ... flagged duplicate');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000044', '[{"order_item_id":"f1210000-0000-7000-8000-000000000508","qty":1,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-good-0001')$$,
  'P0001', 'idempotency_conflict', 'D. the same key for another shipment is a conflict');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":2,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-good-0002')$$,
  'P0001', 'quantity_exceeded', 'D. 2 already asked for, 2 more of 3 is too many');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000503","qty":1,"reason_code":"broken"}]', 'pickup', null, '{"customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000a1.webp"}', 'key-good-0003')$$,
  'P0001', 'photo_invalid', 'D. a photo already used by another request cannot be reused');
insert into res select 'req2', api.request_return('f1210000-0000-7000-8000-000000000041',
  '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":1,"reason_code":"changed_mind"}]', 'dropoff', null, null, 'key-good-0004');
select is((select r ->> 'status' from res where tag = 'req2'), 'return_requested', 'D. the last unit can still be asked for (partial returns by quantity)');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":1,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-good-0005')$$,
  'P0001', 'quantity_exceeded', 'D. all 3 units are now spoken for');
reset role;
select is((select count(*)::int from returns.return_line where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'req1')), 2, 'D. two lines on the first request');
select is((select customer_note from returns.return_request where id = (select (r ->> 'return_id')::uuid from res where tag = 'req1')), 'too small', 'D. the note is trimmed');
select is((select count(*)::int from returns.return_evidence where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'req1')), 1, 'D. the photo is recorded');
select is((select window_ends_at is not null from returns.return_request where id = (select (r ->> 'return_id')::uuid from res where tag = 'req1')), true, 'D. the window end is kept');
select is((select count(*)::int from returns.return_event where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'req1')), 1, 'D. one event row');
select is((select count(*)::int from platform.outbox_event where aggregate_type = 'return' and event_type = 'return.requested' and aggregate_id = (select r ->> 'return_id' from res where tag = 'req1')), 1, 'D. one return.requested outbox event');
select is((select count(*)::int from notify.seller_notification where kind = 'return_new' and entity_id = (select (r ->> 'return_id')::uuid from res where tag = 'req1')), 1, 'D. the seller got one in-app notification');
select throws_ok($$update returns.return_event set reason = 'x'$$, 'P0001', null, 'D. the event history is insert-only');

-- rate limit: a technical bound per customer per hour
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('returns.request_rate_per_hour', 'global', '2'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000041', '[{"order_item_id":"f1210000-0000-7000-8000-000000000503","qty":1,"reason_code":"broken"}]', 'pickup', null, '{"customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000a2.webp"}', 'key-rate-0001')$$,
  'P0001', 'rate_limited', 'D. the third request in an hour is limited when the bound is 2');
reset role;
delete from platform.config_value where key = 'returns.request_rate_per_hour';

-- the fault-ignores-window flag
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('returns.fault_ignores_window', 'global', 'true'::jsonb, 'bool', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'req_late', api.request_return('f1210000-0000-7000-8000-000000000044',
  '[{"order_item_id":"f1210000-0000-7000-8000-000000000508","qty":1,"reason_code":"broken"}]', 'pickup', null, '{"customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000a2.webp"}', 'key-late-0001');
select is((select r ->> 'status' from res where tag = 'req_late'), 'return_requested', 'D. with the flag a fault is accepted after the window');
select throws_ok($$select api.request_return('f1210000-0000-7000-8000-000000000044', '[{"order_item_id":"f1210000-0000-7000-8000-000000000508","qty":1,"reason_code":"broken"}]', 'pickup', null, '{"customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000a4.webp"}', 'key-late-0002')$$,
  'P0001', 'quantity_exceeded', 'D. the only unit is spoken for, window or not');
reset role;
delete from platform.config_value where key = 'returns.fault_ignores_window';

-- ============================================================================
-- E. Customer reads and cancel
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'mine', api.my_returns(10, null, null);
select is((select jsonb_array_length(r -> 'items') from res where tag = 'mine'), 3, 'E. my list has the three requests');
insert into res select 'detail1', api.get_my_return((select (r ->> 'return_id')::uuid from res where tag = 'req1'));
select is((select jsonb_array_length(r -> 'lines') from res where tag = 'detail1'), 2, 'E. detail shows both lines');
select is((select r -> 'lines' -> 0 -> 'reason' ->> 'en' from res where tag = 'detail1'), 'I changed my mind', 'E. the reason words come from the list');
select is((select r ->> 'can_cancel' from res where tag = 'detail1'), 'true', 'E. can cancel before pickup');
select is((select jsonb_array_length(r -> 'photos') from res where tag = 'detail1'), 1, 'E. own photo listed');
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(format($$select api.get_my_return(%L)$$, (select r ->> 'return_id' from res where tag = 'req1')), 'P0001', 'not_found', 'E. another customer cannot read it');
select throws_ok(format($$select api.cancel_my_return(%L)$$, (select r ->> 'return_id' from res where tag = 'req1')), 'P0001', 'not_found', 'E. ... or cancel it');
select is((select jsonb_array_length(api.my_returns(10, null, null) -> 'items')), 0, 'E. their own list is empty');
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'cancel1', api.cancel_my_return((select (r ->> 'return_id')::uuid from res where tag = 'req2'), 'changed my mind again');
select is((select r ->> 'status' from res where tag = 'cancel1'), 'return_cancelled', 'E. cancelled');
insert into res select 'cancel1b', api.cancel_my_return((select (r ->> 'return_id')::uuid from res where tag = 'req2'), null);
select is((select r ->> 'duplicate' from res where tag = 'cancel1b'), 'true', 'E. a second cancel replays');
reset role;
select is((select count(*)::int from returns.return_event where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'req2')), 2, 'E. only one cancel event');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'again', api.request_return('f1210000-0000-7000-8000-000000000041',
  '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":1,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-again-001');
select is((select r ->> 'status' from res where tag = 'again'), 'return_requested', 'E. a cancelled quantity can be asked for again');
reset role;

-- ============================================================================
-- F. Seller
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'sl', api.seller_returns(null, 10, null, null);
select is((select jsonb_array_length(r -> 'items') from res where tag = 'sl'), 4, 'F. the owner sees four requests (one cancelled, one late fault, one fresh, one first)');
select is((select r -> 'counts' ->> 'needs_answer' from res where tag = 'sl'), '3', 'F. three wait for an answer');
select is((select jsonb_array_length(api.seller_returns('closed', 10, null, null) -> 'items')), 1, 'F. one closed (the cancel)');
insert into res select 'sd', api.seller_return_detail((select (r ->> 'return_id')::uuid from res where tag = 'req1'));
select is((select r ->> 'can_answer' from res where tag = 'sd'), 'true', 'F. detail: can answer');
select is((select jsonb_typeof(r -> 'pickup_address') from res where tag = 'sd'), 'null', 'F. the address stays hidden until the request is accepted');
select is((select r::text like '%phone%' from res where tag = 'sd'), false, 'F. no phone anywhere in the seller detail');
select is((select r::text like '%price%' or r::text like '%paise%' from res where tag = 'sd'), false, 'F. no price in the seller detail');
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select throws_ok(format($$select api.seller_return_detail(%L)$$, (select r ->> 'return_id' from res where tag = 'req1')), 'P0001', 'not_found', 'F. another seller gets not_found');
select throws_ok(format($$select api.seller_accept_return(%L)$$, (select r ->> 'return_id' from res where tag = 'req1')), 'P0001', 'not_found', 'F. ... and cannot accept');
select is((select jsonb_array_length(api.seller_returns(null, 10, null, null) -> 'items')), 0, 'F. another seller''s list is empty');
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select is((select jsonb_array_length(api.seller_returns(null, 10, null, null) -> 'items')), 0, 'F. a delivery agent sees no returns');
select throws_ok(format($$select api.seller_return_detail(%L)$$, (select r ->> 'return_id' from res where tag = 'req1')), 'P0001', 'not_found', 'F. ... and no detail');
select throws_ok(format($$select api.seller_accept_return(%L)$$, (select r ->> 'return_id' from res where tag = 'req1')), 'P0001', 'not_found', 'F. ... and cannot accept');
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok(format($$select api.seller_reject_return(%L, '  ')$$, (select r ->> 'return_id' from res where tag = 'req1')), 'P0001', 'reason_required', 'F. a rejection needs a reason');
select throws_ok(format($$select api.seller_accept_return(%L, 'courier')$$, (select r ->> 'return_id' from res where tag = 'req1')), 'P0001', 'invalid_input', 'F. a bad mode is invalid');
insert into res select 'acc', api.seller_accept_return((select (r ->> 'return_id')::uuid from res where tag = 'req1'), null);
select is((select r ->> 'status' from res where tag = 'acc'), 'pickup_scheduled', 'F. accepted as the customer chose (pickup)');
insert into res select 'acc2', api.seller_accept_return((select (r ->> 'return_id')::uuid from res where tag = 'req1'), null);
select is((select r ->> 'duplicate' from res where tag = 'acc2'), 'true', 'F. a second accept replays');
select throws_ok(format($$select api.seller_reject_return(%L, 'too late')$$, (select r ->> 'return_id' from res where tag = 'req1')), 'P0001', 'invalid_state', 'F. an accepted request cannot then be rejected');
insert into res select 'sd2', api.seller_return_detail((select (r ->> 'return_id')::uuid from res where tag = 'req1'));
select is((select r -> 'pickup_address' ->> 'line1' from res where tag = 'sd2'), '1 Main Road', 'F. after accepting, the pickup address shows');
select is((select (r -> 'pickup_address' -> 'phone_e164') is null from res where tag = 'sd2'), true, 'F. ... without the phone');
insert into res select 'rej', api.seller_reject_return((select (r ->> 'return_id')::uuid from res where tag = 'again'), 'Outside our terms');
select is((select r ->> 'status' from res where tag = 'rej'), 'pickup_rejected', 'F. rejected with a reason');
insert into res select 'acc3', api.seller_accept_return((select (r ->> 'return_id')::uuid from res where tag = 'req_late'), 'dropoff');
select is((select r ->> 'status' from res where tag = 'acc3'), 'dropoff_pending', 'F. the seller may choose drop-off');
reset role;
select is((select pickup_by from returns.return_request where id = (select (r ->> 'return_id')::uuid from res where tag = 'acc3')), 'shop', 'F. drop-off sets pickup_by = shop');
select is((select count(*)::int from platform.outbox_event where aggregate_type = 'return' and event_type = 'return.accepted'), 2, 'F. two return.accepted events');
select is((select count(*)::int from platform.outbox_event where aggregate_type = 'return' and event_type = 'return.rejected'), 1, 'F. one return.rejected event');
-- the customer sees the rejection reason
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.get_my_return((select (r ->> 'return_id')::uuid from res where tag = 'again')) ->> 'decision_reason', 'Outside our terms', 'F. the customer sees why it was rejected');
-- a rejected quantity is free again
insert into res select 'after_rej', api.request_return('f1210000-0000-7000-8000-000000000041',
  '[{"order_item_id":"f1210000-0000-7000-8000-000000000501","qty":1,"reason_code":"changed_mind"}]', 'pickup', null, null, 'key-afterrej-1');
select is((select r ->> 'status' from res where tag = 'after_rej'), 'return_requested', 'F. a rejected quantity can be requested again');
reset role;

-- ============================================================================
-- G. Staff
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000007","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_returns_queue('all')$$, 'P0001', 'forbidden', 'G. a user with no role is forbidden');
select throws_ok($$select api.admin_return_seller_options()$$, 'P0001', 'forbidden', 'G. options: a user with no role is forbidden');
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_returns_queue('all')$$, 'P0001', 'forbidden', 'G. staff without a second factor is forbidden');
select throws_ok($$select api.admin_return_seller_options()$$, 'P0001', 'forbidden', 'G. options: staff without a second factor is forbidden');
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
insert into res select 'q', api.admin_returns_queue('all', null, 50, null, null);
select is((select jsonb_array_length(r -> 'items') from res where tag = 'q'), 5, 'G. staff see all five requests');
select is((select r -> 'items' -> 0 ->> 'order_no' from res where tag = 'q') like 'RETTEST-O%', true, 'G. rows carry the order number');
select is((select (r::text like '%+9199%') from res where tag = 'q'), false, 'G. no phone number in the queue');
select is(jsonb_array_length(api.admin_returns_queue('rejected', null, 50, null, null) -> 'items'), 1, 'G. one rejected');
select is((api.admin_returns_queue('rejected', null, 50, null, null) -> 'items' -> 0 ->> 'rejected_fault')::boolean, false, 'G. a rejected change-of-mind is not flagged as a rejected fault');
select is(jsonb_array_length(api.admin_returns_queue('all', 'RETTEST-O1', 50, null, null) -> 'items'), 4, 'G. search by order number (the late fault is on O4)');
select is(jsonb_array_length(api.admin_returns_queue('all', 'nosuch', 50, null, null) -> 'items'), 0, 'G. ... and no match');
select throws_ok($$select api.admin_returns_queue('weird')$$, 'P0001', 'invalid_input', 'G. an unknown group is invalid');
-- seller filter (0209): rows, counts and overdue count describe that shop only. Ground truth is the unfiltered list in res 'q'.
select is(jsonb_array_length(api.admin_returns_queue('all', null, 50, null, null, false, 'f1210000-0000-7000-8000-000000000011') -> 'items'), (select count(*)::int from res, jsonb_array_elements(r -> 'items') e where tag = 'q' and e ->> 'seller_name' = 'Ret Seller 1'), 'G. seller filter: Seller 1 rows are exactly its returns');
select is(jsonb_array_length(api.admin_returns_queue('all', null, 50, null, null, false, 'f1210000-0000-7000-8000-000000000012') -> 'items'), (select count(*)::int from res, jsonb_array_elements(r -> 'items') e where tag = 'q' and e ->> 'seller_name' = 'Ret Seller 2'), 'G. seller filter: Seller 2 rows are exactly its returns');
select is(jsonb_array_length(api.admin_returns_queue('all', null, 50, null, null, false, 'f1210000-0000-7000-8000-000000000011') -> 'items') + jsonb_array_length(api.admin_returns_queue('all', null, 50, null, null, false, 'f1210000-0000-7000-8000-000000000012') -> 'items'), jsonb_array_length((select r -> 'items' from res where tag = 'q')), 'G. the two shops together are every return');
select is((select count(*)::int from jsonb_array_elements(api.admin_returns_queue('all', null, 50, null, null, false, 'f1210000-0000-7000-8000-000000000011') -> 'items') e where e ->> 'seller_name' <> 'Ret Seller 1'), 0, 'G. seller filter: no row of another shop');
select is((select coalesce(sum(value::int), 0)::int from jsonb_each_text(api.admin_returns_queue('all', null, 50, null, null, false, 'f1210000-0000-7000-8000-000000000011') -> 'counts')), (select count(*)::int from res, jsonb_array_elements(r -> 'items') e where tag = 'q' and e ->> 'seller_name' = 'Ret Seller 1'), 'G. seller filter: the group counts add up to that shop only');
select is((api.admin_returns_queue('all', null, 50, null, null, false, null) -> 'items') = (api.admin_returns_queue('all', null, 50, null, null) -> 'items'), true, 'G. a null seller is the same as no filter');
select is(jsonb_array_length(api.admin_returns_queue('all', null, 50, null, null, false, 'f1210000-0000-7000-8000-0000000000ee') -> 'items'), 0, 'G. seller filter: an unknown shop gives an empty page');
select is(api.admin_returns_queue('all', null, 50, null, null, false, 'f1210000-0000-7000-8000-0000000000ee') -> 'counts', '{}'::jsonb, 'G. seller filter: an unknown shop has no counts');
insert into res select 'opts', api.admin_return_seller_options();
select is((select jsonb_array_length(r) from res where tag = 'opts'), (select count(distinct e ->> 'seller_name')::int from res, jsonb_array_elements(r -> 'items') e where tag = 'q'), 'G. options list exactly the shops that have returns');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 0 from res where tag = 'opts')) k), array['display_name', 'seller_id'], 'G. option keys are exactly seller_id and display_name');
insert into res select 'ad', api.admin_return_detail((select (r ->> 'return_id')::uuid from res where tag = 'req1'));
select is((select r ->> 'customer_phone_masked' from res where tag = 'ad'), '********01', 'G. the phone is masked to its last two digits');
select is((select r ->> 'customer_name' from res where tag = 'ad'), 'Test Customer', 'G. the customer name shows');
select is((select r::text like '%1 Main Road%' from res where tag = 'ad'), false, 'G. no street address in the staff detail');
select throws_ok(format($$select api.admin_return_decide(%L, 'accept', null, 'x')$$, (select r ->> 'return_id' from res where tag = 'after_rej')), 'P0001', 'invalid_input', 'G. the reason must be at least 3 characters');
-- overrule the seller's rejection of the earlier request
insert into res select 'over', api.admin_return_decide((select (r ->> 'return_id')::uuid from res where tag = 'again'), 'accept', null, 'Within the terms, overruled');
select is((select r ->> 'status' from res where tag = 'over'), 'pickup_scheduled', 'G. staff overrule a rejection');
insert into res select 'over2', api.admin_return_decide((select (r ->> 'return_id')::uuid from res where tag = 'again'), 'accept', null, 'Within the terms, overruled');
select is((select r ->> 'duplicate' from res where tag = 'over2'), 'true', 'G. a second overrule replays');
insert into res select 'srej', api.admin_return_decide((select (r ->> 'return_id')::uuid from res where tag = 'after_rej'), 'reject', null, 'Not within the terms');
select is((select r ->> 'status' from res where tag = 'srej'), 'pickup_rejected', 'G. staff can reject a waiting request');
select throws_ok(format($$select api.admin_return_decide(%L, 'reject', null, 'Changed our mind')$$, (select r ->> 'return_id' from res where tag = 'req1')), 'P0001', 'invalid_state', 'G. an accepted request cannot be rejected by staff');
reset role;
select is((select actor_kind from returns.return_event where return_id = (select (r ->> 'return_id')::uuid from res where tag = 'again') order by id desc limit 1), 'staff', 'G. the event records staff as the actor');
select is((select count(*)::int from notify.seller_notification where kind = 'return_update' and entity_type = 'return'), 3, 'G. the seller is told: one customer cancel and two staff decisions');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((select e ->> 'reason' from jsonb_array_elements(api.get_my_return((select (r ->> 'return_id')::uuid from res where tag = 'again')) -> 'events') e where e ->> 'status' = 'pickup_scheduled'), null, 'G. a staff reason stays internal: the customer does not see it');
reset role;

-- ============================================================================
-- H. Who may read an evidence file
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select is(api.return_evidence_readable('customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000a1.webp'), true, 'H. the request''s seller can read the photo');
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select is(api.return_evidence_readable('customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000a1.webp'), false, 'H. another seller cannot');
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000005","role":"authenticated"}', true);
select is(api.return_evidence_readable('customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000a1.webp'), false, 'H. a delivery agent cannot');
select set_config('request.jwt.claims', '{"sub":"f1210000-0000-7000-8000-000000000006","role":"authenticated","aal":"aal2"}', true);
select is(api.return_evidence_readable('customers/f1210000-0000-7000-8000-000000000001/returns/f1210000-0000-7000-8000-0000000000a1.webp'), true, 'H. staff with returns.view can');
reset role;


-- I. privacy: blocker, strip, export wiring
select is('open_return' = any(compliance.erasure_blockers('f1210000-0000-7000-8000-000000000001')), true, 'I. a customer with an open return cannot be erased yet');
select is('open_return' = any(compliance.erasure_blockers('f1210000-0000-7000-8000-000000000002')), false, 'I. a customer without one has no such blocker');
select ok(pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'returns.strip_personal_data'
      and pg_get_functiondef('compliance.erase_user(uuid)'::regprocedure) ~ 'strip_staff_access_personal_data', 'I. erase_user calls the returns step and keeps the earlier ones');
select ok(pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) ~ '''returns'','
      and pg_get_functiondef('compliance.build_export(uuid)'::regprocedure) ~ '''staff_access''', 'I. build_export has the returns key and keeps the earlier keys');
select is((select count(*)::int from returns.return_request where customer_id = 'f1210000-0000-7000-8000-000000000001' and customer_note is not null), 1, 'I. before: one note exists');
select throws_ok($$update returns.return_event set reason = null where reason is not null$$, 'P0001', 'returns.return_event is insert-only', 'I. events stay insert-only outside erasure');
select ok(returns.strip_personal_data('f1210000-0000-7000-8000-000000000001') > 0, 'I. strip reports what it changed');
select is((select count(*)::int from returns.return_request where customer_id = 'f1210000-0000-7000-8000-000000000001' and customer_note is not null), 0, 'I. the note is gone');
select is((select count(*)::int from returns.return_evidence ev join returns.return_request r on r.id = ev.return_id where r.customer_id = 'f1210000-0000-7000-8000-000000000001' and ev.storage_path not like 'erased/%'), 0, 'I. photo paths are replaced');
select is((select count(*)::int from returns.return_event e join returns.return_request r on r.id = e.return_id where r.customer_id = 'f1210000-0000-7000-8000-000000000001' and e.actor_kind = 'customer' and e.reason is not null), 0, 'I. the customer own event reasons are blank');
select is(returns.strip_personal_data('f1210000-0000-7000-8000-000000000001'), 0, 'I. a second strip changes nothing');
select throws_ok($$update returns.return_event set reason = 'x' where reason is null$$, 'P0001', 'returns.return_event is insert-only', 'I. the exception closes again after the strip');

select * from finish();
rollback;
