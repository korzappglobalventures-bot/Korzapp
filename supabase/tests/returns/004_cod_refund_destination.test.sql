-- pgTAP: the refund destination of a cash on delivery return (migration 0286, DBSCHEMA C-286). The order is placed with the real api.place_order; the return rows are
-- fixtures. Rolled back. Ids are hex uuids prefixed 236 (a2360000 ...).
begin;
set local search_path to extensions, public;
select no_plan();

select has_table('returns', 'refund_destination', 'A. returns.refund_destination exists');
select has_function('api', 'get_return_refund_destination', array['uuid'], 'A. api.get_return_refund_destination exists');
select has_function('api', 'set_return_refund_destination', array['uuid', 'text', 'text', 'text', 'text', 'text', 'text'], 'A. api.set_return_refund_destination exists');
select is(has_function_privilege(r.rname, 'api.set_return_refund_destination(uuid,text,text,text,text,text,text)', 'EXECUTE'), r.expected, 'A. set: ' || r.rname || ' EXECUTE')
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(rname, expected);
select is(has_function_privilege(r.rname, 'api.get_return_refund_destination(uuid)', 'EXECUTE'), r.expected, 'A. get: ' || r.rname || ' EXECUTE')
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(rname, expected);
select ok(not has_table_privilege(r.rname, 'returns.refund_destination', 'SELECT'), 'A. no client can read the table: ' || r.rname)
  from (values ('anon'), ('authenticated'), ('service_role')) r(rname);
select ok(not has_table_privilege('authenticated', 'returns.refund_destination_event', 'SELECT'), 'A. no client can read the events');
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. ' || p.proname || ' is SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('get_return_refund_destination', 'set_return_refund_destination');

-- ---------- fixtures ----------
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('a2360000-0000-7000-8000-000000000001', '0a236000-0000-7000-8000-0000000000a1', 'Cn Shop', 'Cn Shop Pvt Ltd', 'cn-s1', 'A', '08AAAAA2241A1Z5', '08', 'approved', 'enabled', now(), '0a236000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('b2360000-0000-7000-8000-000000000001', 'a2360000-0000-7000-8000-000000000001', 'W1', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('a2360000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('c2360000-0000-7000-8000-000000000001', 'cn-cat', 'Cn Category', 'cn-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d2360000-0000-7000-8000-000000000001', 'a2360000-0000-7000-8000-000000000001', 'c2360000-0000-7000-8000-000000000001', 'Cn product', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('e2360000-0000-7000-8000-000000000001', 'd2360000-0000-7000-8000-000000000001', 'V1', 'ready', 50000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('f2360000-0000-7000-8000-000000000001', 'd2360000-0000-7000-8000-000000000001', 'a2360000-0000-7000-8000-000000000001', 'cn-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('e2360000-0000-7000-8000-000000000001', 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a236000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('e2360000-0000-7000-8000-000000000001', 'b2360000-0000-7000-8000-000000000001', 'a2360000-0000-7000-8000-000000000001', 50, '0a236000-0000-7000-8000-0000000000a2');
insert into auth.users (id, phone, email)
select ('c2360000-0000-7000-8000-00000000000' || n)::uuid, '91992360000' || n, 'pgt-n224-' || n || '@korza.internal' from generate_series(2, 3) n;
insert into auth.users (id, phone) values ('0a236000-0000-7000-8000-0000000000a1', '919923600099');
insert into identity.user_profile (user_id) select id from auth.users where id::text like 'c2360000%' or id = '0a236000-0000-7000-8000-0000000000a1' on conflict do nothing;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad236000-0000-7000-8000-000000000002', 'c2360000-0000-7000-8000-000000000002', 'C2', '+919923600002', '2 Main Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values ('ca236000-0000-7000-8000-000000000002', 'c2360000-0000-7000-8000-000000000002', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values ('cb236000-0000-7000-8000-000000000002', 'ca236000-0000-7000-8000-000000000002', 'e2360000-0000-7000-8000-000000000001', 'a2360000-0000-7000-8000-000000000001', 1, '{}', 40000);
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2360000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-cn-1', 'cod', 'ad236000-0000-7000-8000-000000000002');
reset role;
create function pg_temp.oid() returns uuid language sql as $f$ select (r ->> 'order_id')::uuid from res where tag = 'p1' $f$;
create function pg_temp.sid() returns uuid language sql as $f$ select id from oms.shipment where order_id = pg_temp.oid() limit 1 $f$;

insert into returns.return_request (id, order_id, shipment_id, customer_id, seller_id, status, customer_choice, request_key)
values ('12360000-0000-7000-8000-000000000001', pg_temp.oid(), pg_temp.sid(), 'c2360000-0000-7000-8000-000000000002', 'a2360000-0000-7000-8000-000000000001', 'return_requested', 'pickup', 'rk-dst-0000001');
create temp table got (tag text primary key, j jsonb);
grant all on got to authenticated;
create function pg_temp.st(p text) returns void language sql as $f$ update returns.return_request set status = p where id = '12360000-0000-7000-8000-000000000001' $f$;

-- ---------- B. refusals ----------
set local role anon;
select throws_ok($$select api.get_return_refund_destination('12360000-0000-7000-8000-000000000001')$$, '42501', null, 'B. anon: permission denied');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select api.get_return_refund_destination('12360000-0000-7000-8000-000000000001')$$, 'P0001', 'not_authenticated', 'B. no signed-in user: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"c2360000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select api.get_return_refund_destination('12360000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'B. another customer: not_found');
select throws_ok($$select api.set_return_refund_destination('12360000-0000-7000-8000-000000000001', 'upi', 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'dev-1', 'hdfc')$$, 'P0001', 'not_found', 'B. another customer cannot set: not_found');
select set_config('request.jwt.claims', '{"sub":"c2360000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.get_return_refund_destination(null)$$, 'P0001', 'invalid_input', 'B. null id: invalid_input');

-- ---------- C. before the quality check ----------
insert into got select 'c1', api.get_return_refund_destination('12360000-0000-7000-8000-000000000001');
select is((select j ->> 'applies' from got where tag = 'c1'), 'true', 'C. a cash order: applies');
select is((select j ->> 'state' from got where tag = 'c1'), 'not_yet', 'C. requested: not_yet');
select is((select j ->> 'can_set' from got where tag = 'c1'), 'false', 'C. requested: cannot set');
select throws_ok($$select api.set_return_refund_destination('12360000-0000-7000-8000-000000000001', 'upi', 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'dev-1', 'hdfc')$$, 'P0001', 'invalid_state', 'C. requested: invalid_state');
reset role;

-- ---------- D. after the quality check ----------
select pg_temp.st('qc_passed');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2360000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into got select 'd1', api.get_return_refund_destination('12360000-0000-7000-8000-000000000001');
select is((select j ->> 'state' from got where tag = 'd1'), 'needed', 'D. qc_passed: needed');
select is((select j ->> 'can_set' from got where tag = 'd1'), 'true', 'D. qc_passed: can set');
select is((select (j ->> 'changes_left')::int from got where tag = 'd1'), 5, 'D. five changes by default');
-- bad input
select throws_ok($$select api.set_return_refund_destination('12360000-0000-7000-8000-000000000001', 'paypal', 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'dev-1', 'hdfc')$$, 'P0001', 'invalid_input', 'D. unknown kind');
select throws_ok($$select api.set_return_refund_destination('12360000-0000-7000-8000-000000000001', 'upi', 'abc', 'dev-1', 'hdfc')$$, 'P0001', 'invalid_input', 'D. ciphertext too short');
select throws_ok($$select api.set_return_refund_destination('12360000-0000-7000-8000-000000000001', 'upi', 'ravi@okhdfc plain value here, not base64 at all!!', 'dev-1', 'hdfc')$$, 'P0001', 'invalid_input', 'D. a plain value is not accepted as ciphertext');
select throws_ok($$select api.set_return_refund_destination('12360000-0000-7000-8000-000000000001', 'upi', 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'bad key!', 'hdfc')$$, 'P0001', 'invalid_input', 'D. bad key id');
select throws_ok($$select api.set_return_refund_destination('12360000-0000-7000-8000-000000000001', 'upi', 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'dev-1', 'hd')$$, 'P0001', 'invalid_input', 'D. last four must be four characters');
select throws_ok($$select api.set_return_refund_destination('12360000-0000-7000-8000-000000000001', 'bank', 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'dev-1', '0123')$$, 'P0001', 'invalid_input', 'D. a bank account needs IFSC and holder name');
select throws_ok($$select api.set_return_refund_destination('12360000-0000-7000-8000-000000000001', 'bank', 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'dev-1', '0123', 'BADIFSC', 'Ravi Kumar')$$, 'P0001', 'invalid_input', 'D. a bad IFSC');
-- save a UPI id
insert into got select 'd2', api.set_return_refund_destination('12360000-0000-7000-8000-000000000001', 'upi', 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'dev-1', 'hdfc', 'SBIN0001234', 'Ignored Name');
select is((select j ->> 'state' from got where tag = 'd2'), 'saved', 'D. saved');
select is((select j ->> 'kind' from got where tag = 'd2'), 'upi', 'D. kind upi');
select is((select j ->> 'last4' from got where tag = 'd2'), 'hdfc', 'D. last four shown');
select ok(not (select j ? 'ifsc' or j ? 'holder_name' or j ? 'value_enc' from got where tag = 'd2'), 'D. a UPI id keeps no IFSC and no name, and the answer has no ciphertext');
select is((select (j ->> 'changes_left')::int from got where tag = 'd2'), 5, 'D. the first save is not a change');
reset role;
select is((select count(*)::int from returns.refund_destination_event where return_id = '12360000-0000-7000-8000-000000000001' and action = 'set' and kind = 'upi'), 1, 'D. one set event');
select is((select value_enc from returns.refund_destination where return_id = '12360000-0000-7000-8000-000000000001'), 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'D. the ciphertext is kept as sent');

-- ---------- E. a change ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2360000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into got select 'e1', api.set_return_refund_destination('12360000-0000-7000-8000-000000000001', 'bank', 'AgBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB==', 'dev-1', '0123', 'sbin0001234', ' Ravi Kumar ');
select is((select j ->> 'kind' from got where tag = 'e1'), 'bank', 'E. changed to a bank account');
select is((select j ->> 'ifsc' from got where tag = 'e1'), 'SBIN0001234', 'E. IFSC upper-cased');
select is((select j ->> 'holder_name' from got where tag = 'e1'), 'Ravi Kumar', 'E. name trimmed');
select is((select (j ->> 'changes_left')::int from got where tag = 'e1'), 4, 'E. one change used');
reset role;
select is((select count(*)::int from returns.refund_destination_event where return_id = '12360000-0000-7000-8000-000000000001' and action = 'changed'), 1, 'E. one changed event');
select throws_ok($$update returns.refund_destination_event set kind = 'upi'$$, 'P0001', null, 'E. events are insert-only');
select throws_ok($$delete from returns.refund_destination_event$$, 'P0001', null, 'E. events cannot be deleted');

-- ---------- F. the cap on changes ----------
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('returns.cod_destination_change_max', 'global', '1'::jsonb, 'int', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2360000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is((api.get_return_refund_destination('12360000-0000-7000-8000-000000000001') ->> 'can_set'), 'false', 'F. the cap is reached: cannot set');
select throws_ok($$select api.set_return_refund_destination('12360000-0000-7000-8000-000000000001', 'upi', 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'dev-1', 'hdfc')$$, 'P0001', 'too_many_changes', 'F. too_many_changes');
reset role;
delete from platform.config_value where key = 'returns.cod_destination_change_max';

-- ---------- G. when the customer may enter it ----------
select pg_temp.st('pickup_scheduled');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2360000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is((api.get_return_refund_destination('12360000-0000-7000-8000-000000000001') ->> 'state'), 'saved', 'G. an earlier saved destination still shows');
select is((api.get_return_refund_destination('12360000-0000-7000-8000-000000000001') ->> 'can_set'), 'false', 'G. default: not while the pickup is only scheduled');
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('returns.cod_destination_when', 'global', '"accepted"'::jsonb, 'text', tstzrange('2026-01-01+00', null), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', 'pgTAP');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2360000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is((api.get_return_refund_destination('12360000-0000-7000-8000-000000000001') ->> 'can_set'), 'true', 'G. with the row "accepted": can set from the pickup');
reset role;
delete from platform.config_value where key = 'returns.cod_destination_when';
select pg_temp.st('refunded');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2360000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is((api.get_return_refund_destination('12360000-0000-7000-8000-000000000001') ->> 'can_set'), 'false', 'G. a closed return cannot be changed');
select throws_ok($$select api.set_return_refund_destination('12360000-0000-7000-8000-000000000001', 'upi', 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'dev-1', 'hdfc')$$, 'P0001', 'invalid_state', 'G. closed: invalid_state');
reset role;

-- ---------- H. a prepaid order never needs it ----------
select pg_temp.st('qc_passed');
update oms."order" set payment_method = 'prepaid' where id = pg_temp.oid();
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2360000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is((api.get_return_refund_destination('12360000-0000-7000-8000-000000000001') ->> 'applies'), 'false', 'H. prepaid: does not apply');
select throws_ok($$select api.set_return_refund_destination('12360000-0000-7000-8000-000000000001', 'upi', 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'dev-1', 'hdfc')$$, 'P0001', 'invalid_state', 'H. prepaid: invalid_state');
reset role;
update oms."order" set payment_method = 'cod' where id = pg_temp.oid();

-- ---------- I. export and erasure ----------
select is((returns.destination_export_json('c2360000-0000-7000-8000-000000000002') -> 0 ->> 'kind'), 'bank', 'I. the export lists the kind');
select is((returns.destination_export_json('c2360000-0000-7000-8000-000000000002') -> 0 ->> 'last4'), '0123', 'I. and the last four');
select ok(position('AgBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB==' in returns.destination_export_json('c2360000-0000-7000-8000-000000000002')::text) = 0 and position('Ravi' in returns.destination_export_json('c2360000-0000-7000-8000-000000000002')::text) = 0, 'I. never the ciphertext or the holder name');
select is(returns.destination_export_json('c2360000-0000-7000-8000-000000000003'), '[]'::jsonb, 'I. another person has nothing in it');
select returns.strip_personal_data('c2360000-0000-7000-8000-000000000002');
select ok((select value_enc is null and key_id is null and ifsc is null and holder_name is null and last4 = '****' and erased_at is not null from returns.refund_destination where return_id = '12360000-0000-7000-8000-000000000001'), 'I. erasure blanks the value, last four, IFSC and name');
select is((select kind from returns.refund_destination where return_id = '12360000-0000-7000-8000-000000000001'), 'bank', 'I. the kind stays');
select is(returns.destination_export_json('c2360000-0000-7000-8000-000000000002') -> 0 ->> 'last4', null::text, 'I. an erased destination exports no last four');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2360000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select ok(not (api.get_return_refund_destination('12360000-0000-7000-8000-000000000001') ? 'last4'), 'I. an erased destination shows no last four');
reset role;

select * from finish();
rollback;
