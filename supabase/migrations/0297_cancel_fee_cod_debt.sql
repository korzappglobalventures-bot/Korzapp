-- 0297_cancel_fee_cod_debt (DBSCHEMA C-297; client decision 2026-12-31; plan docs/CANCELLATION-FEE-PLAN.md, slice 3)
-- A repeat-cancellation fee owed on a cancelled COD order (oms.cancellation_fee status 'owed', 0294) is added to the customer's NEXT cash-on-delivery order.
--   * Trigger oms.tg_cancel_fee_apply (AFTER INSERT on oms.shipment, COD only): every 'owed' fee row of the shipment's customer becomes 'applied' (applied_shipment_id)
--     and the SUM is added to that shipment's cod_amount_paise, i.e. the cash the customer pays at the door. Only the FIRST COD shipment inserted gets it
--     (the rows are no longer 'owed' afterwards). The order total, the invoice, the ledger entry of the order and the payment-intent amount are NOT changed
--     (same choice as the address-change extra, 0293), so api.place_order and api.checkout_preview stay as they are and p_expected_total_paise is unaffected.
--   * Trigger oms.tg_cancel_fee_settle (AFTER UPDATE OF status on oms.shipment): delivered -> the applied rows become 'collected'; cancelled, payment_failed,
--     returned_to_seller, rto_received, rto_delivered, lost_in_transit, damaged_in_transit -> they go back to 'owed' for the next order. delivery_failed keeps them
--     applied (a retry may still deliver).
--   * api.my_cancel_fee_debt(): what the signed-in customer owes now (owed rows), so checkout can say it before the order is placed. A prepaid order never takes it.
-- NOT BUILT: a forgive or write-off path (open question in the plan), a ledger posting or seller-to-platform remittance of the collected fee (the shop's COD
-- remittance is computed from cod_amount_paise, so a shop that collects the fee holds money that belongs to the platform until finance handles it), GST on the
-- fee [VERIFY - CA], seller and admin views, privacy export and erasure hooks. Error codes: none new.
set lock_timeout = '5s';

alter table oms.cancellation_fee drop constraint cancellation_fee_status_check;
alter table oms.cancellation_fee add constraint cancellation_fee_status_check check (status in ('owed', 'applied', 'collected', 'waived'));
alter table oms.cancellation_fee add column applied_shipment_id uuid references oms.shipment(id) on delete restrict;
alter table oms.cancellation_fee add column applied_at timestamptz;
alter table oms.cancellation_fee add constraint cancellation_fee_applied_check check ((status = 'applied') = (applied_shipment_id is not null) or status = 'collected');
create index cancellation_fee_applied_idx on oms.cancellation_fee (applied_shipment_id) where applied_shipment_id is not null;

create function oms.tg_cancel_fee_apply() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_cust uuid;
  v_sum  bigint;
begin
  if new.payment_method <> 'cod' then return null; end if;
  select o.customer_id into v_cust from oms."order" o where o.id = new.order_id;
  if v_cust is null then return null; end if;
  with u as (
    update oms.cancellation_fee f
       set status = 'applied', applied_shipment_id = new.id, applied_at = now()
     where f.customer_id = v_cust and f.status = 'owed'
    returning f.amount_paise)
  select coalesce(sum(amount_paise), 0) into v_sum from u;
  if v_sum > 0 then
    update oms.shipment set cod_amount_paise = cod_amount_paise + v_sum where id = new.id;
  end if;
  return null;
end $$;
create trigger shipment_cancel_fee_apply after insert on oms.shipment
  for each row execute function oms.tg_cancel_fee_apply();

create function oms.tg_cancel_fee_settle() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'delivered' then
    update oms.cancellation_fee set status = 'collected' where applied_shipment_id = new.id and status = 'applied';
  elsif new.status in ('cancelled', 'payment_failed', 'returned_to_seller', 'rto_received', 'rto_delivered', 'lost_in_transit', 'damaged_in_transit') then
    update oms.cancellation_fee set status = 'owed', applied_shipment_id = null, applied_at = null where applied_shipment_id = new.id and status = 'applied';
  end if;
  return null;
end $$;
create trigger shipment_cancel_fee_settle after update of status on oms.shipment
  for each row when (old.status is distinct from new.status) execute function oms.tg_cancel_fee_settle();

create function api.my_cancel_fee_debt() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  return jsonb_build_object('owed_paise', coalesce((select sum(f.amount_paise) from oms.cancellation_fee f where f.customer_id = v_uid and f.status = 'owed'), 0)::bigint);
end $$;
revoke all on function api.my_cancel_fee_debt() from public, anon, service_role;
grant execute on function api.my_cancel_fee_debt() to authenticated;
