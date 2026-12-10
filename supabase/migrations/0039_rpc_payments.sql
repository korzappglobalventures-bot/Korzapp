-- 0039_rpc_payments
-- Source: docs/05-system-design.md D8 ("Payments never posts money itself"), section 16 (ledger), section 28 steps 3-5 (payment order,
-- webhook, capture), section 29 (late capture, debited-no-webhook); docs/DBSCHEMA.md 4.1 (idempotency), 4.7, 12 (payments), 13.7 A
-- (capture entry), 21.6 (platform.idempotency_key), 29.1 C-25 (orchestrators are definer-owned by the migrating role).
-- Depends on 0009 (inventory), 0010 (ledger), 0011-0013 (oms, payments, tax), 0014 (shipment pending_payment -> confirmed edge),
-- 0031/0032/0035 (place_order and the COD confirmation this file mirrors).
--
-- MOCK PROVIDER ONLY. No real payment-aggregator keys or API shapes. provider = platform.config_value 'payments.pa_provider' when an
-- approved global string row is in force, else 'mock' (the column default 'cashfree' is [VERIFY - vendor] and is never used here).
-- A provider other than 'mock' raises provider_not_supported: the real adapter must create the PA order and store its id.
--
-- WHAT THIS ADDS
--   api.create_payment_intent(order, idempotency_key)   customer. Intent for the caller's own prepaid pending_payment order.
--   payments.record_webhook_event(...)                  worker only. Dedupe through webhook_event_key. Signature is verified by the
--                                                       worker (never here); only the RESULT is recorded.
--   payments.mark_webhook_event(id, status)             worker only. status / processed_at / attempts (the only mutable columns).
--   payments.list_open_intents(min_age_minutes, limit)  worker only. Feeds the "debited, no webhook" polling job (05 s29).
--   api.apply_payment_captured(...)                     worker only. Capture -> confirm (or late-capture refund path).
--   api.apply_payment_failed(...)                       worker only. Attempt failed, intent failed, order untouched.
--   ledger.ensure_customer_account(user_id)             internal. customer_order_liability is per customer (DBSCHEMA 13.7 A), not seeded.
--
-- REUSED vs DUPLICATED (apply_payment_captured vs api.confirm_cod_order_core, 0032/0035): api.confirm_cod_order_core is COD-only by
-- design (raises invalid_state for a prepaid order and posts the COD commission receivable), so it cannot be called, and changing it
-- would change 0032/0035 behaviour. The confirmation steps (commit reservations, shipment pending_payment -> confirmed + event, order
-- confirmed, one invoice per shipment with the 0035 placeholder number format, outbox order.confirmed) are therefore DUPLICATED here,
-- minus the COD receivable entry (prepaid commission is recognised at delivery, 05 s16) plus the capture entry. Reused unchanged:
-- inventory.commit / release / reserve, ledger.post_entry, tax.allocate_invoice_no, platform.emit_outbox_event.
--
-- DECISIONS where the spec is silent, [TBD] or [VERIFY]:
--   * place_order is NOT extended: it still raises payment_method_not_supported for 'prepaid' (0031). create_payment_intent works on
--     any prepaid pending_payment order with held reservations (tests build one by converting a placed COD order). FOLLOW-UP: a
--     prepaid branch in place_order (no COD gate, shipment payment_method prepaid, cod_amount 0, no made-to-order restriction).
--   * Intent: one per order (idempotency_key 'pi:{order_id}', DBSCHEMA 12). expires_at = the order's expires_at (the 15 minute hold
--     taken by place_order). A failed intent is reopened (status created, NEW pa_order_id) by a later create_payment_intent call while
--     the order is still pending_payment and unexpired: retry-after-failure semantics are [VERIFY - vendor].
--   * pa_order_id for the mock = 'mock_order_' + 32 hex chars generated here.
--   * AMOUNT MISMATCH is returned, not raised: result 'amount_mismatch'. A raise would roll back the evidence. What persists: a
--     payment_attempt row (status failed, failure_code amount_mismatch, the amount PA reported) and outbox 'payment.amount_mismatch'
--     (finance ticket). The intent, order, stock and ledger do not change. There is no 'flagged' intent status in the DDL.
--   * DUPLICATE PAYMENT (a second, different payment id against an intent that already has a capture): result 'duplicate_capture',
--     attempt row failed / duplicate_capture, outbox 'payment.duplicate_capture' (one_capture_per_intent forbids a second capture row).
--     The refund of that duplicate is a finance action, not automatic.
--   * LATE CAPTURE (05 s29): order payment_expired, or pending_payment whose reservations are expired/released/missing. Any still-held
--     reservation of the order is released, then every order line is re-reserved with key 'late:{pa_payment_id}:{sku}:{location}'
--     (location rule as place_order: the seller's active warehouse with the most available stock) and committed in the same
--     transaction. Success -> normal confirmation. Failure (out_of_stock or no warehouse) -> money is still captured: attempt captured,
--     capture ledger entry posted, order cancelled_late_capture, refund row 'refund:{attempt_id}:late' (reason late_capture, status
--     'initiated': the DDL status set has no 'requested'), outbox payment.captured + refund.requested + order.cancelled_late_capture.
--     An order that is already cancelled/closed takes the same refund path (status left as is, no second order.cancelled event).
--     Refund EXECUTION (PA call, journal) is not built.
--   * {payment_id} in 'capture:{payment_id}' and 'refund:{payment_id}:late' is payments.payment_attempt.id (Korza id, stable).
--   * Ledger: D pa_escrow_clearing (platform) / C customer_order_liability (owner = the customer), kind 'capture', status posted,
--     source payment_attempt, created_by the 0005 worker system actor. The customer account is created lazily (not in the 0014 seed).
--   * Shipment edge pending_payment -> confirmed is the same 0014 edge as COD; event reason 'payment_captured', source 'worker',
--     actor_role 'system'. A shipment in any other status raises invalid_state and nothing changes.
--   * Invoice: issued at confirmation like COD (0035), same placeholder doc type / number format / zero GST. [VERIFY - CA]
--   * Unknown instrument (p_method outside upi/card/netbanking/wallet) is stored as null rather than rejecting a real payment.
--   * Outbox: aggregate 'payment' for payment.* / refund.*, aggregate 'order' for order.* (so aggregate_seq stays per aggregate).
--
-- GST PLACEHOLDER (C-25/C-27): all tax components come from order_item and are 0. NEVER GO LIVE with this. [VERIFY - CA]
--
-- Error codes (all P0001): not_authenticated, invalid_input, not_found, invalid_state, order_expired, idempotency_conflict,
-- provider_not_supported. Business outcomes returned in `result`: captured, cancelled_late_capture, amount_mismatch,
-- duplicate_capture, failed, ignored.
set lock_timeout = '5s';

grant usage on schema payments to r_worker, postgres;   -- worker calls payments.* by name; the orchestrators (postgres) read the tables

-- ===== ledger.ensure_customer_account (internal, idempotent) =====
create function ledger.ensure_customer_account(p_customer_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_customer_id is null then
    raise exception 'invalid_input: customer id required' using errcode = 'P0001';
  end if;
  insert into ledger.account (code, owner_type, owner_id, normal_side)
  values ('customer_order_liability', 'customer', p_customer_id, 'credit')
  on conflict do nothing;
end $$;

alter function ledger.ensure_customer_account(uuid) owner to r_ledger;
revoke all on function ledger.ensure_customer_account(uuid) from public, anon, authenticated, service_role;
grant execute on function ledger.ensure_customer_account(uuid) to r_worker, postgres;

-- ===== payments.record_webhook_event =====
-- The dedupe key is claimed ONLY for a verified event: an attacker who sends a forged body with a real event id must not be able to
-- make the genuine event look like a duplicate. An unverified event is stored (evidence) with status 'ignored' and no key.
create function payments.record_webhook_event(
  p_provider text, p_event_id text, p_event_type text, p_signature_ok boolean, p_payload jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rows int;
  v_id   bigint;
begin
  if p_provider is null or length(p_provider) not between 1 and 64
     or p_event_id is null or length(p_event_id) not between 1 and 200
     or p_event_type is null or length(p_event_type) not between 1 and 100
     or p_signature_ok is null or p_payload is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  if not p_signature_ok then
    insert into payments.webhook_event (provider, event_id, event_type, signature_ok, payload, status, processed_at)
    values (p_provider, p_event_id, p_event_type, false, p_payload, 'ignored', now())
    returning id into v_id;
    return jsonb_build_object('duplicate', false, 'signature_ok', false, 'webhook_event_id', v_id);
  end if;

  insert into payments.webhook_event_key (provider, event_id, received_at)
  values (p_provider, p_event_id, now())
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return jsonb_build_object('duplicate', true);
  end if;

  insert into payments.webhook_event (provider, event_id, event_type, signature_ok, payload)
  values (p_provider, p_event_id, p_event_type, true, p_payload)
  returning id into v_id;
  return jsonb_build_object('duplicate', false, 'signature_ok', true, 'webhook_event_id', v_id);
end $$;

alter function payments.record_webhook_event(text, text, text, boolean, jsonb) owner to r_payments;
revoke all on function payments.record_webhook_event(text, text, text, boolean, jsonb) from public, anon, authenticated, service_role;
grant execute on function payments.record_webhook_event(text, text, text, boolean, jsonb) to r_worker, postgres;

-- ===== payments.mark_webhook_event =====
create function payments.mark_webhook_event(p_webhook_event_id bigint, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_webhook_event_id is null or p_status is null or p_status not in ('processed', 'ignored', 'failed') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  update payments.webhook_event
     set status = p_status, processed_at = now(), attempts = attempts + 1
   where id = p_webhook_event_id;
end $$;

alter function payments.mark_webhook_event(bigint, text) owner to r_payments;
revoke all on function payments.mark_webhook_event(bigint, text) from public, anon, authenticated, service_role;
grant execute on function payments.mark_webhook_event(bigint, text) to r_worker, postgres;

-- ===== payments.list_open_intents (polling job input) =====
create function payments.list_open_intents(p_min_age_minutes int, p_limit int default 100)
returns table (intent_id uuid, order_id uuid, provider text, provider_order_id text, amount_paise bigint, age_minutes int)
language plpgsql security definer set search_path = '' as $$
begin
  if p_min_age_minutes is null or p_min_age_minutes < 0 or p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  return query
    select i.id, i.order_id, i.pa_provider, i.pa_order_id, i.amount_paise,
           (extract(epoch from (now() - i.created_at)) / 60)::int
      from payments.payment_intent i
     where i.status in ('created', 'pending') and i.pa_order_id is not null
       and i.created_at <= now() - (p_min_age_minutes * interval '1 minute')
     order by i.created_at
     limit p_limit;
end $$;

alter function payments.list_open_intents(int, int) owner to r_payments;
revoke all on function payments.list_open_intents(int, int) from public, anon, authenticated, service_role;
grant execute on function payments.list_open_intents(int, int) to r_worker, postgres;

-- ===== api.create_payment_intent =====
create function api.create_payment_intent(p_order_id uuid, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_now       timestamptz := now();
  v_scope     text;
  v_hash      bytea;
  v_rows      int;
  v_old_hash  bytea;
  v_order     oms."order"%rowtype;
  v_pi        payments.payment_intent%rowtype;
  v_provider  text := 'mock';
  v_pa_id     text;
  v_response  jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 1 and 128 or p_order_id is null then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'order id and an idempotency key of 1-128 characters are required';
  end if;

  -- own order only; another customer's order and a missing order give the same answer
  select * into v_order from oms."order" o where o.id = p_order_id and o.customer_id = v_uid for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_order.payment_method <> 'prepaid' or v_order.status <> 'pending_payment' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order is ' || v_order.payment_method || ' / ' || v_order.status;
  end if;
  if v_order.expires_at <= v_now then
    raise exception 'order_expired' using errcode = 'P0001';
  end if;
  if v_order.grand_total_paise <= 0 then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'nothing to pay';
  end if;

  -- idempotency (DBSCHEMA 4.1): same key + same request -> the work below is itself idempotent (one intent per order), so a replay
  -- just returns the CURRENT intent; same key + other order -> idempotency_conflict.
  v_scope := 'create_payment_intent:' || v_uid::text;
  v_hash  := sha256(convert_to(jsonb_build_object('order_id', p_order_id)::text, 'UTF8'));
  insert into platform.idempotency_key (scope, key, request_hash, locked_until)
  values (v_scope, p_idempotency_key, v_hash, v_now + interval '60 seconds')
  on conflict (scope, key) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    select k.request_hash into v_old_hash from platform.idempotency_key k where k.scope = v_scope and k.key = p_idempotency_key;
    if v_old_hash is distinct from v_hash then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
  end if;

  select c.value #>> '{}' into v_provider
    from platform.config_value c
   where c.key = 'payments.pa_provider' and c.scope = 'global' and c.approved_by is not null and c.valid @> v_now
     and jsonb_typeof(c.value) = 'string' and (c.value #>> '{}') ~ '^[a-z_]{1,32}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  v_provider := coalesce(v_provider, 'mock');
  if v_provider <> 'mock' then
    raise exception 'provider_not_supported' using errcode = 'P0001';
  end if;

  select * into v_pi from payments.payment_intent i where i.idempotency_key = 'pi:' || p_order_id::text for update;
  if not found then
    v_pa_id := 'mock_order_' || replace(gen_random_uuid()::text, '-', '');
    insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, pa_order_id, expires_at, idempotency_key)
    values (gen_random_uuid(), p_order_id, 'prepaid', v_order.grand_total_paise, 'created', v_provider, v_pa_id, v_order.expires_at,
            'pi:' || p_order_id::text)
    returning * into v_pi;
  elsif v_pi.status = 'failed' then
    v_pa_id := 'mock_order_' || replace(gen_random_uuid()::text, '-', '');
    update payments.payment_intent
       set status = 'created', pa_order_id = v_pa_id, version = version + 1
     where id = v_pi.id
    returning * into v_pi;
  end if;

  v_response := jsonb_build_object(
    'payment_intent_id', v_pi.id, 'order_id', v_pi.order_id, 'provider', v_pi.pa_provider, 'provider_order_id', v_pi.pa_order_id,
    'amount_paise', v_pi.amount_paise, 'currency', 'INR', 'status', v_pi.status, 'expires_at', v_pi.expires_at);
  update platform.idempotency_key
     set status = 'completed', response_code = 200, response_body = v_response
   where scope = v_scope and key = p_idempotency_key;
  return v_response;
end $$;

revoke all on function api.create_payment_intent(uuid, text) from public, anon, service_role;
grant execute on function api.create_payment_intent(uuid, text) to authenticated;

-- ===== api.apply_payment_failed =====
create function api.apply_payment_failed(
  p_provider text, p_provider_order_id text, p_provider_payment_id text, p_failure_code text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_pi  payments.payment_intent%rowtype;
  v_att payments.payment_attempt%rowtype;
begin
  if p_provider is null or length(p_provider) not between 1 and 64
     or p_provider_order_id is null or length(p_provider_order_id) not between 1 and 200
     or (p_provider_payment_id is not null and length(p_provider_payment_id) not between 1 and 200)
     or (p_failure_code is not null and length(p_failure_code) > 100) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select * into v_pi from payments.payment_intent i where i.pa_provider = p_provider and i.pa_order_id = p_provider_order_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_pi.status not in ('created', 'pending', 'failed') then
    return jsonb_build_object('result', 'ignored', 'order_id', v_pi.order_id, 'payment_intent_id', v_pi.id);   -- already captured / refunded / expired
  end if;

  if p_provider_payment_id is not null then
    select * into v_att from payments.payment_attempt a where a.pa_payment_id = p_provider_payment_id;
    if found then
      if v_att.intent_id <> v_pi.id then
        raise exception 'invalid_input' using errcode = 'P0001', detail = 'payment id belongs to another intent';
      end if;
      if v_att.status = 'captured' then
        return jsonb_build_object('result', 'ignored', 'order_id', v_pi.order_id, 'payment_intent_id', v_pi.id);
      end if;
      return jsonb_build_object('result', 'failed', 'order_id', v_pi.order_id, 'payment_intent_id', v_pi.id, 'payment_id', v_att.id);
    end if;
  end if;

  insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, amount_paise, failure_code)
  values (gen_random_uuid(), v_pi.id, p_provider_payment_id, 'failed', v_pi.amount_paise, p_failure_code)
  returning * into v_att;
  if v_pi.status <> 'failed' then
    update payments.payment_intent set status = 'failed', version = version + 1 where id = v_pi.id;
    perform platform.emit_outbox_event('payment', v_pi.id::text, 'payment.failed',
      jsonb_build_object('order_id', v_pi.order_id, 'payment_intent_id', v_pi.id, 'payment_id', v_att.id, 'failure_code', p_failure_code),
      null);
  end if;
  -- the order stays pending_payment: the reservation sweeper expires it (05 s29)
  return jsonb_build_object('result', 'failed', 'order_id', v_pi.order_id, 'payment_intent_id', v_pi.id, 'payment_id', v_att.id);
end $$;

revoke all on function api.apply_payment_failed(text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function api.apply_payment_failed(text, text, text, text) to r_worker, postgres;

-- ===== api.apply_payment_captured =====
create function api.apply_payment_captured(
  p_provider text, p_provider_order_id text, p_provider_payment_id text, p_amount_paise bigint, p_method text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_now        timestamptz := now();
  v_ist        timestamp   := (now() at time zone 'Asia/Kolkata');
  v_system     constant uuid := '00000000-0000-7000-8000-000000000002';   -- 0005 worker system actor
  v_pi         payments.payment_intent%rowtype;
  v_order      oms."order"%rowtype;
  v_att        payments.payment_attempt%rowtype;
  v_instrument text;
  v_total      int;
  v_bad        int;
  v_late       boolean := false;
  v_ok         boolean := true;
  v_res        record;
  v_ship       record;
  v_acc        record;
  v_s          record;
  v_loc        uuid;
  v_lines      jsonb := '[]'::jsonb;
  v_n_ship     int := 0;
  v_ship_ids   jsonb := '[]'::jsonb;
  v_seller_ids jsonb;
  v_fy_start   int;
  v_fy         text;
  v_doc        text;
  v_inv_id     uuid;
  v_seq        int;
  v_number     text;
  v_inv_nos    jsonb := '[]'::jsonb;
  v_old_status text;
begin
  -- ---------- input ----------
  if p_provider is null or length(p_provider) not between 1 and 64
     or p_provider_order_id is null or length(p_provider_order_id) not between 1 and 200
     or p_provider_payment_id is null or length(p_provider_payment_id) not between 1 and 200
     or p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_instrument := case when p_method in ('upi', 'card', 'netbanking', 'wallet') then p_method else null end;

  -- ---------- locks: order, then intent, then reservations, then shipments (same order as the COD core) ----------
  select * into v_pi from payments.payment_intent i where i.pa_provider = p_provider and i.pa_order_id = p_provider_order_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select * into v_order from oms."order" o where o.id = v_pi.order_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select * into v_pi from payments.payment_intent i where i.id = v_pi.id for update;

  -- ---------- idempotent replay ----------
  select * into v_att from payments.payment_attempt a where a.pa_payment_id = p_provider_payment_id for update;
  if found then
    if v_att.intent_id <> v_pi.id then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'payment id belongs to another intent';
    end if;
    if v_att.status = 'captured' then
      return jsonb_build_object('result', case when v_order.status = 'confirmed' then 'captured' else 'cancelled_late_capture' end,
                                'order_id', v_order.id, 'order_no', v_order.order_no, 'payment_intent_id', v_pi.id,
                                'payment_id', v_att.id, 'order_status', v_order.status);
    end if;
    if v_att.failure_code in ('amount_mismatch', 'duplicate_capture') then
      return jsonb_build_object('result', v_att.failure_code, 'order_id', v_order.id, 'payment_intent_id', v_pi.id, 'payment_id', v_att.id);
    end if;
    if v_att.status = 'reversed' then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'attempt was reversed';
    end if;
  end if;

  -- ---------- amount must equal the intent: otherwise record the evidence and change nothing else ----------
  if p_amount_paise <> v_pi.amount_paise then
    if v_att.id is null then
      insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, instrument, amount_paise, failure_code)
      values (gen_random_uuid(), v_pi.id, p_provider_payment_id, 'failed', v_instrument, p_amount_paise, 'amount_mismatch')
      returning * into v_att;
    else
      update payments.payment_attempt
         set status = 'failed', failure_code = 'amount_mismatch', amount_paise = p_amount_paise, instrument = v_instrument
       where id = v_att.id returning * into v_att;
    end if;
    perform platform.emit_outbox_event('payment', v_pi.id::text, 'payment.amount_mismatch',
      jsonb_build_object('order_id', v_pi.order_id, 'payment_intent_id', v_pi.id, 'payment_id', v_att.id,
                         'expected_paise', v_pi.amount_paise, 'received_paise', p_amount_paise), null);
    return jsonb_build_object('result', 'amount_mismatch', 'order_id', v_order.id, 'payment_intent_id', v_pi.id, 'payment_id', v_att.id);
  end if;

  -- ---------- a second payment against an intent that already has a capture ----------
  if exists (select 1 from payments.payment_attempt a
              where a.intent_id = v_pi.id and a.status = 'captured' and a.pa_payment_id is distinct from p_provider_payment_id) then
    if v_att.id is null then
      insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, instrument, amount_paise, failure_code)
      values (gen_random_uuid(), v_pi.id, p_provider_payment_id, 'failed', v_instrument, p_amount_paise, 'duplicate_capture')
      returning * into v_att;
    else
      update payments.payment_attempt set status = 'failed', failure_code = 'duplicate_capture' where id = v_att.id returning * into v_att;
    end if;
    perform platform.emit_outbox_event('payment', v_pi.id::text, 'payment.duplicate_capture',
      jsonb_build_object('order_id', v_pi.order_id, 'payment_intent_id', v_pi.id, 'payment_id', v_att.id, 'amount_paise', p_amount_paise), null);
    return jsonb_build_object('result', 'duplicate_capture', 'order_id', v_order.id, 'payment_intent_id', v_pi.id, 'payment_id', v_att.id);
  end if;

  if v_order.payment_method <> 'prepaid' or v_order.status = 'confirmed' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order is ' || v_order.payment_method || ' / ' || v_order.status;
  end if;

  -- ---------- which path: normal, late (re-reserve) or refund ----------
  v_old_status := v_order.status;
  if v_order.status = 'pending_payment' then
    select count(*)::int, (count(*) filter (where r.status not in ('held', 'committed')))::int
      into v_total, v_bad
      from (select v.status from inventory.reservation v
             where v.order_id = v_order.id
             order by v.sku_id, v.location_id, v.id
               for update) r;
    v_late := (v_total = 0 or v_bad > 0);
  elsif v_order.status = 'payment_expired' then
    v_late := true;
  else
    v_ok := false;            -- cancelled / closed / payment_failed / cancelled_late_capture: money arrived for a dead order -> refund
  end if;

  if v_ok and v_late then
    -- release whatever is still held (a partial expiry), then re-reserve every line; a failure rolls back only this block
    for v_res in select v.id from inventory.reservation v where v.order_id = v_order.id and v.status = 'held' order by v.sku_id, v.location_id, v.id loop
      perform inventory.release(v_res.id);
    end loop;
    for v_s in
      select oi.sku_id, oi.seller_id, sum(oi.qty)::int as qty
        from oms.order_item oi where oi.order_id = v_order.id group by 1, 2 order by 1
    loop
      select st.location_id into v_loc
        from inventory.stock st
        join parties.seller_warehouse w on w.id = st.location_id and w.seller_id = st.seller_id and w.active
       where st.sku_id = v_s.sku_id and st.seller_id = v_s.seller_id
       order by (st.on_hand - st.reserved) desc, st.location_id
       limit 1;
      if not found then
        v_ok := false;
        exit;
      end if;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('sku_id', v_s.sku_id, 'location_id', v_loc, 'qty', v_s.qty));
    end loop;
    if v_ok then
      begin
        perform inventory.reserve('late:' || p_provider_payment_id, v_order.id, v_lines, 15);
      exception when sqlstate 'P0001' then
        v_ok := false;        -- out_of_stock (or any stock refusal): the subtransaction is rolled back, nothing is half reserved
      end;
    end if;
  end if;

  -- ---------- attempt + intent ----------
  if v_att.id is null then
    insert into payments.payment_attempt (id, intent_id, pa_payment_id, status, instrument, amount_paise, captured_at)
    values (gen_random_uuid(), v_pi.id, p_provider_payment_id, 'captured', v_instrument, p_amount_paise, v_now)
    returning * into v_att;
  else
    update payments.payment_attempt
       set status = 'captured', instrument = v_instrument, amount_paise = p_amount_paise, captured_at = v_now, failure_code = null
     where id = v_att.id returning * into v_att;
  end if;
  update payments.payment_intent set status = 'captured', version = version + 1 where id = v_pi.id;

  -- ---------- ledger (05 s16 / s28 step 5, DBSCHEMA 13.7 A): money is in escrow whatever happens to the order ----------
  perform ledger.ensure_customer_account(v_order.customer_id);
  perform ledger.post_entry(
    'capture:' || v_att.id::text, 'capture', 'posted', v_now, 'payment_attempt', v_att.id::text,
    jsonb_build_array(
      jsonb_build_object('account', 'pa_escrow_clearing', 'd', p_amount_paise),
      jsonb_build_object('account', 'customer_order_liability', 'owner_id', v_order.customer_id, 'c', p_amount_paise)),
    v_system);

  if not v_ok then
    -- ---------- cannot honour the order: cancelled_late_capture + refund request ----------
    if v_old_status in ('pending_payment', 'payment_expired') then
      update oms."order" set status = 'cancelled_late_capture', version = version + 1 where id = v_order.id;
    end if;
    insert into payments.refund (id, intent_id, reason, amount_paise, status, idempotency_key)
    values (gen_random_uuid(), v_pi.id, 'late_capture', p_amount_paise, 'initiated', 'refund:' || v_att.id::text || ':late')
    on conflict (idempotency_key) do nothing;
    perform platform.emit_outbox_event('payment', v_pi.id::text, 'payment.captured',
      jsonb_build_object('order_id', v_order.id, 'payment_intent_id', v_pi.id, 'payment_id', v_att.id, 'amount_paise', p_amount_paise,
                         'provider', p_provider, 'late', true, 'order_confirmed', false), null);
    perform platform.emit_outbox_event('payment', v_pi.id::text, 'refund.requested',
      jsonb_build_object('order_id', v_order.id, 'payment_intent_id', v_pi.id, 'payment_id', v_att.id, 'amount_paise', p_amount_paise,
                         'reason', 'late_capture'), null);
    if v_old_status in ('pending_payment', 'payment_expired') then
      perform platform.emit_outbox_event('order', v_order.id::text, 'order.cancelled_late_capture',
        jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no, 'payment_method', 'prepaid',
                           'status', 'cancelled_late_capture'), null);
    end if;
    return jsonb_build_object('result', 'cancelled_late_capture', 'order_id', v_order.id, 'order_no', v_order.order_no,
                              'payment_intent_id', v_pi.id, 'payment_id', v_att.id,
                              'order_status', case when v_old_status in ('pending_payment', 'payment_expired') then 'cancelled_late_capture' else v_old_status end);
  end if;

  -- ---------- confirmation (mirrors api.confirm_cod_order_core, see header) ----------
  for v_res in
    select v.id from inventory.reservation v where v.order_id = v_order.id and v.status = 'held' order by v.sku_id, v.location_id, v.id
  loop
    perform inventory.commit(v_res.id, v_order.id);
  end loop;

  for v_ship in
    select s.id, s.status from oms.shipment s where s.order_id = v_order.id order by s.id for update
  loop
    v_n_ship := v_n_ship + 1;
    if v_ship.status <> 'pending_payment' then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment ' || v_ship.id::text || ' is ' || v_ship.status;
    end if;
    update oms.shipment set status = 'confirmed', version = version + 1 where id = v_ship.id;
    insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
    values (v_ship.id, 'pending_payment', 'confirmed', null, 'system', 'payment_captured', 'worker',
            jsonb_build_object('provider', p_provider, 'payment_id', v_att.id, 'late', v_late));
    v_ship_ids := v_ship_ids || to_jsonb(v_ship.id::text);
  end loop;
  if v_n_ship = 0 then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order has no shipment';
  end if;

  update oms."order" set status = 'confirmed', version = version + 1 where id = v_order.id;

  -- ---------- invoices: one per shipment, seller as issuer, 0035 placeholder numbering (GST placeholder: all components 0) ----------
  v_fy_start := extract(year from v_ist)::int - case when extract(month from v_ist) < 4 then 1 else 0 end;
  v_fy := v_fy_start::text || '-' || lpad(((v_fy_start + 1) % 100)::text, 2, '0');
  for v_acc in
    select s.id as shipment_id, s.seller_id,
           min(oi.seller_tax_id) as issuer_id, min(oi.tax_segment) as segment,
           sum(oi.taxable_value_paise)::bigint as taxable, sum(oi.cgst_paise)::bigint as cgst, sum(oi.sgst_paise)::bigint as sgst,
           sum(oi.igst_paise)::bigint as igst, sum(oi.round_off_paise)::bigint as round_off
      from oms.shipment s
      join oms.shipment_item si on si.shipment_id = s.id
      join oms.order_item oi on oi.id = si.order_item_id
     where s.order_id = v_order.id
     group by s.id, s.seller_id
     order by s.seller_id, s.id
  loop
    if not exists (select 1 from tax.invoice i where i.shipment_id = v_acc.shipment_id and i.doc_type in ('INV', 'BOS', 'SIM')) then
      v_doc := case v_acc.segment when 'A' then 'INV' when 'B' then 'BOS' else 'SIM' end;   -- PLACEHOLDER [VERIFY - CA]
      v_seq := tax.allocate_invoice_no(v_acc.issuer_id, v_doc, v_fy);
      v_number := v_doc || '/' || substr(v_fy, 3, 2) || substr(v_fy, 6, 2) || '/' || lpad(v_seq::text, 6, '0');   -- PLACEHOLDER [VERIFY - CA]
      v_inv_id := gen_random_uuid();
      insert into tax.invoice (id, issuer_id, issuer_type, seller_id, doc_type, fy, number, order_id, shipment_id, customer_snapshot,
                               place_of_supply_state, taxable_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise,
                               total_paise, status, issued_at)
      values (v_inv_id, v_acc.issuer_id, 'seller', v_acc.seller_id, v_doc, v_fy, v_number, v_order.id, v_acc.shipment_id,
              jsonb_build_object('name', v_order.ship_to ->> 'name', 'city', v_order.ship_to ->> 'city',
                                 'state_code', v_order.ship_to ->> 'state_code', 'pincode', v_order.ship_to ->> 'pincode'),
              v_order.place_of_supply_state, v_acc.taxable, v_acc.cgst, v_acc.sgst, v_acc.igst, v_acc.round_off,
              v_acc.taxable + v_acc.cgst + v_acc.sgst + v_acc.igst + v_acc.round_off, 'issued', v_now);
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

  -- ---------- outbox (D7), same transaction, no PII ----------
  select coalesce(jsonb_agg(distinct s.seller_id), '[]'::jsonb) into v_seller_ids from oms.shipment s where s.order_id = v_order.id;
  perform platform.emit_outbox_event('payment', v_pi.id::text, 'payment.captured',
    jsonb_build_object('order_id', v_order.id, 'payment_intent_id', v_pi.id, 'payment_id', v_att.id, 'amount_paise', p_amount_paise,
                       'provider', p_provider, 'late', v_late, 'order_confirmed', true), null);
  perform platform.emit_outbox_event('order', v_order.id::text, 'order.confirmed',
    jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no, 'payment_method', 'prepaid', 'status', 'confirmed',
                       'via', 'payment', 'shipment_ids', v_ship_ids, 'seller_ids', v_seller_ids, 'invoice_numbers', v_inv_nos), null);

  return jsonb_build_object('result', 'captured', 'order_id', v_order.id, 'order_no', v_order.order_no, 'payment_intent_id', v_pi.id,
                            'payment_id', v_att.id, 'order_status', 'confirmed');
end $$;

revoke all on function api.apply_payment_captured(text, text, text, bigint, text) from public, anon, authenticated, service_role;
grant execute on function api.apply_payment_captured(text, text, text, bigint, text) to r_worker, postgres;
