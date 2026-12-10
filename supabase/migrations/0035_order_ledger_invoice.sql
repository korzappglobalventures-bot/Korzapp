-- 0035_order_ledger_invoice
-- Source: docs/05-system-design.md section 16 (ledger, pending two-phase entries), section 22 (gapless invoice numbering),
-- section 28 steps 5/9, section 33 (self-delivered COD: D seller_receivable / C commission ...); docs/DBSCHEMA.md 13.1, 13.5,
-- 13.7 example B, 14, 25.5 (chart of accounts), 29.1 (C-25 orchestrators); docs/PHASES.md M1 (walking skeleton: "balanced journal
-- entry, gapless invoice number"). Depends on 0010 (ledger.post_entry), 0013 (tax.allocate_invoice_no, tax.invoice), 0011, 0032.
--
-- WHAT THIS ADDS (M1 skeleton accounting, owner decision "option a", 2026-12-10):
--   1. ledger.ensure_seller_accounts(seller_id): idempotently creates the four per-seller accounts (DBSCHEMA 25.5: seller_payable
--      credit, seller_receivable debit, seller_reserve credit, seller_deposit_liability credit). api.approve_seller does not exist
--      yet and the demo sellers have no accounts; WHEN api.approve_seller IS BUILT IT MUST CALL THIS FUNCTION (and the lazy call
--      below stays as a harmless safety net).
--   2. api.confirm_cod_order_core (create or replace, SAME signature, owner, grants as 0032), now ALSO, in the same transaction
--      as the confirmation:
--        a. one PENDING ledger entry per COD shipment, key 'cod_pending:{shipment_id}', kind 'fee':
--             D seller_receivable (seller)  X       C commission_revenue (platform)  X
--           X = sum over the shipment's items of floor(line_total_paise x commission_rate_bps / 10000) (order_item snapshot).
--        b. one invoice (tax.invoice + tax.invoice_line) per shipment, issuer = the seller, number from tax.allocate_invoice_no.
--
-- DECISIONS where the spec is silent, [TBD] or [VERIFY] (all repeated in the migration report):
--   * WHEN, ledger: the spec posts nothing at order placement or COD confirmation. 05 s16 / DBSCHEMA 13.7 B book the COD
--     receivable at DELIVERY (key cod:{shipment_id}:delivered, status posted). The owner wants the walking skeleton to show a
--     balanced PENDING COD entry, so it is booked at CONFIRMATION (not placement: an unconfirmed order may still expire) as a
--     PENDING entry. At delivery the later migration resolves it (ledger.resolve_entry pending -> posted) and adds the legs that
--     depend on rates not decided yet (GST on fees, TCS, TDS). Until posted, only pending_paise moves, so nothing is recognised.
--     A pending entry that is never delivered is voided with resolve_entry(voided); a posted one is reversed with kind 'reversal'.
--     Cancel / expiry handling is NOT built here.
--   * WHAT, ledger: the receivable is the PLATFORM's claim on the seller (commission), not the cash the seller collects
--     (13.5 / 13.7 B). One entry PER SHIPMENT (not per order, unlike the owner's example key) because the receivable is one per
--     COD shipment (13.5 seller_receivable.shipment_id unique) and shipments are delivered and resolved independently.
--     Commission 0 (rate 0 bps or tiny line): post_entry forbids zero lines, so no entry is posted for that shipment.
--     GST on the commission fee, TCS and TDS legs are 0 / absent: they are [VERIFY - CA] and are NOT invented.
--   * WHEN, invoice: 05 s22 says "at dispatch" and s28 step 9 "delivery"; the walking skeleton needs the number on the thin
--     path, so the invoice is issued at COD confirmation, as the owner decided. When delivery-time issuing is built this block
--     moves to that RPC; the table constraints (one sale invoice per shipment) already prevent a second one.
--   * ISSUER: the seller (05 s22 "Issuer = seller GSTIN, or enrolment/Udyam number"; marketplace model, DBSCHEMA 14 issuer_type
--     'seller'). issuer_id = order_item.seller_tax_id (the snapshot taken at placement).
--   * DOC TYPE from the seller tax segment (0013 comment: invoice, bill of supply, simple invoice (C)): A -> INV, B -> BOS,
--     C -> SIM.  -- PLACEHOLDER [VERIFY - CA]: the segment-to-document mapping.
--   * FY: Indian fiscal year Apr-Mar computed in IST from now(), label 'YYYY-YY' (the 0013 CHECK), e.g. 2026-27.
--   * NUMBER FORMAT: the spec gives only the charset ^[A-Z0-9/-]{1,16}$. Placeholder: <doc>/<YYFY>/<seq 6 digits>, e.g.
--     INV/2627/000001 (15 chars).  -- PLACEHOLDER [VERIFY - CA]: format, prefix and padding.
--   * HSN: tax.invoice_line.hsn is NOT NULL, so the order_item.hsn snapshot is copied (not null).
--   * created_by of the ledger entry: the actor, or the seeded worker system actor (0005) when the caller passes null.
--   * customer_snapshot: name, city, state, pincode of the ship-to snapshot; no phone, no address lines (invoice PII, minimal).
--   * order.confirmed outbox payload gains 'invoice_numbers' (additive). The response body is UNCHANGED so a replay still returns
--     an identical body (replays return before any of the new code runs).
--   * Notification hook: leave to the outbox consumer of order.confirmed (customer / seller notification); nothing is sent here.
--
-- GST PLACEHOLDER: every tax component is the order_item value, which place_order sets to 0 (gst_rate_bps 0, cgst/sgst/igst 0,
-- round_off 0, taxable = line total). The invoice therefore has total = taxable. NEVER GO LIVE with this. [VERIFY - CA]
--
-- Error codes unchanged (all P0001): forbidden, not_found, invalid_input, invalid_state, reservation_expired; plus
-- invalid_input from ledger.ensure_seller_accounts.
set lock_timeout = '5s';

-- ===== ledger.ensure_seller_accounts (internal, idempotent) =====
create function ledger.ensure_seller_accounts(p_seller_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_seller_id is null then
    raise exception 'invalid_input: seller id required' using errcode = 'P0001';
  end if;
  insert into ledger.account (code, owner_type, owner_id, normal_side) values
    ('seller_payable',           'seller', p_seller_id, 'credit'),
    ('seller_receivable',        'seller', p_seller_id, 'debit'),
    ('seller_reserve',           'seller', p_seller_id, 'credit'),
    ('seller_deposit_liability', 'seller', p_seller_id, 'credit')
  on conflict do nothing;   -- the unique (code, owner_type, owner_id) nulls-not-distinct constraint is the only one that can fire
end $$;

alter function ledger.ensure_seller_accounts(uuid) owner to r_ledger;
revoke all on function ledger.ensure_seller_accounts(uuid) from public, anon, authenticated, service_role;
grant execute on function ledger.ensure_seller_accounts(uuid) to r_worker, postgres;

-- The definer of the orchestrator (postgres) reaches ledger and tax through explicit grants (same pattern as 0031 / 0009),
-- so nothing depends on role inheritance.
grant usage on schema ledger to postgres;
grant execute on function ledger.post_entry(text, text, text, timestamptz, text, text, jsonb, uuid, bigint, timestamptz) to postgres;
grant usage on schema tax to postgres;
grant execute on function tax.allocate_invoice_no(text, text, text) to postgres;

-- ===== api.confirm_cod_order_core: 0032 body + ledger entry + invoice =====
create or replace function api.confirm_cod_order_core(
  p_order_id uuid,
  p_actor    uuid,
  p_via      text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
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
           sum((oi.line_total_paise * oi.commission_rate_bps::bigint) / 10000)::bigint as commission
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
end $$;

-- Re-assert the 0032 privileges exactly: worker only, owned by the migrating role (postgres, member of every r_* role, C-25).
revoke all on function api.confirm_cod_order_core(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function api.confirm_cod_order_core(uuid, uuid, text) to r_worker, postgres;
