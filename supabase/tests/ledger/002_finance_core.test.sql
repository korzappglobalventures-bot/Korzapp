-- pgTAP: finance core (migrations 0073 + 0074, DBSCHEMA C-73 / C-74): delivery posting, balances, settlement request -> approval -> manual payout,
-- COD receivables and remittances, netting, security deposit, authorization and isolation. Orders are placed with api.place_order and confirmed with
-- api.confirm_cod_order; "delivered" is a recorded shipment event (the posting trigger is what is under test), and shipments 3 and 4 are flagged prepaid.
-- Fixtures roll back. Ids are hex uuids prefixed 73. S1 owner o1, S2 owner o2; maker a1, checker a2, super admin a3 (both permissions); customers c1..c4.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure ----------
select has_table('ledger'::name, v.t::name, 'ledger.' || v.t || ' exists')
  from (values ('seller_receivable'), ('cod_remittance'), ('receivable_allocation'), ('settlement_request'), ('payout'), ('security_deposit'), ('deposit_request'), ('deposit_movement')) as v(t);
select is(has_table_privilege(a.r, 'ledger.' || b.t, 'SELECT'), false, a.r || ' cannot read ledger.' || b.t)
  from (values ('authenticated'), ('anon')) as a(r), (values ('seller_receivable'), ('settlement_request'), ('payout'), ('deposit_movement')) as b(t);
select is(has_function_privilege(v.r, 'api.seller_request_settlement(bigint,text,uuid)', 'EXECUTE'), v.e, v.r || ' EXECUTE request_settlement = ' || v.e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select is(has_function_privilege('authenticated', 'ledger.apply_to_receivables(uuid,bigint,text,text)', 'EXECUTE'), false, 'the allocator is not callable by clients');
select is(has_function_privilege('authenticated', 'parties.finance_on_delivered()', 'EXECUTE'), false, 'the delivery poster is not callable by clients');
select is((select count(*)::int from storage.buckets where id = 'payout-proof' and not public), 1, 'payout-proof is a private bucket');

-- ---------- fixtures ----------
create temp table res (tag text primary key, r jsonb);
create temp table sh  (tag text primary key, id uuid);
create temp table ex  (tag text primary key, v bigint);
create temp table ono (tag text primary key, no text);
grant all on res, sh, ex, ono to anon, authenticated, r_worker;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('56730000-0000-7000-8000-000000000001', '0a730000-0000-7000-8000-000000000001', 'Fin One', 'Fin One Pvt Ltd', 'fin-s1', 'A', '08AAAAA7301A1Z5', '08', 'approved', 'enabled', now(), '0a730000-0000-7000-8000-0000000000a9'),
  ('56730000-0000-7000-8000-000000000002', '0a730000-0000-7000-8000-000000000002', 'Fin Two', 'Fin Two Pvt Ltd', 'fin-s2', 'A', '08AAAAA7302A1Z5', '08', 'approved', 'enabled', now(), '0a730000-0000-7000-8000-0000000000a9');
insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, status, is_primary, verified_at) values
  ('ba730000-0000-7000-8000-000000000001', '56730000-0000-7000-8000-000000000001', 'Fin One Pvt Ltd', 'HDFC0001234', '\x00'::bytea, '4321', 'verified', true, now());
insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, status, is_primary) values
  ('ba730000-0000-7000-8000-000000000002', '56730000-0000-7000-8000-000000000002', 'Fin Two Pvt Ltd', 'HDFC0001234', '\x00'::bytea, '8765', 'pending', false);
insert into parties.seller_warehouse (id, seller_id, label, address, pincode)
select ('66730000-0000-7000-8000-00000000000' || n)::uuid, ('56730000-0000-7000-8000-00000000000' || n)::uuid, 'W' || n, '{"line1":"1 Road"}'::jsonb, '302001' from generate_series(1, 2) n;
insert into parties.seller_delivery_settings (seller_id, modes) values ('56730000-0000-7000-8000-000000000001', '{SELF}'), ('56730000-0000-7000-8000-000000000002', '{SELF}');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a730000-0000-7000-8000-000000000001', '56730000-0000-7000-8000-000000000001'), ('0a730000-0000-7000-8000-000000000002', '56730000-0000-7000-8000-000000000002')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select '0a730000-0000-7000-8000-0000000000d1'::uuid, r.id, '56730000-0000-7000-8000-000000000001'::uuid, '00000000-0000-7000-8000-000000000001'::uuid from identity.role r where r.code = 'seller_delivery_agent';
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a730000-0000-7000-8000-0000000000a1', 'finance_maker'), ('0a730000-0000-7000-8000-0000000000a2', 'finance_checker'), ('0a730000-0000-7000-8000-0000000000a3', 'super_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;
insert into catalog.category (id, slug, name, path) values ('76730000-0000-7000-8000-000000000001', 'fin-cat', 'Fin Category', 'fin-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status)
select ('d6730000-0000-7000-8000-00000000000' || n)::uuid, ('56730000-0000-7000-8000-00000000000' || n)::uuid, '76730000-0000-7000-8000-000000000001', 'Fin product ' || n, '6913', 'published' from generate_series(1, 2) n;
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise)
select ('a6730000-0000-7000-8000-00000000000' || n)::uuid, ('d6730000-0000-7000-8000-00000000000' || n)::uuid, 'F' || n, 'ready', 50000 from generate_series(1, 2) n;
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('e6730000-0000-7000-8000-00000000000' || n)::uuid, ('d6730000-0000-7000-8000-00000000000' || n)::uuid, ('56730000-0000-7000-8000-00000000000' || n)::uuid, 'fin-l' || n, 'live' from generate_series(1, 2) n;
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select ('a6730000-0000-7000-8000-00000000000' || n)::uuid, 40000, 50000, tstzrange(now() - interval '1 day', null, '[)'), '0a730000-0000-7000-8000-0000000000a9' from generate_series(1, 2) n;
select inventory.receive_stock(('a6730000-0000-7000-8000-00000000000' || n)::uuid, ('66730000-0000-7000-8000-00000000000' || n)::uuid,
       ('56730000-0000-7000-8000-00000000000' || n)::uuid, 50, '0a730000-0000-7000-8000-0000000000a9') from generate_series(1, 2) n;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select ('ad730000-0000-7000-8000-00000000000' || n)::uuid, ('c6730000-0000-7000-8000-00000000000' || n)::uuid, 'C' || n, '+91993730000' || n, n || ' Main Road', 'Jaipur', '08', '302001' from generate_series(1, 4) n;
insert into cart.cart (id, user_id, pincode)
select ('ca730000-0000-7000-8000-00000000000' || n)::uuid, ('c6730000-0000-7000-8000-00000000000' || n)::uuid, '302001' from generate_series(1, 4) n;
-- carts 1..3 buy seller 1's product, cart 4 buys seller 2's
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select ('cb730000-0000-7000-8000-00000000000' || n)::uuid, ('ca730000-0000-7000-8000-00000000000' || n)::uuid,
       ('a6730000-0000-7000-8000-00000000000' || case when n = 4 then 2 else 1 end)::uuid,
       ('56730000-0000-7000-8000-00000000000' || case when n = 4 then 2 else 1 end)::uuid, 1, '{}', 40000 from generate_series(1, 4) n;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-fin-1', 'cod', 'ad730000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-fin-2', 'cod', 'ad730000-0000-7000-8000-000000000002');
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-fin-3', 'cod', 'ad730000-0000-7000-8000-000000000003');
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-fin-4', 'cod', 'ad730000-0000-7000-8000-000000000004');
reset role;
insert into sh select 's' || right(tag, 1), s.id from res r join oms.shipment s on s.order_id = (r.r ->> 'order_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p1')) is not null as c1;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p2')) is not null as c2;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p3')) is not null as c3;
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000004","role":"authenticated"}', true);
select api.confirm_cod_order((select (r ->> 'order_id')::uuid from res where tag = 'p4')) is not null as c4;
reset role;
-- expected commission and sales per shipment, from the order snapshot
insert into ex select 'comm_' || sh.tag, (select sum((i.line_total_paise * i.commission_rate_bps::bigint) / 10000)::bigint from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id where si.shipment_id = sh.id) from sh;
insert into ex select 'sales_' || sh.tag, (select sum(i.line_total_paise)::bigint from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id where si.shipment_id = sh.id) from sh;
insert into ono select r.tag, o.order_no::text from res r join oms."order" o on o.id = (r.r ->> 'order_id')::uuid;
select ok((select v from ex where tag = 'comm_s1') >= 400, 'the commission is at least 400, so the amounts used below fit inside it');
select is((select count(*)::int from ledger.seller_receivable where shipment_id in (select id from sh)), 0, 'no receivable before delivery');
-- shipments 3 and 4 are treated as prepaid for the sale posting (the mock provider is not the subject here)
update oms.shipment set payment_method = 'prepaid', cod_amount_paise = 0 where id in (select id from sh where tag in ('s3', 's4'));

-- ---------- A. delivery posting ----------
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, source)
select id, 'out_for_delivery', 'delivered', 'c6730000-0000-7000-8000-0000000000e1', 'seller', 'rpc' from sh where tag in ('s1', 's2');
update oms.shipment set status = 'delivered', delivered_at = now() where id in (select id from sh where tag in ('s1', 's2'));
update ledger.seller_receivable set since = now() - interval '2 days' where shipment_id = (select id from sh where tag = 's1');   -- s1 is the oldest, so it is paid first
select is((select count(*)::int from ledger.seller_receivable where shipment_id in (select id from sh)), 2, 'two COD receivables after two COD deliveries');
select is((select r.outstanding_paise from ledger.seller_receivable r where r.shipment_id = (select id from sh where tag = 's1')), (select v from ex where tag = 'comm_s1'), 'receivable = the commission');
select is((select e.status from ledger.journal_key k join ledger.journal_entry e on e.id = k.entry_id and e.created_at = k.entry_created_at where k.idempotency_key = 'cod_pending:' || (select id from sh where tag = 's1')), 'posted', 'the pending COD entry was resolved to posted');
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, source) select id, 'delivered', 'delivered', null, 'system', 'worker' from sh where tag = 's1';
select is((select count(*)::int from ledger.seller_receivable where shipment_id = (select id from sh where tag = 's1')), 1, 'a second delivered event cannot create a second receivable');
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, source) select id, 'out_for_delivery', 'delivered', null, 'system', 'worker' from sh where tag in ('s3', 's4');
update oms.shipment set status = 'delivered', delivered_at = now() where id in (select id from sh where tag in ('s3', 's4'));
insert into ex values ('pay1', (select v from ex where tag = 'sales_s3') - (select v from ex where tag = 'comm_s3'));
select is(ledger.seller_balance('56730000-0000-7000-8000-000000000001', 'seller_payable'), (select v from ex where tag = 'pay1'), 'prepaid delivery: payable = sales - commission');
select is(ledger.seller_balance('56730000-0000-7000-8000-000000000002', 'seller_payable'), (select v from ex where tag = 'sales_s4') - (select v from ex where tag = 'comm_s4'), 'and for the other seller');
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, source) select id, 'delivered', 'delivered', null, 'system', 'worker' from sh where tag = 's3';
select is(ledger.seller_balance('56730000-0000-7000-8000-000000000001', 'seller_payable'), (select v from ex where tag = 'pay1'), 'a second delivered event does not post again (idempotency key)');

-- ---------- B. the seller sees only their own money ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.seller_finance_summary() ->> 'payable_paise')::bigint, (select v from ex where tag = 'pay1'), 'seller 1 sees their payable');
select is((api.seller_finance_summary() ->> 'receivable_paise')::bigint, (select v from ex where tag = 'comm_s1') + (select v from ex where tag = 'comm_s2'), 'and what they owe on COD');
select is((api.seller_finance_summary() ->> 'available_paise')::bigint, (select v from ex where tag = 'pay1') - (select v from ex where tag = 'comm_s1') - (select v from ex where tag = 'comm_s2'), 'available = payable - receivable - reserved');
select is(api.seller_finance_summary() -> 'bank' ->> 'last4', '4321', 'the verified bank account shows only its last four digits');
select ok(not (api.seller_finance_summary()::text ~ 'account_no'), 'no account number key in the summary');
select throws_ok($$select api.seller_finance_summary('56730000-0000-7000-8000-000000000002')$$, 'P0001', 'invalid_input', 'naming another seller is refused');
select ok((select count(*) from jsonb_array_elements(api.seller_statement(50) -> 'items') i where i ->> 'order_no' is not null) >= 2, 'the statement carries order numbers');
select is(jsonb_array_length(api.seller_statement(2) -> 'items'), 2, 'a statement page of 2');
select ok(api.seller_statement(2) ->> 'next' is not null, 'with a next cursor');
select is((select count(*)::int from jsonb_array_elements(api.seller_statement(50) -> 'items') i where i ->> 'order_no' = (select no from ono where tag = 'p4')), 0, 'seller 1''s statement never shows seller 2''s order');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000d1","role":"authenticated"}', true);
select throws_ok($$select api.seller_finance_summary()$$, 'P0001', 'forbidden', 'a delivery agent of the shop cannot read its money');
select throws_ok($$select api.seller_statement(5)$$, 'P0001', 'forbidden', 'nor the statement');
select throws_ok($$select api.seller_cod_account()$$, 'P0001', 'forbidden', 'nor the COD account');
select throws_ok($$select api.seller_deposit()$$, 'P0001', 'forbidden', 'nor the deposit');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is((api.seller_finance_summary() ->> 'receivable_paise')::bigint, 0::bigint, 'seller 2 owes nothing');
select is(api.seller_finance_summary() -> 'bank_pending' ->> 'status', 'pending', 'seller 2''s unverified account is shown as pending');
select throws_ok($$select api.seller_request_settlement(100, 'k-s2-req-1')$$, 'P0001', 'bank_not_verified', 'no request without a verified bank account');

-- ---------- C. settlement: request, approval, manual payout ----------
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.seller_request_settlement(%s, 'k-req-too-much')$$, (select v + 1 from ex where tag = 'pay1')), 'P0001', 'exceeds_available', 'more than available is refused');
select throws_ok($$select api.seller_request_settlement(0, 'k-req-zero-amt')$$, 'P0001', 'invalid_input', 'zero is refused');
select set_config('t.r1', api.seller_request_settlement(10000, 'k-req-first-1') ->> 'id', true);
select ok(current_setting('t.r1') ~ '^[0-9a-f-]{36}$', 'a request is created');
select is(api.seller_request_settlement(10000, 'k-req-first-1') ->> 'id', current_setting('t.r1'), 'the same key replays the same request');
select throws_ok($$select api.seller_request_settlement(5000, 'k-req-second-1')$$, 'P0001', 'request_open', 'one open request at a time');
select is((api.seller_finance_summary() ->> 'reserved_paise')::bigint, 10000::bigint, 'the open request is reserved');
select is((api.seller_finance_summary() ->> 'available_paise')::bigint, (select v from ex where tag = 'pay1') - (select v from ex where tag = 'comm_s1') - (select v from ex where tag = 'comm_s2') - 10000, 'and taken off what is available');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(format($$select api.seller_cancel_settlement(%L)$$, current_setting('t.r1')), 'P0001', 'not_found', 'another seller cannot cancel it');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.seller_cancel_settlement(current_setting('t.r1')::uuid) ->> 'status', 'cancelled', 'the owner cancels a pending request');
select is(api.seller_cancel_settlement(current_setting('t.r1')::uuid) ->> 'status', 'cancelled', 'cancelling twice is fine');
select set_config('t.r2', api.seller_request_settlement(10000, 'k-req-second-2') ->> 'id', true);

-- permissions
select set_config('request.jwt.claims', '{"sub":"c6730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.admin_settlement_queue()$$, 'P0001', 'forbidden', 'a customer cannot read the queue');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select api.admin_settlement_queue()$$, 'P0001', 'forbidden', 'nor a seller');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
select throws_ok($$select api.admin_settlement_queue()$$, 'P0001', 'forbidden', 'a checker without an AAL2 token has no platform permission');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from jsonb_array_elements(api.admin_settlement_queue('pending') -> 'items') i where i ->> 'id' = current_setting('t.r2')), 1, 'the checker sees the pending request');
select is(api.admin_settlement_queue('pending') -> 'items' -> 0 -> 'bank' ->> 'last4', '4321', 'with the bank last four only');
select throws_ok(format($$select api.admin_settlement_decide(%L, 'approve', null, 99)$$, current_setting('t.r2')), 'P0001', 'stale_version', 'a stale version is refused');
select throws_ok(format($$select api.admin_settlement_decide(%L, 'reject', null, 1)$$, current_setting('t.r2')), 'P0001', 'invalid_input', 'a rejection needs a reason');
select throws_ok(format($$select api.admin_settlement_start(%L)$$, current_setting('t.r2')), 'P0001', 'forbidden', 'a checker cannot run the maker step');
select is(api.admin_settlement_decide(current_setting('t.r2')::uuid, 'approve', null, 1) ->> 'status', 'approved', 'approved');
select is(api.admin_settlement_decide(current_setting('t.r2')::uuid, 'approve', null, 1) ->> 'status', 'approved', 'the same decision again is a no-op');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format($$select api.seller_cancel_settlement(%L)$$, current_setting('t.r2')), 'P0001', 'invalid_state', 'once approved the seller cannot cancel');

-- the manual transfer
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_settlement_decide(%L, 'approve', null, 2)$$, current_setting('t.r2')), 'P0001', 'forbidden', 'a maker cannot approve');
select is(api.admin_settlement_start(current_setting('t.r2')::uuid) ->> 'status', 'processing', 'the maker marks it processing');
select throws_ok(format($$select api.admin_record_payout(%L, 'upi', 'UTR123456789', current_date, null)$$, current_setting('t.r2')), 'P0001', 'invalid_input', 'only NEFT, IMPS or RTGS');
select throws_ok(format($$select api.admin_record_payout(%L, 'neft', 'ab', current_date, null)$$, current_setting('t.r2')), 'P0001', 'invalid_input', 'a UTR is required');
select throws_ok(format($$select api.admin_record_payout(%L, 'neft', 'UTR123456789', current_date + 1, null)$$, current_setting('t.r2')), 'P0001', 'invalid_input', 'not a future date');
select throws_ok(format($$select api.admin_record_payout(%L, 'neft', 'UTR123456789', current_date, %L)$$, current_setting('t.r2'), 'payouts/' || current_setting('t.r2') || '/b6730000-0000-7000-8000-0000000000f1.pdf'), 'P0001', 'invalid_input', 'a proof file that does not exist is refused');
select is(api.admin_record_payout(current_setting('t.r2')::uuid, 'neft', 'utr123456789', current_date, null) ->> 'status', 'completed', 'the maker records the payout (UTR is upper-cased)');
select is(api.admin_record_payout(current_setting('t.r2')::uuid, 'neft', 'UTR123456789', current_date, null) ->> 'replayed', 'true', 'the same UTR again replays');
select throws_ok(format($$select api.admin_record_payout(%L, 'neft', 'UTR999999999', current_date, null)$$, current_setting('t.r2')), 'P0001', 'invalid_state', 'a different UTR on a paid request is refused');
reset role;
select is((select count(*)::int from ledger.payout), 1, 'exactly one payout row');
select is((select utr from ledger.payout), 'UTR123456789', 'the payout row holds the reference');
select is(ledger.seller_balance('56730000-0000-7000-8000-000000000001', 'seller_payable'), (select v from ex where tag = 'pay1') - 10000, 'the payable fell by the payout');
select is((select count(*)::int from ledger.journal_key where idempotency_key = 'payout:' || current_setting('t.r2')), 1, 'one ledger entry for the payout');
select throws_ok($$update ledger.payout set utr = 'ZZZZZZZZZZ'$$, 'P0001', 'payout is insert-only', 'a payout cannot be edited');
select throws_ok($$delete from ledger.payout$$, 'P0001', 'payout is insert-only', 'nor deleted');

-- a second request, the approver recording it, a duplicate reference, a failed one
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select set_config('t.r3', api.seller_request_settlement(5000, 'k-req-third-3') ->> 'id', true);
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_settlement_decide(current_setting('t.r3')::uuid, 'approve', null, 1) ->> 'status', 'approved', 'the super admin approves');
select throws_ok(format($$select api.admin_record_payout(%L, 'imps', 'UTR555555555', current_date, null)$$, current_setting('t.r3')), 'P0001', 'maker_checker', 'the approver cannot record the transfer');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_record_payout(%L, 'imps', 'UTR123456789', current_date, null)$$, current_setting('t.r3')), 'P0001', 'duplicate_reference', 'a UTR can be used once');
select throws_ok(format($$select api.admin_settlement_fail(%L, 'x')$$, current_setting('t.r3')), 'P0001', 'invalid_input', 'a failure needs a reason');
select is(api.admin_settlement_fail(current_setting('t.r3')::uuid, 'Bank returned the transfer') ->> 'status', 'failed', 'marked failed with a reason');
select is((select count(*)::int from jsonb_array_elements(api.admin_settlement_queue('failed') -> 'items')), 1, 'the failed request is in the queue');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.seller_finance_summary() ->> 'reserved_paise')::bigint, 0::bigint, 'a failed request frees the amount');
select is(jsonb_array_length(api.seller_settlement_requests(10) -> 'items'), 3, 'the seller sees all three requests');
select is((select i -> 'payout' ->> 'utr' from jsonb_array_elements(api.seller_settlement_requests(10) -> 'items') i where i ->> 'status' = 'completed'), 'UTR123456789', 'and the payout reference on the paid one');

-- a receivable that appears after approval stops the payout (it is read again at the transfer)
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select set_config('t.r4', api.seller_request_settlement(((select v from ex where tag = 'pay1') - 10000 - (select v from ex where tag = 'comm_s1') - (select v from ex where tag = 'comm_s2'))::bigint, 'k-req-fourth-4') ->> 'id', true);
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_settlement_decide(current_setting('t.r4')::uuid, 'approve', null, 1) ->> 'status', 'approved', 'a request for everything available is approved');
reset role;
insert into ledger.seller_receivable (id, seller_id, shipment_id, commission_paise, outstanding_paise, since, journal_key)
values ('fa730000-0000-7000-8000-000000000001', '56730000-0000-7000-8000-000000000001', 'fb730000-0000-7000-8000-000000000001', 5000, 5000, now(), 'cod_pending:fake');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_record_payout(%L, 'neft', 'UTR777777777', current_date, null)$$, current_setting('t.r4')), 'P0001', 'exceeds_available', 'a new receivable after approval blocks the payout');
select is(api.admin_settlement_fail(current_setting('t.r4')::uuid, 'Seller now owes more than the payable') ->> 'status', 'failed', 'so finance closes it as failed');
reset role;
delete from ledger.seller_receivable where id = 'fa730000-0000-7000-8000-000000000001';
select throws_ok(format($$insert into ledger.payout (request_id, seller_id, amount_paise, method, utr, transfer_date, bank_account_id, recorded_by, approved_by, journal_key) values (%L, %L, 1, 'neft', 'UTR888888888', current_date, %L, %L, %L, 'x')$$, current_setting('t.r4'), '56730000-0000-7000-8000-000000000001', 'ba730000-0000-7000-8000-000000000001', '0a730000-0000-7000-8000-0000000000a1', '0a730000-0000-7000-8000-0000000000a1'), '23514', null, 'the payout row itself refuses a recorder who is also the approver');
set local role authenticated;

-- ---------- D. COD remittance, reconciliation ----------
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_record_cod_remittance('56730000-0000-7000-8000-000000000001', 100000000, 'upi', 'UPIREF0001', current_date, null, 'k-remit-too-big')$$, 'P0001', 'exceeds_outstanding', 'more than owed is refused');
select throws_ok($$select api.admin_record_cod_remittance('56730000-0000-7000-8000-000000000001', 100, 'bitcoin', 'UPIREF0001', current_date, null, 'k-remit-bad-meth')$$, 'P0001', 'invalid_input', 'unknown method');
select set_config('t.m1', api.admin_record_cod_remittance('56730000-0000-7000-8000-000000000001', 150, 'upi', 'UPIREF0001', current_date, 'first part', 'k-remit-part-1') ->> 'id', true);
select is(api.admin_record_cod_remittance('56730000-0000-7000-8000-000000000001', 150, 'upi', 'UPIREF0001', current_date, 'first part', 'k-remit-part-1') ->> 'replayed', 'true', 'the same key replays');
select throws_ok($$select api.admin_record_cod_remittance('56730000-0000-7000-8000-000000000001', 50, 'upi', 'upiref0001', current_date, null, 'k-remit-part-2')$$, 'P0001', 'duplicate_reference', 'the same reference cannot be credited twice');
select throws_ok($$select api.admin_record_cod_remittance('56730000-0000-7000-8000-000000000001', 160, 'upi', 'UPIREF0001', current_date, null, 'k-remit-part-1')$$, 'P0001', 'idempotency_conflict', 'same key, different body');
reset role;
select is((select outstanding_paise from ledger.seller_receivable where shipment_id = (select id from sh where tag = 's1')), (select v from ex where tag = 'comm_s1') - 150, 'applied to the oldest receivable first');
select is((select status from ledger.seller_receivable where shipment_id = (select id from sh where tag = 's1')), 'partially_netted', 'which is now partially paid');
select is(ledger.seller_balance('56730000-0000-7000-8000-000000000001', 'seller_receivable'), (select v from ex where tag = 'comm_s1') + (select v from ex where tag = 'comm_s2') - 150, 'and the ledger receivable account agrees');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_reconcile_cod_remittance(%L, 150, null)$$, current_setting('t.m1')), 'P0001', 'forbidden', 'a maker cannot reconcile');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select is(api.admin_reconcile_cod_remittance(current_setting('t.m1')::uuid, 150, null) ->> 'status', 'reconciled', 'a different person reconciles an equal amount');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select set_config('t.m2', api.admin_record_cod_remittance('56730000-0000-7000-8000-000000000001', 50, 'cash', 'RCPT-0002', current_date, null, 'k-remit-part-3') ->> 'id', true);
select throws_ok(format($$select api.admin_reconcile_cod_remittance(%L, 50, null)$$, current_setting('t.m2')), 'P0001', 'maker_checker', 'the recorder cannot reconcile their own');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_reconcile_cod_remittance(%L, 40, null)$$, current_setting('t.m2')), 'P0001', 'invalid_input', 'a difference needs a note');
select is(api.admin_reconcile_cod_remittance(current_setting('t.m2')::uuid, 40, 'Counted 40 in the cash box') ->> 'status', 'discrepancy', 'a different amount is a discrepancy');
select is(jsonb_array_length(api.admin_cod_accounts() -> 'unreconciled'), 1, 'and it stays on the unreconciled list');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.seller_cod_account() -> 'totals' ->> 'delivered_shipments')::int, 2, 'the seller''s COD account counts two delivered COD shipments');
select is((api.seller_cod_account() ->> 'remitted_paise')::bigint, 200::bigint, 'remitted 200');
select is((api.seller_cod_account() ->> 'reconciled_paise')::bigint, 150::bigint, 'reconciled 150');
select is((api.seller_cod_account() ->> 'discrepancy_paise')::bigint, 50::bigint, 'and 50 in discrepancy');
select is((api.seller_cod_account() -> 'totals' ->> 'collected_paise')::bigint, 80000::bigint, 'collected = the COD amounts of the two delivered shipments');

-- ---------- E. security deposit ----------
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_set_deposit_requirement('56730000-0000-7000-8000-000000000001', -1, 'because')$$, 'P0001', 'invalid_input', 'a negative requirement is refused');
select is((api.admin_set_deposit_requirement('56730000-0000-7000-8000-000000000001', 50000, 'Tier agreed with the client') ->> 'outstanding_paise')::bigint, 50000::bigint, 'a required deposit with nothing received is all outstanding');
select is((api.admin_record_deposit_received('56730000-0000-7000-8000-000000000001', 30000, 'neft', 'DEPREF0001', current_date, null, 'k-dep-recv-1') ->> 'balance_paise')::bigint, 30000::bigint, 'a received deposit is recorded');
select is((api.admin_record_deposit_received('56730000-0000-7000-8000-000000000001', 30000, 'neft', 'DEPREF0001', current_date, null, 'k-dep-recv-1') ->> 'balance_paise')::bigint, 30000::bigint, 'the same key replays and does not double the balance');
select throws_ok($$select api.admin_record_deposit_received('56730000-0000-7000-8000-000000000001', 100, 'neft', 'depref0001', current_date, null, 'k-dep-recv-2')$$, 'P0001', 'duplicate_reference', 'a reference is credited once');
select is((api.admin_seller_deposit('56730000-0000-7000-8000-000000000001') ->> 'outstanding_paise')::bigint, 20000::bigint, 'outstanding = required - balance');
select throws_ok($$select api.admin_propose_deposit_forfeit('56730000-0000-7000-8000-000000000001', 100000, 'Unpaid commission')$$, 'P0001', 'exceeds_available', 'a deduction cannot exceed what is owed');
select throws_ok($$select api.admin_propose_deposit_forfeit('56730000-0000-7000-8000-000000000001', 100, '')$$, 'P0001', 'invalid_input', 'a deduction needs a reason');
select is(jsonb_array_length(api.admin_propose_deposit_forfeit('56730000-0000-7000-8000-000000000001', 200, 'Unpaid COD commission') -> 'requests'), 1, 'a deduction is proposed');
select set_config('t.d1', (api.admin_deposit_queue() -> 'pending' -> 0 ->> 'id'), true);
select throws_ok(format($$select api.admin_decide_deposit_request(%L, 'approve', null, null, null)$$, current_setting('t.d1')), 'P0001', 'forbidden', 'a maker cannot approve it');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select set_config('t.d2', (api.admin_propose_deposit_forfeit('56730000-0000-7000-8000-000000000001', 10, 'Small deduction') -> 'requests' -> 0 ->> 'id'), true);
select throws_ok(format($$select api.admin_decide_deposit_request(%L, 'approve', null, null, null)$$, current_setting('t.d2')), 'P0001', 'maker_checker', 'nobody approves their own deduction');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select is((api.admin_decide_deposit_request(current_setting('t.d1')::uuid, 'approve', null, null, null) ->> 'balance_paise')::bigint, 29800::bigint, 'approved: the deposit is reduced');
select is((api.admin_decide_deposit_request(current_setting('t.d1')::uuid, 'approve', null, null, null) ->> 'balance_paise')::bigint, 29800::bigint, 'approving again changes nothing');
select is((select i ->> 'status' from jsonb_array_elements(api.admin_decide_deposit_request(current_setting('t.d2')::uuid, 'reject', 'Not justified', null, null) -> 'requests') i where i ->> 'id' = current_setting('t.d2')), 'rejected', 'a deduction can be rejected');
reset role;
select is((select outstanding_paise from ledger.seller_receivable where shipment_id = (select id from sh where tag = 's1')), (select v from ex where tag = 'comm_s1') - 150 - 50 - 200, 'the deduction cleared receivable (oldest first)');
select is(ledger.seller_balance('56730000-0000-7000-8000-000000000001', 'seller_deposit_liability'), 29800::bigint, 'the liability account matches the deposit balance');
select is((select reason from ledger.deposit_movement where kind = 'forfeited'), 'Unpaid COD commission', 'the deduction carries its reason');
select throws_ok($$update ledger.deposit_movement set reason = 'x'$$, 'P0001', 'deposit_movement is insert-only', 'movements are insert-only');

-- netting: what is still owed is cleared against the payable
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select is((api.admin_net_receivable('56730000-0000-7000-8000-000000000001', 'k-net-first-1') ->> 'netted_paise')::bigint, (select v from ex where tag = 'comm_s1') + (select v from ex where tag = 'comm_s2') - 150 - 50 - 200, 'netting clears the rest of what is owed');
select is(api.admin_net_receivable('56730000-0000-7000-8000-000000000001', 'k-net-first-1') ->> 'replayed', 'true', 'the same netting key replays');
select throws_ok($$select api.admin_net_receivable('56730000-0000-7000-8000-000000000001', 'k-net-second-2')$$, 'P0001', 'exceeds_available', 'nothing left to net');
reset role;
select is((select count(*)::int from ledger.seller_receivable where seller_id = '56730000-0000-7000-8000-000000000001' and status <> 'settled'), 0, 'every receivable is settled');
select is(ledger.seller_balance('56730000-0000-7000-8000-000000000001', 'seller_receivable'), 0::bigint, 'and the ledger receivable account is zero');

-- refund of the deposit
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.seller_request_deposit_refund(100, 'Closing the shop', 'k-dref-other-1')$$, 'P0001', 'exceeds_available', 'seller 2 has no deposit to ask for');
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is((api.seller_deposit() ->> 'refundable_paise')::bigint, 29800::bigint, 'seller 1 can ask for the whole balance back');
select throws_ok($$select api.seller_request_deposit_refund(29801, 'Closing the shop', 'k-dref-big-0001')$$, 'P0001', 'exceeds_available', 'but not more');
select is(jsonb_array_length(api.seller_request_deposit_refund(5000, 'Closing a branch', 'k-dref-first-1') -> 'requests'), 3, 'a refund request is added to the history');
select is(jsonb_array_length(api.seller_request_deposit_refund(5000, 'Closing a branch', 'k-dref-first-1') -> 'requests'), 3, 'the same key does not add another');
select is((api.seller_deposit() ->> 'refundable_paise')::bigint, 24800::bigint, 'a pending request is held back from what is refundable');
select set_config('t.d3', (select i ->> 'id' from jsonb_array_elements(api.seller_deposit() -> 'requests') i where i ->> 'kind' = 'refund' and i ->> 'status' = 'pending'), true);
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok(format($$select api.admin_decide_deposit_request(%L, 'approve', null, null, null)$$, current_setting('t.d3')), 'P0001', 'invalid_input', 'a refund needs the UTR and date of the transfer');
select is((api.admin_decide_deposit_request(current_setting('t.d3')::uuid, 'approve', null, 'DEPREFUTR77', current_date) ->> 'balance_paise')::bigint, 24800::bigint, 'the refund is recorded with its UTR and the balance falls');
reset role;
select is(ledger.seller_balance('56730000-0000-7000-8000-000000000001', 'seller_deposit_liability'), 24800::bigint, 'the liability follows');
select is((select reference from ledger.deposit_movement where kind = 'refunded'), 'DEPREFUTR77', 'the movement holds the reference');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a730000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select is((api.seller_deposit() ->> 'balance_paise')::bigint, 0::bigint, 'seller 2 sees only their own (empty) deposit');
reset role;

select * from finish();
rollback;
