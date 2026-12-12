-- 0063_seller_earnings
-- Source: docs/03-PRD.md section 11 (Seller panel: "a clear COD account ... what they owe Korza"; Payments and settlement are M4), docs/05-system-design.md
-- 13 (ledger), docs/DBSCHEMA.md 13 (ledger), 29.1 (C-64, renumbered from C-62 — see that row's note). Depends on 0010 (ledger), 0011 (oms), 0035 (commission snapshot and COD entry).
--
-- api.seller_earnings(p_limit, p_after): a READ-ONLY view of a seller's money, for the Earnings screen. It is NOT a settlement and pays nothing.
--   balances  the seller's ledger accounts as the ledger holds them (posted and pending, in each account's normal direction):
--             payable (Korza owes the seller), receivable (the seller owes Korza, the COD commission), reserve, deposit
--   totals    from the order snapshot: sales, the commission ESTIMATE and the net, for shipments in progress and delivered shipments.
--             Cancelled, failed and returned shipments are not counted (not_counted = how many were left out).
--   items     the seller's shipments, newest first, keyset on (created_at, id): order no, status, payment method, sales, commission estimate, net.
-- The commission uses the same placeholder as 0035: floor(line total x commission_rate_bps / 10000) per item, summed. GST on the commission, TCS and
-- TDS are [VERIFY - CA] and are NOT included; the base of the commission is [TBD - client]. The screen says so. A caller with no seller gets not_found.
set lock_timeout = '5s';

create function api.seller_earnings(p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
  if cardinality(v_ids) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  if cardinality(v_ids) > 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_id := v_ids[1];

  select coalesce(jsonb_object_agg(x.code, jsonb_build_object('posted_paise', x.posted, 'pending_paise', x.pending)), '{}'::jsonb) into v_bal
    from (select a.code, coalesce(sum(b.posted_paise), 0)::bigint as posted, coalesce(sum(b.pending_paise), 0)::bigint as pending
            from ledger.account a left join ledger.account_balance b on b.account_id = a.id
           where a.owner_type = 'seller' and a.owner_id = v_id group by a.code) x;

  with sh as (
    select s.id, s.status,
           coalesce(sum(i.line_total_paise), 0)::bigint as sales,
           coalesce(sum((i.line_total_paise * i.commission_rate_bps::bigint) / 10000), 0)::bigint as commission
      from oms.shipment s
      left join oms.shipment_item si on si.shipment_id = s.id
      left join oms.order_item i on i.id = si.order_item_id and i.seller_id = s.seller_id
     where s.seller_id = v_id group by s.id, s.status
  )
  select jsonb_build_object(
           'in_progress', jsonb_build_object('shipments', count(*) filter (where status = any (c_progress)),
              'sales_paise', coalesce(sum(sales) filter (where status = any (c_progress)), 0),
              'commission_paise', coalesce(sum(commission) filter (where status = any (c_progress)), 0),
              'net_paise', coalesce(sum(sales - commission) filter (where status = any (c_progress)), 0)),
           'delivered', jsonb_build_object('shipments', count(*) filter (where status = any (c_delivered)),
              'sales_paise', coalesce(sum(sales) filter (where status = any (c_delivered)), 0),
              'commission_paise', coalesce(sum(commission) filter (where status = any (c_delivered)), 0),
              'net_paise', coalesce(sum(sales - commission) filter (where status = any (c_delivered)), 0)),
           'not_counted', count(*) filter (where not (status = any (c_progress) or status = any (c_delivered)))) into v_tot
    from sh;

  with page as (
    select s.id, s.created_at, s.status, s.payment_method, s.delivery_mode, s.order_id
      from oms.shipment s
     where s.seller_id = v_id and (p_after is null or (s.created_at, s.id) < (v_ts, v_sid))
     order by s.created_at desc, s.id desc limit v_limit + 1
  ), shown as (select * from page order by created_at desc, id desc limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', p.id, 'order_no', o.order_no, 'status', p.status, 'payment_method', p.payment_method,
           'delivery_mode', p.delivery_mode, 'counted', p.status = any (c_progress) or p.status = any (c_delivered),
           'sales_paise', m.sales, 'commission_paise', m.commission, 'net_paise', m.sales - m.commission,
           'created_at', p.created_at) order by p.created_at desc, p.id desc), '[]'::jsonb),
         (select count(*) from page)
    into v_items, v_n
    from shown p
    join oms."order" o on o.id = p.order_id
    cross join lateral (
      select coalesce(sum(i.line_total_paise), 0)::bigint as sales,
             coalesce(sum((i.line_total_paise * i.commission_rate_bps::bigint) / 10000), 0)::bigint as commission
        from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id and i.seller_id = v_id
       where si.shipment_id = p.id) m;

  if v_n > v_limit then
    v_next := jsonb_build_object('created_at', v_items -> (v_limit - 1) ->> 'created_at', 'id', v_items -> (v_limit - 1) ->> 'shipment_id');
  end if;
  return jsonb_build_object('seller_id', v_id, 'balances', v_bal, 'totals', v_tot, 'items', v_items, 'next', v_next);
end $$;

revoke all on function api.seller_earnings(int, jsonb) from public, anon, service_role;
grant execute on function api.seller_earnings(int, jsonb) to authenticated;
