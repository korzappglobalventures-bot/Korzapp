-- 0213_courier_books_privacy (DBSCHEMA C-213). COURIER slice C5 (docs/COURIER-PLAN.md).
-- The delivery fee of a COURIER shipment belongs to the PLATFORM, like a rider fee (0174): the seller does not deliver, Korza pays the courier.
--  1. parties.shipment_net_parts and parties.finance_on_delivered (the one net function and the delivery posting) treat COURIER like HYPERLOCAL: the fee is credited to
--     delivery_fee_revenue, not to seller_payable. Both are replaced from their LATEST text (0201) with only that condition changed.
--  2. api.seller_earnings and api.get_seller_order (latest text: 0187) show 0 for a COURIER shipment's fee, as for a rider.
--  3. logistics.tg_awb_cost: the courier's charge is booked ONCE when the waybill turns delivered (delivery_cost_expense debit / provider_payable credit,
--     key courier_cost:{awb}). Nothing pays the courier. Tax points [VERIFY - CA]. A returned or lost parcel books no cost here (what the real courier bills is [TBD]).
--  4. NOT done here (open): the customer's optional note on a failed-delivery question (logistics.ndr_case.reply_note, 200 characters) is not yet in the privacy export or
--     the erasure strip (that needs erase_user and build_export, which are replaced from their latest text in a separate step). The storefront must not collect it until then.
-- Nothing is seeded; no COURIER shipment exists until the dev seed runs.
set lock_timeout = '5s';

create or replace function parties.shipment_net_parts(p_shipment_id uuid)
returns table (sales_paise bigint, platform_paise bigint, commission_paise bigint, fee_paise bigint, fee_seller_paise bigint, seller_net_paise bigint)
language sql stable security definer set search_path = '' as $$
  select m.sales, m.plat, m.comm, s.delivery_fee_paise::bigint,
         (case when s.delivery_mode in ('HYPERLOCAL', 'COURIER') then 0 else s.delivery_fee_paise end)::bigint,
         (m.sales + (case when s.delivery_mode in ('HYPERLOCAL', 'COURIER') then 0 else s.delivery_fee_paise end) - m.comm)::bigint
    from oms.shipment s
   cross join lateral (
     select coalesce(sum(i.commission_base_paise), 0)::bigint as sales,
            coalesce(sum(i.discount_platform_paise), 0)::bigint as plat,
            coalesce(sum(pricing.commission_paise(i.commission_base_paise, i.commission_rate_bps, i.commission_rounding)), 0)::bigint as comm
       from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id where si.shipment_id = s.id) m
   where s.id = p_shipment_id
$$;;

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

CREATE OR REPLACE FUNCTION api.seller_earnings(p_limit integer DEFAULT 25, p_after jsonb DEFAULT NULL::jsonb, p_seller_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := (select auth.uid()); v_ids uuid[]; v_id uuid; v_limit int; v_ts timestamptz; v_sid uuid;
  v_bal jsonb; v_tot jsonb; v_items jsonb; v_next jsonb; v_n int;
  c_progress constant text[] := array['confirmed','seller_accepted','in_production','ready','packed','out_for_delivery','partner_booked',
                                      'partner_assigned','mode_changed','ready_for_pickup','ready_to_ship','picked_up','in_transit'];
  c_delivered constant text[] := array['delivered','picked_up_by_customer','settlement_eligible'];
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin
      v_ts := (p_after ->> 'created_at')::timestamptz; v_sid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001';
    end;
    if v_ts is null or v_sid is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  if cardinality(v_ids) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_seller_id is null then
    if cardinality(v_ids) > 1 then
      raise exception 'seller_selection_required' using errcode = 'P0001', detail = array_to_string(v_ids, ',');
    end if;
    v_id := v_ids[1];
  elsif not (p_seller_id = any (v_ids)) then
    raise exception 'invalid_input' using errcode = 'P0001';
  else
    v_id := p_seller_id;
  end if;

  select coalesce(jsonb_object_agg(x.code, jsonb_build_object('posted_paise', x.posted, 'pending_paise', x.pending)), '{}'::jsonb) into v_bal
    from (select a.code, coalesce(sum(b.posted_paise), 0)::bigint as posted, coalesce(sum(b.pending_paise), 0)::bigint as pending
            from ledger.account a left join ledger.account_balance b on b.account_id = a.id
           where a.owner_type = 'seller' and a.owner_id = v_id group by a.code) x;

  with sh as (
    select s.id, s.status, case when s.delivery_mode in ('HYPERLOCAL', 'COURIER') then 0 else s.delivery_fee_paise end as fee,
           coalesce(sum(i.commission_base_paise), 0)::bigint as sales,
           coalesce(sum(pricing.commission_paise(i.commission_base_paise, i.commission_rate_bps, i.commission_rounding)), 0)::bigint as commission
      from oms.shipment s
      left join oms.shipment_item si on si.shipment_id = s.id
      left join oms.order_item i on i.id = si.order_item_id and i.seller_id = s.seller_id
     where s.seller_id = v_id group by s.id, s.status, s.delivery_mode, s.delivery_fee_paise
  )
  select jsonb_build_object(
           'in_progress', jsonb_build_object('shipments', count(*) filter (where status = any (c_progress)),
              'sales_paise', coalesce(sum(sales) filter (where status = any (c_progress)), 0),
              'commission_paise', coalesce(sum(commission) filter (where status = any (c_progress)), 0),
              'net_paise', coalesce(sum(sales - commission) filter (where status = any (c_progress)), 0),
               'delivery_fee_paise', coalesce(sum(fee) filter (where status = any (c_progress)), 0)),
           'delivered', jsonb_build_object('shipments', count(*) filter (where status = any (c_delivered)),
              'sales_paise', coalesce(sum(sales) filter (where status = any (c_delivered)), 0),
              'commission_paise', coalesce(sum(commission) filter (where status = any (c_delivered)), 0),
              'net_paise', coalesce(sum(sales - commission) filter (where status = any (c_delivered)), 0),
               'delivery_fee_paise', coalesce(sum(fee) filter (where status = any (c_delivered)), 0)),
           'not_counted', count(*) filter (where not (status = any (c_progress) or status = any (c_delivered)))) into v_tot
    from sh;

  with page as (
    select s.id, s.created_at, s.status, s.payment_method, s.delivery_mode, s.order_id, s.delivery_fee_paise
      from oms.shipment s
     where s.seller_id = v_id and (p_after is null or (s.created_at, s.id) < (v_ts, v_sid))
     order by s.created_at desc, s.id desc limit v_limit + 1
  ), shown as (select * from page order by created_at desc, id desc limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', p.id, 'order_no', o.order_no, 'status', p.status, 'payment_method', p.payment_method,
           'delivery_mode', p.delivery_mode, 'counted', p.status = any (c_progress) or p.status = any (c_delivered),
           'sales_paise', m.sales, 'commission_paise', m.commission, 'net_paise', m.sales - m.commission,
           'delivery_fee_paise', case when p.delivery_mode in ('HYPERLOCAL', 'COURIER') then 0 else p.delivery_fee_paise end,
           'created_at', p.created_at) order by p.created_at desc, p.id desc), '[]'::jsonb),
         (select count(*) from page)
    into v_items, v_n
    from shown p
    join oms."order" o on o.id = p.order_id
    cross join lateral (
      select coalesce(sum(i.commission_base_paise), 0)::bigint as sales,
             coalesce(sum(pricing.commission_paise(i.commission_base_paise, i.commission_rate_bps, i.commission_rounding)), 0)::bigint as commission
        from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id and i.seller_id = v_id
       where si.shipment_id = p.id) m;

  if v_n > v_limit then
    v_next := jsonb_build_object('created_at', v_items -> (v_limit - 1) ->> 'created_at', 'id', v_items -> (v_limit - 1) ->> 'shipment_id');
  end if;
  return jsonb_build_object('seller_id', v_id, 'balances', v_bal, 'totals', v_tot, 'items', v_items, 'next', v_next);
end $function$;

create or replace function api.get_seller_order(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_ids   uuid[];
  v_s     oms.shipment%rowtype;
  v_o     record;
  v_items jsonb;
  v_total bigint;
  v_n     int;
  v_full  uuid[];
  v_money boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_shipment_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
  v_full := parties.seller_ids_full();

  select * into v_s from oms.shipment s where s.id = p_shipment_id and s.seller_id = any (v_ids);
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  -- a delivery agent sees the delivery stages only, and no prices (0005: no prices, no payouts); COD cash to collect stays
  v_money := v_s.seller_id = any (v_full);
  if not v_money and v_s.status not in ('packed', 'out_for_delivery', 'ready_for_pickup', 'picked_up_by_customer', 'delivered', 'delivery_failed', 'returned_to_seller') then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select o.order_no, o.placed_at, o.payment_method, o.status into v_o from oms."order" o where o.id = v_s.order_id;
  -- 0041: a prepaid order that is not paid yet is invisible to the seller (same answer as a missing shipment)
  if v_o.payment_method = 'prepaid' and v_o.status in ('pending_payment', 'payment_failed', 'payment_expired') then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  -- only the items attached to THIS shipment (one seller by construction); i.seller_id = v_s.seller_id is belt and braces
  select coalesce(jsonb_agg(jsonb_build_object(
           'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'),
           'variant', i.sku_attributes, 'customisation', case when v_money then i.customisation_values end, 'qty', si.qty,
           'unit_price_paise', case when v_money then i.unit_price_paise end, 'line_total_paise', case when v_money then i.line_total_paise end,
           'discount_paise', case when v_money then i.discount_alloc_paise end, 'discount_seller_paise', case when v_money then i.discount_seller_paise end)
         order by i.line_no), '[]'::jsonb),
         coalesce(sum(i.line_total_paise), 0)::bigint, coalesce(sum(si.qty), 0)::int
    into v_items, v_total, v_n
    from oms.shipment_item si
    join oms.order_item i on i.id = si.order_item_id
   where si.shipment_id = v_s.id and i.seller_id = v_s.seller_id;

  return jsonb_build_object(
    'shipment_id', v_s.id, 'order_no', v_o.order_no, 'status', v_s.status, 'delivery_mode', v_s.delivery_mode,
    'payment_method', v_s.payment_method, 'cod_amount_paise', v_s.cod_amount_paise,
    'delivery_fee_paise', case when v_money then (case when v_s.delivery_mode in ('HYPERLOCAL', 'COURIER') then 0 else v_s.delivery_fee_paise end) end,
    'total_paise', case when v_money then v_total end, 'item_count', v_n, 'placed_at', v_o.placed_at, 'promise_at', v_s.promise_at,
    'slot', parties.slot_json(v_s.slot, v_s.slot_label),
    'items', v_items);
end $$;


-- ===== 3. the courier's charge, once =====
create function logistics.tg_awb_cost() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_amt bigint; v_shipment uuid;
begin
  if new.status <> 'delivered' or old.status = 'delivered' then return null; end if;
  v_amt := coalesce(new.fare_paise, 0);
  if v_amt <= 0 then return null; end if;
  perform ledger.post_entry('courier_cost:' || new.id::text, 'adjustment', 'posted', now(), 'shipment', new.shipment_id::text,
    jsonb_build_array(jsonb_build_object('account', 'delivery_cost_expense', 'd', v_amt),
                      jsonb_build_object('account', 'provider_payable', 'c', v_amt)), '00000000-0000-7000-8000-000000000001'::uuid);
  return null;
end $$;
alter function logistics.tg_awb_cost() owner to postgres;
revoke all on function logistics.tg_awb_cost() from public, anon, authenticated, service_role;
create trigger awb_cost after update of status on logistics.awb for each row execute function logistics.tg_awb_cost();
