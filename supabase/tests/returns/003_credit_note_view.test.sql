-- pgTAP: the customer's credit note view (migration 0221, DBSCHEMA C-224). The order is placed with the real api.place_order; the return, the invoice and the credit
-- note are fixtures (the refund path has its own suites). Rolled back. Ids are hex uuids prefixed 224 (a2240000 ...).
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api', 'get_my_return_credit_note', array['uuid'], 'A. api.get_my_return_credit_note exists');
select is(has_function_privilege(r.rname, 'api.get_my_return_credit_note(uuid)', 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE')
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(rname, expected);
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false) and p.provolatile = 's', 'A. SECURITY DEFINER, empty search_path, stable')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'get_my_return_credit_note';

-- ---------- fixtures ----------
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('a2240000-0000-7000-8000-000000000001', '0a224000-0000-7000-8000-0000000000a1', 'Cn Shop', 'Cn Shop Pvt Ltd', 'cn-s1', 'A', '08AAAAA2241A1Z5', '08', 'approved', 'enabled', now(), '0a224000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('b2240000-0000-7000-8000-000000000001', 'a2240000-0000-7000-8000-000000000001', 'W1', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('a2240000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('c2240000-0000-7000-8000-000000000001', 'cn-cat', 'Cn Category', 'cn-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d2240000-0000-7000-8000-000000000001', 'a2240000-0000-7000-8000-000000000001', 'c2240000-0000-7000-8000-000000000001', 'Cn product', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('e2240000-0000-7000-8000-000000000001', 'd2240000-0000-7000-8000-000000000001', 'V1', 'ready', 50000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('f2240000-0000-7000-8000-000000000001', 'd2240000-0000-7000-8000-000000000001', 'a2240000-0000-7000-8000-000000000001', 'cn-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('e2240000-0000-7000-8000-000000000001', 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a224000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('e2240000-0000-7000-8000-000000000001', 'b2240000-0000-7000-8000-000000000001', 'a2240000-0000-7000-8000-000000000001', 50, '0a224000-0000-7000-8000-0000000000a2');
insert into auth.users (id, phone, email)
select ('c2240000-0000-7000-8000-00000000000' || n)::uuid, '91992240000' || n, 'pgt-n224-' || n || '@korza.internal' from generate_series(2, 3) n;
insert into auth.users (id, phone) values ('0a224000-0000-7000-8000-0000000000a1', '919922400099');
insert into identity.user_profile (user_id) select id from auth.users where id::text like 'c2240000%' or id = '0a224000-0000-7000-8000-0000000000a1' on conflict do nothing;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad224000-0000-7000-8000-000000000002', 'c2240000-0000-7000-8000-000000000002', 'C2', '+919922400002', '2 Main Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values ('ca224000-0000-7000-8000-000000000002', 'c2240000-0000-7000-8000-000000000002', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values ('cb224000-0000-7000-8000-000000000002', 'ca224000-0000-7000-8000-000000000002', 'e2240000-0000-7000-8000-000000000001', 'a2240000-0000-7000-8000-000000000001', 1, '{}', 40000);
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2240000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-cn-1', 'cod', 'ad224000-0000-7000-8000-000000000002');
reset role;
create function pg_temp.oid() returns uuid language sql as $f$ select (r ->> 'order_id')::uuid from res where tag = 'p1' $f$;
create function pg_temp.sid() returns uuid language sql as $f$ select id from oms.shipment where order_id = pg_temp.oid() limit 1 $f$;

insert into returns.return_request (id, order_id, shipment_id, customer_id, seller_id, status, customer_choice, request_key)
values ('12240000-0000-7000-8000-000000000001', pg_temp.oid(), pg_temp.sid(), 'c2240000-0000-7000-8000-000000000002', 'a2240000-0000-7000-8000-000000000001', 'return_requested', 'pickup', 'rk-cn-0000001'),
       ('12240000-0000-7000-8000-000000000002', pg_temp.oid(), pg_temp.sid(), 'c2240000-0000-7000-8000-000000000002', 'a2240000-0000-7000-8000-000000000001', 'return_requested', 'pickup', 'rk-cn-0000002');
insert into returns.return_line (return_id, order_item_id, qty, reason_code, reason_kind, line_refund_paise, commission_reversed_paise)
select '12240000-0000-7000-8000-000000000001', i.id, 1, 'damaged', 'fault', 40000, 0 from oms.order_item i where i.order_id = pg_temp.oid() limit 1;
insert into tax.invoice (id, issuer_id, issuer_type, seller_id, doc_type, fy, number, order_id, shipment_id, customer_snapshot, place_of_supply_state, taxable_paise, total_paise)
select '92240000-0000-7000-8000-000000000001', '08AAAAA2241A1Z5', 'seller', 'a2240000-0000-7000-8000-000000000001', 'INV', '2026-27', 'INV/2627/CN1', pg_temp.oid(), pg_temp.sid(),
       '{"name":"C2","city":"Jaipur","state_code":"08","pincode":"302001","phone":"+919922400002","line1":"2 Main Road"}'::jsonb, '08', 40000, 40000
 where not exists (select 1 from tax.invoice where shipment_id = pg_temp.sid() and doc_type in ('INV', 'BOS', 'SIM'));
create function pg_temp.invid() returns uuid language sql as $f$ select id from tax.invoice where shipment_id = pg_temp.sid() and doc_type in ('INV', 'BOS', 'SIM') limit 1 $f$;

-- ---------- B. refusals ----------
set local role anon;
select throws_ok($$select api.get_my_return_credit_note('12240000-0000-7000-8000-000000000001')$$, '42501', null, 'B. anon: permission denied');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.get_my_return_credit_note('12240000-0000-7000-8000-000000000001')$$, 'P0001', 'not_authenticated', 'B. no subject: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"c2240000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select api.get_my_return_credit_note('12240000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'B. another customer: not_found');
select set_config('request.jwt.claims', '{"sub":"c2240000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.get_my_return_credit_note(null)$$, 'P0001', 'invalid_input', 'B. null id: invalid_input');
select throws_ok($$select api.get_my_return_credit_note(gen_random_uuid())$$, 'P0001', 'not_found', 'B. unknown id: not_found');

-- ---------- C. no refund yet: the document is null ----------
create temp table got as select api.get_my_return_credit_note('12240000-0000-7000-8000-000000000001') as j;
select is((select array_agg(k order by k) from jsonb_object_keys((select j from got)) k), array['credit_note', 'order_no', 'return_id', 'short_code', 'tax_mode'],
          'C. the answer has exactly return_id, short_code, order_no, tax_mode, credit_note');
select is((select j -> 'credit_note' from got), 'null'::jsonb, 'C. before a refund there is no credit note');
select is((select j ->> 'tax_mode' from got), 'placeholder_no_gst', 'C. the tax mode is the placeholder');
reset role;

-- ---------- D. refunded, with a credit note ----------
create temp table invno as select number as n from tax.invoice where id = pg_temp.invid();
grant select on invno to authenticated;
update returns.return_request set refund_id = '82240000-0000-7000-8000-000000000001', status = 'refunded' where id = '12240000-0000-7000-8000-000000000001';
insert into tax.credit_note (id, invoice_id, issuer_id, fy, number, reason, refund_id, taxable_paise, total_paise)
values ('02240000-0000-7000-8000-000000000001', pg_temp.invid(), '08AAAAA2241A1Z5', '2026-27', 'CN/2627/000001', 'return', '82240000-0000-7000-8000-000000000001', 40000, 40000);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2240000-0000-7000-8000-000000000002","role":"authenticated"}', true);
drop table got;
create temp table got as select api.get_my_return_credit_note('12240000-0000-7000-8000-000000000001') as j;
select is((select array_agg(k order by k) from jsonb_object_keys((select j -> 'credit_note' from got)) k),
          array['bill_to', 'cgst_paise', 'fy', 'igst_paise', 'invoice_issued_at', 'invoice_number', 'issued_at', 'lines', 'number', 'place_of_supply_state', 'reason',
                'round_off_paise', 'seller_legal_name', 'seller_tax_id', 'sgst_paise', 'taxable_paise', 'total_paise'],
          'D. the credit note has exactly the documented keys');
select is((select array_agg(k order by k) from jsonb_object_keys((select j -> 'credit_note' -> 'bill_to' from got)) k), array['city', 'name', 'pincode', 'state_code'],
          'D. bill_to has exactly name, city, state_code, pincode (no phone, no street)');
select is((select array_agg(k order by k) from jsonb_object_keys((select j -> 'credit_note' -> 'lines' -> 0 from got)) k), array['qty', 'refund_paise', 'title'], 'D. a line has exactly title, qty, refund_paise');
select is((select j -> 'credit_note' ->> 'number' from got), 'CN/2627/000001', 'D. the credit note number');
select is((select (j -> 'credit_note' ->> 'total_paise')::int from got), 40000, 'D. the total');
select is((select (j -> 'credit_note' ->> 'cgst_paise')::int + (j -> 'credit_note' ->> 'sgst_paise')::int + (j -> 'credit_note' ->> 'igst_paise')::int from got), 0, 'D. every tax component is 0 (placeholder)');
select is((select j -> 'credit_note' ->> 'seller_legal_name' from got), 'Cn Shop Pvt Ltd', 'D. the seller is named');
select is((select j -> 'credit_note' ->> 'invoice_number' from got), (select n from invno), 'D. it names the original invoice');
select is((select (j -> 'credit_note' -> 'lines' -> 0 ->> 'refund_paise')::int from got), 40000, 'D. the line carries the refunded amount');
-- the second return of the same customer has no refund and sees no credit note of the first
select is((api.get_my_return_credit_note('12240000-0000-7000-8000-000000000002') -> 'credit_note'), 'null'::jsonb, 'D. a return without a refund shows no credit note');
select set_config('request.jwt.claims', '{"sub":"c2240000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select api.get_my_return_credit_note('12240000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'D. another customer still gets not_found');
reset role;

select * from finish();
rollback;
