-- 0183_refund_razorpay_s3
-- Source: docs/RAZORPAY-PLAN.md B6 items 7 and 14, D1, D2, D3, G1, G2, G3, J "S3"; docs/05-system-design.md s16, s17, s28, s29;
-- docs/DBSCHEMA.md 4.1, 12, 13, C-183. Depends on 0010 (ledger), 0012 (payments tables), 0039 (duplicate_capture attempts), 0044 (refund engine),
-- 0045 (cancel and reject refunds), 0073 (require_finance, settlement.prepare / settlement.approve), 0118 (latest seller_reject_shipment),
-- 0132 (returns.sweep_refund_sla), 0170 (payments.provider_action).
--
-- WHAT THIS ADDS (slice S3 of the Razorpay plan: real refunds. No Razorpay call exists in this file or is needed to run it)
--   1. payments.refund columns: attempt_id (a refund of ONE payment attempt, the duplicate-payment refund), pa_payment_id (the provider payment
--      the refund is made against), wire_key (kind + 32 hex of sha256 of the action key; sent as the idempotency header AND the receipt; kept in
--      step by a trigger), call_no (a new provider call after the first one was refused for float: new key, new receipt), awaiting_float_since,
--      manual_* (the hand-made refund of the finance desk). The reason list gains 'duplicate'.
--   2. api.request_refund (0044 text) and the two callers that sum a captured intent's refunds (api.cancel_my_order 0045, api.seller_reject_shipment
--      0118, both copied from their LATEST text with ONE condition added) now count only refunds with attempt_id null: the refund of a duplicate
--      payment is a different payment and must not eat the cap of the order's own payment.
--   3. api.request_duplicate_refund(attempt) and api.duplicate_refund_candidates(limit): the refund of a second payment on an already paid intent
--      (plan G3), with its own booking and no effect on the order's books.
--   4. api.apply_refund_event(provider, event, pa_refund_id, korza_refund_id, receipt, amount, failure_code): refund.created / processed / failed
--      matched by the provider refund id, else notes.korza_refund_id, else the receipt (closes the 0044 gap: a webhook can arrive before
--      mark_refund_pending). A provider refund that FAILS goes to 'manual' (not to 'failed') except on the dev mock.
--   5. api.refund_hold_awaiting_float, api.refund_mark_manual (worker), api.refund_work_list (the executor's feed, replaces nothing:
--      payments.list_open_refunds of 0044 stays as it was).
--   6. Finance desk: api.admin_manual_refunds (list), admin_manual_refund_record (maker), admin_manual_refund_confirm (checker, a different person),
--      admin_refund_release_float. Gate: the EXISTING keys settlement.prepare and settlement.approve (AAL2 through has_permission); no new key.
--   7. returns.sweep_refund_sla (0132 text + one condition): a refund that waits for float pauses its promise timer; releasing it shifts the due time.
--
-- Error codes (all P0001): invalid_input, not_found, invalid_state, forbidden, not_authenticated, maker_checker, duplicate_reference,
-- idempotency_conflict, refund_exceeds_captured.
set lock_timeout = '5s';

-- ===== 1. columns, checks, indexes =====
alter table payments.refund
  add column attempt_id            uuid references payments.payment_attempt(id) on delete restrict,
  add column pa_payment_id         text check (pa_payment_id is null or length(pa_payment_id) between 1 and 200),
  add column wire_key              text check (wire_key is null or length(wire_key) between 10 and 36),
  add column call_no               int  not null default 1 check (call_no between 1 and 20),
  add column awaiting_float_since  timestamptz,
  add column manual_reason         text check (manual_reason is null or length(manual_reason) <= 100),
  add column manual_reference      text check (manual_reference is null or length(manual_reference) between 3 and 100),
  add column manual_note           text check (manual_note is null or length(manual_note) <= 500),
  add column manual_recorded_by    uuid,
  add column manual_recorded_at    timestamptz,
  add column manual_confirmed_by   uuid,
  add column manual_confirmed_at   timestamptz;

do $$
declare v_name text;
begin
  select c.conname into v_name from pg_constraint c
   where c.conrelid = 'payments.refund'::regclass and c.contype = 'c' and pg_get_constraintdef(c.oid) like '%late_capture%';
  if v_name is not null then
    execute format('alter table payments.refund drop constraint %I', v_name);
  end if;
end $$;
alter table payments.refund add constraint refund_reason_check
  check (reason in ('cancel', 'return', 'late_capture', 'rto', 'goodwill', 'claim', 'duplicate'));
alter table payments.refund add constraint refund_attempt_pair
  check ((attempt_id is null) = (reason <> 'duplicate'));
alter table payments.refund add constraint refund_float_only_initiated
  check (awaiting_float_since is null or status = 'initiated');
alter table payments.refund add constraint refund_manual_pair
  check ((manual_reference is null) = (manual_recorded_by is null) and (manual_reference is null) = (manual_recorded_at is null));

create unique index refund_wire_key_uq       on payments.refund (wire_key) where wire_key is not null;
create unique index refund_attempt_live_uq   on payments.refund (attempt_id) where attempt_id is not null and status <> 'failed';
create unique index refund_manual_reference_uq on payments.refund (manual_reference) where manual_reference is not null;
create index refund_manual_open_idx on payments.refund (initiated_at)
  where status = 'manual' or awaiting_float_since is not null;

-- ===== 2. wire key: kind(2) + first 32 hex of sha256(action key), the provider_action rule of 0170 =====
-- kind by reason (plan D1): rf return, rc cancel / reject / rto, rl late capture, rd duplicate payment, rg goodwill / claim.
-- The action key is the refund's business key; a second provider call (call_no > 1, after a refusal for float) appends '#n' so it has a new key and receipt.
create function payments.refund_wire_kind(p_reason text) returns text
language sql immutable set search_path = '' as $$
  select case p_reason
           when 'return' then 'rf' when 'cancel' then 'rc' when 'rto' then 'rc' when 'late_capture' then 'rl'
           when 'duplicate' then 'rd' else 'rg' end
$$;

create function payments.refund_action_key(p_key text, p_call_no int) returns text
language sql immutable set search_path = '' as $$
  select case when coalesce(p_call_no, 1) <= 1 then p_key else p_key || '#' || p_call_no::text end
$$;

create function payments.refund_wire_key(p_reason text, p_key text, p_call_no int) returns text
language sql immutable set search_path = '' as $$
  select payments.refund_wire_kind(p_reason)
         || left(encode(sha256(convert_to(payments.refund_action_key(p_key, p_call_no), 'UTF8')), 'hex'), 32)
$$;

create function payments.tg_refund_wire_key() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.wire_key := payments.refund_wire_key(new.reason, new.idempotency_key, new.call_no);
  return new;
end $$;
create trigger refund_wire_key before insert or update of call_no, reason, idempotency_key on payments.refund
  for each row execute function payments.tg_refund_wire_key();

alter function payments.refund_wire_kind(text)           owner to r_payments;
alter function payments.refund_action_key(text, int)     owner to r_payments;
alter function payments.refund_wire_key(text, text, int) owner to r_payments;
alter function payments.tg_refund_wire_key()             owner to r_payments;
revoke all on function payments.refund_wire_kind(text), payments.refund_action_key(text, int), payments.refund_wire_key(text, text, int),
  payments.tg_refund_wire_key() from public, anon, authenticated, service_role;
grant execute on function payments.refund_wire_kind(text), payments.refund_action_key(text, int), payments.refund_wire_key(text, text, int)
  to r_worker, postgres;

-- ===== 3. api.request_refund: 0044 text, with ONE change (the cap counts only refunds of the order's own payment) =====
create or replace function api.request_refund(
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
  -- 0183: the refund of a duplicate payment (attempt_id set) is a different payment; it does not use up this payment's cap
  select coalesce(sum(f.amount_paise), 0)::bigint into v_counted
    from payments.refund f where f.intent_id = v_pi.id and f.status <> 'failed' and f.attempt_id is null;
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

-- ===== 4. the duplicate-payment refund (plan G3) =====
-- A second, different payment on an intent that already has a capture is stored by 0039 as a FAILED attempt with failure_code duplicate_capture and
-- no ledger entry. The money did arrive and is owed back, so this books it (D pa_escrow_clearing / C customer_refund_payable, key dup:{attempt}),
-- records a refund of THAT payment (the refund's own pending entry is the way out: D customer_refund_payable / C pa_escrow_clearing, resolved by the
-- same apply functions as every refund) and touches nothing of the order: not its liability, not its status, not the cap of its own payment.
-- The amount is the attempt's own captured amount (the whole of it; a partial refund of a duplicate is a finance matter, not an automatic one).
create function api.request_duplicate_refund(p_attempt_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_now    timestamptz := now();
  v_system constant uuid := '00000000-0000-7000-8000-000000000002';
  v_intent uuid;
  v_pi     payments.payment_intent%rowtype;
  v_att    payments.payment_attempt%rowtype;
  v_ref    payments.refund%rowtype;
  v_key    text;
  v_id     uuid := gen_random_uuid();
begin
  if p_attempt_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select a.intent_id into v_intent from payments.payment_attempt a where a.id = p_attempt_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select * into v_pi from payments.payment_intent i where i.id = v_intent for update;            -- same lock order as request_refund
  select * into v_att from payments.payment_attempt a where a.id = p_attempt_id for update;

  v_key := 'rf_dup_' || v_att.id::text;
  select * into v_ref from payments.refund f where f.idempotency_key = v_key;
  if found then
    return jsonb_build_object('refund_id', v_ref.id, 'status', v_ref.status, 'amount_paise', v_ref.amount_paise, 'duplicate', true);
  end if;

  if v_att.status <> 'failed' or v_att.failure_code is distinct from 'duplicate_capture' or v_att.pa_payment_id is null then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'attempt is not a duplicate capture';
  end if;
  if not exists (select 1 from payments.payment_attempt a
                  where a.intent_id = v_pi.id and a.status = 'captured' and a.pa_payment_id is distinct from v_att.pa_payment_id) then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'the intent has no other captured payment';
  end if;

  insert into payments.refund (id, intent_id, reason, amount_paise, status, idempotency_key, journal_key, initiated_at, attempt_id, pa_payment_id)
  values (v_id, v_pi.id, 'duplicate', v_att.amount_paise, 'initiated', v_key, 'refund:' || v_id::text, v_now, v_att.id, v_att.pa_payment_id);

  perform ledger.post_entry(
    'dup:' || v_att.id::text, 'capture', 'posted', v_now, 'payment_attempt', v_att.id::text,
    jsonb_build_array(
      jsonb_build_object('account', 'pa_escrow_clearing', 'd', v_att.amount_paise),
      jsonb_build_object('account', 'customer_refund_payable', 'c', v_att.amount_paise)),
    v_system);
  perform ledger.post_entry(
    'refund:' || v_id::text, 'refund', 'pending', v_now, 'refund', v_id::text,
    jsonb_build_array(
      jsonb_build_object('account', 'customer_refund_payable', 'd', v_att.amount_paise),
      jsonb_build_object('account', 'pa_escrow_clearing', 'c', v_att.amount_paise)),
    v_system);

  perform platform.emit_outbox_event('payment', v_pi.id::text, 'refund.requested',
    jsonb_build_object('refund_id', v_id, 'order_id', v_pi.order_id, 'payment_intent_id', v_pi.id,
                       'amount_paise', v_att.amount_paise, 'reason', 'duplicate', 'shipment_id', null), null);

  return jsonb_build_object('refund_id', v_id, 'status', 'initiated', 'amount_paise', v_att.amount_paise, 'duplicate', false);
end $$;

-- the worker's list of duplicate payments that have no refund yet (any status of an existing refund row counts as "has one")
create function api.duplicate_refund_candidates(p_limit int default 50) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_out jsonb;
begin
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('attempt_id', x.id, 'intent_id', x.intent_id, 'provider', x.pa_provider,
                                               'amount_paise', x.amount_paise) order by x.created_at, x.id), '[]'::jsonb)
    into v_out
    from (select a.id, a.intent_id, i.pa_provider, a.amount_paise, a.created_at
            from payments.payment_attempt a join payments.payment_intent i on i.id = a.intent_id
           where a.status = 'failed' and a.failure_code = 'duplicate_capture' and a.pa_payment_id is not null
             and not exists (select 1 from payments.refund f where f.attempt_id = a.id)
           order by a.created_at, a.id limit p_limit) x;
  return v_out;
end $$;

-- ===== 5. the executor's feed =====
-- Everything the worker needs for one provider call: the business key, the action key and wire key (so the TypeScript side never re-derives them),
-- the refund speed from the approved config row payments.refund.speed (no row: the field is null and nothing is sent, Razorpay's default is normal),
-- the switch payments.refund.provider_disabled (approved row, true: the executor sets every non-mock refund to manual instead of calling the provider),
-- and the state of the refund's action row so a crash between the provider's answer and our write is resolved by FETCHING, never by a blind retry.
create function api.refund_work_list(p_limit int default 50) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_out   jsonb;
  v_speed text;
  v_off   boolean;
begin
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select c.value #>> '{}' into v_speed
    from platform.config_value c
   where c.key = 'payments.refund.speed' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
     and jsonb_typeof(c.value) = 'string' and (c.value #>> '{}') in ('normal', 'optimum')
   order by lower(c.valid) desc, c.id desc limit 1;
  select coalesce(bool_or(c.value = 'true'::jsonb), false) into v_off
    from platform.config_value c
   where c.key = 'payments.refund.provider_disabled' and c.scope = 'global' and c.approved_by is not null and c.valid @> now();
  select coalesce(jsonb_agg(jsonb_build_object(
           'refund_id', x.id, 'intent_id', x.intent_id, 'provider', x.pa_provider,
           'provider_payment_id', x.pa_payment_id, 'amount_paise', x.amount_paise, 'status', x.status,
           'pa_refund_id', x.pa_refund_id, 'idempotency_key', x.idempotency_key, 'initiated_at', x.initiated_at,
           'reason', x.reason, 'attempt_id', x.attempt_id, 'call_no', x.call_no,
           'action_key', payments.refund_action_key(x.idempotency_key, x.call_no),
           'wire_key', payments.refund_wire_key(x.reason, x.idempotency_key, x.call_no),
           'wire_kind', payments.refund_wire_kind(x.reason),
           'speed', v_speed, 'provider_disabled', v_off,
           'shipment_id', x.shipment_id,
           'action_status', x.action_status, 'action_age_seconds', x.action_age, 'action_provider_id', x.action_provider_id,
           'action_result_code', x.action_result_code)
         order by x.initiated_at, x.id), '[]'::jsonb)
    into v_out
    from (select f.id, f.intent_id, i.pa_provider, coalesce(f.pa_payment_id, a.pa_payment_id) as pa_payment_id, f.amount_paise, f.status,
                 f.pa_refund_id, f.idempotency_key, f.initiated_at, f.reason, f.attempt_id, f.call_no, f.shipment_id,
                 pa.status as action_status, pa.provider_id as action_provider_id, pa.result_code as action_result_code,
                 floor(extract(epoch from (now() - pa.created_at)))::int as action_age
            from payments.refund f
            join payments.payment_intent i on i.id = f.intent_id
            left join lateral (select a2.pa_payment_id from payments.payment_attempt a2
                                where a2.intent_id = i.id and a2.status = 'captured'
                                order by a2.captured_at, a2.id limit 1) a on true
            left join payments.provider_action pa on pa.key = payments.refund_action_key(f.idempotency_key, f.call_no)
           where f.status in ('initiated', 'pending') and f.awaiting_float_since is null
           order by f.initiated_at, f.id
           limit p_limit) x;
  return v_out;
end $$;

-- ===== 6. refund events from the provider (webhooks), in any order =====
create function api.apply_refund_event(
  p_provider text, p_event text, p_pa_refund_id text, p_korza_refund_id text default null, p_receipt text default null,
  p_amount_paise bigint default null, p_failure_code text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rid  uuid;
  v_iid  uuid;
  v_pi   payments.payment_intent%rowtype;
  v_ref  payments.refund%rowtype;
begin
  if p_provider is null or length(p_provider) not between 1 and 64
     or p_event is null or p_event not in ('created', 'processed', 'failed')
     or p_pa_refund_id is null or length(p_pa_refund_id) not between 1 and 200
     or (p_korza_refund_id is not null and length(p_korza_refund_id) > 64)
     or (p_receipt is not null and length(p_receipt) > 200)
     or (p_failure_code is not null and length(p_failure_code) > 100)
     or (p_amount_paise is not null and p_amount_paise <= 0) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  -- 1) by the provider refund id, 2) by our notes.korza_refund_id, 3) by the receipt (the wire key). The provider must be the intent's provider.
  select f.id, f.intent_id into v_rid, v_iid
    from payments.refund f join payments.payment_intent i on i.id = f.intent_id
   where f.pa_refund_id = p_pa_refund_id and i.pa_provider = p_provider;
  if v_rid is null and p_korza_refund_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select f.id, f.intent_id into v_rid, v_iid
      from payments.refund f join payments.payment_intent i on i.id = f.intent_id
     where f.id = p_korza_refund_id::uuid and i.pa_provider = p_provider;
  end if;
  if v_rid is null and p_receipt is not null then
    select f.id, f.intent_id into v_rid, v_iid
      from payments.refund f join payments.payment_intent i on i.id = f.intent_id
     where f.wire_key = p_receipt and i.pa_provider = p_provider;
  end if;
  if v_rid is null then
    return jsonb_build_object('result', 'ignored', 'refund_id', null);          -- recorded as an event, applied to nothing
  end if;

  select * into v_pi from payments.payment_intent i where i.id = v_iid for update;   -- lock order: intent, then refund
  select * into v_ref from payments.refund f where f.id = v_rid for update;

  if v_ref.pa_refund_id is not null and v_ref.pa_refund_id <> p_pa_refund_id then
    perform platform.emit_outbox_event('payment', v_pi.id::text, 'refund.event_conflict',
      jsonb_build_object('refund_id', v_ref.id, 'order_id', v_pi.order_id, 'event', p_event), null);
    return jsonb_build_object('result', 'pa_refund_id_mismatch', 'refund_id', v_ref.id);
  end if;
  if p_amount_paise is not null and p_amount_paise <> v_ref.amount_paise then
    perform platform.emit_outbox_event('payment', v_pi.id::text, 'refund.event_conflict',
      jsonb_build_object('refund_id', v_ref.id, 'order_id', v_pi.order_id, 'event', p_event,
                         'expected_paise', v_ref.amount_paise, 'received_paise', p_amount_paise), null);
    return jsonb_build_object('result', 'amount_mismatch', 'refund_id', v_ref.id);
  end if;
  if v_ref.status = 'processed' then
    return jsonb_build_object('result', 'duplicate', 'refund_id', v_ref.id);
  end if;
  if v_ref.status = 'manual' then
    -- finance already owns this refund; the provider now reports a refund of its own. Money may have moved twice: tell finance, change nothing.
    perform platform.emit_outbox_event('payment', v_pi.id::text, 'refund.event_conflict',
      jsonb_build_object('refund_id', v_ref.id, 'order_id', v_pi.order_id, 'event', p_event, 'status', 'manual'), null);
    return jsonb_build_object('result', 'ignored_manual', 'refund_id', v_ref.id);
  end if;
  if v_ref.status = 'failed' then
    return jsonb_build_object('result', 'ignored', 'refund_id', v_ref.id);
  end if;

  -- initiated or pending: remember the provider refund id (an event may arrive before mark_refund_pending)
  if v_ref.pa_refund_id is null then
    update payments.refund set pa_refund_id = p_pa_refund_id, status = 'pending', awaiting_float_since = null, version = version + 1
     where id = v_ref.id;
  end if;

  if p_event = 'created' then
    return jsonb_build_object('result', 'pending', 'refund_id', v_ref.id);
  elsif p_event = 'processed' then
    return api.apply_refund_processed(p_provider, p_pa_refund_id);
  end if;

  -- failed: the dev mock keeps the 0044 meaning (failed, entry voided, the cap is freed). A real provider's failed refund is NOT silently dropped:
  -- the customer is still owed the money, so it goes to the finance desk as 'manual' with its entry still pending (plan G2).
  if p_provider = 'mock' then
    return api.apply_refund_failed(p_provider, p_pa_refund_id, p_failure_code);
  end if;
  update payments.refund set status = 'manual', manual_reason = coalesce(p_failure_code, 'provider_failed'), version = version + 1 where id = v_ref.id;
  perform platform.emit_outbox_event('payment', v_pi.id::text, 'refund.manual_required',
    jsonb_build_object('refund_id', v_ref.id, 'order_id', v_pi.order_id, 'amount_paise', v_ref.amount_paise,
                       'reason', v_ref.reason, 'code', coalesce(p_failure_code, 'provider_failed')), null);
  return jsonb_build_object('result', 'manual', 'refund_id', v_ref.id);
end $$;

-- ===== 7. worker transitions: awaiting float, manual =====
create function api.refund_hold_awaiting_float(p_refund_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_iid uuid;
  v_pi  payments.payment_intent%rowtype;
  v_ref payments.refund%rowtype;
begin
  if p_refund_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select f.intent_id into v_iid from payments.refund f where f.id = p_refund_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into v_pi from payments.payment_intent i where i.id = v_iid for update;
  select * into v_ref from payments.refund f where f.id = p_refund_id for update;
  if v_ref.awaiting_float_since is not null then
    return jsonb_build_object('refund_id', v_ref.id, 'status', 'awaiting_float');           -- repeat
  end if;
  if v_ref.status <> 'initiated' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'refund is ' || v_ref.status;
  end if;
  update payments.refund set awaiting_float_since = now(), version = version + 1 where id = v_ref.id;
  perform platform.emit_outbox_event('payment', v_pi.id::text, 'refund.awaiting_float',
    jsonb_build_object('refund_id', v_ref.id, 'order_id', v_pi.order_id, 'amount_paise', v_ref.amount_paise, 'reason', v_ref.reason), null);
  return jsonb_build_object('refund_id', v_ref.id, 'status', 'awaiting_float');
end $$;

create function api.refund_mark_manual(p_refund_id uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_iid uuid;
  v_pi  payments.payment_intent%rowtype;
  v_ref payments.refund%rowtype;
begin
  if p_refund_id is null or p_code is null or p_code !~ '^[a-z0-9_:]{1,100}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select f.intent_id into v_iid from payments.refund f where f.id = p_refund_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into v_pi from payments.payment_intent i where i.id = v_iid for update;
  select * into v_ref from payments.refund f where f.id = p_refund_id for update;
  if v_ref.status = 'manual' then
    return jsonb_build_object('refund_id', v_ref.id, 'status', 'manual', 'duplicate', true);
  end if;
  if v_ref.status not in ('initiated', 'pending') then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'refund is ' || v_ref.status;
  end if;
  update payments.refund set status = 'manual', manual_reason = p_code, awaiting_float_since = null, version = version + 1 where id = v_ref.id;
  perform platform.emit_outbox_event('payment', v_pi.id::text, 'refund.manual_required',
    jsonb_build_object('refund_id', v_ref.id, 'order_id', v_pi.order_id, 'amount_paise', v_ref.amount_paise,
                       'reason', v_ref.reason, 'code', p_code), null);
  return jsonb_build_object('refund_id', v_ref.id, 'status', 'manual', 'duplicate', false);
end $$;

-- ===== 8. finance desk: the refunds that need a person =====
create function api.admin_manual_refunds(p_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_limit int := least(greatest(coalesce(p_limit, 100), 1), 200);
  v_items jsonb;
begin
  if not ((select api.has_permission('settlement.prepare')) or (select api.has_permission('settlement.approve'))) then
    if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'state', case when x.status = 'manual' then 'manual' else 'awaiting_float' end,
           'reason', x.reason, 'amount_paise', x.amount_paise, 'initiated_at', x.initiated_at,
           'since', coalesce(x.awaiting_float_since, x.initiated_at), 'code', x.manual_reason,
           'provider', x.pa_provider, 'provider_payment_id', coalesce(x.pa_payment_id, x.cap_payment_id), 'order_no', x.order_no,
           'reference', x.manual_reference, 'recorded_at', x.manual_recorded_at,
           'recorded_by_me', x.manual_recorded_by is not null and x.manual_recorded_by = v_uid,
           'version', x.version) order by x.initiated_at, x.id), '[]'::jsonb)
    into v_items
    from (select f.*, i.pa_provider, o.order_no,
                 (select a.pa_payment_id from payments.payment_attempt a where a.intent_id = i.id and a.status = 'captured' limit 1) as cap_payment_id
            from payments.refund f
            join payments.payment_intent i on i.id = f.intent_id
            left join oms."order" o on o.id = i.order_id
           where f.status = 'manual' or f.awaiting_float_since is not null
           order by f.initiated_at, f.id limit v_limit) x;
  return jsonb_build_object('items', v_items);
end $$;

create function api.admin_manual_refund_record(p_refund_id uuid, p_reference text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := parties.require_finance('settlement.prepare');
  v_ref_txt text := nullif(btrim(coalesce(p_reference, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_iid  uuid;
  v_ref  payments.refund%rowtype;
begin
  if p_refund_id is null or v_ref_txt is null or char_length(v_ref_txt) not between 3 and 100
     or (v_note is not null and char_length(v_note) > 500) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select f.intent_id into v_iid from payments.refund f where f.id = p_refund_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  perform 1 from payments.payment_intent i where i.id = v_iid for update;
  select * into v_ref from payments.refund f where f.id = p_refund_id for update;
  if v_ref.status <> 'manual' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'refund is ' || v_ref.status;
  end if;
  if v_ref.manual_reference is not null then
    if v_ref.manual_reference = v_ref_txt and v_ref.manual_recorded_by = v_uid then
      return jsonb_build_object('id', v_ref.id, 'status', 'manual', 'recorded', true);        -- the same entry again
    end if;
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'a reference is already recorded';
  end if;
  begin
    update payments.refund set manual_reference = v_ref_txt, manual_note = v_note, manual_recorded_by = v_uid, manual_recorded_at = now(),
           version = version + 1 where id = v_ref.id;
  exception when unique_violation then
    raise exception 'duplicate_reference' using errcode = 'P0001';
  end;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_maker', 'finance.refund.manual_record', 'payments.refund', v_ref.id::text, nullif(current_setting('app.request_id', true), ''),
          v_note, jsonb_build_object('status', 'manual'), jsonb_build_object('status', 'manual', 'amount_paise', v_ref.amount_paise, 'has_reference', true));
  return jsonb_build_object('id', v_ref.id, 'status', 'manual', 'recorded', true);
end $$;

create function api.admin_manual_refund_confirm(p_refund_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := parties.require_finance('settlement.approve');
  v_iid  uuid;
  v_pi   payments.payment_intent%rowtype;
  v_ref  payments.refund%rowtype;
begin
  if p_refund_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select f.intent_id into v_iid from payments.refund f where f.id = p_refund_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into v_pi from payments.payment_intent i where i.id = v_iid for update;
  select * into v_ref from payments.refund f where f.id = p_refund_id for update;
  if v_ref.status = 'processed' and v_ref.manual_confirmed_by = v_uid then
    return jsonb_build_object('id', v_ref.id, 'status', 'processed');                        -- the same confirmation again
  end if;
  if v_ref.status <> 'manual' or v_ref.manual_reference is null then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'refund is ' || v_ref.status;
  end if;
  if v_uid = v_ref.manual_recorded_by then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  update payments.refund set status = 'processed', processed_at = now(), manual_confirmed_by = v_uid, manual_confirmed_at = now(),
         version = version + 1 where id = v_ref.id;
  perform ledger.resolve_entry_by_key(coalesce(v_ref.journal_key, 'refund:' || v_ref.id::text), 'posted', v_uid);
  perform platform.emit_outbox_event('payment', v_pi.id::text, 'refund.processed',
    jsonb_build_object('refund_id', v_ref.id, 'order_id', v_pi.order_id, 'payment_intent_id', v_pi.id,
                       'amount_paise', v_ref.amount_paise, 'reason', v_ref.reason, 'shipment_id', v_ref.shipment_id, 'manual', true), null);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_checker', 'finance.refund.manual_confirm', 'payments.refund', v_ref.id::text, nullif(current_setting('app.request_id', true), ''),
          null, jsonb_build_object('status', 'manual'), jsonb_build_object('status', 'processed', 'amount_paise', v_ref.amount_paise));
  return jsonb_build_object('id', v_ref.id, 'status', 'processed');
end $$;

-- finance has added funds: let the executor try again with a NEW key and receipt (a refused call created nothing at the provider), and give the
-- customer back the days the refund waited (the promise timer of a return was paused by returns.sweep_refund_sla below)
create function api.admin_refund_release_float(p_refund_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := parties.require_finance('settlement.prepare');
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_iid    uuid;
  v_ref    payments.refund%rowtype;
begin
  if p_refund_id is null or v_reason is null or char_length(v_reason) not between 3 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select f.intent_id into v_iid from payments.refund f where f.id = p_refund_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  perform 1 from payments.payment_intent i where i.id = v_iid for update;
  select * into v_ref from payments.refund f where f.id = p_refund_id for update;
  if v_ref.status <> 'initiated' or v_ref.awaiting_float_since is null or v_ref.call_no >= 20 then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'refund is not waiting for float';
  end if;
  update payments.refund set awaiting_float_since = null, call_no = call_no + 1, version = version + 1 where id = v_ref.id;
  update returns.return_request set refund_due_at = refund_due_at + (now() - v_ref.awaiting_float_since), refund_alerted_at = null
   where refund_id = v_ref.id and refund_due_at is not null;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_maker', 'finance.refund.release_float', 'payments.refund', v_ref.id::text, nullif(current_setting('app.request_id', true), ''),
          v_reason, jsonb_build_object('state', 'awaiting_float'), jsonb_build_object('state', 'initiated', 'call_no', v_ref.call_no + 1));
  return jsonb_build_object('id', v_ref.id, 'status', 'initiated');
end $$;

-- ===== 9. returns.sweep_refund_sla: 0132 text + one condition (a refund that waits for float does not run the promise clock) =====
create or replace function returns.sweep_refund_sla() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; v_n int := 0; v_hours int := returns.cfg_int('returns.refund_sla_hours', 1, 720, null);
begin
  if not pg_try_advisory_xact_lock(hashtext('returns.sweep_refund_sla')) then return 0; end if;
  for r in
    select q.id, q.refund_due_at, q.refund_alerted_at, q.seller_id, q.order_id
      from returns.return_request q join payments.refund f on f.id = q.refund_id
     where q.refund_due_at is not null and f.status <> 'processed' and f.awaiting_float_since is null
       and not exists (select 1 from returns.refund_breach b where b.return_id = q.id)
     order by q.refund_due_at limit 200
  loop
    if now() >= r.refund_due_at then
      insert into returns.refund_breach (return_id, due_at) values (r.id, r.refund_due_at) on conflict do nothing;
      insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
      values (null, 'system', 'returns.refund.overdue', 'returns.return_request', r.id::text, nullif(current_setting('app.request_id', true), ''),
              jsonb_build_object('due_at', r.refund_due_at));
      perform platform.emit_outbox_event('return', r.id::text, 'return.refund_overdue',
        jsonb_build_object('return_id', r.id, 'order_id', r.order_id, 'due_at', r.refund_due_at), null);
      v_n := v_n + 1;
    elsif r.refund_alerted_at is null and v_hours is not null and now() >= r.refund_due_at - make_interval(secs => (v_hours * 3600) / 4) then
      update returns.return_request set refund_alerted_at = now() where id = r.id;
      perform platform.emit_outbox_event('return', r.id::text, 'return.refund_alert',
        jsonb_build_object('return_id', r.id, 'order_id', r.order_id, 'due_at', r.refund_due_at), null);
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;

-- ===== 10. grants =====
revoke all on function api.request_duplicate_refund(uuid), api.duplicate_refund_candidates(int), api.refund_work_list(int),
  api.apply_refund_event(text, text, text, text, text, bigint, text), api.refund_hold_awaiting_float(uuid), api.refund_mark_manual(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function api.request_duplicate_refund(uuid), api.duplicate_refund_candidates(int), api.refund_work_list(int),
  api.apply_refund_event(text, text, text, text, text, bigint, text), api.refund_hold_awaiting_float(uuid), api.refund_mark_manual(uuid, text)
  to r_worker, postgres;
revoke all on function api.admin_manual_refunds(int), api.admin_manual_refund_record(uuid, text, text), api.admin_manual_refund_confirm(uuid),
  api.admin_refund_release_float(uuid, text) from public, anon, service_role;
grant execute on function api.admin_manual_refunds(int), api.admin_manual_refund_record(uuid, text, text), api.admin_manual_refund_confirm(uuid),
  api.admin_refund_release_float(uuid, text) to authenticated;

-- ===== 11. the two callers that sum a captured intent's refunds: LATEST text, one condition added =====
-- (api.cancel_my_order from 0045 and api.seller_reject_shipment from 0118; grants and ownership are unchanged by CREATE OR REPLACE)

create or replace function api.cancel_my_order(p_order_id uuid, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_reason  text := nullif(btrim(p_reason), '');
  v_o       oms."order"%rowtype;
  v_body    jsonb;
  v_s       record;
  v_res     record;
  v_n       int := 0;
  v_pending int := 0;
  v_conf    int := 0;
  v_other   int := 0;
  v_ids     jsonb := '[]'::jsonb;
  v_pi      payments.payment_intent%rowtype;
  v_refunded bigint := 0;
  v_amt     bigint := 0;
  v_rf      jsonb;
  v_rf_id   uuid := null;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_order_id is null or (p_reason is not null and length(v_reason) > 200) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  -- own order only; unknown and someone else's look identical. The row stays locked until commit.
  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = v_uid for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  v_body := jsonb_build_object('order_id', v_o.id, 'status', 'cancelled');
  if v_o.status = 'cancelled' then
    if exists (select 1 from oms.cancellation c join oms.shipment s on s.id = c.shipment_id
                where s.order_id = v_o.id and c.cancelled_by = 'customer') then
      return v_body;                                -- idempotent replay: nothing written
    end if;
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order is already cancelled';
  end if;
  if v_o.status not in ('pending_payment', 'confirmed') then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'order is ' || v_o.status;
  end if;

  -- shipments in a fixed order, then classify them
  for v_s in select s.id, s.seller_id, s.status from oms.shipment s where s.order_id = v_o.id order by s.id for update loop
    v_n := v_n + 1;
    if v_s.status = 'pending_payment' then
      v_pending := v_pending + 1;
    elsif v_s.status = 'confirmed' then
      v_conf := v_conf + 1;
    elsif v_s.status <> 'cancelled' then
      v_other := v_other + 1;
    end if;
  end loop;

  if v_o.status = 'pending_payment' then
    if v_n = 0 or v_pending <> v_n then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipments are not all pending_payment';
    end if;
  else
    -- confirmed (COD or paid prepaid): no seller may have accepted
    if v_conf = 0 or v_other > 0 or v_pending > 0 then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'a seller has accepted or the order is past confirmation';
    end if;
    if v_o.payment_method = 'prepaid' then
      -- paid online: the captured intent is locked (same lock api.request_refund takes) and what is still refundable is computed
      select * into v_pi from payments.payment_intent i
       where i.order_id = v_o.id and i.status in ('captured', 'refunded_partial')
       order by i.created_at desc, i.id limit 1
         for update;
      if not found then
        raise exception 'invalid_state' using errcode = 'P0001', detail = 'prepaid order has no captured payment';
      end if;
      select coalesce(sum(f.amount_paise), 0)::bigint into v_refunded
        from payments.refund f where f.intent_id = v_pi.id and f.status <> 'failed' and f.attempt_id is null;   -- 0183: not the refund of a duplicate payment
      v_amt := v_pi.amount_paise - v_refunded;
    end if;
  end if;

  -- stock: every reservation of the order, locked in the sweeper's order, then released (held or committed; others are no-ops)
  perform 1 from inventory.reservation r where r.order_id = v_o.id order by r.sku_id, r.location_id, r.id for update;
  for v_res in
    select r.id from inventory.reservation r where r.order_id = v_o.id order by r.sku_id, r.location_id, r.id
  loop
    perform inventory.release(v_res.id);
  end loop;

  -- money: refund the remainder of a paid prepaid order (two-phase: the refund row and its pending ledger entry are created by
  -- api.request_refund; the provider call happens later in the worker)
  if v_o.status = 'confirmed' and v_o.payment_method = 'prepaid' and v_amt > 0 then
    begin
      v_rf := api.request_refund(v_pi.id, 'cancel', v_amt, null, 'rf_cancel_' || v_o.id::text);
    exception when sqlstate 'P0001' then
      if sqlerrm like 'refund_exceeds_captured%' then
        raise exception 'invalid_state' using errcode = 'P0001', detail = 'refund exceeds the captured amount';
      end if;
      raise;
    end;
    v_rf_id := (v_rf ->> 'refund_id')::uuid;
  end if;

  for v_s in
    select s.id, s.seller_id, s.status from oms.shipment s where s.order_id = v_o.id and s.status in ('pending_payment', 'confirmed') order by s.id
  loop
    if v_s.status = 'confirmed' and v_o.payment_method = 'cod' then
      -- ledger: void the pending COD entry of 0035 (nothing was posted); none exists when the commission rounded to 0
      begin
        perform ledger.resolve_entry_by_key('cod_pending:' || v_s.id::text, 'voided', v_uid);
      exception when sqlstate 'P0001' then
        if sqlerrm not like 'not_found: key%' then
          raise;
        end if;
      end;
    end if;

    update oms.shipment set status = 'cancelled', version = version + 1 where id = v_s.id;
    insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
    values (v_s.id, v_s.status, 'cancelled', v_uid, 'customer', v_reason, 'rpc', jsonb_build_object('seller_id', v_s.seller_id));
    insert into oms.cancellation (id, shipment_id, cancelled_by, reason_code, reason_text, stock_released, refund_id, seller_penalty)
    values (gen_random_uuid(), v_s.id, 'customer', 'customer_cancelled', v_reason, true, v_rf_id, false);
    v_ids := v_ids || to_jsonb(v_s.id::text);
  end loop;

  -- order machine is [TBD]: the one edge (pending_payment | confirmed -> cancelled) is enforced here in code
  update oms."order" set status = 'cancelled', version = version + 1 where id = v_o.id;

  -- an open payment intent can no longer be paid (a late capture is still recorded by 0039 and refunded)
  update payments.payment_intent set status = 'expired', version = version + 1
   where order_id = v_o.id and status in ('created', 'pending');

  perform platform.emit_outbox_event(
    'order', v_o.id::text, 'order.cancelled',
    jsonb_build_object('order_id', v_o.id, 'order_no', v_o.order_no, 'cancelled_by', 'customer', 'previous_status', v_o.status,
                       'payment_method', v_o.payment_method, 'shipment_ids', v_ids, 'stock_released', true),
    v_uid);

  return v_body;
end $$;

create or replace function api.seller_reject_shipment(p_shipment_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_ids     uuid[];
  v_reason  text := btrim(p_reason);
  v_order   uuid;
  v_s       oms.shipment%rowtype;
  v_res     record;
  v_body    jsonb;
  v_live    int;
  v_pi      payments.payment_intent%rowtype;
  v_refunded bigint := 0;
  v_amt     bigint := 0;
  v_rf      jsonb;
  v_rf_id   uuid := null;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_shipment_id is null or v_reason is null or length(v_reason) = 0 or length(v_reason) > 200 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);

  select s.order_id into v_order from oms.shipment s where s.id = p_shipment_id and s.seller_id = any (v_ids);
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  -- lock order (order row first, as the confirmation does), then the shipment
  perform 1 from oms."order" o where o.id = v_order for update;
  select * into v_s from oms.shipment s where s.id = p_shipment_id and s.seller_id = any (v_ids) for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  v_body := jsonb_build_object('shipment_id', v_s.id, 'status', 'cancelled');
  if v_s.status = 'cancelled' and exists (select 1 from oms.cancellation c where c.shipment_id = v_s.id and c.cancelled_by = 'seller') then
    return v_body;                                  -- idempotent replay
  end if;
  -- confirmed -> cancelled is defined in the spec text but not seeded in oms.transition (C-23): enforced here in code
  if v_s.status <> 'confirmed' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || v_s.status;
  end if;
  if v_s.payment_method not in ('cod', 'prepaid') then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'unknown payment method ' || v_s.payment_method;
  end if;

  -- live shipments left after this reject (decides whether the order closes, and the size of a prepaid refund)
  select count(*)::int into v_live from oms.shipment s where s.order_id = v_s.order_id and s.status <> 'cancelled' and s.id <> v_s.id;

  if v_s.payment_method = 'prepaid' then
    -- the captured intent of the order is locked (same lock api.request_refund takes); the refund is this shipment's order lines,
    -- or the whole remainder when this is the last live shipment
    select * into v_pi from payments.payment_intent i
     where i.order_id = v_s.order_id and i.status in ('captured', 'refunded_partial')
     order by i.created_at desc, i.id limit 1
       for update;
    if not found then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'prepaid shipment has no captured payment';
    end if;
    select coalesce(sum(f.amount_paise), 0)::bigint into v_refunded
      from payments.refund f where f.intent_id = v_pi.id and f.status <> 'failed' and f.attempt_id is null;   -- 0183: not the refund of a duplicate payment
    if v_live = 0 then
      v_amt := v_pi.amount_paise - v_refunded;
    else
      -- this shipment's items plus its own delivery fee (0118); the last live shipment refunds the whole remainder above
      select coalesce(sum(oi.line_total_paise), 0)::bigint + v_s.delivery_fee_paise into v_amt
        from oms.shipment_item si join oms.order_item oi on oi.id = si.order_item_id
       where si.shipment_id = v_s.id;
    end if;
  end if;

  -- stock: release the order's reservations for this shipment's SKUs, locked in the sweeper's order first
  perform 1 from inventory.reservation r
   where r.order_id = v_s.order_id
     and r.sku_id in (select oi.sku_id from oms.shipment_item si join oms.order_item oi on oi.id = si.order_item_id where si.shipment_id = v_s.id)
   order by r.sku_id, r.location_id, r.id
     for update;
  for v_res in
    select r.id from inventory.reservation r
     where r.order_id = v_s.order_id
       and r.sku_id in (select oi.sku_id from oms.shipment_item si join oms.order_item oi on oi.id = si.order_item_id where si.shipment_id = v_s.id)
     order by r.sku_id, r.location_id, r.id
  loop
    perform inventory.release(v_res.id);
  end loop;

  if v_s.payment_method = 'cod' then
    -- ledger: void the pending COD entry of 0035 (nothing was posted). No entry exists when the commission rounded to 0.
    begin
      perform ledger.resolve_entry_by_key('cod_pending:' || v_s.id::text, 'voided', v_uid);
    exception when sqlstate 'P0001' then
      if sqlerrm not like 'not_found: key%' then
        raise;
      end if;
    end;
  elsif v_amt > 0 then
    -- money: proportional refund of the captured payment (two-phase: refund row + pending ledger entry now, provider call later)
    begin
      v_rf := api.request_refund(v_pi.id, 'cancel', v_amt, v_s.id, 'rf_reject_' || v_s.id::text);
    exception when sqlstate 'P0001' then
      if sqlerrm like 'refund_exceeds_captured%' then
        raise exception 'invalid_state' using errcode = 'P0001', detail = 'refund exceeds the captured amount';
      end if;
      raise;
    end;
    v_rf_id := (v_rf ->> 'refund_id')::uuid;
  end if;

  update oms.shipment set status = 'cancelled', version = version + 1 where id = v_s.id;
  insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
  values (v_s.id, 'confirmed', 'cancelled', v_uid, 'seller', v_reason, 'rpc', jsonb_build_object('seller_id', v_s.seller_id));
  insert into oms.cancellation (id, shipment_id, cancelled_by, reason_code, reason_text, stock_released, refund_id, seller_penalty)
  values (gen_random_uuid(), v_s.id, 'seller', 'seller_rejected', v_reason, true, v_rf_id, true);

  -- order: cancelled only when no shipment of it is left alive (order machine [TBD], enforced in code)
  if v_live = 0 then
    update oms."order" set status = 'cancelled', version = version + 1 where id = v_s.order_id and status = 'confirmed';
  end if;

  perform platform.emit_outbox_event(
    'shipment', v_s.id::text, 'shipment.seller_rejected',
    jsonb_build_object('shipment_id', v_s.id, 'order_id', v_s.order_id, 'seller_id', v_s.seller_id, 'status', 'cancelled',
                       'reason', v_reason, 'seller_penalty', true, 'order_cancelled', v_live = 0),
    v_uid);

  return v_body;
end $$;
