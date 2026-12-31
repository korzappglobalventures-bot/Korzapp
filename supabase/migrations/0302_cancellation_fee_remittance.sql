-- 0302_cancellation_fee_remittance (DBSCHEMA C-302; repeat-cancellation fee, getting the collected COD fee from the shop back to the platform)
-- Problem (C-297): the shop collects the fee in cash at the door with the order's cash and nothing made the shop pay it on. Fix, inside the existing COD books:
--   * ledger.seller_receivable gets cancel_fee_paise. amount_paise (generated) now also counts it, so the normal COD remittance, netting, finance_json (receivable)
--     and the seller's COD account all collect the fee with the commission, with no new screen. commission_paise may now be 0 when the row is fee only.
--   * parties.finance_on_delivered (0213 text, checked equal to the live text on hosted dev before writing) books, for a COD shipment that carries an applied or
--     collected fee: D seller_receivable (the shop) / C cancellation_fee_revenue (platform), key cancelfee_cod:{shipment}, and adds the amount to the shipment's receivable.
--   * oms.tg_cancel_fee_settle (0297 text) also marks the fee collected when a PICKUP order is handed over (picked_up_by_customer), as delivered already did.
-- A failure here rolls back the delivery, the same rule as the commission posting (0073): a delivered shipment without its books is worse than a delivery retried.
-- NOT BUILT: a separate line for the fee on the shop's COD account (it shows inside owed), a reminder, tax on the fee [VERIFY - CA], a refund path when the carrying
-- order is returned after delivery (the fee stays collected). Needs 0295, 0297 and 0073. Error codes: none.
set lock_timeout = '5s';

alter table ledger.seller_receivable add column cancel_fee_paise bigint not null default 0 check (cancel_fee_paise >= 0);
alter table ledger.seller_receivable alter column amount_paise set expression as (commission_paise + cancel_fee_paise + gst_on_fees_paise + tcs_paise + tds_paise);
alter table ledger.seller_receivable drop constraint seller_receivable_check;
alter table ledger.seller_receivable add constraint seller_receivable_check check (outstanding_paise <= commission_paise + cancel_fee_paise + gst_on_fees_paise + tcs_paise + tds_paise);
alter table ledger.seller_receivable drop constraint seller_receivable_commission_paise_check;
alter table ledger.seller_receivable add constraint seller_receivable_commission_paise_check check (commission_paise >= 0 and commission_paise + cancel_fee_paise > 0);

create or replace function oms.tg_cancel_fee_settle() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('delivered', 'picked_up_by_customer') then
    update oms.cancellation_fee set status = 'collected' where applied_shipment_id = new.id and status = 'applied';
  elsif new.status in ('cancelled', 'payment_failed', 'returned_to_seller', 'rto_received', 'rto_delivered', 'lost_in_transit', 'damaged_in_transit') then
    update oms.cancellation_fee set status = 'owed', applied_shipment_id = null, applied_at = null where applied_shipment_id = new.id and status = 'applied';
  end if;
  return null;
end $$;

CREATE OR REPLACE FUNCTION parties.finance_on_delivered()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s oms.shipment%rowtype; o oms."order"%rowtype; v_sales bigint; v_plat bigint; v_comm bigint; v_actor uuid; v_fee bigint; v_fee_seller bigint;
  v_key text; v_status text; v_cfee bigint;
begin
  if new.to_status not in ('delivered', 'picked_up_by_customer') then return null; end if;
  select * into s from oms.shipment where id = new.shipment_id;
  if not found then return null; end if;
  select * into o from oms."order" where id = s.order_id;
  v_actor := coalesce(new.actor_id, '00000000-0000-7000-8000-000000000001'::uuid);
  -- 0201: ONE net function (the transfer plan reads the same one). v_sales is the commission BASE (net paid + the platform-funded part of a coupon),
  -- v_plat that platform-funded part, v_comm the commission, v_fee the delivery fee, v_fee_seller the part of the fee that is the seller's.
  select p.sales_paise, p.platform_paise, p.commission_paise, p.fee_seller_paise
    into v_sales, v_plat, v_comm, v_fee_seller
    from parties.shipment_net_parts(s.id) p;
  v_sales := coalesce(v_sales, 0); v_plat := coalesce(v_plat, 0); v_comm := coalesce(v_comm, 0);
  v_fee := s.delivery_fee_paise;   -- 0118: a prepaid fee was captured with the order, so it leaves the customer liability and reaches the seller (no commission on it)
  -- 0174: the delivery fee of a HYPERLOCAL shipment is the PLATFORM's (the seller does not deliver; Korza pays the rider partner). It is credited to
  -- delivery_fee_revenue instead of seller_payable. SELF keeps the 0118 rule: the fee reaches the seller.
  v_fee_seller := coalesce(v_fee_seller, case when s.delivery_mode in ('HYPERLOCAL', 'COURIER') then 0 else v_fee end);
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
    -- 0302: a repeat-cancellation fee of an EARLIER cancelled order that this shipment's cash carries (0297). The customer paid it at the door, so the seller
    -- now owes Korza that money: D seller_receivable (seller) / C cancellation_fee_revenue (platform), and the same amount is added to this shipment's receivable
    -- (cancel_fee_paise), so the normal COD remittance and netting collect it. Tax on the fee is [VERIFY - CA].
    select coalesce(sum(cf.amount_paise), 0)::bigint into v_cfee from oms.cancellation_fee cf
     where cf.applied_shipment_id = s.id and cf.status in ('applied', 'collected');
    if v_cfee > 0 then
      perform ledger.post_entry('cancelfee_cod:' || s.id::text, 'fee', 'posted', now(), 'shipment', s.id::text,
        jsonb_build_array(jsonb_build_object('account', 'seller_receivable', 'owner_id', s.seller_id, 'd', v_cfee),
                          jsonb_build_object('account', 'cancellation_fee_revenue', 'c', v_cfee)), v_actor);
      update ledger.seller_receivable
         set cancel_fee_paise = v_cfee, outstanding_paise = outstanding_paise + v_cfee, version = version + 1
       where shipment_id = s.id and cancel_fee_paise = 0;
      if not found then
        insert into ledger.seller_receivable (seller_id, shipment_id, commission_paise, cancel_fee_paise, outstanding_paise, since, journal_key)
        values (s.seller_id, s.id, 0, v_cfee, v_cfee, now(), 'cancelfee_cod:' || s.id::text) on conflict (shipment_id) do nothing;
      end if;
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
    -- 0201: the hold marker follows the delivery (best effort: payout_held_paise also counts a transfer that has no marker)
    begin
      perform parties.transfer_sync_hold(s.id);
    exception when others then
      null;
    end;
  end if;
  return null;
end $function$;

alter function parties.finance_on_delivered() owner to postgres;
