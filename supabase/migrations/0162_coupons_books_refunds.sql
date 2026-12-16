-- 0162_coupons_books_refunds: books, refunds, earnings and order reads for a discounted order (coupons slice 2, part 2 of 2; part 1 is 0161).
-- docs/DBSCHEMA.md C-162. Apply together with 0161. Every function below is replaced from its LATEST text (0143 / 0118 / 0152) with only the coupon lines changed.
--
-- The customer paid the NET amount. The seller is credited the commission BASE (oms.order_item.commission_base_paise = net + the platform-funded
-- part of the discount) minus the commission on that base. A seller-funded discount therefore lowers what the seller earns; a platform-funded one does not.
--   * new platform account promo_expense (debit-normal): what the platform spent on coupons it funded.
--   * prepaid delivery posting: debit customer_order_liability (net + fee) and promo_expense (platform part), credit seller_payable (base + fee - commission)
--     and commission_revenue. Balanced because net + platform part = base.
--   * COD delivery: commission on the base as before; an extra entry cod_promo:{shipment} (debit promo_expense, credit seller_payable) for the platform part,
--     because the seller collected only the net price in cash. No entry when the part is 0.
--   * return refund (prepaid): the customer gets the net line price back (pro rata, last unit takes the remainder). The commission and the platform part
--     are reversed pro rata the same way (new returns.return_line.promo_reversed_paise). Entry: debit seller_payable (refund + platform part - commission),
--     debit commission_revenue, credit customer_order_liability (refund), credit promo_expense (platform part). A coupon redemption stays applied after a
--     delivered return: the budget and the per-user count are not given back (a redemption is released only when the order itself is cancelled or never paid).
--   * earnings and finance reads use the commission base for sales and commission.
--   * order reads carry discount_paise (totals and items) and coupon_code; the export carries them too. Erasure needs no change: a redemption holds the
--     user id and amounts only, and the order (which already keeps the customer id) is not erased.
-- GST on a discount (a discount before supply lowers the taxable value) is [VERIFY - CA]: tax stays the 0 placeholder, so the invoice shows the net amount.

alter table ledger.account drop constraint if exists account_code_check;
alter table ledger.account add constraint account_code_check check (code in (
    'seller_payable','seller_receivable','seller_reserve','seller_deposit_liability',
    'commission_revenue','delivery_fee_revenue','gst_output_on_fees','tcs_payable','tds_payable',
    'pa_escrow_clearing','courier_cod_receivable','gateway_fee_expense','promise_payout_expense',
    'customer_refund_payable','wallet_credit_liability','customer_order_liability','promo_expense'));
insert into ledger.account (code, owner_type, owner_id, normal_side) values ('promo_expense', 'platform', null, 'debit') on conflict do nothing;

alter table returns.return_line add column if not exists promo_reversed_paise bigint not null default 0 check (promo_reversed_paise >= 0);

-- ===== parties.finance_on_delivered (0143 text + coupon) =====
CREATE OR REPLACE FUNCTION parties.finance_on_delivered()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s oms.shipment%rowtype; o oms."order"%rowtype; v_sales bigint; v_plat bigint; v_comm bigint; v_actor uuid; v_fee bigint;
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
           union all select jsonb_build_object('account', 'seller_payable', 'owner_id', s.seller_id, 'c', v_sales + v_fee - v_comm) where v_sales + v_fee - v_comm > 0
           union all select jsonb_build_object('account', 'commission_revenue', 'c', v_comm) where v_comm > 0) q), v_actor);
    end if;
  end if;
  return null;
end $function$;

-- ===== api.confirm_cod_order_core (0143 text, commission on the commission base) =====
CREATE OR REPLACE FUNCTION api.confirm_cod_order_core(p_order_id uuid, p_actor uuid, p_via text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order      oms."order"%rowtype;
  v_ship       record;
  v_res        record;
  v_total      int;
  v_bad        int;
  v_n_ship     int := 0;
  v_ship_out   jsonb;
  v_seller_ids jsonb;
  v_response   jsonb;

  v_now        timestamptz := now();
  v_ist        timestamp   := (now() at time zone 'Asia/Kolkata');
  v_fy_start   int;
  v_fy         text;
  v_acc        record;
  v_created_by uuid;
  v_doc        text;
  v_inv_id     uuid;
  v_seq        int;
  v_number     text;
  v_inv_nos    jsonb := '[]'::jsonb;
begin
  -- ---------- input ----------
  if p_via is null or p_via not in ('otp', 'whatsapp', 'trusted_customer', 'skeleton_self') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'via must be otp, whatsapp, trusted_customer or skeleton_self';
  end if;
  if p_order_id is null then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'order id is required';
  end if;

  -- ---------- lock the order first (order row, then reservations, then shipments) ----------
  select * into v_order from oms."order" o where o.id = p_order_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_order.payment_method <> 'cod' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'only a COD order is confirmed here';
  end if;

  -- response body (shipment ids never change on confirmation, so the replay and the first call return the same body)
  select coalesce(jsonb_agg(jsonb_build_object('shipment_id', s.id, 'seller_id', s.seller_id) order by s.id), '[]'::jsonb),
         coalesce(jsonb_agg(distinct s.seller_id), '[]'::jsonb)
    into v_ship_out, v_seller_ids
    from oms.shipment s where s.order_id = p_order_id;
  v_response := jsonb_build_object(
    'order_id', v_order.id, 'order_no', v_order.order_no, 'status', 'confirmed',
    'payment_method', 'cod', 'shipments', v_ship_out);

  -- idempotent replay: already confirmed -> same body, no second commit, no second event, no second ledger entry or invoice
  if v_order.status = 'confirmed' then
    return v_response;
  end if;

  -- The order state machine is [TBD] and not seeded in oms.transition: the one edge allowed here is
  -- pending_payment -> confirmed, enforced in code. Anything else (payment_expired, cancelled, ...) is invalid_state.
  if v_order.status <> 'pending_payment' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order status is ' || v_order.status;
  end if;

  -- ---------- reservations: all must still be held (or already committed); lock them in sweeper order ----------
  select count(*)::int, (count(*) filter (where r.status not in ('held', 'committed')))::int
    into v_total, v_bad
    from (select v.status from inventory.reservation v
           where v.order_id = p_order_id
           order by v.sku_id, v.location_id, v.id
             for update) r;
  if v_total = 0 or v_bad > 0 then
    -- Nothing has been changed yet. The caller decides the late path; no re-reserve here.
    raise exception 'reservation_expired' using errcode = 'P0001';
  end if;

  for v_res in
    select v.id from inventory.reservation v
     where v.order_id = p_order_id and v.status = 'held'
     order by v.sku_id, v.location_id, v.id
  loop
    perform inventory.commit(v_res.id, p_order_id);
  end loop;

  -- ---------- shipments: pending_payment -> confirmed (edge seeded in 0014) + one event each ----------
  for v_ship in
    select s.id, s.status from oms.shipment s where s.order_id = p_order_id order by s.id for update
  loop
    v_n_ship := v_n_ship + 1;
    if v_ship.status <> 'pending_payment' then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment ' || v_ship.id::text || ' is ' || v_ship.status;
    end if;
    update oms.shipment set status = 'confirmed', version = version + 1 where id = v_ship.id;
    insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
    values (v_ship.id, 'pending_payment', 'confirmed', p_actor,
            case when p_via = 'skeleton_self' then 'customer' else 'system' end,
            'cod_confirmed',
            case when p_via = 'skeleton_self' then 'rpc' else 'worker' end,
            jsonb_build_object('via', p_via));
  end loop;
  if v_n_ship = 0 then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order has no shipment';
  end if;

  -- ---------- order ----------
  update oms."order" set status = 'confirmed', version = version + 1 where id = p_order_id;

  -- ---------- accounting (M1 skeleton, owner decision "option a"): pending COD ledger entry + invoice, per shipment ----------
  -- Same transaction as the confirmation: any failure below rolls back the confirmation, the ledger entries AND the allocated
  -- invoice numbers (the counter increment is part of this transaction), so no number is ever burned.
  -- Indian fiscal year (Apr-Mar) from the IST date. PLACEHOLDER label format 'YYYY-YY' is the 0013 CHECK.
  v_fy_start := extract(year from v_ist)::int - case when extract(month from v_ist) < 4 then 1 else 0 end;
  v_fy := v_fy_start::text || '-' || lpad(((v_fy_start + 1) % 100)::text, 2, '0');
  v_created_by := coalesce(p_actor, '00000000-0000-7000-8000-000000000002'::uuid);   -- 0005 worker system actor

  -- Sellers are processed in seller_id order so concurrent orders take the invoice counter rows in the same order (no deadlock).
  for v_acc in
    select s.id as shipment_id, s.seller_id,
           min(oi.seller_tax_id) as issuer_id,
           min(oi.tax_segment)   as segment,
           sum(oi.taxable_value_paise)::bigint as taxable,
           sum(oi.cgst_paise)::bigint          as cgst,
           sum(oi.sgst_paise)::bigint          as sgst,
           sum(oi.igst_paise)::bigint          as igst,
           sum(oi.round_off_paise)::bigint     as round_off,
           -- PLACEHOLDER [VERIFY - CA]: commission = floor(line total x bps / 10000), integer arithmetic, per item then summed.
           -- The commission base (line total vs taxable value vs net of discount) is also [TBD - client] (PHASES decision log).
           sum(pricing.commission_paise(oi.commission_base_paise, oi.commission_rate_bps, oi.commission_rounding))::bigint as commission
      from oms.shipment s
      join oms.shipment_item si on si.shipment_id = s.id
      join oms.order_item oi on oi.id = si.order_item_id
     where s.order_id = p_order_id
     group by s.id, s.seller_id
     order by s.seller_id, s.id
  loop
    -- (a) pending COD ledger entry. Receivable = the platform's claim on the seller (commission), DBSCHEMA 13.7 B, WITHOUT the
    -- GST-on-fees / TCS / TDS legs ([VERIFY - CA], not invented). Resolved to posted at delivery by a later migration.
    perform ledger.ensure_seller_accounts(v_acc.seller_id);   -- api.approve_seller will call this later
    if v_acc.commission > 0 then
      perform ledger.post_entry(
        'cod_pending:' || v_acc.shipment_id::text, 'fee', 'pending', v_now, 'shipment', v_acc.shipment_id::text,
        jsonb_build_array(
          jsonb_build_object('account', 'seller_receivable', 'owner_id', v_acc.seller_id, 'd', v_acc.commission),
          jsonb_build_object('account', 'commission_revenue', 'c', v_acc.commission)),
        v_created_by);
    end if;

    -- (b) invoice: issuer = seller; number gapless per (issuer, doc type, FY) via the locked counter row.
    -- one_sale_invoice_per_shipment (0013) is the hard backstop against a second invoice for the same shipment.
    if not exists (select 1 from tax.invoice i where i.shipment_id = v_acc.shipment_id and i.doc_type in ('INV', 'BOS', 'SIM')) then
      v_doc := case v_acc.segment when 'A' then 'INV' when 'B' then 'BOS' else 'SIM' end;   -- PLACEHOLDER [VERIFY - CA]
      v_seq := tax.allocate_invoice_no(v_acc.issuer_id, v_doc, v_fy);
      -- PLACEHOLDER [VERIFY - CA] number format: <doc>/<YYFY>/<6-digit seq>, within ^[A-Z0-9/-]{1,16}$ (checked by the table).
      v_number := v_doc || '/' || substr(v_fy, 3, 2) || substr(v_fy, 6, 2) || '/' || lpad(v_seq::text, 6, '0');
      v_inv_id := gen_random_uuid();
      insert into tax.invoice (id, issuer_id, issuer_type, seller_id, doc_type, fy, number, order_id, shipment_id, customer_snapshot,
                               place_of_supply_state, taxable_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise,
                               total_paise, status, issued_at)
      values (v_inv_id, v_acc.issuer_id, 'seller', v_acc.seller_id, v_doc, v_fy, v_number, p_order_id, v_acc.shipment_id,
              jsonb_build_object('name', v_order.ship_to ->> 'name', 'city', v_order.ship_to ->> 'city',
                                 'state_code', v_order.ship_to ->> 'state_code', 'pincode', v_order.ship_to ->> 'pincode'),
              v_order.place_of_supply_state, v_acc.taxable, v_acc.cgst, v_acc.sgst, v_acc.igst, v_acc.round_off,
              v_acc.taxable + v_acc.cgst + v_acc.sgst + v_acc.igst + v_acc.round_off,   -- PLACEHOLDER: all tax components are 0
              'issued', v_now);
      insert into tax.invoice_line (invoice_id, order_item_id, description, hsn, qty, taxable_paise, gst_rate_bps,
                                    cgst_paise, sgst_paise, igst_paise, round_off_paise)
      select v_inv_id, oi.id, coalesce(oi.title_snapshot ->> 'en', oi.title_snapshot ->> 'hi', 'item'), oi.hsn, si.qty,
             oi.taxable_value_paise, oi.gst_rate_bps, oi.cgst_paise, oi.sgst_paise, oi.igst_paise, oi.round_off_paise
        from oms.shipment_item si
        join oms.order_item oi on oi.id = si.order_item_id
       where si.shipment_id = v_acc.shipment_id
       order by oi.line_no;
      v_inv_nos := v_inv_nos || to_jsonb(v_number);
    end if;
  end loop;

  -- ---------- outbox (D7), same transaction; no PII in the payload ----------
  -- Hook point: the customer / seller notification is a consumer of this event (nothing is sent from the database).
  perform platform.emit_outbox_event(
    'order', p_order_id::text, 'order.confirmed',
    jsonb_build_object('order_id', p_order_id, 'order_no', v_order.order_no, 'payment_method', 'cod', 'status', 'confirmed',
                       'via', p_via,
                       'shipment_ids', (select jsonb_agg(e ->> 'shipment_id') from jsonb_array_elements(v_ship_out) e),
                       'seller_ids', v_seller_ids,
                       'invoice_numbers', v_inv_nos),
    p_actor);

  return v_response;
end $function$;

-- ===== parties.finance_json (0175 text, commission base) =====
create or replace function parties.finance_json(p_seller_id uuid, p_exclude_request uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_pay bigint; v_rec bigint; v_res bigint; v_av bigint; v_bank jsonb; v_pending_bank jsonb; v_open jsonb; v_prog bigint; v_held bigint;
begin
  v_pay := ledger.seller_balance(p_seller_id, 'seller_payable');
  v_held := parties.payout_held_paise(p_seller_id);                                                                                   -- [0175]
  select coalesce(sum(r.outstanding_paise), 0)::bigint into v_rec from ledger.seller_receivable r
   where r.seller_id = p_seller_id and r.status in ('open', 'partially_netted');
  select coalesce(sum(q.amount_paise), 0)::bigint into v_res from ledger.settlement_request q
   where q.seller_id = p_seller_id and q.status in ('pending', 'approved', 'processing') and q.id is distinct from p_exclude_request;
  v_av := greatest(0, v_pay - v_held - v_res - v_rec);                                                                                -- [0175]
  select jsonb_build_object('id', b.id, 'holder', b.account_holder, 'ifsc', b.ifsc, 'last4', b.account_last4) into v_bank
    from parties.seller_bank_account b where b.seller_id = p_seller_id and b.status = 'verified' and b.is_primary limit 1;
  select jsonb_build_object('id', b.id, 'holder', b.account_holder, 'ifsc', b.ifsc, 'last4', b.account_last4, 'status', b.status) into v_pending_bank
    from parties.seller_bank_account b where b.seller_id = p_seller_id and b.status in ('pending', 'failed') order by b.created_at desc limit 1;
  select jsonb_build_object('id', q.id, 'amount_paise', q.amount_paise, 'status', q.status, 'requested_at', q.requested_at) into v_open
    from ledger.settlement_request q where q.seller_id = p_seller_id and q.status in ('pending', 'approved', 'processing') limit 1;
  -- delivered-not-yet money: prepaid shipments still on their way (net of commission), from the order snapshot
  select coalesce(sum(m.sales - m.commission), 0)::bigint into v_prog from (
    select coalesce(sum(i.commission_base_paise), 0) as sales, coalesce(sum(pricing.commission_paise(i.commission_base_paise, i.commission_rate_bps, i.commission_rounding)), 0) as commission
      from oms.shipment s
      join oms.shipment_item si on si.shipment_id = s.id
      join oms.order_item i on i.id = si.order_item_id
     where s.seller_id = p_seller_id and s.payment_method = 'prepaid'
       and s.status in ('confirmed','seller_accepted','in_production','ready','packed','out_for_delivery','partner_booked','partner_assigned',
                        'ready_for_pickup','ready_to_ship','picked_up','in_transit')
     group by s.id) m;
  return jsonb_build_object(
    'seller_id', p_seller_id, 'payable_paise', v_pay, 'receivable_paise', v_rec, 'reserved_paise', v_res, 'available_paise', v_av,
    'held_paise', v_held, 'payout_mode', parties.payout_mode_of(p_seller_id),                                                         -- [0175]
    'in_progress_prepaid_net_paise', v_prog, 'bank', v_bank, 'bank_pending', v_pending_bank,
    'open_request', v_open);
end $$;

-- ===== api.seller_earnings (0143 text, commission base) =====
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
    select s.id, s.status, s.delivery_fee_paise as fee,
           coalesce(sum(i.commission_base_paise), 0)::bigint as sales,
           coalesce(sum(pricing.commission_paise(i.commission_base_paise, i.commission_rate_bps, i.commission_rounding)), 0)::bigint as commission
      from oms.shipment s
      left join oms.shipment_item si on si.shipment_id = s.id
      left join oms.order_item i on i.id = si.order_item_id and i.seller_id = s.seller_id
     where s.seller_id = v_id group by s.id, s.status, s.delivery_fee_paise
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
           'delivery_fee_paise', p.delivery_fee_paise,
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

-- ===== returns.issue_refund (0143 text + the platform-funded coupon part) =====
CREATE OR REPLACE FUNCTION returns.issue_refund(p_id uuid, p_actor_kind text DEFAULT 'system'::text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
declare
  r returns.return_request%rowtype; o oms."order"%rowtype; l record;
  v_system constant uuid := '00000000-0000-7000-8000-000000000002';
  v_trigger text := returns.refund_trigger(); v_intent uuid; v_res jsonb; v_refund uuid; v_hours int;
  v_a bigint; v_c bigint; v_total_comm bigint; v_prev_qty int; v_prev_money bigint; v_prev_comm bigint;
  v_amount bigint := 0; v_comm bigint := 0;
  v_p bigint; v_prev_promo bigint; v_promo bigint := 0;   -- 0162: the platform-funded coupon part, reversed pro rata like the commission
  inv tax.invoice%rowtype; v_d date; v_fy text; v_seq int; v_number text;
begin
  select * into r from returns.return_request where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if r.refund_id is not null then
    return jsonb_build_object('return_id', r.id, 'refund_id', r.refund_id, 'duplicate', true);
  end if;
  if r.status = 'return_picked_up' and v_trigger <> 'pickup' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'refund waits for the check'; end if;
  if r.status not in ('return_picked_up', 'qc_passed') and not (r.status = 'qc_failed_claim' and p_actor_kind = 'staff') then   -- a failed check is refunded only by a staff decision (0134)
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'return is ' || r.status;
  end if;
  select * into o from oms."order" where id = r.order_id;
  if o.payment_method = 'cod' then
    return jsonb_build_object('return_id', r.id, 'manual_required', true);        -- R4: no money is invented for cash
  end if;

  for l in select rl.id, rl.qty, rl.order_item_id, i.qty as item_qty, i.line_total_paise, i.commission_rate_bps, i.commission_rounding,
                    i.commission_base_paise, i.discount_platform_paise
             from returns.return_line rl join oms.order_item i on i.id = rl.order_item_id
            where rl.return_id = r.id order by rl.order_item_id loop
    select coalesce(sum(x.qty), 0)::int, coalesce(sum(x.line_refund_paise), 0)::bigint, coalesce(sum(x.commission_reversed_paise), 0)::bigint,
           coalesce(sum(x.promo_reversed_paise), 0)::bigint
      into v_prev_qty, v_prev_money, v_prev_comm, v_prev_promo
      from returns.return_line x where x.order_item_id = l.order_item_id and x.return_id <> r.id and x.line_refund_paise is not null;
    if v_prev_qty + l.qty > l.item_qty then raise exception 'invalid_state' using errcode = 'P0001', detail = 'more returned than bought'; end if;
    v_total_comm := pricing.commission_paise(l.commission_base_paise, l.commission_rate_bps, l.commission_rounding);   -- the same rule (and the mode the item was placed under) the delivery posting used
    if v_prev_qty + l.qty = l.item_qty then
      v_a := l.line_total_paise - v_prev_money;
      v_c := v_total_comm - v_prev_comm;
      v_p := l.discount_platform_paise - v_prev_promo;
    else
      v_a := (l.line_total_paise * l.qty) / l.item_qty;
      v_c := (v_total_comm * l.qty) / l.item_qty;
      v_p := (l.discount_platform_paise * l.qty) / l.item_qty;
    end if;
    v_p := least(greatest(v_p, 0), l.discount_platform_paise);
    v_c := least(greatest(v_c, 0), v_a + v_p);
    update returns.return_line set line_refund_paise = v_a, commission_reversed_paise = v_c, promo_reversed_paise = v_p where id = l.id;
    v_amount := v_amount + v_a; v_comm := v_comm + v_c; v_promo := v_promo + v_p;
  end loop;

  if v_amount > 0 then
    select i.id into v_intent from payments.payment_intent i where i.order_id = r.order_id and i.status = 'captured' order by i.created_at limit 1;
    if v_intent is null then raise exception 'invalid_state' using errcode = 'P0001', detail = 'no captured payment'; end if;
    perform ledger.ensure_seller_accounts(r.seller_id);
    perform ledger.ensure_customer_account(r.customer_id);
    perform ledger.post_entry('return_reversal:' || r.id::text, 'adjustment', 'posted', now(), 'return', r.id::text,
      (select jsonb_agg(x) from (
         select jsonb_build_object('account', 'seller_payable', 'owner_id', r.seller_id, 'd', v_amount + v_promo - v_comm) as x where v_amount + v_promo - v_comm > 0
         union all select jsonb_build_object('account', 'commission_revenue', 'd', v_comm) where v_comm > 0
         union all select jsonb_build_object('account', 'customer_order_liability', 'owner_id', r.customer_id, 'c', v_amount)
         union all select jsonb_build_object('account', 'promo_expense', 'c', v_promo) where v_promo > 0) q), v_system);
    v_res := api.request_refund(v_intent, 'return', v_amount, r.shipment_id, 'rf_return_' || r.id::text);
    v_refund := (v_res ->> 'refund_id')::uuid;
    update payments.refund set return_id = r.id where id = v_refund and return_id is null;

    select * into inv from tax.invoice where shipment_id = r.shipment_id and doc_type in ('INV', 'BOS', 'SIM') order by issued_at limit 1;
    if found then
      v_d := (now() at time zone 'Asia/Kolkata')::date;
      v_fy := case when extract(month from v_d) >= 4 then extract(year from v_d)::int::text || '-' || lpad(((extract(year from v_d)::int + 1) % 100)::text, 2, '0')
                   else (extract(year from v_d)::int - 1)::text || '-' || lpad((extract(year from v_d)::int % 100)::text, 2, '0') end;
      v_seq := tax.allocate_invoice_no(inv.issuer_id, 'CN', v_fy);
      v_number := 'CN/' || substr(v_fy, 3, 2) || substr(v_fy, 6, 2) || '/' || lpad(v_seq::text, 6, '0');
      insert into tax.credit_note (id, invoice_id, issuer_id, fy, number, reason, refund_id, taxable_paise, total_paise)   -- all tax components 0: [VERIFY - CA]
      values (gen_random_uuid(), inv.id, inv.issuer_id, v_fy, v_number, 'return', v_refund, v_amount, v_amount);
    end if;
  end if;

  v_hours := returns.cfg_int('returns.refund_sla_hours', 1, 720, null);
  update returns.return_request
     set refund_id = v_refund, refund_trigger = v_trigger,
         refund_due_at = case when v_hours is not null then now() + make_interval(hours => v_hours) end
   where id = r.id;
  perform returns.step(r.id, 'refunded', p_actor_kind, p_reason);
  return jsonb_build_object('return_id', r.id, 'refund_id', v_refund, 'amount_paise', v_amount, 'commission_reversed_paise', v_comm, 'duplicate', false);
end $function$;

-- ===== api.get_my_order (0118 text + discount) =====
create or replace function api.get_my_order(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_o         oms."order"%rowtype;
  v_items     jsonb;
  v_shipments jsonb;
  v_invoices  jsonb;
  v_refunds   jsonb;
  v_can       boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_order_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = v_uid;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';          -- unknown and someone else's look identical
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'),
           'sku_id', i.sku_id, 'variant', i.sku_attributes, 'customisation', i.customisation_values, 'qty', i.qty,
           'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise,
           'discount_paise', i.discount_alloc_paise)
         order by i.line_no), '[]'::jsonb)
    into v_items
    from oms.order_item i where i.order_id = v_o.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', s.id, 'seller_name', sl.display_name, 'status', s.status, 'delivery_mode', s.delivery_mode,
           'slot', parties.slot_json(s.slot, s.slot_label), 'delivery_fee_paise', s.delivery_fee_paise)
         order by s.created_at, s.id), '[]'::jsonb)
    into v_shipments
    from oms.shipment s
    left join parties.seller sl on sl.id = s.seller_id
   where s.order_id = v_o.id;

  -- sale invoices only (INV / BOS / SIM); platform FEE invoices are addressed to sellers. Empty until issuing exists.
  select coalesce(jsonb_agg(jsonb_build_object('number', v.number, 'status', v.status)
                            order by v.issued_at, v.number), '[]'::jsonb)
    into v_invoices
    from tax.invoice v
   where v.order_id = v_o.id and v.doc_type in ('INV', 'BOS', 'SIM');

  -- refunds of the order's payment intent(s), newest first
  select coalesce(jsonb_agg(jsonb_build_object(
           'refund_id', f.id, 'amount_paise', f.amount_paise, 'status', f.status, 'reason', f.reason,
           'initiated_at', f.initiated_at, 'processed_at', f.processed_at)
         order by f.initiated_at desc, f.id), '[]'::jsonb)
    into v_refunds
    from payments.refund f
    join payments.payment_intent i on i.id = f.intent_id
   where i.order_id = v_o.id;

  -- mirrors the checks of api.cancel_my_order
  v_can := case
    when v_o.status = 'pending_payment' then
      exists (select 1 from oms.shipment s where s.order_id = v_o.id)
      and not exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status <> 'pending_payment')
    when v_o.status = 'confirmed' and v_o.payment_method in ('cod', 'prepaid') then
      exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status = 'confirmed')
      and not exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status not in ('confirmed', 'cancelled'))
      and (v_o.payment_method = 'cod'
           or exists (select 1 from payments.payment_intent i
                       where i.order_id = v_o.id and i.status in ('captured', 'refunded_partial')))
    else false
  end;

  return jsonb_build_object(
    'order_id', v_o.id, 'order_no', v_o.order_no, 'status', v_o.status, 'payment_method', v_o.payment_method,
    'placed_at', v_o.placed_at, 'tax_mode', 'placeholder_no_gst',
    'totals', jsonb_build_object(
      'items_paise', v_o.items_total_paise, 'discount_paise', v_o.discount_paise, 'coupon_code', v_o.coupon_code, 'delivery_fee_paise', v_o.delivery_fee_paise,
      'cod_fee_paise', v_o.cod_fee_paise, 'round_off_paise', v_o.round_off_paise,
      'grand_total_paise', v_o.grand_total_paise),
    'items', v_items, 'shipments', v_shipments, 'invoices', v_invoices, 'can_cancel', v_can, 'refunds', v_refunds);
end $$;

-- ===== api.admin_order_detail (0118 text + discount) =====
create or replace function api.admin_order_detail(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_o         oms."order"%rowtype;
  v_customer  record;
  v_items     jsonb;
  v_shipments jsonb;
  v_invoices  jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_order_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if not (select api.has_permission('orders.view')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  select * into v_o from oms."order" o where o.id = p_order_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  select up.display_name, up.phone_e164 into v_customer
    from identity.user_profile up where up.user_id = v_o.customer_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'),
           'variant', i.sku_attributes, 'qty', i.qty, 'seller_id', i.seller_id, 'seller_name', sl.display_name,
           'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise,
           'discount_paise', i.discount_alloc_paise, 'discount_seller_paise', i.discount_seller_paise, 'discount_platform_paise', i.discount_platform_paise)
         order by i.line_no), '[]'::jsonb)
    into v_items
    from oms.order_item i
    left join parties.seller sl on sl.id = i.seller_id
   where i.order_id = v_o.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', s.id, 'seller_id', s.seller_id, 'seller_name', sl.display_name, 'status', s.status,
           'delivery_mode', s.delivery_mode, 'payment_method', s.payment_method, 'cod_amount_paise', s.cod_amount_paise,
           'promise_at', s.promise_at, 'delivered_at', s.delivered_at, 'created_at', s.created_at,
           'slot', parties.slot_json(s.slot, s.slot_label), 'delivery_fee_paise', s.delivery_fee_paise)
         order by s.created_at, s.id), '[]'::jsonb)
    into v_shipments
    from oms.shipment s
    left join parties.seller sl on sl.id = s.seller_id
   where s.order_id = v_o.id;

  select coalesce(jsonb_agg(jsonb_build_object('number', v.number, 'status', v.status)
                            order by v.issued_at, v.number), '[]'::jsonb)
    into v_invoices
    from tax.invoice v
   where v.order_id = v_o.id and v.doc_type in ('INV', 'BOS', 'SIM');

  return jsonb_build_object(
    'order_id', v_o.id, 'order_no', v_o.order_no, 'status', v_o.status, 'payment_method', v_o.payment_method,
    'placed_at', v_o.placed_at, 'tax_mode', 'placeholder_no_gst',
    'customer', jsonb_build_object('name', v_customer.display_name, 'phone_e164', v_customer.phone_e164),
    'ship_to', v_o.ship_to,
    'totals', jsonb_build_object(
      'items_paise', v_o.items_total_paise, 'discount_paise', v_o.discount_paise, 'coupon_code', v_o.coupon_code, 'delivery_fee_paise', v_o.delivery_fee_paise,
      'cod_fee_paise', v_o.cod_fee_paise, 'round_off_paise', v_o.round_off_paise,
      'grand_total_paise', v_o.grand_total_paise),
    'items', v_items, 'shipments', v_shipments, 'invoices', v_invoices);
end $$;

-- ===== api.get_seller_order (0118 text + discount) =====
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
    'delivery_fee_paise', case when v_money then v_s.delivery_fee_paise end,
    'total_paise', case when v_money then v_total end, 'item_count', v_n, 'placed_at', v_o.placed_at, 'promise_at', v_s.promise_at,
    'slot', parties.slot_json(v_s.slot, v_s.slot_label),
    'items', v_items);
end $$;

-- ===== compliance.build_export (0152 text + discount) =====
create or replace function compliance.build_export(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_r     compliance.data_export_request%rowtype;
  v_phone text;
  v_out   jsonb;
begin
  select * into v_r from compliance.data_export_request e where e.id = p_request_id and e.status = 'building';
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select u.phone into v_phone from auth.users u where u.id = v_r.user_id;
  select jsonb_build_object(
    'generated_at', now(),
    'profile', (select jsonb_build_object('display_name', p.display_name, 'email', p.email, 'status', p.status, 'created_at', p.created_at)
                  from identity.user_profile p where p.user_id = v_r.user_id),
    'phone_e164', case when v_phone is null then null else '+' || ltrim(v_phone, '+') end,
    'addresses', coalesce((select jsonb_agg(jsonb_build_object(
                    'name', a.name, 'phone_e164', a.phone_e164, 'line1', a.line1, 'line2', a.line2, 'landmark', a.landmark,
                    'city', a.city, 'state_code', a.state_code::text, 'pincode', a.pincode::text,
                    'is_default', a.id = cp.default_address_id,
                    'delivery_pin', case when a.geo is null then null else jsonb_build_object(
                       'lat', extensions.st_y(a.geo::extensions.geometry), 'lng', extensions.st_x(a.geo::extensions.geometry),
                       'accuracy_m', a.geo_accuracy_m, 'captured_at', a.geo_captured_at, 'source', a.geo_source) end) order by a.name, a.id)
                  from parties.customer_address a
                  left join parties.customer_profile cp on cp.user_id = a.user_id
                 where a.user_id = v_r.user_id and a.deleted_at is null), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
                    'order_no', o.order_no, 'status', o.status, 'payment_method', o.payment_method, 'placed_at', o.placed_at,
                    'ship_to', o.ship_to - 'address_id',
                    'delivery_pin', (select jsonb_build_object('lat', extensions.st_y(d.geo::extensions.geometry), 'lng', extensions.st_x(d.geo::extensions.geometry),
                                'accuracy_m', d.accuracy_m, 'captured_at', d.captured_at, 'source', d.source)
                                from oms.order_dropoff_point d where d.order_id = o.id),
                    'totals', jsonb_build_object('items_paise', o.items_total_paise, 'discount_paise', o.discount_paise, 'coupon_code', o.coupon_code, 'delivery_fee_paise', o.delivery_fee_paise,
                                                 'cod_fee_paise', o.cod_fee_paise, 'round_off_paise', o.round_off_paise,
                                                 'grand_total_paise', o.grand_total_paise),
                    'items', (select coalesce(jsonb_agg(jsonb_build_object(
                                'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'), 'qty', i.qty,
                                'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise, 'discount_paise', i.discount_alloc_paise,
                                'seller_legal_name', i.seller_legal_name) order by i.line_no), '[]'::jsonb)
                                from oms.order_item i where i.order_id = o.id),
                    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('number', v.number, 'status', v.status, 'issued_at', v.issued_at,
                                'total_paise', v.total_paise) order by v.issued_at), '[]'::jsonb)
                                from tax.invoice v where v.order_id = o.id and v.doc_type in ('INV', 'BOS', 'SIM')),
                    'shipments', (select coalesce(jsonb_agg(jsonb_build_object('delivery_mode', s.delivery_mode, 'status', s.status,
                                'slot', parties.slot_json(s.slot, s.slot_label)) order by s.created_at, s.id), '[]'::jsonb)
                                from oms.shipment s where s.order_id = o.id),
                    'refunds', (select coalesce(jsonb_agg(jsonb_build_object('amount_paise', r.amount_paise, 'status', r.status,
                                'reason', r.reason, 'initiated_at', r.initiated_at, 'processed_at', r.processed_at) order by r.initiated_at), '[]'::jsonb)
                                from payments.refund r join payments.payment_intent pi on pi.id = r.intent_id where pi.order_id = o.id))
                  order by o.placed_at desc)
                  from oms."order" o where o.customer_id = v_r.user_id), '[]'::jsonb),
    'wishlist', coalesce((select jsonb_agg(jsonb_build_object('title', p.title, 'saved_at', w.created_at) order by w.created_at desc, w.product_id)
                  from growth.wishlist_item w join catalog.product p on p.id = w.product_id where w.user_id = v_r.user_id), '[]'::jsonb),
    'recently_viewed', coalesce((select jsonb_agg(jsonb_build_object('title', p.title, 'viewed_at', rv0.viewed_at) order by rv0.viewed_at desc, rv0.product_id)
                  from growth.recently_viewed_item rv0 join catalog.product p on p.id = rv0.product_id where rv0.user_id = v_r.user_id), '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'rating', rv.rating, 'title', rv.title, 'body', rv.body,
                    'language', rv.language, 'status', rv.status, 'seller_reply', rv.seller_reply, 'created_at', rv.created_at)
                    order by rv.created_at desc, rv.id)
                  from reviews.review rv join catalog.product p on p.id = rv.product_id where rv.customer_id = v_r.user_id), '[]'::jsonb),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'body', q.body, 'status', q.status, 'created_at', q.created_at)
                    order by q.created_at desc, q.id)
                  from reviews.question q join catalog.product p on p.id = q.product_id where q.customer_id = v_r.user_id), '[]'::jsonb),
    'answers', coalesce((select jsonb_agg(jsonb_build_object('type', a.answerer_type, 'body', a.body, 'status', a.status, 'created_at', a.created_at)
                    order by a.created_at desc, a.id)
                  from reviews.answer a where a.answered_by = v_r.user_id), '[]'::jsonb),
    'maker_verifications', coalesce((select jsonb_agg(jsonb_build_object('method', m.method, 'status', m.status, 'note', m.note, 'reason', m.reason,
                    'requested_at', m.requested_at, 'decided_at', coalesce(m.revoked_at, m.verified_at), 'badge_valid_to', m.badge_valid_to,
                    'workshop_location', m.evidence -> 'geo', 'video_link', m.evidence ->> 'video_url',
                    'photos', coalesce(jsonb_array_length(m.evidence -> 'files'), 0)) order by m.requested_at desc, m.id)
                  from parties.seller_maker_verification m join parties.seller s on s.id = m.seller_id where s.owner_user_id = v_r.user_id), '[]'::jsonb),
    'review_reports', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'reason', x.reason, 'note', x.note, 'created_at', x.created_at)
                    order by x.created_at desc, x.id)
                  from reviews.review_report x join reviews.review rv1 on rv1.id = x.review_id join catalog.product p on p.id = rv1.product_id
                 where x.reporter_id = v_r.user_id), '[]'::jsonb),
    'staff_access', jsonb_build_object(
      'memberships', coalesce((select jsonb_agg(jsonb_build_object('role', ro.code, 'scope', m.org_scope, 'status', m.status,
                      'granted_at', m.created_at, 'status_changed_at', m.status_changed_at) order by m.created_at, m.id)
                    from identity.staff_membership m join identity.role ro on ro.id = m.role_id where m.user_id = v_r.user_id), '[]'::jsonb),
      'legacy_roles', coalesce((select jsonb_agg(jsonb_build_object('role', ro.code, 'granted_at', ur.granted_at, 'revoked_at', ur.revoked_at)
                      order by ur.granted_at, ur.id)
                    from identity.user_role ur join identity.role ro on ro.id = ur.role_id
                   where ur.user_id = v_r.user_id and ro.scope = 'platform'), '[]'::jsonb),
      'requests', coalesce((select jsonb_agg(jsonb_build_object('kind', q.kind, 'role', ro.code, 'status', q.status,
                      'about_me', q.target_user_id = v_r.user_id, 'requested_at', q.requested_at, 'decided_at', q.decided_at)
                      order by q.requested_at, q.id)
                    from identity.staff_access_request q join identity.role ro on ro.id = q.role_id
                   where q.target_user_id = v_r.user_id or q.requested_by = v_r.user_id or q.decided_by = v_r.user_id), '[]'::jsonb)),
    'returns', coalesce((select jsonb_agg(jsonb_build_object('short_code', returns.short_code(q.id), 'status', q.status, 'requested_at', q.created_at,
                    'choice', q.customer_choice, 'note', q.customer_note, 'photos', (select count(*) from returns.return_evidence ev where ev.return_id = q.id),
                    'lines', returns.lines_json(q.id), 'events', returns.events_json(q.id, false)) order by q.created_at desc, q.id)
                  from returns.return_request q where q.customer_id = v_r.user_id), '[]'::jsonb),
    'credit_notes', coalesce((select jsonb_agg(jsonb_build_object('number', cn.number, 'reason', cn.reason, 'issued_at', cn.issued_at,
                    'total_paise', cn.total_paise, 'invoice_number', iv.number,
                    'return', (select returns.short_code(q.id) from returns.return_request q where q.refund_id = cn.refund_id),
                    'refund', (select jsonb_build_object('amount_paise', f.amount_paise, 'status', f.status, 'processed_at', f.processed_at)
                                 from payments.refund f where f.id = cn.refund_id)) order by cn.issued_at, cn.id)
                  from tax.credit_note cn join tax.invoice iv on iv.id = cn.invoice_id join oms."order" od on od.id = iv.order_id
                 where od.customer_id = v_r.user_id), '[]'::jsonb),
    'consents', coalesce((select jsonb_agg(jsonb_build_object('purpose', c.purpose, 'status', c.status, 'recorded_at', c.recorded_at,
                    'source', c.source, 'channel', c.channel) order by c.id)
                  from compliance.consent_record c where c.user_id = v_r.user_id), '[]'::jsonb),
    'notifications', notify.export_json(v_r.user_id))
    into v_out;
  perform compliance.audit(v_r.user_id, 'compliance.export.build', 'compliance.data_export_request', v_r.id::text, null, null);
  return v_out;
end $$;
