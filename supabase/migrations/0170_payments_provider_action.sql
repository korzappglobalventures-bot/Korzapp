-- 0170_payments_provider_action
-- Source: docs/RAZORPAY-PLAN.md D1 and J "S1"; docs/DBSCHEMA.md 4.1, 12, 24, C-169; docs/05-system-design.md s17, s28 step 4.
-- Depends on 0003 (pgmq lanes), 0012 (payments tables), 0039 (record_webhook_event pattern).
--
-- WHAT THIS ADDS (slice S1 of the Razorpay plan; nothing calls a payment provider yet, no key is needed)
--   1. payments.payment_intent.pa_provider loses its default 'cashfree' (a Cashfree-era leftover, C-166/C-167): the provider is always explicit.
--      The only writer in the repo, api.create_payment_intent (0039), already passes it. Callers that relied on the default (pgTAP fixtures) now say 'mock'.
--   2. payments.provider_action: the action row of RAZORPAY-PLAN D1. Written BEFORE every provider call that has no usable idempotency key
--      (status 'intended'), resolved afterwards (done / failed / unknown). key = our business key (unique forever); wire_key = the 34-char
--      value sent to the provider (kind(2) + first 32 hex of sha256(key)), CHECKED against key so the TypeScript helper and the database
--      cannot drift. INSERT-only except the result columns (status, provider_id once, result_code, updated_at); never deleted.
--      Access only through two functions (r_worker, postgres): provider_action_intend and provider_action_resolve.
--   3. api.enqueue_payment_webhook(provider, raw_body, headers): the ONLY way the pa-webhook Edge Function (service role over REST) puts a
--      verified raw body on the pgmq `payments` lane, in the message shape the worker consumer already reads
--      { kind: 'webhook', provider, raw_body, headers }. Size limit from the approved config row payments.webhook.max_body_bytes (default
--      262144, which is also the consumer's own cap). Headers are whitelisted. Owned by the migrating role like the other api definer
--      functions; service_role and postgres only.
--
-- Error codes (all P0001): invalid_input, payload_too_large, idempotency_conflict, not_found, invalid_state.
set lock_timeout = '5s';

-- ===== 1. the provider is always explicit =====
alter table payments.payment_intent alter column pa_provider drop default;

-- ===== 2. payments.provider_action =====
create table payments.provider_action (
  id           uuid primary key default gen_random_uuid(),
  key          text not null unique check (length(key) between 1 and 200),       -- business key, e.g. 'rf_return_{id}'
  kind         text not null check (kind in ('rf','rc','rl','rd','rg','tr','tx','rv','rs','pi')),
  provider     text not null check (provider ~ '^[a-z_]{1,32}$'),
  wire_key     text not null unique,
  request_hash text check (request_hash is null or request_hash ~ '^[0-9a-f]{64}$'),  -- sha256 of the request body, to catch a changed retry
  status       text not null default 'intended' check (status in ('intended','done','failed','unknown')),
  provider_id  text check (provider_id is null or length(provider_id) between 1 and 200),   -- Razorpay id of the object created or changed
  result_code  text check (result_code is null or length(result_code) <= 100),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint provider_action_wire_key_matches
    check (wire_key = kind || left(encode(sha256(convert_to(key, 'UTF8')), 'hex'), 32))
);
comment on table payments.provider_action is
  'RAZORPAY-PLAN D1: intent row written before a provider call; wire_key is what the provider sees (<= 36 chars). Only status, provider_id (once) and result_code change.';
create index provider_action_open_idx on payments.provider_action (created_at) where status in ('intended','unknown');

create function payments.tg_provider_action_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'append_only: delete on payments.provider_action' using errcode = 'P0001';
  end if;
  if (to_jsonb(new) - 'status' - 'provider_id' - 'result_code' - 'updated_at')
     <> (to_jsonb(old) - 'status' - 'provider_id' - 'result_code' - 'updated_at') then
    raise exception 'append_only: only status, provider_id, result_code of provider_action may change' using errcode = 'P0001';
  end if;
  if old.provider_id is not null and new.provider_id is distinct from old.provider_id then
    raise exception 'append_only: provider_id is set once' using errcode = 'P0001';
  end if;
  -- done and failed are final; unknown may still resolve; intended may go anywhere
  if old.status in ('done','failed') and new.status <> old.status then
    raise exception 'invalid_state: provider_action % is final' , old.status using errcode = 'P0001';
  end if;
  if old.status = 'unknown' and new.status = 'intended' then
    raise exception 'invalid_state: unknown cannot return to intended' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger provider_action_guard before update or delete on payments.provider_action
  for each row execute function payments.tg_provider_action_guard();

create function payments.tg_provider_action_no_truncate() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'append_only: truncate on payments.provider_action' using errcode = 'P0001';
end $$;
create trigger provider_action_no_truncate before truncate on payments.provider_action
  for each statement execute function payments.tg_provider_action_no_truncate();

alter table payments.provider_action enable row level security;   -- no policy: deny-all; the functions below are the only path

-- intend: idempotent. A repeat with the same kind and request hash returns the existing row (created = false); a different kind, provider or
-- request hash under the same key is a bug on the caller's side and is refused.
create function payments.provider_action_intend(
  p_key text, p_kind text, p_provider text, p_request_hash text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row  payments.provider_action;
  v_wire text;
begin
  if p_key is null or length(p_key) not between 1 and 200
     or p_kind is null or p_kind not in ('rf','rc','rl','rd','rg','tr','tx','rv','rs','pi')
     or p_provider is null or p_provider !~ '^[a-z_]{1,32}$'
     or (p_request_hash is not null and p_request_hash !~ '^[0-9a-f]{64}$') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_wire := p_kind || left(encode(sha256(convert_to(p_key, 'UTF8')), 'hex'), 32);
  insert into payments.provider_action (key, kind, provider, wire_key, request_hash)
  values (p_key, p_kind, p_provider, v_wire, p_request_hash)
  on conflict (key) do nothing
  returning * into v_row;
  if found then
    return jsonb_build_object('created', true, 'id', v_row.id, 'wire_key', v_row.wire_key, 'status', v_row.status);
  end if;
  select * into v_row from payments.provider_action a where a.key = p_key;
  if v_row.kind <> p_kind or v_row.provider <> p_provider
     or v_row.request_hash is distinct from p_request_hash then
    raise exception 'idempotency_conflict' using errcode = 'P0001';
  end if;
  return jsonb_build_object('created', false, 'id', v_row.id, 'wire_key', v_row.wire_key, 'status', v_row.status,
                            'provider_id', v_row.provider_id, 'result_code', v_row.result_code);
end $$;

create function payments.provider_action_resolve(
  p_key text, p_status text, p_provider_id text default null, p_result_code text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_row payments.provider_action;
begin
  if p_key is null or p_status is null or p_status not in ('done','failed','unknown') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into v_row from payments.provider_action a where a.key = p_key for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_row.status in ('done','failed') and v_row.status = p_status
     and v_row.provider_id is not distinct from coalesce(p_provider_id, v_row.provider_id) then
    return jsonb_build_object('status', v_row.status, 'changed', false);       -- a repeated resolve is a no-op
  end if;
  update payments.provider_action
     set status = p_status,
         provider_id = coalesce(provider_id, p_provider_id),
         result_code = coalesce(p_result_code, result_code),
         updated_at = now()
   where id = v_row.id;
  return jsonb_build_object('status', p_status, 'changed', true);
end $$;

-- ===== 3. api.enqueue_payment_webhook =====
create function api.enqueue_payment_webhook(p_provider text, p_raw_body text, p_headers jsonb default '{}'::jsonb)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_max     bigint := 262144;
  v_cfg     bigint;
  v_headers jsonb := '{}'::jsonb;
  v_k       text;
  v_v       jsonb;
begin
  if p_provider is null or p_provider !~ '^[a-z_]{1,32}$'
     or p_raw_body is null or length(p_raw_body) = 0
     or p_headers is null or jsonb_typeof(p_headers) <> 'object' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select (c.value #>> '{}')::bigint into v_cfg
    from platform.config_value c
   where c.key = 'payments.webhook.max_body_bytes' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,9}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_cfg is not null and v_cfg > 0 then v_max := least(v_cfg, 262144); end if;   -- the consumer's own cap is 256 KB
  if octet_length(p_raw_body) > v_max then
    raise exception 'payload_too_large' using errcode = 'P0001';
  end if;
  -- only the headers the consumer reads, lower-case names, short string values
  for v_k, v_v in select * from jsonb_each(p_headers) loop
    if lower(v_k) in ('x-razorpay-signature','x-razorpay-event-id','content-type')
       and jsonb_typeof(v_v) = 'string' and length(v_v #>> '{}') <= 512 then
      v_headers := v_headers || jsonb_build_object(lower(v_k), v_v);
    end if;
  end loop;
  return (select pgmq.send('payments', jsonb_build_object(
            'kind', 'webhook', 'provider', p_provider, 'raw_body', p_raw_body, 'headers', v_headers)))::bigint;
end $$;

-- ===== ownership and grants (pattern of 0012 / 0039) =====
alter table payments.provider_action owner to r_payments;
alter function payments.tg_provider_action_guard()       owner to r_payments;
alter function payments.tg_provider_action_no_truncate() owner to r_payments;
alter function payments.provider_action_intend(text, text, text, text)   owner to r_payments;
alter function payments.provider_action_resolve(text, text, text, text)  owner to r_payments;

revoke all on payments.provider_action from public, anon, authenticated, service_role;
revoke all on function payments.provider_action_intend(text, text, text, text)  from public, anon, authenticated, service_role;
revoke all on function payments.provider_action_resolve(text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function payments.provider_action_intend(text, text, text, text)  to r_worker, postgres;
grant execute on function payments.provider_action_resolve(text, text, text, text) to r_worker, postgres;

-- api.enqueue_payment_webhook stays owned by the migrating role (like api.has_permission, 0004): it calls pgmq.send. Only the Edge Function's
-- service-role key may run it; a browser role cannot.
revoke all on function api.enqueue_payment_webhook(text, text, jsonb) from public, anon, authenticated;
grant execute on function api.enqueue_payment_webhook(text, text, jsonb) to service_role, postgres;
