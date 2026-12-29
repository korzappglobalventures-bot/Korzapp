-- pgTAP: the staff side of a cash on delivery refund (migration 0287, DBSCHEMA C-287). The order is placed with the real api.place_order (2 pieces); the return rows are
-- fixtures. Rolled back. Ids are hex uuids prefixed 237.
begin;
set local search_path to extensions, public;
select no_plan();

select has_table('returns', 'cod_refund', 'A. returns.cod_refund exists');
select has_table('returns', 'cod_refund_event', 'A. returns.cod_refund_event exists');
select is(has_function_privilege(r.rname, f.sig, 'EXECUTE'), r.expected, 'A. ' || f.sig || ' ' || r.rname)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(rname, expected)
  cross join (values ('api.admin_cod_refund_queue(text,int,jsonb)'), ('api.admin_cod_refund_approve(uuid,text,text,int)'), ('api.admin_cod_refund_start(uuid)'),
                     ('api.admin_cod_refund_record(uuid,text,text,date)'), ('api.admin_cod_refund_fail(uuid,text)')) f(sig);
select ok(not has_table_privilege(r.rname, t.tn, 'SELECT'), 'A. no client reads ' || t.tn || ' as ' || r.rname)
  from (values ('anon'), ('authenticated'), ('service_role')) r(rname) cross join (values ('returns.cod_refund'), ('returns.cod_refund_event')) t(tn);
select ok(not has_function_privilege(r.rname, 'returns.cod_refund_ensure(uuid)', 'EXECUTE') and not has_function_privilege(r.rname, 'returns.cod_refund_lines(uuid)', 'EXECUTE'),
          'A. the internal functions are not callable by ' || r.rname) from (values ('anon'), ('authenticated'), ('service_role')) r(rname);
select has_index('returns', 'cod_refund', 'cod_refund_utr_uidx', 'A. a reference can be used once');

-- ---------- fixtures ----------
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('a2370000-0000-7000-8000-000000000001', '0a237000-0000-7000-8000-0000000000a1', 'Cn Shop', 'Cn Shop Pvt Ltd', 'cn-s1', 'A', '08AAAAA2241A1Z5', '08', 'approved', 'enabled', now(), '0a237000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('b2370000-0000-7000-8000-000000000001', 'a2370000-0000-7000-8000-000000000001', 'W1', '{"line1":"1 Road"}'::jsonb, '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values ('a2370000-0000-7000-8000-000000000001', '{SELF}');
insert into catalog.category (id, slug, name, path) values ('c2370000-0000-7000-8000-000000000001', 'cn-cat', 'Cn Category', 'cn-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d2370000-0000-7000-8000-000000000001', 'a2370000-0000-7000-8000-000000000001', 'c2370000-0000-7000-8000-000000000001', 'Cn product', '6913', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values ('e2370000-0000-7000-8000-000000000001', 'd2370000-0000-7000-8000-000000000001', 'V1', 'ready', 50000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('f2370000-0000-7000-8000-000000000001', 'd2370000-0000-7000-8000-000000000001', 'a2370000-0000-7000-8000-000000000001', 'cn-l1', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('e2370000-0000-7000-8000-000000000001', 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a237000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('e2370000-0000-7000-8000-000000000001', 'b2370000-0000-7000-8000-000000000001', 'a2370000-0000-7000-8000-000000000001', 50, '0a237000-0000-7000-8000-0000000000a2');
insert into auth.users (id, phone, email)
select ('c2370000-0000-7000-8000-00000000000' || n)::uuid, '91992370000' || n, 'pgt-n224-' || n || '@korza.internal' from generate_series(2, 3) n;
insert into auth.users (id, phone) values ('0a237000-0000-7000-8000-0000000000a1', '919923700099');
insert into identity.user_profile (user_id) select id from auth.users where id::text like 'c2370000%' or id = '0a237000-0000-7000-8000-0000000000a1' on conflict do nothing;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad237000-0000-7000-8000-000000000002', 'c2370000-0000-7000-8000-000000000002', 'C2', '+919923700002', '2 Main Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values ('ca237000-0000-7000-8000-000000000002', 'c2370000-0000-7000-8000-000000000002', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
values ('cb237000-0000-7000-8000-000000000002', 'ca237000-0000-7000-8000-000000000002', 'e2370000-0000-7000-8000-000000000001', 'a2370000-0000-7000-8000-000000000001', 2, '{}', 40000);
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2370000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-cn-1', 'cod', 'ad237000-0000-7000-8000-000000000002');
reset role;
create function pg_temp.oid() returns uuid language sql as $f$ select (r ->> 'order_id')::uuid from res where tag = 'p1' $f$;
create function pg_temp.sid() returns uuid language sql as $f$ select id from oms.shipment where order_id = pg_temp.oid() limit 1 $f$;
insert into auth.users (id, phone) values ('0a237000-0000-7000-8000-0000000000b1', '919923700091'), ('0a237000-0000-7000-8000-0000000000b2', '919923700092');
insert into identity.user_profile (user_id) values ('0a237000-0000-7000-8000-0000000000b1'), ('0a237000-0000-7000-8000-0000000000b2') on conflict do nothing;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a237000-0000-7000-8000-0000000000b1', 'finance_maker'), ('0a237000-0000-7000-8000-0000000000b2', 'finance_checker'), ('0a237000-0000-7000-8000-0000000000b2', 'finance_maker')) as u(uid, code)
  join identity.role r on r.code = u.code;

insert into returns.return_request (id, order_id, shipment_id, customer_id, seller_id, status, customer_choice, request_key) values
 ('12370000-0000-7000-8000-000000000001', pg_temp.oid(), pg_temp.sid(), 'c2370000-0000-7000-8000-000000000002', 'a2370000-0000-7000-8000-000000000001', 'qc_passed', 'pickup', 'rk-cq-0000001'),
 ('12370000-0000-7000-8000-000000000002', pg_temp.oid(), pg_temp.sid(), 'c2370000-0000-7000-8000-000000000002', 'a2370000-0000-7000-8000-000000000001', 'qc_passed', 'pickup', 'rk-cq-0000002');
insert into returns.return_line (return_id, order_item_id, qty, reason_code, reason_kind)
select x.rid::uuid, i.id, 1, 'damaged', 'fault' from oms.order_item i cross join (values ('12370000-0000-7000-8000-000000000001'), ('12370000-0000-7000-8000-000000000002')) x(rid) where i.order_id = pg_temp.oid();
create temp table got (tag text primary key, j jsonb);
grant all on got to authenticated;

-- ---------- B. the per-line amounts ----------
select is((select sum(refund_paise)::int from returns.cod_refund_lines('12370000-0000-7000-8000-000000000001')), 40000, 'B. one of two pieces refunds half the line');
select is((select sum(commission_paise)::bigint from returns.cod_refund_lines('12370000-0000-7000-8000-000000000001')),
          (select pricing.commission_paise(i.commission_base_paise, i.commission_rate_bps, i.commission_rounding) / 2 from oms.order_item i where i.order_id = pg_temp.oid()),
          'B. the commission is the same floor as the delivery posting, pro rata');
select is((select sum(promo_paise)::int from returns.cod_refund_lines('12370000-0000-7000-8000-000000000001')), 0, 'B. no coupon, no platform part');
select is((select count(*)::int from returns.cod_refund), 0, 'B. a read created nothing');

-- ---------- C. the customer saves where to send it (through the real RPC) ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2370000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select api.set_return_refund_destination('12370000-0000-7000-8000-000000000001', 'upi', 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'dev-1', 'hdfc');
insert into got select 'c1', api.get_return_refund_destination('12370000-0000-7000-8000-000000000001');
select is((select j -> 'refund' ->> 'stage' from got where tag = 'c1'), 'with_us', 'C. saved destination: we are preparing the refund');
insert into got select 'c2', api.get_return_refund_destination('12370000-0000-7000-8000-000000000002');
select is((select j -> 'refund' ->> 'stage' from got where tag = 'c2'), 'needs_destination', 'C. no destination yet: needs_destination');
reset role;

-- ---------- D. who may use the queue ----------
set local role anon;
select throws_ok($$select api.admin_cod_refund_queue()$$, '42501', null, 'D. anon: permission denied');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2370000-0000-7000-8000-000000000002","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_cod_refund_queue()$$, 'P0001', 'forbidden', 'D. a customer: forbidden');
select set_config('request.jwt.claims', '{"sub":"0a237000-0000-7000-8000-0000000000b1","role":"authenticated"}', true);
select throws_ok($$select api.admin_cod_refund_queue()$$, 'P0001', 'forbidden', 'D. staff without a second factor: forbidden');
select set_config('request.jwt.claims', '{"sub":"0a237000-0000-7000-8000-0000000000b1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_cod_refund_queue('nonsense')$$, 'P0001', 'invalid_input', 'D. unknown status filter');
insert into got select 'q1', api.admin_cod_refund_queue();
select is((select jsonb_array_length(j -> 'items') from got where tag = 'q1'), 2, 'D. both cash returns are listed');
select is((select j -> 'counts' ->> 'to_pay' from got where tag = 'q1'), '1', 'D. one is ready to pay');
select is((select j -> 'counts' ->> 'awaiting_destination' from got where tag = 'q1'), '1', 'D. one waits for the customer');
select is((select (e ->> 'amount_paise')::int from got, jsonb_array_elements(j -> 'items') e where tag = 'q1' and e ->> 'return_id' = '12370000-0000-7000-8000-000000000001'), 40000, 'D. the amount shows before a row exists');
select is((select e -> 'destination' ->> 'last4' from got, jsonb_array_elements(j -> 'items') e where tag = 'q1' and e ->> 'return_id' = '12370000-0000-7000-8000-000000000001'), 'hdfc', 'D. only the last four of the destination');
select ok(not (select j::text like '%AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==%' from got where tag = 'q1'), 'D. never the ciphertext');
select is((select jsonb_array_length(api.admin_cod_refund_queue('awaiting_destination') -> 'items')), 1, 'D. the filter works');
select is((select jsonb_array_length(api.admin_cod_refund_queue(null, 1) -> 'items')), 1, 'D. a page of one');
select ok((api.admin_cod_refund_queue(null, 1) -> 'next') is not null and (api.admin_cod_refund_queue(null, 2) -> 'next') = 'null'::jsonb, 'D. a cursor only when there is more');
reset role;

-- ---------- E. approve (the checker) ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a237000-0000-7000-8000-0000000000b1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_cod_refund_approve('12370000-0000-7000-8000-000000000001', 'approve', null, 0)$$, 'P0001', 'forbidden', 'E. the maker cannot approve');
select set_config('request.jwt.claims', '{"sub":"0a237000-0000-7000-8000-0000000000b2","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_cod_refund_approve('12370000-0000-7000-8000-000000000002', 'approve', null, 0)$$, 'P0001', 'destination_missing', 'E. no destination: cannot be approved');
select throws_ok($$select api.admin_cod_refund_approve('12370000-0000-7000-8000-000000000001', 'maybe', null, 0)$$, 'P0001', 'invalid_input', 'E. unknown decision');
select throws_ok($$select api.admin_cod_refund_approve('12370000-0000-7000-8000-000000000001', 'reject', null, 0)$$, 'P0001', 'invalid_input', 'E. rejecting needs a reason');
select throws_ok($$select api.admin_cod_refund_approve('12370000-0000-7000-8000-000000000001', 'approve', null, 5)$$, 'P0001', 'stale_version', 'E. a stale version');
insert into got select 'e1', api.admin_cod_refund_approve('12370000-0000-7000-8000-000000000001', 'approve', null, 0);
select is((select j ->> 'status' from got where tag = 'e1'), 'approved', 'E. approved');
select is((select (j ->> 'version')::int from got where tag = 'e1'), 1, 'E. version 1');
select is((api.admin_cod_refund_approve('12370000-0000-7000-8000-000000000001', 'approve', null, 0) ->> 'status'), 'approved', 'E. the same decision again is a replay');
select throws_ok($$select api.admin_cod_refund_approve('12370000-0000-7000-8000-000000000001', 'reject', 'changed my mind', 1)$$, 'P0001', 'invalid_state', 'E. an approved refund cannot be rejected');
reset role;
select is((select amount_paise::int from returns.cod_refund where return_id = '12370000-0000-7000-8000-000000000001'), 40000, 'E. the amount is frozen on the row');
select is((select sum(line_refund_paise)::int from returns.return_line where return_id = '12370000-0000-7000-8000-000000000001'), 40000, 'E. the line amounts are written, so a later return counts them');
select is((select approved_by from returns.cod_refund where return_id = '12370000-0000-7000-8000-000000000001'), '0a237000-0000-7000-8000-0000000000b2'::uuid, 'E. the checker is recorded');
select is((select count(*)::int from audit.audit_log where action = 'finance.cod_refund.approve' and target_id = '12370000-0000-7000-8000-000000000001'), 1, 'E. one audit row');

-- ---------- F. start (the maker, never the checker) ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a237000-0000-7000-8000-0000000000b2","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_cod_refund_start('12370000-0000-7000-8000-000000000001')$$, 'P0001', 'maker_checker', 'F. the person who approved cannot start');
select throws_ok($$select api.admin_cod_refund_record('12370000-0000-7000-8000-000000000001', 'upi', 'UTR123456', current_date)$$, 'P0001', 'maker_checker', 'F. nor record');
select set_config('request.jwt.claims', '{"sub":"0a237000-0000-7000-8000-0000000000b1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_cod_refund_start('12370000-0000-7000-8000-000000000002')$$, 'P0001', 'not_found', 'F. no refund row yet: not_found');
select is((api.admin_cod_refund_start('12370000-0000-7000-8000-000000000001') ->> 'status'), 'processing', 'F. started');
select is((api.admin_cod_refund_start('12370000-0000-7000-8000-000000000001') ->> 'status'), 'processing', 'F. starting again is a replay');
select set_config('request.jwt.claims', '{"sub":"c2370000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.set_return_refund_destination('12370000-0000-7000-8000-000000000001', 'upi', 'AgBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB==', 'dev-1', 'oksb')$$, 'P0001', 'invalid_state', 'F. the destination is locked once the transfer started');
select is((api.get_return_refund_destination('12370000-0000-7000-8000-000000000001') ->> 'can_set'), 'false', 'F. and the customer is told so');
select is((api.get_return_refund_destination('12370000-0000-7000-8000-000000000001') -> 'refund' ->> 'stage'), 'with_us', 'F. still with us');
reset role;

-- ---------- G. record ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a237000-0000-7000-8000-0000000000b1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_cod_refund_record('12370000-0000-7000-8000-000000000001', 'cheque', 'UTR123456', current_date)$$, 'P0001', 'invalid_input', 'G. unknown method');
select throws_ok($$select api.admin_cod_refund_record('12370000-0000-7000-8000-000000000001', 'upi', 'abc', current_date)$$, 'P0001', 'invalid_input', 'G. a reference of 6 to 30 letters and digits');
select throws_ok($$select api.admin_cod_refund_record('12370000-0000-7000-8000-000000000001', 'upi', 'UTR123456', current_date + 1)$$, 'P0001', 'invalid_input', 'G. not a future date');
insert into got select 'g1', api.admin_cod_refund_record('12370000-0000-7000-8000-000000000001', 'upi', ' utr123456 ', current_date);
select is((select j ->> 'status' from got where tag = 'g1'), 'paid', 'G. paid');
select is((api.admin_cod_refund_record('12370000-0000-7000-8000-000000000001', 'upi', 'UTR123456', current_date) ->> 'replayed'), 'true', 'G. the same reference again is a replay');
select throws_ok($$select api.admin_cod_refund_record('12370000-0000-7000-8000-000000000001', 'upi', 'OTHER99999', current_date)$$, 'P0001', 'invalid_state', 'G. another reference on a paid refund');
select throws_ok($$select api.admin_cod_refund_fail('12370000-0000-7000-8000-000000000001', 'too late')$$, 'P0001', 'invalid_state', 'G. a paid refund cannot fail');
reset role;
select is((select status from returns.return_request where id = '12370000-0000-7000-8000-000000000001'), 'refunded', 'G. the return is refunded');
select is((select utr from returns.cod_refund where return_id = '12370000-0000-7000-8000-000000000001'), 'UTR123456', 'G. the reference is upper-cased and trimmed');
select is((select posted_at from returns.cod_refund where return_id = '12370000-0000-7000-8000-000000000001'), null, 'G. nothing is posted to the books yet');
select is((select count(*)::int from ledger.journal_entry where idempotency_key like '%' || '12370000-0000-7000-8000-000000000001' || '%'), 0, 'G. and no journal entry exists for it');
select is((select count(*)::int from returns.return_event where return_id = '12370000-0000-7000-8000-000000000001' and to_status = 'refunded' and actor_kind = 'staff'), 1, 'G. the timeline says refunded');
select ok(exists (select 1 from notify.seller_notification n where n.seller_id = 'a2370000-0000-7000-8000-000000000001' and n.kind = 'return_update'), 'G. the shop is told');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2370000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into got select 'g2', api.get_return_refund_destination('12370000-0000-7000-8000-000000000001');
select is((select j -> 'refund' ->> 'stage' from got where tag = 'g2'), 'sent', 'G. the customer sees sent');
select is((select (j -> 'refund' ->> 'amount_paise')::int from got where tag = 'g2'), 40000, 'G. with the amount');
select is((select j -> 'refund' ->> 'utr' from got where tag = 'g2'), 'UTR123456', 'G. and the reference');
reset role;

-- ---------- H. the second piece: the last unit takes the remainder; fail, change, reject ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2370000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select api.set_return_refund_destination('12370000-0000-7000-8000-000000000002', 'bank', 'AgBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB==', 'dev-1', '0123', 'SBIN0001234', 'Ravi Kumar');
select set_config('request.jwt.claims', '{"sub":"0a237000-0000-7000-8000-0000000000b2","role":"authenticated","aal":"aal2"}', true);
select is((api.admin_cod_refund_approve('12370000-0000-7000-8000-000000000002', 'reject', 'amount looks wrong', 0) ->> 'status'), 'rejected', 'H. rejected with a reason');
select is((api.admin_cod_refund_approve('12370000-0000-7000-8000-000000000002', 'approve', null, 1) ->> 'status'), 'approved', 'H. a rejected refund can be approved again');
reset role;
select is((select amount_paise::int from returns.cod_refund where return_id = '12370000-0000-7000-8000-000000000002'), 40000, 'H. the second piece gets what is left of the line');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a237000-0000-7000-8000-0000000000b1","role":"authenticated","aal":"aal2"}', true);
select is((api.admin_cod_refund_fail('12370000-0000-7000-8000-000000000002', 'the account was closed') ->> 'status'), 'failed', 'H. failed with a reason');
select throws_ok($$select api.admin_cod_refund_fail('12370000-0000-7000-8000-000000000002', 'x')$$, 'P0001', 'invalid_input', 'H. a reason is needed (and a failed one replays only with a good one)');
select set_config('request.jwt.claims', '{"sub":"c2370000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into got select 'h1', api.get_return_refund_destination('12370000-0000-7000-8000-000000000002');
select is((select j -> 'refund' ->> 'stage' from got where tag = 'h1'), 'could_not_pay', 'H. the customer is told we could not send it');
select is((select j ->> 'can_set' from got where tag = 'h1'), 'true', 'H. and may change the details');
select api.set_return_refund_destination('12370000-0000-7000-8000-000000000002', 'upi', 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'dev-1', 'hdfc');
reset role;
select is((select status from returns.cod_refund where return_id = '12370000-0000-7000-8000-000000000002'), 'to_pay', 'H. new details send it back to the queue');
select is((select approved_by from returns.cod_refund where return_id = '12370000-0000-7000-8000-000000000002'), null, 'H. the old approval is gone');
select is((select count(*)::int from returns.cod_refund_event where return_id = '12370000-0000-7000-8000-000000000002' and action = 'destination_changed'), 1, 'H. an event says so');

-- ---------- I. prepaid, export, history ----------
update oms."order" set payment_method = 'prepaid' where id = pg_temp.oid();
select is((select returns.cod_refund_state('12370000-0000-7000-8000-000000000002')), 'to_pay', 'I. the state reads from the row');
update oms."order" set payment_method = 'cod' where id = pg_temp.oid();
select is((returns.destination_export_json('c2370000-0000-7000-8000-000000000002') -> 0 -> 'refund' ->> 'reference') is not null or (returns.destination_export_json('c2370000-0000-7000-8000-000000000002') -> 1 -> 'refund' ->> 'reference') is not null, true, 'I. the export carries the reference');
select ok(position('AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==' in returns.destination_export_json('c2370000-0000-7000-8000-000000000002')::text) = 0, 'I. but never the ciphertext');
select throws_ok($$update returns.cod_refund_event set action = 'paid'$$, 'P0001', null, 'I. events are insert-only');
select is((select count(*)::int from audit.audit_log where action like 'finance.cod_refund.%'), 6, 'I. every staff action wrote an audit row (approve, start, record, reject, approve, fail)');

select * from finish();
rollback;
