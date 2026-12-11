-- 0044_refund_engine
-- Source: docs/05-system-design.md D3/D8, section 16 (ledger: TWO-PHASE refund entries, "refund initiated -> confirmed by webhook"),
-- section 17 (idempotency), section 29 (late capture); docs/DBSCHEMA.md 4.1, 12 (payments.refund), 13 (ledger), 29.1 C-25.
-- Depends on 0010 (ledger.post_entry / resolve_entry_by_key), 0012 (payments.refund), 0038 (resolve_entry_by_key granted to postgres),
-- 0039 (apply_payment_captured, ledger.ensure_customer_account), 0041 (dev marker pattern, pg_cron style).
--
-- MOCK PROVIDER FIRST. This is the refund ENGINE in the database: the refund row, its pending ledger entry and the resolution of that
-- entry when the provider confirms or rejects. The provider CALL (executor job) and refund webhooks live in apps/worker.
--
-- WHAT THIS ADDS (callers: r_worker and postgres only; browsers cannot call any of it)
--   api.request_refund(intent, reason, amount, shipment, idempotency_key)   INTERNAL. Called by definer functions (cancel, reject, late
--       capture) and the worker. Under FOR UPDATE on the intent row: captured intent only, sum of live refunds + amount <= captured.
--       Inserts payments.refund (initiated) and a PENDING ledger entry 'refund:{refund_id}' (D customer_order_liability / C
--       pa_escrow_clearing), emits refund.requested.
--   api.mark_refund_pending(refund, pa_refund_id)       initiated -> pending (provider accepted the request).
--   api.apply_refund_processed(provider, pa_refund_id)  pending -> processed, ledger entry POSTED, refund.processed.
--   api.apply_refund_failed(provider, pa_refund_id, code) -> failed, ledger entry VOIDED, refund.failed; no longer counts against the cap.
--   payments.list_open_refunds(limit)                   worker feed: refunds in initiated / pending.
--   api.dev_process_mock_refunds() + cron 'dev-process-mock-refunds'   DEV ONLY (see section 5).
--   api.apply_payment_captured: ONLY the late-capture refund branch changed (see section 6).
--
-- DECISIONS where the spec is silent:
--   * Cap: captured amount = sum of the intent's captured payment attempts; counted refunds = every refund of the intent whose status is
--     not 'failed' ('manual' counts: finance owns it).
--   * Ledger sign: customer_order_liability is a credit-normal account, so D reduces what we owe the customer; pa_escrow_clearing is the
--     platform asset that received the capture, C reduces it. The entry stays PENDING until the provider confirms.
--   * A refund that never got a pa_refund_id (the provider rejected the request itself) cannot be failed through apply_refund_failed
--     (it matches by pa_refund_id). SPEC GAP, reported to the owner.
--   * Outbox: aggregate 'payment', aggregate id = the intent id (as 0039). Payloads carry ids and amounts only (no personal data).
--
-- Error codes (all P0001): invalid_input, not_found, invalid_state, refund_exceeds_captured, idempotency_conflict, dev_only.
set lock_timeout = '5s';

-- ===== 1. api.request_refund =====
create function api.request_refund(
  p_intent_id uuid, p_reason text, p_amount_paise bigint, p_shipment_id uuid default null, p_idempotency_key text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_now      timestamptz := now();
  v_system   constant uuid := '00000000-0000-7000-8000-000000000002';   -- 0005 worker system actor
  v_pi       payments.payment_intent%rowtype;
  v_ref      payments.refund%rowtype;
  v_key      text;
  v_captured bigint;
  v_counted  bigint;
  v_customer uuid;
  v_id       uuid := gen_random_uuid();
  v_jkey     text;
begin
  if p_intent_id is null or p_amount_paise is null or p_amount_paise <= 0
     or p_reason is null or p_reason not in ('cancel', 'return', 'late_capture', 'rto', 'goodwill', 'claim')
     or (p_idempotency_key is not null and length(p_idempotency_key) not between 1 and 200) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_key := coalesce(p_idempotency_key,
                    'rf_' || p_reason || '_' || p_intent_id::text || '_' || coalesce(p_shipment_id::text, 'all'));

  select * into v_pi from payments.payment_intent i where i.id = p_intent_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  -- idempotent replay (the intent lock above serialises concurrent requests for the same intent)
  select * into v_ref from payments.refund f where f.idempotency_key = v_key;
  if found then
    if v_ref.intent_id <> p_intent_id or v_ref.amount_paise <> p_amount_paise then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
    return jsonb_build_object('refund_id', v_ref.id, 'status', v_ref.status, 'amount_paise', v_ref.amount_paise, 'duplicate', true);
  end if;

  if v_pi.status <> 'captured' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'intent is ' || v_pi.status;
  end if;

  select coalesce(sum(a.amount_paise), 0)::bigint into v_captured
    from payments.payment_attempt a where a.intent_id = v_pi.id and a.status = 'captured';
  select coalesce(sum(f.amount_paise), 0)::bigint into v_counted
    from payments.refund f where f.intent_id = v_pi.id and f.status <> 'failed';
  if v_counted + p_amount_paise > v_captured then
    raise exception 'refund_exceeds_captured' using errcode = 'P0001',
      detail = 'captured ' || v_captured::text || ', already refunded or in flight ' || v_counted::text;
  end if;

  select o.customer_id into v_customer from oms."order" o where o.id = v_pi.order_id;
  if v_customer is null then
    raise exception 'not_found' using errcode = 'P0001', detail = 'order of the intent';
  end if;

  v_jkey := 'refund:' || v_id::text;
  insert into payments.refund (id, intent_id, shipment_id, reason, amount_paise, status, idempotency_key, journal_key, initiated_at)
  values (v_id, v_pi.id, p_shipment_id, p_reason, p_amount_paise, 'initiated', v_key, v_jkey, v_now);

  perform ledger.ensure_customer_account(v_customer);
  perform ledger.post_entry(
    v_jkey, 'refund', 'pending', v_now, 'refund', v_id::text,
    jsonb_build_array(
      jsonb_build_object('account', 'customer_order_liability', 'owner_id', v_customer, 'd', p_amount_paise),
      jsonb_build_object('account', 'pa_escrow_clearing', 'c', p_amount_paise)),
    v_system);

  perform platform.emit_outbox_event('payment', v_pi.id::text, 'refund.requested',
    jsonb_build_object('refund_id', v_id, 'order_id', v_pi.order_id, 'payment_intent_id', v_pi.id,
                       'amount_paise', p_amount_paise, 'reason', p_reason, 'shipment_id', p_shipment_id), null);

  return jsonb_build_object('refund_id', v_id, 'status', 'initiated', 'amount_paise', p_amount_paise, 'duplicate', false);
end $$;

revoke all on function api.request_refund(uuid, text, bigint, uuid, text) from public, anon, authenticated, service_role;
grant execute on function api.request_refund(uuid, text, bigint, uuid, text) to r_worker, postgres;

-- ===== 2. api.mark_refund_pending =====
create function api.mark_refund_pending(p_refund_id uuid, p_pa_refund_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_intent uuid;
  v_ref    payments.refund%rowtype;
begin
  if p_refund_id is null or p_pa_refund_id is null or length(p_pa_refund_id) not between 1 and 200 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select f.intent_id into v_intent from payments.refund f where f.id = p_refund_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform 1 from payments.payment_intent i where i.id = v_intent for update;      -- lock order: intent, then refund
  select * into v_ref from payments.refund f where f.id = p_refund_id for update;

  if v_ref.pa_refund_id is not null and v_ref.pa_refund_id = p_pa_refund_id then
    return jsonb_build_object('refund_id', v_ref.id, 'status', v_ref.status);      -- idempotent replay (also after the webhook raced us)
  end if;
  if v_ref.status <> 'initiated' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'refund is ' || v_ref.status;
  end if;
  if exists (select 1 from payments.refund f where f.pa_refund_id = p_pa_refund_id and f.id <> v_ref.id) then
    raise exception 'idempotency_conflict' using errcode = 'P0001', detail = 'pa_refund_id belongs to another refund';
  end if;

  update payments.refund set status = 'pending', pa_refund_id = p_pa_refund_id, version = version + 1 where id = v_ref.id;
  return jsonb_build_object('refund_id', v_ref.id, 'status', 'pending');
end $$;

revoke all on function api.mark_refund_pending(uuid, text) from public, anon, authenticated, service_role;
grant execute on function api.mark_refund_pending(uuid, text) to r_worker, postgres;

-- ===== 3. api.apply_refund_processed =====
create function api.apply_refund_processed(p_provider text, p_pa_refund_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_system constant uuid := '00000000-0000-7000-8000-000000000002';
  v_rid    uuid;
  v_iid    uuid;
  v_pi     payments.payment_intent%rowtype;
  v_ref    payments.refund%rowtype;
begin
  if p_provider is null or length(p_provider) not between 1 and 64
     or p_pa_refund_id is null or length(p_pa_refund_id) not between 1 and 200 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select f.id, f.intent_id into v_rid, v_iid
    from payments.refund f join payments.payment_intent i on i.id = f.intent_id
   where f.pa_refund_id = p_pa_refund_id and i.pa_provider = p_provider;
  if not found then
    return jsonb_build_object('result', 'ignored', 'refund_id', null);
  end if;
  select * into v_pi from payments.payment_intent i where i.id = v_iid for update;   -- lock order: intent, then refund
  select * into v_ref from payments.refund f where f.id = v_rid for update;

  if v_ref.status = 'processed' then
    return jsonb_build_object('result', 'duplicate', 'refund_id', v_ref.id);
  end if;
  if v_ref.status not in ('initiated', 'pending') then
    return jsonb_build_object('result', 'ignored', 'refund_id', v_ref.id);          -- failed / manual: not resurrected by a late event
  end if;

  update payments.refund set status = 'processed', processed_at = now(), version = version + 1 where id = v_ref.id;
  perform ledger.resolve_entry_by_key(coalesce(v_ref.journal_key, 'refund:' || v_ref.id::text), 'posted', v_system);
  perform platform.emit_outbox_event('payment', v_pi.id::text, 'refund.processed',
    jsonb_build_object('refund_id', v_ref.id, 'order_id', v_pi.order_id, 'payment_intent_id', v_pi.id,
                       'amount_paise', v_ref.amount_paise, 'reason', v_ref.reason, 'shipment_id', v_ref.shipment_id), null);
  return jsonb_build_object('result', 'processed', 'refund_id', v_ref.id);
end $$;

revoke all on function api.apply_refund_processed(text, text) from public, anon, authenticated, service_role;
grant execute on function api.apply_refund_processed(text, text) to r_worker, postgres;

-- ===== 4. api.apply_refund_failed =====
create function api.apply_refund_failed(p_provider text, p_pa_refund_id text, p_failure_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_system constant uuid := '00000000-0000-7000-8000-000000000002';
  v_rid    uuid;
  v_iid    uuid;
  v_pi     payments.payment_intent%rowtype;
  v_ref    payments.refund%rowtype;
begin
  if p_provider is null or length(p_provider) not between 1 and 64
     or p_pa_refund_id is null or length(p_pa_refund_id) not between 1 and 200
     or (p_failure_code is not null and length(p_failure_code) > 100) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select f.id, f.intent_id into v_rid, v_iid
    from payments.refund f join payments.payment_intent i on i.id = f.intent_id
   where f.pa_refund_id = p_pa_refund_id and i.pa_provider = p_provider;
  if not found then
    return jsonb_build_object('result', 'ignored', 'refund_id', null);
  end if;
  select * into v_pi from payments.payment_intent i where i.id = v_iid for update;
  select * into v_ref from payments.refund f where f.id = v_rid for update;

  if v_ref.status = 'failed' then
    return jsonb_build_object('result', 'duplicate', 'refund_id', v_ref.id);
  end if;
  if v_ref.status not in ('initiated', 'pending') then
    return jsonb_build_object('result', 'ignored', 'refund_id', v_ref.id);          -- processed / manual: money already moved
  end if;

  update payments.refund set status = 'failed', version = version + 1 where id = v_ref.id;
  perform ledger.resolve_entry_by_key(coalesce(v_ref.journal_key, 'refund:' || v_ref.id::text), 'voided', v_system);
  perform platform.emit_outbox_event('payment', v_pi.id::text, 'refund.failed',
    jsonb_build_object('refund_id', v_ref.id, 'order_id', v_pi.order_id, 'payment_intent_id', v_pi.id,
                       'amount_paise', v_ref.amount_paise, 'reason', v_ref.reason, 'failure_code', p_failure_code), null);
  return jsonb_build_object('result', 'failed', 'refund_id', v_ref.id);
end $$;

revoke all on function api.apply_refund_failed(text, text, text) from public, anon, authenticated, service_role;
grant execute on function api.apply_refund_failed(text, text, text) to r_worker, postgres;

-- ===== payments.list_open_refunds (worker feed; read only) =====
create function payments.list_open_refunds(p_limit int default 50) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_out jsonb;
begin
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'refund_id', x.id, 'intent_id', x.intent_id, 'provider', x.pa_provider,
           'provider_payment_id', x.pa_payment_id, 'amount_paise', x.amount_paise, 'status', x.status,
           'pa_refund_id', x.pa_refund_id, 'idempotency_key', x.idempotency_key, 'initiated_at', x.initiated_at)
         order by x.initiated_at, x.id), '[]'::jsonb)
    into v_out
    from (select f.id, f.intent_id, i.pa_provider, a.pa_payment_id, f.amount_paise, f.status, f.pa_refund_id,
                 f.idempotency_key, f.initiated_at
            from payments.refund f
            join payments.payment_intent i on i.id = f.intent_id
            left join lateral (select a2.pa_payment_id from payments.payment_attempt a2
                                where a2.intent_id = i.id and a2.status = 'captured'
                                order by a2.captured_at, a2.id limit 1) a on true
           where f.status in ('initiated', 'pending')
           order by f.initiated_at, f.id
           limit p_limit) x;
  return v_out;
end $$;

alter function payments.list_open_refunds(int) owner to r_payments;
revoke all on function payments.list_open_refunds(int) from public, anon, authenticated, service_role;
grant execute on function payments.list_open_refunds(int) to r_worker, postgres;

-- ===== 5. api.dev_process_mock_refunds (DEV ONLY) + pg_cron =====
-- !!! DEV ONLY. DROP THIS FUNCTION AND UNSCHEDULE THE JOB BEFORE PRODUCTION (owner: log it in docs/DBSCHEMA.md 29.1) !!!
--   select cron.unschedule('dev-process-mock-refunds'); drop function api.dev_process_mock_refunds();
-- Why: on the MOCK provider nothing confirms a refund (no provider, no webhook). So that the dev environment and browser tests can
-- complete mock refunds without the worker, this function takes refunds of MOCK intents older than 20 seconds (initiated -> pending
-- with pa_refund_id 'mock_rf_{refund_id}' -> processed), through the SAME functions the real worker/webhook path uses.
-- Guard: refuses (dev_only) unless platform.config_value has key 'env.name', scope 'global', value "dev", valid now (same marker as
-- api.dev_simulate_payment, 0041). The cron command below checks the marker first and returns 0 without it, so the job never raises on a
-- database that has no marker, and does nothing there.
create function api.dev_process_mock_refunds() returns int
language plpgsql security definer set search_path = '' as $$
declare
  r     record;
  v_pa  text;
  v_res jsonb;
  v_n   int := 0;
begin
  if not exists (select 1 from platform.config_value c
                  where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()) then
    raise exception 'dev_only' using errcode = 'P0001';
  end if;
  for r in
    select f.id, f.pa_refund_id
      from payments.refund f join payments.payment_intent i on i.id = f.intent_id
     where i.pa_provider = 'mock' and f.status in ('initiated', 'pending')
       and f.initiated_at < now() - interval '20 seconds'
     order by f.initiated_at, f.id
     limit 100
  loop
    begin
      v_pa := coalesce(r.pa_refund_id, 'mock_rf_' || r.id::text);
      if r.pa_refund_id is null then
        perform api.mark_refund_pending(r.id, v_pa);
      end if;
      v_res := api.apply_refund_processed('mock', v_pa);
      if v_res ->> 'result' = 'processed' then
        v_n := v_n + 1;
      end if;
    exception when sqlstate 'P0001' then
      null;      -- one bad refund must not stop the others; the subtransaction is rolled back
    end;
  end loop;
  return v_n;
end $$;

revoke all on function api.dev_process_mock_refunds() from public, anon, authenticated, service_role;
grant execute on function api.dev_process_mock_refunds() to r_worker, postgres;

-- cron.schedule by name replaces an existing job, so a rerun is safe (same style as 0009 / 0041).
select cron.schedule('dev-process-mock-refunds', '* * * * *',
  $$select case when exists (select 1 from platform.config_value c where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()) then api.dev_process_mock_refunds() else 0 end$$);

-- ===== 6. api.apply_payment_captured: late-capture refund goes through api.request_refund =====
-- Body copied from 0039 UNCHANGED except the "cannot honour the order" branch. Signature, owner and grants are those of 0039.
--   before: INSERT INTO payments.refund (status 'initiated', key 'refund:{attempt}:late') ON CONFLICT DO NOTHING, no ledger entry,
--           then emit refund.requested (payload order_id, payment_intent_id, payment_id, amount_paise, reason).
--   now:    after payment.captured is emitted, PERFORM api.request_refund(intent, 'late_capture', amount, null, 'refund:{attempt}:late').
--           Same key, same status 'initiated', same single refund.requested event (now emitted by request_refund; its payload has
--           refund_id, order_id, payment_intent_id, amount_paise, reason, shipment_id and no payment_id), PLUS the pending ledger entry.

create or replace function api.apply_payment_captured(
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
    perform platform.emit_outbox_event('payment', v_pi.id::text, 'payment.captured',
      jsonb_build_object('order_id', v_order.id, 'payment_intent_id', v_pi.id, 'payment_id', v_att.id, 'amount_paise', p_amount_paise,
                         'provider', p_provider, 'late', true, 'order_confirmed', false), null);
    -- 0044: the refund (row + pending ledger entry + refund.requested) is created by api.request_refund; same idempotency key as 0039.
    perform api.request_refund(v_pi.id, 'late_capture', p_amount_paise, null, 'refund:' || v_att.id::text || ':late');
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

-- ===== 7. Backfill: refunds created by the old late-capture code have no ledger entry =====
-- Refund rows still 'initiated' with no journal_key get their pending ledger entry once. Idempotent: journal_key is set afterwards, and
-- ledger.post_entry is itself keyed ('refund:{id}'), so a rerun changes nothing.
do $$
declare
  r        record;
  v_system constant uuid := '00000000-0000-7000-8000-000000000002';
begin
  for r in
    select f.id, f.amount_paise, o.customer_id
      from payments.refund f
      join payments.payment_intent i on i.id = f.intent_id
      join oms."order" o on o.id = i.order_id
     where f.status = 'initiated' and f.journal_key is null
     order by f.initiated_at, f.id
  loop
    perform ledger.ensure_customer_account(r.customer_id);
    perform ledger.post_entry(
      'refund:' || r.id::text, 'refund', 'pending', now(), 'refund', r.id::text,
      jsonb_build_array(
        jsonb_build_object('account', 'customer_order_liability', 'owner_id', r.customer_id, 'd', r.amount_paise),
        jsonb_build_object('account', 'pa_escrow_clearing', 'c', r.amount_paise)),
      v_system);
    update payments.refund set journal_key = 'refund:' || r.id::text where id = r.id;
  end loop;
end $$;
