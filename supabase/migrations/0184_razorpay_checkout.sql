-- 0184_razorpay_checkout
-- Source: docs/RAZORPAY-PLAN.md E, J "S2"; docs/DBSCHEMA.md 12, C-184; docs/05-system-design.md s28, s29.
-- Depends on 0039 / 0044 (payment intents, apply_payment_captured), 0119 (platform.flag_on, feature_flag), 0170 (provider_action, grants), 0180 (usage on api for service_role).
--
-- WHAT THIS ADDS (slice S2: Orders and Standard Checkout on the platform account, no split; no Razorpay call is made by any SQL here)
--   1. payments.payment_intent.pa_attempt_no (1..9999) and pa_key_mode ('test' | 'live', null until the Edge Function stored a provider order).
--   2. api.create_payment_intent gets the provider branch: provider = approved row payments.pa_provider, else 'mock'; 'mock' behaves exactly as in 0039;
--      'razorpay' creates the intent with NO provider order yet (the Edge Function create-payment-order creates it); a failed razorpay intent is
--      reopened on the SAME provider order (plan E: retries reuse the order). Any other provider: provider_not_supported.
--   3. Kill switch prepaid.disabled (feature_flag, seeded OFF, same pattern as 0119): stops NEW intents (and a first provider order for an intent
--      that has none). Orders already placed, payments in progress and every webhook are never touched.
--      NOT enforced in place_order or checkout_preview (those 1000-line functions belong to other lanes; the order would simply stay
--      pending_payment and be expired by the sweeper); api.payment_options / get_payment_state tell the storefront so it can say it first.
--   4. THE DATABASE MODEL GUARD (plan S2): a LIVE-mode provider order needs an approved config row payments.model whose value is 'route' or
--      'two_step'. The database cannot see an API key; it knows the key mode only through what the Edge Function passes (derived from the key id
--      prefix, the only caller that holds the service role key). It refuses a live mode three times: api.payment_order_begin, api.payment_order_attach
--      and a trigger on payment_intent.pa_key_mode, so no function and no hand-written UPDATE can store a live-mode intent without the row.
--      (The Edge Function ALSO refuses live keys outright, S1 guard; this is the second lock.) Without the row: payment_model_not_approved.
--   5. Edge Function support (service role only, all in api because PostgREST exposes only api): payment_order_context (as the caller),
--      payment_order_begin, payment_order_attach, payment_order_bump, payment_order_resolve, payment_fastpath_begin (as the caller, rate limited),
--      payment_fastpath_apply (the success-callback fast path: FOUR checks in SQL, then the EXISTING apply_payment_captured).
--   6. Customer reads: api.payment_options(), api.get_payment_state(order) (customer-safe: no provider ids, no failure codes).
--
-- Config keys read (all optional, none seeded; approved global rows only):
--   payments.pa_provider                       text            'mock' (no row) or 'razorpay'
--   payments.model                             text            'route' | 'two_step'; live keys only (S8; counsel sign-off for two_step)
--   payments.checkout.methods                  json            {"config_id": "..."} passed to Checkout; no row = the Razorpay account defaults (PHASES 15 #98)
--   payments.checkout.timeout_margin_seconds   int 0..600      default 60 (developer value): Checkout timeout = seconds left on the hold minus this
--   payments.fastpath.max_per_minute           int 1..100      default 10 per user per minute (developer value)
--   payments.fastpath.max_per_order_per_minute int 1..100      default 5 per order per minute (developer value)
--
-- Error codes (P0001): not_authenticated, invalid_input, not_found, invalid_state, order_expired, idempotency_conflict, provider_not_supported,
-- prepaid_disabled, payment_model_not_approved, rate_limited, no_payment_intent, fastpath_not_owner, fastpath_order_mismatch,
-- fastpath_amount_mismatch, fastpath_not_captured.
set lock_timeout = '5s';

grant usage on schema api to service_role;   -- idempotent (0180)

-- ===== 1. columns =====
alter table payments.payment_intent
  add column pa_attempt_no int not null default 1 check (pa_attempt_no between 1 and 9999),
  add column pa_key_mode   text check (pa_key_mode in ('test', 'live'));
comment on column payments.payment_intent.pa_attempt_no is 'RAZORPAY-PLAN D1: receipt = pi + intent id hex + this number; grows only when the provider order had to be replaced';
comment on column payments.payment_intent.pa_key_mode  is 'S2: key mode of the provider order (test|live), stored by the Edge Function; live needs the approved payments.model row';

-- ===== 2. helpers =====
create function payments.approved_cfg(p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select c.value from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
   order by lower(c.valid) desc, c.id desc limit 1
$$;

create function payments.cfg_int(p_key text, p_default int, p_min int, p_max int) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select (v #>> '{}')::int from (select payments.approved_cfg(p_key) as v) x
                    where jsonb_typeof(v) = 'number'
                      and case when (v #>> '{}') ~ '^[0-9]{1,6}$' then (v #>> '{}')::int between p_min and p_max else false end), p_default)
$$;

create function payments.provider_in_force() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select v #>> '{}' from (select payments.approved_cfg('payments.pa_provider') as v) x
                    where jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^[a-z_]{1,32}$'), 'mock')
$$;

create function payments.model_approved() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (v #>> '{}') in ('route', 'two_step') from (select payments.approved_cfg('payments.model') as v) x
                    where jsonb_typeof(v) = 'string'), false)
$$;

-- the model guard in one place
create function payments.assert_key_mode(p_mode text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_mode is null or p_mode not in ('test', 'live') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_mode = 'live' and not payments.model_approved() then
    raise exception 'payment_model_not_approved' using errcode = 'P0001';
  end if;
end $$;

create function payments.tg_intent_key_mode_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.pa_key_mode = 'live' and not payments.model_approved() then
    raise exception 'payment_model_not_approved' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger payment_intent_key_mode_guard before insert or update of pa_key_mode on payments.payment_intent
  for each row execute function payments.tg_intent_key_mode_guard();

-- ===== fast-path rate limit table =====
create table payments.fastpath_attempt (
  id       bigint generated always as identity primary key,
  user_id  uuid not null,
  order_id uuid not null,
  at       timestamptz not null default now()
);
create index fastpath_attempt_user_idx  on payments.fastpath_attempt (user_id, at);
create index fastpath_attempt_order_idx on payments.fastpath_attempt (order_id, at);
alter table payments.fastpath_attempt enable row level security;   -- no policy: deny-all; only api.payment_fastpath_begin writes

-- ===== 3. kill switch (off) =====
insert into platform.feature_flag (key, description, kind, enabled, rollout_pct, updated_by, version) values
  ('prepaid.disabled', 'Stops new online payments (prepaid). Cash on delivery, orders already placed and payments in progress are not changed.',
   'kill_switch', false, 100, '00000000-0000-0000-0000-000000000000', 0)
on conflict (key) do nothing;

-- ===== 4. api.create_payment_intent (replaces 0039; mock path unchanged) =====
create or replace function api.create_payment_intent(p_order_id uuid, p_idempotency_key text) returns jsonb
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
  v_provider  text;
  v_pa_id     text;
  v_response  jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 1 and 128 or p_order_id is null then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'order id and an idempotency key of 1-128 characters are required';
  end if;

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

  v_provider := payments.provider_in_force();
  if v_provider not in ('mock', 'razorpay') then
    raise exception 'provider_not_supported' using errcode = 'P0001';
  end if;

  select * into v_pi from payments.payment_intent i where i.idempotency_key = 'pi:' || p_order_id::text for update;
  if not found or v_pi.status = 'failed' then
    -- a NEW intent, or a failed one reopened: the kill switch applies (an intent already open is returned as it is)
    if platform.flag_on('prepaid.disabled') then
      raise exception 'prepaid_disabled' using errcode = 'P0001';
    end if;
  end if;
  if not found then
    v_pa_id := case when v_provider = 'mock' then 'mock_order_' || replace(gen_random_uuid()::text, '-', '') else null end;
    insert into payments.payment_intent (id, order_id, method, amount_paise, status, pa_provider, pa_order_id, expires_at, idempotency_key)
    values (gen_random_uuid(), p_order_id, 'prepaid', v_order.grand_total_paise, 'created', v_provider, v_pa_id, v_order.expires_at,
            'pi:' || p_order_id::text)
    returning * into v_pi;
  elsif v_pi.status = 'failed' then
    if v_pi.pa_provider = 'mock' then
      v_pa_id := 'mock_order_' || replace(gen_random_uuid()::text, '-', '');
      update payments.payment_intent set status = 'created', pa_order_id = v_pa_id, version = version + 1 where id = v_pi.id returning * into v_pi;
    else
      -- razorpay: the SAME provider order stays usable after a failed attempt (plan E), so only the status moves
      update payments.payment_intent set status = 'created', version = version + 1 where id = v_pi.id returning * into v_pi;
    end if;
  end if;

  v_response := jsonb_build_object(
    'payment_intent_id', v_pi.id, 'order_id', v_pi.order_id, 'provider', v_pi.pa_provider, 'provider_order_id', v_pi.pa_order_id,
    'amount_paise', v_pi.amount_paise, 'currency', 'INR', 'status', v_pi.status, 'expires_at', v_pi.expires_at,
    'attempt_no', v_pi.pa_attempt_no);
  update platform.idempotency_key
     set status = 'completed', response_code = 200, response_body = v_response
   where scope = v_scope and key = p_idempotency_key;
  return v_response;
end $$;

-- ===== 5. customer reads =====
create function api.payment_options() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  return jsonb_build_object('provider', payments.provider_in_force(), 'prepaid_open', not platform.flag_on('prepaid.disabled'));
end $$;

create function api.get_payment_state(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_order oms."order"%rowtype;
  v_pi    payments.payment_intent%rowtype;
  v_state text;
  v_left  int;
  v_cfg   jsonb;
  v_cid   text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_order_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into v_order from oms."order" o where o.id = p_order_id and o.customer_id = v_uid;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_order.payment_method <> 'prepaid' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  select * into v_pi from payments.payment_intent i where i.idempotency_key = 'pi:' || p_order_id::text;
  v_left := greatest(0, floor(extract(epoch from (v_order.expires_at - now())))::int);
  v_state := case
    when v_order.status in ('confirmed', 'closed')            then 'paid'
    when v_order.status = 'cancelled_late_capture'            then 'late'
    when v_order.status = 'cancelled'                         then 'cancelled'
    when v_order.status = 'payment_expired' or v_order.expires_at <= now() or v_pi.status = 'expired' then 'expired'
    when v_pi.id is null                                      then 'no_intent'
    when v_pi.status = 'failed'                               then 'failed'
    else 'awaiting' end;
  v_cfg := payments.approved_cfg('payments.checkout.methods');
  v_cid := case when jsonb_typeof(v_cfg) = 'object' and (v_cfg ->> 'config_id') ~ '^[A-Za-z0-9_]{1,64}$' then v_cfg ->> 'config_id' end;
  return jsonb_build_object(
    'order_id', v_order.id, 'order_no', v_order.order_no, 'order_status', v_order.status, 'state', v_state,
    'amount_paise', v_order.grand_total_paise, 'currency', 'INR',
    'provider', coalesce(v_pi.pa_provider, payments.provider_in_force()),
    'prepaid_open', not platform.flag_on('prepaid.disabled'),
    'seconds_left', v_left,
    'timeout_margin_seconds', payments.cfg_int('payments.checkout.timeout_margin_seconds', 60, 0, 600),
    'checkout_config_id', v_cid);
end $$;

-- ===== 6. Edge Function support =====
-- 6a. as the CALLER (their JWT): who they are and what the intent says
create function api.payment_order_context(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_order oms."order"%rowtype;
  v_pi    payments.payment_intent%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_order_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into v_order from oms."order" o where o.id = p_order_id and o.customer_id = v_uid;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_order.payment_method <> 'prepaid' or v_order.status <> 'pending_payment' then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if v_order.expires_at <= now() then raise exception 'order_expired' using errcode = 'P0001'; end if;
  select * into v_pi from payments.payment_intent i where i.idempotency_key = 'pi:' || p_order_id::text;
  if not found then raise exception 'no_payment_intent' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'user_id', v_uid, 'intent_id', v_pi.id, 'order_id', v_order.id, 'intent_status', v_pi.status, 'provider', v_pi.pa_provider,
    'amount_paise', v_pi.amount_paise, 'pa_order_id', v_pi.pa_order_id, 'attempt_no', v_pi.pa_attempt_no,
    'seconds_left', greatest(0, floor(extract(epoch from (v_order.expires_at - now())))::int),
    'prepaid_open', not platform.flag_on('prepaid.disabled'));
end $$;

-- 6b. service role: start (model guard, kill switch, action row)
create function api.payment_order_begin(p_intent_id uuid, p_key_mode text, p_request_hash text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_pi    payments.payment_intent%rowtype;
  v_order oms."order"%rowtype;
  v_act   jsonb;
begin
  if p_intent_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  perform payments.assert_key_mode(p_key_mode);                                    -- the model guard (live needs the approved row)
  select * into v_pi from payments.payment_intent i where i.id = p_intent_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_pi.pa_provider <> 'razorpay' or v_pi.status not in ('created', 'pending') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  select * into v_order from oms."order" o where o.id = v_pi.order_id;
  if not found or v_order.status <> 'pending_payment' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if v_order.expires_at <= now() then raise exception 'order_expired' using errcode = 'P0001'; end if;
  if v_pi.pa_order_id is null and platform.flag_on('prepaid.disabled') then
    raise exception 'prepaid_disabled' using errcode = 'P0001';
  end if;
  v_act := payments.provider_action_intend('pi_' || v_pi.id::text || '_' || v_pi.pa_attempt_no::text, 'pi', 'razorpay', p_request_hash);
  return jsonb_build_object(
    'intent_id', v_pi.id, 'order_id', v_pi.order_id, 'amount_paise', v_pi.amount_paise, 'attempt_no', v_pi.pa_attempt_no,
    'pa_order_id', v_pi.pa_order_id, 'action_status', v_act ->> 'status', 'action_provider_id', v_act ->> 'provider_id',
    'seconds_left', greatest(0, floor(extract(epoch from (v_order.expires_at - now())))::int),
    'expires_at', v_order.expires_at);
end $$;

-- 6c. service role: store the provider order (idempotent for the same id)
create function api.payment_order_attach(p_intent_id uuid, p_attempt_no int, p_provider_order_id text, p_key_mode text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_pi payments.payment_intent%rowtype;
begin
  if p_intent_id is null or p_attempt_no is null or p_provider_order_id is null
     or p_provider_order_id !~ '^[A-Za-z0-9_]{1,64}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  perform payments.assert_key_mode(p_key_mode);
  select * into v_pi from payments.payment_intent i where i.id = p_intent_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_pi.pa_provider <> 'razorpay' or v_pi.pa_attempt_no <> p_attempt_no then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if v_pi.pa_order_id is not null and v_pi.pa_order_id <> p_provider_order_id then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'a different provider order is already stored';
  end if;
  if v_pi.pa_order_id is null or v_pi.pa_key_mode is distinct from p_key_mode then
    update payments.payment_intent set pa_order_id = p_provider_order_id, pa_key_mode = p_key_mode, version = version + 1 where id = v_pi.id;
  end if;
  perform payments.provider_action_resolve('pi_' || v_pi.id::text || '_' || p_attempt_no::text, 'done', p_provider_order_id, null);
  return jsonb_build_object('intent_id', v_pi.id, 'pa_order_id', p_provider_order_id, 'attempt_no', p_attempt_no);
end $$;

-- 6d. service role: the stored provider order does not exist any more at the provider (404): start a new attempt
create function api.payment_order_bump(p_intent_id uuid, p_attempt_no int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_pi payments.payment_intent%rowtype;
begin
  if p_intent_id is null or p_attempt_no is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into v_pi from payments.payment_intent i where i.id = p_intent_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_pi.pa_provider <> 'razorpay' or v_pi.status not in ('created', 'pending', 'failed') or v_pi.pa_attempt_no <> p_attempt_no
     or v_pi.pa_attempt_no >= 9999 then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  -- a row already 'done' (the order was created and stored) is final: the order has since gone away at the provider, which only moves the attempt counter
  if exists (select 1 from payments.provider_action a
              where a.key = 'pi_' || v_pi.id::text || '_' || p_attempt_no::text and a.status in ('intended', 'unknown')) then
    perform payments.provider_action_resolve('pi_' || v_pi.id::text || '_' || p_attempt_no::text, 'failed', null, 'order_gone');
  end if;
  update payments.payment_intent set pa_order_id = null, pa_key_mode = null, pa_attempt_no = pa_attempt_no + 1, version = version + 1 where id = v_pi.id;
  return jsonb_build_object('intent_id', v_pi.id, 'attempt_no', p_attempt_no + 1);
end $$;

-- 6e. service role: record how an attempt ended when no order was stored (failed = refused for good, unknown = outcome not known)
create function api.payment_order_resolve(p_intent_id uuid, p_attempt_no int, p_status text, p_result_code text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_intent_id is null or p_attempt_no is null or p_status not in ('failed', 'unknown')
     or (p_result_code is not null and p_result_code !~ '^[A-Za-z0-9_]{1,100}$') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  return payments.provider_action_resolve('pi_' || p_intent_id::text || '_' || p_attempt_no::text, p_status, null, p_result_code);
end $$;

-- 6f. as the CALLER: the success-callback fast path, step 1 (ownership, rate limit, what the provider payment must match)
create function api.payment_fastpath_begin(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := (select auth.uid());
  v_pi   payments.payment_intent%rowtype;
  v_umax int := payments.cfg_int('payments.fastpath.max_per_minute', 10, 1, 100);
  v_omax int := payments.cfg_int('payments.fastpath.max_per_order_per_minute', 5, 1, 100);
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_order_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not exists (select 1 from oms."order" o where o.id = p_order_id and o.customer_id = v_uid) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext('fastpath:' || v_uid::text));
  delete from payments.fastpath_attempt where at < now() - interval '1 day';
  if (select count(*) from payments.fastpath_attempt where user_id = v_uid and at > now() - interval '1 minute') >= v_umax
     or (select count(*) from payments.fastpath_attempt where order_id = p_order_id and at > now() - interval '1 minute') >= v_omax then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  insert into payments.fastpath_attempt (user_id, order_id) values (v_uid, p_order_id);
  select * into v_pi from payments.payment_intent i where i.idempotency_key = 'pi:' || p_order_id::text;
  if not found or v_pi.pa_provider <> 'razorpay' or v_pi.pa_order_id is null then
    raise exception 'no_payment_intent' using errcode = 'P0001';
  end if;
  return jsonb_build_object('user_id', v_uid, 'order_id', p_order_id, 'intent_id', v_pi.id, 'pa_order_id', v_pi.pa_order_id,
                            'amount_paise', v_pi.amount_paise, 'intent_status', v_pi.status);
end $$;

-- 6g. service role: step 2. The four mandatory checks (RAZORPAY-PLAN E), each in SQL so nothing the browser sent is trusted, then the
-- EXISTING idempotent apply. The values come from the Edge Function's own server-side fetch of the payment, never from the browser.
create function api.payment_fastpath_apply(
  p_user_id uuid, p_order_id uuid, p_provider_order_id text, p_provider_payment_id text,
  p_amount_paise bigint, p_status text, p_method text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_order oms."order"%rowtype;
  v_pi    payments.payment_intent%rowtype;
begin
  if p_user_id is null or p_order_id is null or p_provider_order_id is null or p_provider_payment_id is null
     or p_amount_paise is null or p_status is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into v_order from oms."order" o where o.id = p_order_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_order.customer_id <> p_user_id then                                         -- check 4: the caller owns the order
    raise exception 'fastpath_not_owner' using errcode = 'P0001';
  end if;
  select * into v_pi from payments.payment_intent i where i.idempotency_key = 'pi:' || p_order_id::text;
  if not found or v_pi.pa_provider <> 'razorpay' or v_pi.pa_order_id is null then
    raise exception 'no_payment_intent' using errcode = 'P0001';
  end if;
  if v_pi.pa_order_id <> p_provider_order_id then                                  -- check 1: the payment's order id is OUR stored provider order
    raise exception 'fastpath_order_mismatch' using errcode = 'P0001';
  end if;
  if p_amount_paise <> v_pi.amount_paise then                                      -- check 2: the amount equals the intent
    raise exception 'fastpath_amount_mismatch' using errcode = 'P0001';
  end if;
  if p_status <> 'captured' then                                                   -- check 3: the provider says captured
    raise exception 'fastpath_not_captured' using errcode = 'P0001';
  end if;
  return api.apply_payment_captured('razorpay', v_pi.pa_order_id, p_provider_payment_id, p_amount_paise, p_method);
end $$;

-- ===== ownership and grants =====
alter table payments.fastpath_attempt owner to r_payments;
alter function payments.tg_intent_key_mode_guard() owner to postgres;

alter function payments.approved_cfg(text)                 owner to postgres;
alter function payments.cfg_int(text, int, int, int)       owner to postgres;
alter function payments.provider_in_force()                owner to postgres;
alter function payments.model_approved()                   owner to postgres;
alter function payments.assert_key_mode(text)              owner to postgres;
revoke all on function payments.approved_cfg(text), payments.cfg_int(text, int, int, int), payments.provider_in_force(),
  payments.model_approved(), payments.assert_key_mode(text), payments.tg_intent_key_mode_guard()
  from public, anon, authenticated, service_role;
grant execute on function payments.approved_cfg(text), payments.cfg_int(text, int, int, int), payments.provider_in_force(),
  payments.model_approved(), payments.assert_key_mode(text) to r_payments, r_worker, postgres;
grant execute on function payments.tg_intent_key_mode_guard() to r_payments, postgres;

alter function api.create_payment_intent(uuid, text) owner to postgres;
revoke all on function api.create_payment_intent(uuid, text) from public, anon, service_role;
grant execute on function api.create_payment_intent(uuid, text) to authenticated;

-- as the caller (customer)
revoke all on function api.payment_options(), api.get_payment_state(uuid), api.payment_order_context(uuid), api.payment_fastpath_begin(uuid)
  from public, anon, service_role;
grant execute on function api.payment_options(), api.get_payment_state(uuid), api.payment_order_context(uuid), api.payment_fastpath_begin(uuid)
  to authenticated;

-- service role only (the Edge Function)
revoke all on function api.payment_order_begin(uuid, text, text), api.payment_order_attach(uuid, int, text, text),
  api.payment_order_bump(uuid, int), api.payment_order_resolve(uuid, int, text, text),
  api.payment_fastpath_apply(uuid, uuid, text, text, bigint, text, text) from public, anon, authenticated;
grant execute on function api.payment_order_begin(uuid, text, text), api.payment_order_attach(uuid, int, text, text),
  api.payment_order_bump(uuid, int), api.payment_order_resolve(uuid, int, text, text),
  api.payment_fastpath_apply(uuid, uuid, text, text, bigint, text, text) to service_role, postgres;
