-- 0014_seed_transitions_coa.sql
-- Seeds: oms.transition rows (DBSCHEMA 25.4) and the platform chart of accounts (25.5).
-- Scope notes (docs/DBSCHEMA.md conflict C-23):
--  * Only the rows 25.4 prints explicitly are seeded. The 'order' machine and the remaining branches of the other
--    machines are [TBD - client] / "generated from PRD 5.1": not invented here; a later migration adds them.
--  * Guard names are the placeholders the spec prints; the guard functions arrive with the logistics migration.
--  * Per-seller accounts are created by api.approve_seller; courier_cod_receivable per provider. Not seeded here.
--  * Hot accounts (pa_escrow_clearing, commission_revenue) are one account row; sharding lives in
--    ledger.account_balance.shard (account_balance rows are created on demand by ledger.post_entry).
set lock_timeout = '5s';

insert into oms.transition (machine, from_state, to_state, delivery_mode, required_permission, requires_reason, guard) values
 ('shipment','pending_payment','confirmed','*',null,false,null),
 ('shipment','confirmed','seller_accepted','*',null,false,null),
 ('shipment','seller_accepted','in_production','*',null,false,'is_made_to_order'),
 ('shipment','in_production','ready','*',null,false,null),
 ('shipment','packed','out_for_delivery','SELF',null,false,'has_pack_proof'),
 ('shipment','out_for_delivery','delivered','SELF',null,false,'has_otp_verified_proof_within_200m'),
 ('shipment','packed','partner_booked','HYPERLOCAL',null,false,null),
 ('shipment','packed','ready_for_pickup','PICKUP',null,false,null),
 ('shipment','ready_for_pickup','picked_up_by_customer','PICKUP',null,false,'pickup_code_valid'),
 ('shipment','packed','ready_to_ship','COURIER',null,false,null),
 ('shipment','delivery_failed','returned_to_seller','*',null,true,null),
 ('shipment','delivered','delivered_disputed','*','orders.override_status',true,null),
 ('return','return_requested','pickup_scheduled','*',null,false,null),
 ('return','return_picked_up','qc_passed','*',null,false,null),
 ('return','qc_passed','refunded','*',null,false,'has_return_picked_up'),
 ('seller','kyc_pending','approved','*','sellers.kyc.review',false,'maker_ne_checker'),
 ('seller','live','on_hold','*','sellers.suspend',true,null),
 ('seller_cod','cod_off','cod_on','*','deposits.manage',false,'deposit_received'),
 ('seller_cod','cod_on','cod_paused','*',null,true,null),
 ('seller_cod','cod_paused','cod_on','*','cod.limit.edit',false,'receivable_cleared'),
 ('grievance','received','acknowledged','*','grievance.manage',false,null),
 ('grievance','acknowledged','investigating','*','grievance.manage',false,null),
 ('grievance','investigating','resolved','*','grievance.manage',true,null),
 ('ticket','open','pending_customer','*',null,false,null),
 ('ticket','resolved','closed','*',null,false,null)
on conflict do nothing;

insert into ledger.account (code, owner_type, owner_id, normal_side) values
 ('pa_escrow_clearing',     'platform', null, 'debit'),
 ('commission_revenue',     'platform', null, 'credit'),
 ('delivery_fee_revenue',   'platform', null, 'credit'),
 ('gst_output_on_fees',     'platform', null, 'credit'),
 ('tcs_payable',            'platform', null, 'credit'),
 ('tds_payable',            'platform', null, 'credit'),
 ('gateway_fee_expense',    'platform', null, 'debit'),
 ('promise_payout_expense', 'platform', null, 'debit'),
 ('customer_refund_payable','platform', null, 'credit'),
 ('wallet_credit_liability','platform', null, 'credit')
on conflict do nothing;
