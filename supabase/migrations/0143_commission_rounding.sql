-- 0143_commission_rounding.sql, DBSCHEMA C-143 (fee engine slice 3; PHASES section 15 #70, CLIENT-DECISIONS A 41).
-- Half-up rounding of commission (PRD 6.2.7), switched on by an approved config row, never by this migration.
--
--   * oms.order_item.commission_rounding ('floor' | 'half_up', default 'floor'): the mode the item was PLACED under. Existing items are floor and stay floor,
--     so a delivered order, its ledger entry, its earnings line and a later return reversal always use the same rule (items are immutable, 0010).
--   * pricing.commission_paise(base, bps, mode): floor = (base x bps) / 10000, half_up = (base x bps + 5000) / 10000 (integers, base >= 0, so this is
--     round half up). The two-argument form (used for quotes and previews: api.commission_quote, the bulk and request previews) now follows the mode in
--     force today, so every number shown to staff or a seller before an order uses the same rule the next order will be placed under; it becomes STABLE.
--   * pricing.commission_rounding_mode(at): the approved global config row commission.rounding ("floor" or "half_up"). No row, or a row that is not one
--     of the two words, gives floor (today's rule); checkout is never blocked by a bad row.
--   * A BEFORE INSERT trigger on oms.order_item sets the mode from that function, so api.place_order (a 27 KB function) is NOT replaced and no caller can
--     pass a mode. Per item, then summed, exactly as before.
--   * Replaced from their LIVE text, only the inline floor changed to pricing.commission_paise(line, bps, item mode): api.confirm_cod_order_core,
--     parties.finance_on_delivered, parties.finance_json, api.seller_earnings (2 places), returns.issue_refund; api.commission_quote also returns 'rounding'.
--   * Nothing changes on apply: no commission.rounding row is seeded, so every order stays floor until two real people approve the row.
-- Not built: GST on commission, TCS, TDS (stay 0, [VERIFY - CA]); recomputing orders already placed (never done).

alter table oms.order_item
  add column commission_rounding text not null default 'floor' check (commission_rounding in ('floor', 'half_up'));
comment on column oms.order_item.commission_rounding is 'Commission rounding mode in force when the item was placed (0143): floor or half_up. Set by a trigger, never by a caller.';

create function pricing.commission_paise(p_base_paise bigint, p_bps int, p_mode text) returns bigint
language plpgsql immutable set search_path = '' as $$
begin
  if p_base_paise is null or p_bps is null or p_base_paise < 0 or p_bps not between 0 and 5000 or p_mode is null or p_mode not in ('floor', 'half_up') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_mode = 'half_up' then return (p_base_paise * p_bps::bigint + 5000) / 10000; end if;
  return (p_base_paise * p_bps::bigint) / 10000;
end $$;
revoke all on function pricing.commission_paise(bigint, int, text) from public, anon, authenticated, service_role;

create function pricing.commission_rounding_mode(p_at timestamptz) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select c.value #>> '{}' from platform.config_value c
                    where c.key = 'commission.rounding' and c.scope = 'global' and c.approved_by is not null and c.valid @> p_at
                      and jsonb_typeof(c.value) = 'string' and (c.value #>> '{}') in ('floor', 'half_up')
                    order by lower(c.valid) desc, c.id desc limit 1), 'floor')
$$;
revoke all on function pricing.commission_rounding_mode(timestamptz) from public, anon, authenticated, service_role;

-- The two-argument form follows the mode in force today (quotes and previews). Same signature, so existing grants and callers stay.
create or replace function pricing.commission_paise(p_base_paise bigint, p_bps int) returns bigint
language sql stable set search_path = '' as $$
  select pricing.commission_paise(p_base_paise, p_bps, pricing.commission_rounding_mode(now()))
$$;

create function pricing.tg_order_item_commission_rounding() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.commission_rounding := pricing.commission_rounding_mode(now());
  return new;
end $$;
revoke all on function pricing.tg_order_item_commission_rounding() from public, anon, authenticated, service_role;
create trigger order_item_commission_rounding before insert on oms.order_item
  for each row execute function pricing.tg_order_item_commission_rounding();

-- api.confirm_cod_order_core: the inline floor replaced by the one rule (1 place); everything else is the live text.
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
           sum(pricing.commission_paise(oi.line_total_paise, oi.commission_rate_bps, oi.commission_rounding))::bigint as commission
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

-- api.seller_earnings: the inline floor replaced by the one rule (2 places); everything else is the live text.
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
           coalesce(sum(i.line_total_paise), 0)::bigint as sales,
           coalesce(sum(pricing.commission_paise(i.line_total_paise, i.commission_rate_bps, i.commission_rounding)), 0)::bigint as commission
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
      select coalesce(sum(i.line_total_paise), 0)::bigint as sales,
             coalesce(sum(pricing.commission_paise(i.line_total_paise, i.commission_rate_bps, i.commission_rounding)), 0)::bigint as commission
        from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id and i.seller_id = v_id
       where si.shipment_id = p.id) m;

  if v_n > v_limit then
    v_next := jsonb_build_object('created_at', v_items -> (v_limit - 1) ->> 'created_at', 'id', v_items -> (v_limit - 1) ->> 'shipment_id');
  end if;
  return jsonb_build_object('seller_id', v_id, 'balances', v_bal, 'totals', v_tot, 'items', v_items, 'next', v_next);
end $function$;

-- parties.finance_json: the inline floor replaced by the one rule (1 place); everything else is the live text.
CREATE OR REPLACE FUNCTION parties.finance_json(p_seller_id uuid, p_exclude_request uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_pay bigint; v_rec bigint; v_res bigint; v_av bigint; v_bank jsonb; v_pending_bank jsonb; v_open jsonb; v_prog bigint;
begin
  v_pay := ledger.seller_balance(p_seller_id, 'seller_payable');
  select coalesce(sum(r.outstanding_paise), 0)::bigint into v_rec from ledger.seller_receivable r
   where r.seller_id = p_seller_id and r.status in ('open', 'partially_netted');
  select coalesce(sum(q.amount_paise), 0)::bigint into v_res from ledger.settlement_request q
   where q.seller_id = p_seller_id and q.status in ('pending', 'approved', 'processing') and q.id is distinct from p_exclude_request;
  v_av := greatest(0, v_pay - v_res - v_rec);
  select jsonb_build_object('id', b.id, 'holder', b.account_holder, 'ifsc', b.ifsc, 'last4', b.account_last4) into v_bank
    from parties.seller_bank_account b where b.seller_id = p_seller_id and b.status = 'verified' and b.is_primary limit 1;
  select jsonb_build_object('id', b.id, 'holder', b.account_holder, 'ifsc', b.ifsc, 'last4', b.account_last4, 'status', b.status) into v_pending_bank
    from parties.seller_bank_account b where b.seller_id = p_seller_id and b.status in ('pending', 'failed') order by b.created_at desc limit 1;
  select jsonb_build_object('id', q.id, 'amount_paise', q.amount_paise, 'status', q.status, 'requested_at', q.requested_at) into v_open
    from ledger.settlement_request q where q.seller_id = p_seller_id and q.status in ('pending', 'approved', 'processing') limit 1;
  -- delivered-not-yet money: prepaid shipments still on their way (net of commission), from the order snapshot
  select coalesce(sum(m.sales - m.commission), 0)::bigint into v_prog from (
    select coalesce(sum(i.line_total_paise), 0) as sales, coalesce(sum(pricing.commission_paise(i.line_total_paise, i.commission_rate_bps, i.commission_rounding)), 0) as commission
      from oms.shipment s
      join oms.shipment_item si on si.shipment_id = s.id
      join oms.order_item i on i.id = si.order_item_id
     where s.seller_id = p_seller_id and s.payment_method = 'prepaid'
       and s.status in ('confirmed','seller_accepted','in_production','ready','packed','out_for_delivery','partner_booked','partner_assigned',
                        'ready_for_pickup','ready_to_ship','picked_up','in_transit')
     group by s.id) m;
  return jsonb_build_object(
    'seller_id', p_seller_id, 'payable_paise', v_pay, 'receivable_paise', v_rec, 'reserved_paise', v_res, 'available_paise', v_av,
    'in_progress_prepaid_net_paise', v_prog, 'bank', v_bank, 'bank_pending', v_pending_bank,
    'open_request', v_open);
end $function$;

-- parties.finance_on_delivered: the inline floor replaced by the one rule (1 place); everything else is the live text.
CREATE OR REPLACE FUNCTION parties.finance_on_delivered()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s oms.shipment%rowtype; o oms."order"%rowtype; v_sales bigint; v_comm bigint; v_actor uuid; v_fee bigint;
  v_key text; v_status text;
begin
  if new.to_status not in ('delivered', 'picked_up_by_customer') then return null; end if;
  select * into s from oms.shipment where id = new.shipment_id;
  if not found then return null; end if;
  select * into o from oms."order" where id = s.order_id;
  v_actor := coalesce(new.actor_id, '00000000-0000-7000-8000-000000000001'::uuid);
  select coalesce(sum(i.line_total_paise), 0)::bigint, coalesce(sum(pricing.commission_paise(i.line_total_paise, i.commission_rate_bps, i.commission_rounding)), 0)::bigint
    into v_sales, v_comm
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
  else
    if v_sales + v_fee > 0 then
      perform ledger.ensure_customer_account(o.customer_id);
      perform ledger.post_entry('delivered:' || s.id::text, 'sale', 'posted', now(), 'shipment', s.id::text,
        (select jsonb_agg(l) from (
           select jsonb_build_object('account', 'customer_order_liability', 'owner_id', o.customer_id, 'd', v_sales + v_fee) as l
           union all select jsonb_build_object('account', 'seller_payable', 'owner_id', s.seller_id, 'c', v_sales + v_fee - v_comm) where v_sales + v_fee - v_comm > 0
           union all select jsonb_build_object('account', 'commission_revenue', 'c', v_comm) where v_comm > 0) q), v_actor);
    end if;
  end if;
  return null;
end $function$;

-- returns.issue_refund: reverses commission with the mode stored on the item.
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

  for l in select rl.id, rl.qty, rl.order_item_id, i.qty as item_qty, i.line_total_paise, i.commission_rate_bps, i.commission_rounding
             from returns.return_line rl join oms.order_item i on i.id = rl.order_item_id
            where rl.return_id = r.id order by rl.order_item_id loop
    select coalesce(sum(x.qty), 0)::int, coalesce(sum(x.line_refund_paise), 0)::bigint, coalesce(sum(x.commission_reversed_paise), 0)::bigint
      into v_prev_qty, v_prev_money, v_prev_comm
      from returns.return_line x where x.order_item_id = l.order_item_id and x.return_id <> r.id and x.line_refund_paise is not null;
    if v_prev_qty + l.qty > l.item_qty then raise exception 'invalid_state' using errcode = 'P0001', detail = 'more returned than bought'; end if;
    v_total_comm := pricing.commission_paise(l.line_total_paise, l.commission_rate_bps, l.commission_rounding);   -- the same rule (and the mode the item was placed under) the delivery posting used
    if v_prev_qty + l.qty = l.item_qty then
      v_a := l.line_total_paise - v_prev_money;
      v_c := v_total_comm - v_prev_comm;
    else
      v_a := (l.line_total_paise * l.qty) / l.item_qty;
      v_c := (v_total_comm * l.qty) / l.item_qty;
    end if;
    v_c := least(greatest(v_c, 0), v_a);
    update returns.return_line set line_refund_paise = v_a, commission_reversed_paise = v_c where id = l.id;
    v_amount := v_amount + v_a; v_comm := v_comm + v_c;
  end loop;

  if v_amount > 0 then
    select i.id into v_intent from payments.payment_intent i where i.order_id = r.order_id and i.status = 'captured' order by i.created_at limit 1;
    if v_intent is null then raise exception 'invalid_state' using errcode = 'P0001', detail = 'no captured payment'; end if;
    perform ledger.ensure_seller_accounts(r.seller_id);
    perform ledger.ensure_customer_account(r.customer_id);
    perform ledger.post_entry('return_reversal:' || r.id::text, 'adjustment', 'posted', now(), 'return', r.id::text,
      (select jsonb_agg(x) from (
         select jsonb_build_object('account', 'seller_payable', 'owner_id', r.seller_id, 'd', v_amount - v_comm) as x where v_amount - v_comm > 0
         union all select jsonb_build_object('account', 'commission_revenue', 'd', v_comm) where v_comm > 0
         union all select jsonb_build_object('account', 'customer_order_liability', 'owner_id', r.customer_id, 'c', v_amount)) q), v_system);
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

-- api.commission_quote: uses the mode in force today and says which one it is.
CREATE OR REPLACE FUNCTION api.commission_quote(p_product_id uuid, p_category_id uuid, p_price_paise bigint, p_qty integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sellers uuid[]; v_staff boolean; v_cat uuid := p_category_id; f record; v_base bigint; v_comm bigint; v_mode text;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_price_paise is null or p_price_paise < 1 or p_price_paise > 10000000000 or p_qty is null or p_qty < 1 or p_qty > 10000
     or (p_product_id is null and p_category_id is null) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_staff := (select api.has_permission('fees.edit')) or (select api.has_permission('fees.approve'));
  v_sellers := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  if not v_staff and cardinality(v_sellers) = 0 then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_product_id is not null then
    select p.category_id into v_cat from catalog.product p where p.id = p_product_id and (v_staff or p.seller_id = any (v_sellers));
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  elsif not exists (select 1 from catalog.category c where c.id = v_cat) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select * into f from pricing.commission_rate_for(p_product_id, v_cat, now(), p_price_paise);
  v_base := p_price_paise * p_qty;
  v_mode := pricing.commission_rounding_mode(now());
  v_comm := pricing.commission_paise(v_base, f.rate_bps, v_mode);
  return jsonb_build_object('rate_bps', f.rate_bps, 'rate_scope', f.scope, 'qty', p_qty, 'base_paise', v_base, 'commission_paise', v_comm,
                            'take_home_paise', v_base - v_comm, 'rounding', v_mode, 'upcoming', pricing.upcoming_rate(p_product_id, v_cat, p_price_paise),
                            'not_included', jsonb_build_array('gst', 'tcs', 'tds', 'delivery'));
end $function$;
