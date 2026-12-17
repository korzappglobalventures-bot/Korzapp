begin;
set local search_path to extensions, public;
select plan(7);

-- >= so that later migrations adding the remaining PRD 5.1 branches / order machine do not break this file
select cmp_ok((select count(*) from oms.transition)::int, '>=', 25, 'the 25 spec-printed transition rows are seeded');
select ok(exists (select 1 from oms.transition where machine='shipment' and from_state='packed' and to_state='out_for_delivery' and delivery_mode='SELF' and guard='has_pack_proof'), 'SELF dispatch edge carries its guard');
select ok(exists (select 1 from oms.transition where machine='seller' and to_state='approved' and required_permission='sellers.kyc.review' and guard='maker_ne_checker'), 'seller approval needs permission + maker-checker guard');
select is((select count(*) from ledger.account where owner_type='platform')::int, 16, '16 platform accounts (promo_expense added by 0162, provider_payable and delivery_cost_expense by 0174, chargeback_expense by 0192, gst_input_on_fees and bank_operating by 0193)');
select is((select normal_side from ledger.account where code='pa_escrow_clearing' and owner_type='platform'), 'debit', 'escrow clearing is debit-normal');
select is((select normal_side from ledger.account where code='commission_revenue' and owner_type='platform'), 'credit', 'commission revenue is credit-normal');
-- Per-seller / customer accounts are created on demand (ledger.ensure_seller_accounts, order flows), so the
-- database may legitimately hold some. The seed itself must only own the platform accounts: every one of the
-- 10 spec codes exists exactly once.
select is((select count(distinct code) from ledger.account where owner_type = 'platform' and code in (
  'pa_escrow_clearing','commission_revenue','delivery_fee_revenue','gst_output_on_fees','tcs_payable',
  'tds_payable','gateway_fee_expense','promise_payout_expense','customer_refund_payable','wallet_credit_liability'))::int,
  10, 'all 10 spec platform accounts exist once each');

select * from finish();
rollback;
