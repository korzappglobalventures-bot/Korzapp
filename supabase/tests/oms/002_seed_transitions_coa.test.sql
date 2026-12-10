begin;
set local search_path to extensions, public;
select plan(7);

-- >= so that later migrations adding the remaining PRD 5.1 branches / order machine do not break this file
select cmp_ok((select count(*) from oms.transition)::int, '>=', 25, 'the 25 spec-printed transition rows are seeded');
select ok(exists (select 1 from oms.transition where machine='shipment' and from_state='packed' and to_state='out_for_delivery' and delivery_mode='SELF' and guard='has_pack_proof'), 'SELF dispatch edge carries its guard');
select ok(exists (select 1 from oms.transition where machine='seller' and to_state='approved' and required_permission='sellers.kyc.review' and guard='maker_ne_checker'), 'seller approval needs permission + maker-checker guard');
select is((select count(*) from ledger.account where owner_type='platform')::int, 10, '10 platform accounts');
select is((select normal_side from ledger.account where code='pa_escrow_clearing' and owner_type='platform'), 'debit', 'escrow clearing is debit-normal');
select is((select normal_side from ledger.account where code='commission_revenue' and owner_type='platform'), 'credit', 'commission revenue is credit-normal');
select is((select count(*) from ledger.account where owner_type <> 'platform')::int, 0, 'no per-seller/provider accounts seeded');

select * from finish();
rollback;
