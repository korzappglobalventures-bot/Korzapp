-- 0295_cancel_fee_prepaid (DBSCHEMA C-295; client decision 2026-12-31; plan docs/CANCELLATION-FEE-PLAN.md, slice 2)
-- Slice 2: the repeat-cancellation fee on a PREPAID order cancelled after the seller accepted. The fee is taken out of the refund; the customer gets back
-- (amount still refundable - fee) and the fee stays with the platform.
--   * parties.cancel_fee_quote and api.cancel_my_order_after_accept (0294 text, the latest) now also accept a paid prepaid order (confirmed, a captured
--     intent). Still refused: made-to-order items and items with customisation (work may have started: [TBD, client]), anything past seller_accepted.
--   * Prepaid cancel: the captured intent is locked, what is still refundable is computed as api.cancel_my_order does (0183), the refund is
--     api.request_refund(intent, 'cancel', refundable - fee), and the retained fee is booked at once, posted:
--         D customer_order_liability (the customer) / C cancellation_fee_revenue (platform), kind 'fee', key cancelfee:{order}.
--     New ledger account cancellation_fee_revenue (platform, credit). If the refundable amount is not more than the fee, nothing is refunded and the whole
--     refundable amount is retained only up to the fee the customer accepted (the quote never exceeds the delivery fee, so this is a corner case that is refused
--     with invalid_state instead).
--   * oms.cancellation_fee rows are written as in 0294 (status owed for COD; for prepaid the status is 'collected' because it is kept out of the refund).
-- NOT BUILT: GST / tax on the fee [VERIFY - CA], the COD debt at checkout (slice 3), privacy hooks, seller and admin views, made-to-order.
-- A replaced function starts from its LATEST text (0294).
set lock_timeout = '5s';

-- ===== ledger account =====
do $$
declare v_def text; v_codes text[];
begin
  select pg_get_constraintdef(c.oid) into v_def from pg_constraint c where c.conrelid = 'ledger.account'::regclass and c.conname = 'account_code_check';
  if v_def is null then raise exception '0295: ledger.account.account_code_check not found'; end if;
  select array_agg(distinct t.x[1] order by t.x[1]) into v_codes from regexp_matches(v_def, '''([a-z_]+)''', 'g') as t(x);
  if not ('cancellation_fee_revenue' = any (v_codes)) then v_codes := v_codes || 'cancellation_fee_revenue'::text; end if;
  alter table ledger.account drop constraint account_code_check;
  execute format('alter table ledger.account add constraint account_code_check check (code in (%s))',
                 (select string_agg(quote_literal(x), ',' order by x) from unnest(v_codes) x));
end $$;
insert into ledger.account (code, owner_type, owner_id, normal_side) values ('cancellation_fee_revenue', 'platform', null, 'credit') on conflict do nothing;

-- ===== the quote: COD or paid prepaid =====
create or replace function parties.cancel_fee_quote(p_uid uuid, p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_o      oms."order"%rowtype;
  v_win    int := coalesce(logistics.config_int_opt('orders.cancel_fee_window_days', 1, 365), 30);
  v_free   int := coalesce(logistics.config_int_opt('orders.cancel_fee_free_cancels', 0, 100), 2);
  v_prior  int;
  v_acc    int;
  v_live   int;
  v_fee    bigint := 0;
begin
  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = p_uid;
  if not found then return null; end if;
  if v_o.status <> 'confirmed' or v_o.payment_method not in ('cod', 'prepaid') then return null; end if;
  if v_o.payment_method = 'prepaid' and not exists (select 1 from payments.payment_intent i where i.order_id = v_o.id and i.status in ('captured', 'refunded_partial')) then
    return null;                                                      -- not paid (yet): the free cancel of 0042 / 0045 is the path
  end if;
  select count(*) filter (where s.status = 'seller_accepted'), count(*)
    into v_acc, v_live
    from oms.shipment s where s.order_id = v_o.id and s.status <> 'cancelled';
  if v_acc = 0 or v_live = 0
     or exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status not in ('cancelled', 'confirmed', 'seller_accepted')) then
    return null;
  end if;
  if exists (select 1 from oms.shipment s join oms.shipment_item si on si.shipment_id = s.id join oms.order_item oi on oi.id = si.order_item_id
              where s.order_id = v_o.id and s.status <> 'cancelled'
                and (oi.stock_type = 'made_to_order' or oi.customisation_values <> '{}'::jsonb)) then
    return null;
  end if;
  if exists (select 1 from payments.refund r join payments.payment_intent pi on pi.id = r.intent_id
              where pi.order_id = v_o.id and r.status in ('initiated', 'pending')) then
    return null;
  end if;
  select count(distinct s.order_id)::int into v_prior
    from oms.cancellation c join oms.shipment s on s.id = c.shipment_id join oms."order" o on o.id = s.order_id
   where o.customer_id = p_uid and c.cancelled_by = 'customer' and o.id <> v_o.id and c.created_at >= now() - make_interval(days => v_win);
  if v_prior >= v_free then
    select coalesce(sum(s.delivery_fee_paise), 0)::bigint into v_fee
      from oms.shipment s where s.order_id = v_o.id and s.status = 'seller_accepted';
  end if;
  return jsonb_build_object('fee_paise', v_fee, 'prior_cancels', v_prior, 'free_cancels', v_free, 'window_days', v_win,
                            'payment_method', v_o.payment_method);
end $$;

-- ===== the cancel =====
create or replace function api.cancel_my_order_after_accept(p_order_id uuid, p_reason text default null, p_accept_fee_paise bigint default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_system constant uuid := '00000000-0000-7000-8000-000000000002';
  v_reason text := nullif(btrim(p_reason), '');
  v_o      oms."order"%rowtype;
  v_q      jsonb;
  v_fee    bigint;
  v_s      record;
  v_res    record;
  v_ids    jsonb := '[]'::jsonb;
  v_one    bigint;
  v_pi     payments.payment_intent%rowtype;
  v_refunded bigint := 0;
  v_amt    bigint := 0;
  v_rf     jsonb;
  v_rf_id  uuid := null;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_order_id is null or (p_reason is not null and length(v_reason) > 200) or (p_accept_fee_paise is not null and p_accept_fee_paise < 0) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = v_uid for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_o.status = 'cancelled' then
    if exists (select 1 from oms.cancellation c join oms.shipment s on s.id = c.shipment_id where s.order_id = v_o.id and c.cancelled_by = 'customer') then
      return jsonb_build_object('order_id', v_o.id, 'status', 'cancelled');           -- replay: nothing written
    end if;
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order is already cancelled';
  end if;

  perform 1 from oms.shipment s where s.order_id = v_o.id order by s.id for update;
  if v_o.payment_method = 'prepaid' then
    -- the captured intent is locked (the lock api.request_refund takes) before the quote reads it
    select * into v_pi from payments.payment_intent i
     where i.order_id = v_o.id and i.status in ('captured', 'refunded_partial') order by i.created_at desc, i.id limit 1 for update;
  end if;
  v_q := parties.cancel_fee_quote(v_uid, v_o.id);
  if v_q is null then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'the order cannot be cancelled after the seller accepted';
  end if;
  v_fee := (v_q ->> 'fee_paise')::bigint;
  if v_fee > 0 and p_accept_fee_paise is distinct from v_fee then
    raise exception 'cancel_fee_not_accepted' using errcode = 'P0001';
  end if;

  if v_o.payment_method = 'prepaid' then
    select coalesce(sum(f.amount_paise), 0)::bigint into v_refunded
      from payments.refund f where f.intent_id = v_pi.id and f.status <> 'failed' and f.attempt_id is null;
    v_amt := v_pi.amount_paise - v_refunded;
    if v_fee >= v_amt and v_fee > 0 then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'the fee is not smaller than the refundable amount';
    end if;
  end if;

  perform 1 from inventory.reservation r where r.order_id = v_o.id order by r.sku_id, r.location_id, r.id for update;
  for v_res in select r.id from inventory.reservation r where r.order_id = v_o.id order by r.sku_id, r.location_id, r.id loop
    perform inventory.release(v_res.id);
  end loop;

  if v_o.payment_method = 'prepaid' and v_amt - v_fee > 0 then
    begin
      v_rf := api.request_refund(v_pi.id, 'cancel', v_amt - v_fee, null, 'rf_cancel_' || v_o.id::text);
    exception when sqlstate 'P0001' then
      if sqlerrm like 'refund_exceeds_captured%' then
        raise exception 'invalid_state' using errcode = 'P0001', detail = 'refund exceeds the captured amount';
      end if;
      raise;
    end;
    v_rf_id := (v_rf ->> 'refund_id')::uuid;
  end if;
  if v_o.payment_method = 'prepaid' and v_fee > 0 then
    -- the retained fee leaves the customer's liability for the platform's revenue (posted: it is final)
    perform ledger.ensure_customer_account(v_uid);
    perform ledger.post_entry('cancelfee:' || v_o.id::text, 'fee', 'posted', now(), 'order', v_o.id::text,
      jsonb_build_array(jsonb_build_object('account', 'customer_order_liability', 'owner_id', v_uid, 'd', v_fee),
                        jsonb_build_object('account', 'cancellation_fee_revenue', 'c', v_fee)),
      v_system);
  end if;

  for v_s in
    select s.id, s.seller_id, s.status, s.delivery_fee_paise from oms.shipment s
     where s.order_id = v_o.id and s.status in ('confirmed', 'seller_accepted') order by s.id
  loop
    if v_o.payment_method = 'cod' then
      begin
        perform ledger.resolve_entry_by_key('cod_pending:' || v_s.id::text, 'voided', v_uid);
      exception when sqlstate 'P0001' then
        if sqlerrm not like 'not_found: key%' then raise; end if;
      end;
    end if;
    update oms.shipment set status = 'cancelled', version = version + 1 where id = v_s.id;
    insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
    values (v_s.id, v_s.status, 'cancelled', v_uid, 'customer', v_reason, 'rpc', jsonb_build_object('seller_id', v_s.seller_id, 'after_accept', v_s.status = 'seller_accepted'));
    insert into oms.cancellation (id, shipment_id, cancelled_by, reason_code, reason_text, stock_released, refund_id, seller_penalty)
    values (gen_random_uuid(), v_s.id, 'customer', 'customer_cancelled', v_reason, true, v_rf_id, false);
    v_one := case when v_s.status = 'seller_accepted' and (v_q ->> 'prior_cancels')::int >= (v_q ->> 'free_cancels')::int then v_s.delivery_fee_paise else 0 end;
    if v_one > 0 then
      insert into oms.cancellation_fee (order_id, shipment_id, customer_id, amount_paise, status)
      values (v_o.id, v_s.id, v_uid, v_one, case when v_o.payment_method = 'prepaid' then 'collected' else 'owed' end);
    end if;
    v_ids := v_ids || to_jsonb(v_s.id::text);
  end loop;

  update oms."order" set status = 'cancelled', version = version + 1 where id = v_o.id;
  update payments.payment_intent set status = 'expired', version = version + 1 where order_id = v_o.id and status in ('created', 'pending');

  perform platform.emit_outbox_event(
    'order', v_o.id::text, 'order.cancelled',
    jsonb_build_object('order_id', v_o.id, 'order_no', v_o.order_no, 'cancelled_by', 'customer', 'previous_status', v_o.status,
                       'payment_method', v_o.payment_method, 'shipment_ids', v_ids, 'stock_released', true, 'after_accept', true, 'fee_paise', v_fee),
    v_uid);
  return jsonb_build_object('order_id', v_o.id, 'status', 'cancelled', 'fee_paise', v_fee, 'refund_paise', greatest(v_amt - v_fee, 0));
end $$;
