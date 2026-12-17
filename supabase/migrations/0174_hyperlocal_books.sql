-- 0174_hyperlocal_books (DBSCHEMA C-176). Slice H4 of docs/HYPERLOCAL-PLAN.md: the books for a rider (HYPERLOCAL) delivery.
-- Depends on 0173, 0162 (parties.finance_on_delivered, LATEST text, replaced here with ONE change), 0010 / 0014 (ledger accounts), 0172 (provider_booking.final_fare_paise).
-- What the customer pays: items + the HYPERLOCAL fee F (frozen on the shipment, 0173), prepaid only. At delivery (prepaid branch of finance_on_delivered):
--   customer_order_liability D (items + F - platform coupon part), promo_expense D, seller_payable C (items - commission; NOT the fee), commission_revenue C,
--   delivery_fee_revenue C F. So the fee is the platform's revenue, not the seller's. SELF is unchanged (0118).
-- What the rider partner charges A (provider_booking.final_fare_paise, else the booked fare): when the booking turns 'delivered' one entry hl_cost:{booking}
--   delivery_cost_expense D A, provider_payable C A (new platform accounts; idempotent by key). The buffer F - A is the difference between the two accounts.
--   Nothing pays the partner: no payout engine (the owner settles the partner by hand, like the other transfers); provider_payable is the amount owed.
-- Cancel before delivery: nothing was posted for the sale, and the prepaid refund returns the whole amount including the fee (0118), so the fee comes back
--   with no ledger work. A partner cancellation fee is not posted: it is [U] (HYPERLOCAL-PLAN section 5, PHASES §15 #109).
-- Every tax point is [VERIFY - CA]: GST on the fee and on the buffer, TCS and TDS on the partner payment; the invoice line is still 'Delivery charge' with 0 tax (0118).
-- Not changed (known, listed in C-176): seller earnings and finance reads show the shipment's delivery_fee_paise as a line for a HYPERLOCAL shipment too.
set lock_timeout = '5s';

alter table ledger.account drop constraint if exists account_code_check;
alter table ledger.account add constraint account_code_check check (code in (
    'seller_payable','seller_receivable','seller_reserve','seller_deposit_liability',
    'commission_revenue','delivery_fee_revenue','gst_output_on_fees','tcs_payable','tds_payable',
    'pa_escrow_clearing','courier_cod_receivable','gateway_fee_expense','promise_payout_expense',
    'customer_refund_payable','wallet_credit_liability','customer_order_liability','promo_expense',
    'provider_payable','delivery_cost_expense'));
insert into ledger.account (code, owner_type, owner_id, normal_side) values
  ('provider_payable', 'platform', null, 'credit'),
  ('delivery_cost_expense', 'platform', null, 'debit') on conflict do nothing;

CREATE OR REPLACE FUNCTION parties.finance_on_delivered()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s oms.shipment%rowtype; o oms."order"%rowtype; v_sales bigint; v_plat bigint; v_comm bigint; v_actor uuid; v_fee bigint; v_fee_seller bigint;
  v_key text; v_status text;
begin
  if new.to_status not in ('delivered', 'picked_up_by_customer') then return null; end if;
  select * into s from oms.shipment where id = new.shipment_id;
  if not found then return null; end if;
  select * into o from oms."order" where id = s.order_id;
  v_actor := coalesce(new.actor_id, '00000000-0000-7000-8000-000000000001'::uuid);
  -- 0162: v_sales is the commission BASE (net paid + the platform-funded part of a coupon); v_plat is that platform-funded part
  select coalesce(sum(i.commission_base_paise), 0)::bigint, coalesce(sum(i.discount_platform_paise), 0)::bigint,
         coalesce(sum(pricing.commission_paise(i.commission_base_paise, i.commission_rate_bps, i.commission_rounding)), 0)::bigint
    into v_sales, v_plat, v_comm
    from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id where si.shipment_id = s.id;
  v_fee := s.delivery_fee_paise;   -- 0118: a prepaid fee was captured with the order, so it leaves the customer liability and reaches the seller (no commission on it)
  -- 0174: the delivery fee of a HYPERLOCAL shipment is the PLATFORM's (the seller does not deliver; Korza pays the rider partner). It is credited to
  -- delivery_fee_revenue instead of seller_payable. SELF keeps the 0118 rule: the fee reaches the seller.
  v_fee_seller := case when s.delivery_mode = 'HYPERLOCAL' then 0 else v_fee end;
  perform ledger.ensure_seller_accounts(s.seller_id);

  if s.payment_method = 'cod' then
    if v_comm > 0 then
      v_key := 'cod_pending:' || s.id::text;
      select e.status into v_status from ledger.journal_key k
        join ledger.journal_entry e on e.id = k.entry_id and e.created_at = k.entry_created_at where k.idempotency_key = v_key;
      if v_status = 'pending' then
        perform ledger.resolve_entry_by_key(v_key, 'posted', v_actor);
      elsif v_status is null then
        v_key := 'cod_delivered:' || s.id::text;
        perform ledger.post_entry(v_key, 'fee', 'posted', now(), 'shipment', s.id::text,
          jsonb_build_array(jsonb_build_object('account', 'seller_receivable', 'owner_id', s.seller_id, 'd', v_comm),
                            jsonb_build_object('account', 'commission_revenue', 'c', v_comm)), v_actor);
      end if;
      insert into ledger.seller_receivable (seller_id, shipment_id, commission_paise, outstanding_paise, since, journal_key)
      values (s.seller_id, s.id, v_comm, v_comm, now(), v_key) on conflict (shipment_id) do nothing;
    end if;
    -- 0162: the seller took the customer's cash for the NET price; the platform owes the seller the part of the discount it funded
    if v_plat > 0 then
      perform ledger.post_entry('cod_promo:' || s.id::text, 'adjustment', 'posted', now(), 'shipment', s.id::text,
        jsonb_build_array(jsonb_build_object('account', 'promo_expense', 'd', v_plat),
                          jsonb_build_object('account', 'seller_payable', 'owner_id', s.seller_id, 'c', v_plat)), v_actor);
    end if;
  else
    if v_sales + v_fee > 0 then
      perform ledger.ensure_customer_account(o.customer_id);
      perform ledger.post_entry('delivered:' || s.id::text, 'sale', 'posted', now(), 'shipment', s.id::text,
        (select jsonb_agg(l) from (
           select jsonb_build_object('account', 'customer_order_liability', 'owner_id', o.customer_id, 'd', v_sales + v_fee - v_plat) as l where v_sales + v_fee - v_plat > 0
           union all select jsonb_build_object('account', 'promo_expense', 'd', v_plat) where v_plat > 0
           union all select jsonb_build_object('account', 'seller_payable', 'owner_id', s.seller_id, 'c', v_sales + v_fee_seller - v_comm) where v_sales + v_fee_seller - v_comm > 0
           union all select jsonb_build_object('account', 'commission_revenue', 'c', v_comm) where v_comm > 0
           union all select jsonb_build_object('account', 'delivery_fee_revenue', 'c', v_fee - v_fee_seller) where v_fee - v_fee_seller > 0) q), v_actor);
    end if;
  end if;
  return null;
end $function$;

-- The partner's charge, posted once when the booking is delivered.
create function logistics.tg_booking_cost() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_amt bigint;
begin
  if new.status <> 'delivered' or old.status = 'delivered' then return null; end if;
  v_amt := coalesce(new.final_fare_paise, new.fare_paise, 0);
  if v_amt <= 0 then return null; end if;
  perform ledger.post_entry('hl_cost:' || new.id::text, 'adjustment', 'posted', now(), 'shipment', new.shipment_id::text,
    jsonb_build_array(jsonb_build_object('account', 'delivery_cost_expense', 'd', v_amt),
                      jsonb_build_object('account', 'provider_payable', 'c', v_amt)), '00000000-0000-7000-8000-000000000001'::uuid);
  return null;
end $$;
alter function logistics.tg_booking_cost() owner to postgres;
revoke all on function logistics.tg_booking_cost() from public, anon, authenticated, service_role;
create trigger booking_cost after update of status on logistics.provider_booking for each row execute function logistics.tg_booking_cost();
