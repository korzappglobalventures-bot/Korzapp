-- pgTAP: the break notes and the dispute response desk (migration 0204, DBSCHEMA C-204). NO Razorpay call exists.
-- Users: 01 customer, 04 finance_maker, 05 finance_checker. One delivered prepaid order, one dispute on it, one dispute with no matching order, three breaks. Ids use 'f2040000'.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
create temp table ids (tag text primary key, b bigint, u uuid);
grant all on ids to authenticated;

insert into auth.users (id, email, phone)
select ('f2040000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-d4-' || n || '@korza.internal', '+9199204000' || lpad(n::text, 2, '0')
  from generate_series(1, 5) n;
insert into identity.user_profile (user_id, display_name)
select ('f2040000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'D4 User ' || n from generate_series(1, 5) n;
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
values ('f2040000-0000-7000-8000-000000000011', 'f2040000-0000-7000-8000-000000000002', 'D4 Seller', 'pgt-d4-s1', 'B', '08', 'approved', now(), '00000000-0000-7000-8000-0000000000ff');
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('f2040000-0000-7000-8000-000000000004', 'finance_maker'), ('f2040000-0000-7000-8000-000000000005', 'finance_checker')) u(uid, code)
  join identity.role r on r.code = u.code;
insert into catalog.category (id, slug, name, path) values ('f2040000-0000-7000-8000-000000000031', 'pgt-d4-cat', 'D4 Category', 'pgt-d4-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
values ('f2040000-0000-7000-8000-0000000000d1', 'f2040000-0000-7000-8000-000000000011', 'f2040000-0000-7000-8000-000000000031', 'D4 lamp', '6913', 'published');
insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
values ('f2040000-0000-7000-8000-000000000301', 'D4TEST-O1', 'f2040000-0000-7000-8000-000000000001', 'confirmed', 'prepaid', '08',
        '{"name":"Secret Customer","line1":"9 Hidden Lane","city":"Jaipur","pincode":"302021","phone_e164":"+919920400001"}'::jsonb, 50000, 50000, '{}', 'd4test:o1', now() + interval '15 minutes');
insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise, delivered_at)
values ('f2040000-0000-7000-8000-000000000401', 'f2040000-0000-7000-8000-000000000301', 'f2040000-0000-7000-8000-000000000011', 'SELF', 'delivered', 'prepaid', 0, now() - interval '3 days');
insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, customisation_values, seller_legal_name, seller_tax_id,
                            tax_segment, hsn, gst_rate_bps, place_of_supply_state, mrp_paise, unit_price_paise, taxable_value_paise,
                            line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version, stock_type, return_policy, delivery_mode)
values ('f2040000-0000-7000-8000-000000000501', 'f2040000-0000-7000-8000-000000000301', 1, 'f2040000-0000-7000-8000-000000000011', 'f2040000-0000-7000-8000-0000000000d1',
        gen_random_uuid(), 1, '{"en":"Clay lamp","hi":"दीया"}'::jsonb, '{}'::jsonb, 'x', 'y', 'B', '6911', 0, '08', 1000, 1000, 1000, 1000, 0, 7, 'v1', 'ready',
        '{"window_days":7,"returnable":true,"reasons":[]}'::jsonb, 'SELF');
insert into oms.shipment_item (shipment_id, order_item_id, qty) values ('f2040000-0000-7000-8000-000000000401', 'f2040000-0000-7000-8000-000000000501', 1);
insert into logistics.delivery_proof (shipment_id, method, otp_verified, code_kind, confirmed_by, captured_at, radius_check)
values ('f2040000-0000-7000-8000-000000000401', 'otp', true, 'delivery_otp', 'f2040000-0000-7000-8000-000000000002', now() - interval '3 days', 'within');
insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, pa_order_id, expires_at, idempotency_key)
values ('f2040000-0000-7000-8000-000000000601', 'f2040000-0000-7000-8000-000000000301', 'prepaid', 50000, 'captured', 'mock', 'order_d4_1', now() + interval '1 day', 'd4-pi-1');
insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, amount_paise, captured_at)
values ('f2040000-0000-7000-8000-000000000701', 'f2040000-0000-7000-8000-000000000601', 'pay_d4_1', 'captured', 50000, now() - interval '4 days');

-- two disputes: one matched to the order, one the database cannot match
select api.apply_dispute_event('mock', 'created', 'dsp_d4_1', 'pay_d4_1', 'order_d4_1', 50000, 0, 'chargeback', 'chargeback', now() + interval '5 days', now() - interval '1 day', now() - interval '1 day');
select api.apply_dispute_event('mock', 'created', 'dsp_d4_2', 'pay_unknown_d4', 'order_unknown_d4', 7000, 0, 'chargeback', 'chargeback', now() + interval '2 days', now() - interval '1 day', now() - interval '1 day');
-- three breaks: two open, one cleared
insert into payments.recon_break (provider, break_key, type, severity, subject_type, subject_id, suggested_fix, status, cleared_at)
values ('razorpay', 'unknown_payment:pay_d4_a', 'unknown_payment', 'critical', 'payment', 'pay_d4_a', 'look it up', 'open', null),
       ('razorpay', 'adjustment_row:adj_d4_b', 'adjustment_row', 'warning', 'adjustment', 'adj_d4_b', 'ask finance', 'open', null),
       ('razorpay', 'no_data_day:2026-12-01', 'no_data_day', 'info', 'day', '2026-12-01', 'wait', 'cleared', now());

insert into ids select 'a', id, null from payments.recon_break where break_key = 'unknown_payment:pay_d4_a';
insert into ids select 'b', id, null from payments.recon_break where break_key = 'adjustment_row:adj_d4_b';
insert into ids select 'c', id, null from payments.recon_break where break_key = 'no_data_day:2026-12-01';
insert into ids select 'd1', null, id from payments.dispute where pa_dispute_id = 'dsp_d4_1';
insert into ids select 'd2', null, id from payments.dispute where pa_dispute_id = 'dsp_d4_2';

-- A. structure
select has_table('payments', 'recon_break_note', 'A. recon_break_note exists');
select has_table('payments', 'dispute_note', 'A. dispute_note exists');
select is((select count(*)::int from pg_class c where c.oid in ('payments.recon_break_note'::regclass, 'payments.dispute_note'::regclass)
            and c.relrowsecurity and pg_get_userbyid(c.relowner) = 'r_payments'), 2, 'A. both notes tables: RLS on, owned by r_payments');
select is(has_table_privilege(r.rname, t.tname, p.priv), false, 'A. ' || r.rname || ' has no ' || p.priv || ' on ' || t.tname)
  from (values ('anon'), ('authenticated'), ('service_role')) r(rname)
  cross join (values ('payments.recon_break_note'), ('payments.dispute_note')) t(tname)
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) p(priv);
select is((select count(*)::int from pg_policy where polrelid in ('payments.recon_break_note'::regclass, 'payments.dispute_note'::regclass)), 0, 'A. no client policy');
select is(has_function_privilege('anon', 'api.admin_dispute_detail(uuid)', 'EXECUTE'), false, 'A. anon cannot run the dispute desk');
select is(has_function_privilege('authenticated', 'api.admin_dispute_detail(uuid)', 'EXECUTE'), true, 'A. a signed-in caller can (the function checks the key)');

-- B. who may use the desk
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f2040000-0000-7000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_dispute_list('action')$$, 'P0001', 'forbidden', 'B. a customer cannot list disputes');
select throws_ok($$select api.admin_recon_break_detail(1)$$, 'P0001', 'forbidden', 'B. a customer cannot open a break');
select set_config('request.jwt.claims', '{"sub":"f2040000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select throws_ok($$select api.admin_dispute_list('action')$$, 'P0001', 'forbidden', 'B. finance without the second factor is refused');
select set_config('request.jwt.claims', '{"sub":"f2040000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_dispute_list('bogus')$$, 'P0001', 'invalid_input', 'B. an unknown filter is refused');
insert into res select 'list', api.admin_dispute_list('action');
insert into res select 'brk', api.admin_recon_break_detail((select b from ids where tag = 'a'));
reset role;

select is((select jsonb_array_length(r) from res where tag = 'list'), 2, 'B. both open disputes are listed');
select is((select r -> 0 ->> 'order_no' from res where tag = 'list'), null, 'B. the nearer deadline is first (the unmatched dispute has no order number)');
select is((select r -> 1 ->> 'order_no' from res where tag = 'list'), 'D4TEST-O1', 'B. the other one names its order');

-- C. break notes
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f2040000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_recon_break_note(null, 'note', 'hello there')$$, 'P0001', 'invalid_input', 'C. no break id');
select throws_ok($$select api.admin_recon_break_note((select b from ids where tag = 'a'), 'note', 'ab')$$, 'P0001', 'invalid_input', 'C. a note needs 3 characters');
select throws_ok($$select api.admin_recon_break_note((select b from ids where tag = 'a'), 'close', 'closing it')$$, 'P0001', 'invalid_input', 'C. there is no close kind');
select throws_ok($$select api.admin_recon_break_note(999999999, 'note', 'hello there')$$, 'P0001', 'not_found', 'C. unknown break');
select throws_ok($$select api.admin_recon_break_note((select b from ids where tag = 'c'), 'ack', 'on it now')$$, 'P0001', 'invalid_state', 'C. a cleared break cannot be acknowledged');
insert into res select 'n1', api.admin_recon_break_note((select b from ids where tag = 'a'), 'note', 'Asked the bank for the payment id');
insert into res select 'a1', api.admin_recon_break_note((select b from ids where tag = 'a'), 'ack', 'I am on it');
insert into res select 'a2', api.admin_recon_break_note((select b from ids where tag = 'a'), 'ack', 'I am on it again');
insert into res select 'n2', api.admin_recon_break_note((select b from ids where tag = 'c'), 'note', 'Cleared by the next run');
select set_config('request.jwt.claims', '{"sub":"f2040000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
insert into res select 'a3', api.admin_recon_break_note((select b from ids where tag = 'a'), 'ack', 'Second pair of eyes');
insert into res select 'brk2', api.admin_recon_break_detail((select b from ids where tag = 'a'));
insert into res select 'marks', api.admin_recon_break_marks(array(select b from ids where b is not null));
reset role;

select is((select (r ->> 'duplicate')::boolean from res where tag = 'a1'), false, 'C. the first acknowledge is stored');
select is((select (r ->> 'duplicate')::boolean from res where tag = 'a2'), true, 'C. the same person asking again adds nothing');
select is((select (r ->> 'id') from res where tag = 'a2'), (select (r ->> 'id') from res where tag = 'a1'), 'C. and answers with the first row');
select is((select (r ->> 'duplicate')::boolean from res where tag = 'a3'), false, 'C. a second person can acknowledge too');
select is((select count(*)::int from payments.recon_break_note n join payments.recon_break b on b.id = n.break_id where b.break_key = 'unknown_payment:pay_d4_a'), 3, 'C. three rows on that break (one note, two acks)');
select is((select jsonb_array_length(r -> 'notes') from res where tag = 'brk2'), 3, 'C. the detail lists them');
select is((select (r -> 'notes' -> 0 ->> 'mine')::boolean from res where tag = 'brk2'), false, 'C. the first note was written by the other person');
select is((select (r ->> 'acked_by_me')::boolean from res where tag = 'brk2'), true, 'C. the reader sees their own acknowledgement');
select is((select jsonb_array_length(r -> 'notes') from res where tag = 'brk'), 0, 'C. a break with no notes lists none');
select is((select status from payments.recon_break where break_key = 'unknown_payment:pay_d4_a'), 'open', 'C. a note or acknowledgement never changes the break status');
select is((select (e ->> 'acks')::int || '|' || (e ->> 'notes')::int from res, jsonb_array_elements(r) e
            where tag = 'marks' and (e ->> 'break_id')::bigint = (select b from ids where tag = 'a')), '2|1', 'C. the marks count them');
select is((select count(*)::int from audit.audit_log where action in ('payments.recon_break_note', 'payments.recon_break_ack')), 4, 'C. every write has an audit row');
select throws_ok($$update payments.recon_break_note set body = 'changed body' where kind = 'note'$$, 'P0001', 'append_only: recon_break_note is insert-only', 'C. a note cannot be edited');
select throws_ok($$delete from payments.recon_break_note$$, 'P0001', 'append_only: recon_break_note is insert-only', 'C. or deleted');
select is((select count(*)::int from jsonb_object_keys((select r from res where tag = 'brk'))), 17, 'C. the break detail key set is fixed');

-- D. the dispute desk and its evidence pack
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f2040000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_dispute_note((select u from ids where tag = 'd1'), 'close', 'closing', null)$$, 'P0001', 'invalid_input', 'D. no such note kind');
select throws_ok($$select api.admin_dispute_note((select u from ids where tag = 'd1'), 'note', 'x', null)$$, 'P0001', 'invalid_input', 'D. a note needs 3 characters');
select throws_ok($$select api.admin_dispute_note(gen_random_uuid(), 'note', 'hello there', null)$$, 'P0001', 'not_found', 'D. unknown dispute');
insert into res select 'dn1', api.admin_dispute_note((select u from ids where tag = 'd1'), 'evidence', 'Gathered the delivery proof and the invoice', null);
insert into res select 'dn2', api.admin_dispute_note((select u from ids where tag = 'd1'), 'responded', 'Answered in the provider dashboard', 'case-123');
insert into res select 'det', api.admin_dispute_detail((select u from ids where tag = 'd1'));
insert into res select 'det2', api.admin_dispute_detail((select u from ids where tag = 'd2'));
insert into res select 'list2', api.admin_dispute_list('action');
reset role;

select is((select r -> 'evidence' -> 'order' ->> 'order_no' from res where tag = 'det'), 'D4TEST-O1', 'D. the pack names the order');
select is((select r -> 'evidence' -> 'order' ->> 'ship_to_city' || '|' || (r -> 'evidence' -> 'order' ->> 'ship_to_pincode') from res where tag = 'det'), 'Jaipur|302021', 'D. only the ship-to city and pincode');
select ok(not ((select r::text from res where tag = 'det') ~* '(Secret Customer|Hidden Lane|919920400001|line1|phone)'), 'D. no name, street or phone anywhere in the pack');
select is((select r -> 'evidence' -> 'items' -> 0 ->> 'title' from res where tag = 'det'), 'Clay lamp', 'D. the item titles come from the order snapshot');
select is((select r -> 'evidence' -> 'shipments' -> 0 -> 'proof' ->> 'code_verified' from res where tag = 'det'), 'true', 'D. the delivery code was verified');
select is((select r -> 'evidence' -> 'shipments' -> 0 -> 'proof' ->> 'gps_verdict' from res where tag = 'det'), 'within', 'D. the recorded GPS verdict, never the coordinates');
select ok(not ((select r::text from res where tag = 'det') ~* 'gps_point|latitude|longitude|otp_code'), 'D. no coordinates and no code');
select is((select string_agg(e ->> 'code' || '=' || (e ->> 'present'), ',' order by ord) from res, jsonb_array_elements(r -> 'checklist') with ordinality t(e, ord) where tag = 'det'),
          'order_matched=true,payment_captured=true,shipment_delivered=true,delivery_code_verified=true,delivery_photo=false,delivery_inside_radius=true,invoice_issued=false,no_refund_made=true',
          'D. the checklist says what exists and what is missing');
select is((select jsonb_array_length(r -> 'notes') from res where tag = 'det'), 2, 'D. the detail carries the two notes');
select is((select r -> 'notes' -> 1 ->> 'reference' from res where tag = 'det'), 'case-123', 'D. the response reference is kept');
select is((select (r -> 'evidence')::text from res where tag = 'det2'), 'null', 'D. an unmatched dispute has no pack');
select is((select r -> 'checklist' -> 0 ->> 'present' from res where tag = 'det2'), 'false', 'D. and says the order is not matched');
select is((select (e ->> 'responded')::boolean from res, jsonb_array_elements(r) e where tag = 'list2' and e ->> 'order_no' = 'D4TEST-O1'), true, 'D. the list shows a response was recorded');
select is((select count(*)::int from audit.audit_log where action in ('payments.dispute_evidence', 'payments.dispute_responded')), 2, 'D. each note has an audit row');
select throws_ok($$update payments.dispute_note set body = 'changed body'$$, 'P0001', 'append_only: dispute_note is insert-only', 'D. a dispute note cannot be edited');
select is((select status from payments.dispute where pa_dispute_id = 'dsp_d4_1'), 'open', 'D. a note never changes the dispute status');
select is((select count(*)::int from ledger.journal_key where idempotency_key like 'dispute:%'), 0, 'D. nothing was posted to the books');

-- E. a refund changes the checklist; the review flag
insert into payments.refund (id, intent_id, shipment_id, reason, amount_paise, status, idempotency_key)
values ('f2040000-0000-7000-8000-000000000801', 'f2040000-0000-7000-8000-000000000601', 'f2040000-0000-7000-8000-000000000401', 'goodwill', 500, 'processed', 'd4-refund-1');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f2040000-0000-7000-8000-000000000004","role":"authenticated","aal":"aal2"}', true);
insert into res select 'det3', api.admin_dispute_detail((select u from ids where tag = 'd1'));
select throws_ok($$select api.admin_dispute_review_done((select u from ids where tag = 'd1'), 'looked at it carefully')$$, 'P0001', 'invalid_state', 'E. a dispute that is not flagged cannot be marked reviewed');
reset role;
select is((select e ->> 'present' from res, jsonb_array_elements(r -> 'checklist') e where tag = 'det3' and e ->> 'code' = 'no_refund_made'), 'false', 'E. a refund already made shows in the checklist');
select is((select jsonb_array_length(r -> 'evidence' -> 'refunds') from res where tag = 'det3'), 1, 'E. and in the pack');
update payments.dispute set needs_review = true where pa_dispute_id = 'dsp_d4_2';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f2040000-0000-7000-8000-000000000005","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_dispute_review_done((select u from ids where tag = 'd2'), 'ok')$$, 'P0001', 'invalid_input', 'E. a review needs a real note');
select lives_ok($$select api.admin_dispute_review_done((select u from ids where tag = 'd2'), 'Checked with the payment team: not ours')$$, 'E. a person marks it reviewed');
reset role;
select is((select needs_review from payments.dispute where pa_dispute_id = 'dsp_d4_2'), false, 'E. the flag is cleared');
select is((select count(*)::int from payments.dispute_note n join payments.dispute d on d.id = n.dispute_id where d.pa_dispute_id = 'dsp_d4_2' and n.kind = 'decision'), 1, 'E. with a decision note');
select is((select count(*)::int from audit.audit_log where action = 'payments.dispute_review_done'), 1, 'E. and one audit row');
select is((select status from payments.dispute where pa_dispute_id = 'dsp_d4_2'), 'open', 'E. the status is untouched');

select * from finish();
rollback;
