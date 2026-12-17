-- 0197_linked_accounts
-- Source: docs/RAZORPAY-PLAN.md F1 to F4 and J "S4"; docs/DBSCHEMA.md 4, 12, 24, C-197; docs/05-system-design.md s28 to s31.
-- Depends on 0170 (provider_action, the wire key), 0180 (api.kyc_decrypt_grant), 0184 (payments.approved_cfg, cfg_int, provider_in_force, model_approved;
--            latest api.create_payment_intent text), 0189 (latest api.place_order and api.checkout_preview text), 0175 (the permission pattern,
--            parties.finance_seller / require_finance of 0073).
--
-- WHAT THIS ADDS (slice S4 of the Razorpay plan: a linked account per seller; NO Razorpay call is made by any SQL here, none exists without keys)
--   1. payments.linked_account (one row per seller, seller_id is the key; the S5 CONTRACT: seller_id, pa_account_id and the state value 'activated' are
--      stable names). It holds ONLY Razorpay ids, a state, a fixed reason code, field-reference codes and bookkeeping. NEVER a PAN, an account number,
--      a name or an address. A transition guard allows only the moves of parties.linked_account_transition_ok; ids are set once.
--      States: not_created, creating, awaiting_bank, needs_clarification, under_review, activated, suspended, rejected, failed.
--   2. payments.linked_account_event (insert-only evidence of every webhook or poll answer: applied, stale, unknown account, illegal move).
--   3. provider_action gets the wire kind 'la' (linked account step) so every Razorpay write of the Edge Function razorpay-link-seller has an intent
--      row BEFORE the call (RAZORPAY-PLAN D1). A step that crashed between the call and its record is NEVER repeated blindly: it stops as
--      'outcome_unknown' and a person confirms (api.admin_linked_account_retry with p_confirm_absent, or ..._attach).
--   4. THE RULE (plan F4): parties.shop_prepaid_state(seller) says whether a shop may take prepaid money. It matters ONLY when the Route model is in
--      force (parties.route_in_force: provider 'razorpay' AND the approved row payments.model = 'route'); otherwise every shop is available and
--      nothing changes. The shop is available only when its linked account is 'activated' and older than the cooling hours.
--      Enforced on the SERVER in api.place_order and api.create_payment_intent (error prepaid_unavailable_shop, detail 'seller <id>', hint = shop name)
--      and shown in api.checkout_preview (switches.prepaid_blocked_sellers).
--   5. Worker and Edge Function RPCs (api, service role / r_worker only): linked_account_claim (lease with SKIP LOCKED), _begin, _action, _record,
--      _apply_event (webhook and poll, idempotent, out of order safe), _poll_candidates, _polled.
--   6. Staff and seller RPCs: admin_linked_accounts_list, admin_linked_account_retry, _note, _attach (permission payments.linked_account.manage, AAL2
--      through api.has_permission; super_admin and ops_admin; DRAFT holders), seller_linked_account_notice (plain words, no ids).
--
-- Config keys (approved global rows only; NONE is seeded; every number is a developer default, not a business rule):
--   payments.linked_account.enabled            bool   no row = the job is idle (fail closed)
--   payments.linked_account.cooling_hours      int    0..720, default 24 (Razorpay documents 24 hours for a NEW account [V]; also applied after a bank change, a
--                                                     design choice [UNVERIFIED])
--   payments.linked_account.max_attempts       int    1..20, default 5 (automatic retries of a failed run; an admin retry resets it)
--   payments.linked_account.poll_minutes       int    5..1440, default 30 (status poll of an account that is not settled in state)
--   payments.linked_account.profile_category / profile_subcategory / business_type    text   the Razorpay profile of a seller. NO default: without
--                                                     them the run stops with the reason 'profile_not_configured' (the owner decides, plan K2)
-- Error codes (P0001): invalid_input, not_found, invalid_state, forbidden, not_authenticated, stale_version, prepaid_unavailable_shop.
set lock_timeout = '5s';

-- ===== 1. permission (DRAFT holders, [TBD, client]; AAL2 through api.has_permission like every staff key) =====
insert into identity.permission (role_id, code)
select r.id, 'payments.linked_account.manage' from identity.role r where r.code in ('super_admin', 'ops_admin')
on conflict do nothing;

-- ===== 2. provider_action: the wire kind 'la' =====
alter table payments.provider_action drop constraint provider_action_kind_check;
alter table payments.provider_action add constraint provider_action_kind_check
  check (kind in ('rf','rc','rl','rd','rg','tr','tx','rv','rs','pi','la'));

create or replace function payments.provider_action_intend(
  p_key text, p_kind text, p_provider text, p_request_hash text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row  payments.provider_action;
  v_wire text;
begin
  if p_key is null or length(p_key) not between 1 and 200
     or p_kind is null or p_kind not in ('rf','rc','rl','rd','rg','tr','tx','rv','rs','pi','la')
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

-- ===== 3. tables =====
create table payments.linked_account (
  seller_id          uuid primary key,                                   -- ref: parties.seller(id) (no FK across schemas, like every payments table)
  provider           text not null default 'razorpay' check (provider ~ '^[a-z_]{1,32}$'),
  pa_account_id      text check (pa_account_id is null or pa_account_id ~ '^[A-Za-z0-9_]{3,64}$'),
  pa_stakeholder_id  text check (pa_stakeholder_id is null or pa_stakeholder_id ~ '^[A-Za-z0-9_]{3,64}$'),
  pa_product_id      text check (pa_product_id is null or pa_product_id ~ '^[A-Za-z0-9_]{3,64}$'),
  state              text not null default 'not_created' check (state in
                       ('not_created', 'creating', 'awaiting_bank', 'needs_clarification', 'under_review', 'activated', 'suspended', 'rejected', 'failed')),
  reason             text check (reason is null or reason ~ '^[a-z][a-z0-9_]{2,47}$'),          -- a fixed code, never provider text
  requirements       jsonb not null default '[]'::jsonb check (jsonb_typeof(requirements) = 'array' and length(requirements::text) <= 4000),
  staff_note         text check (staff_note is null or char_length(staff_note) between 1 and 300),
  bank_account_id    uuid,                                               -- OUR bank row last sent to the provider (never a value)
  bank_synced_at     timestamptz,
  epoch              int not null default 1 check (epoch between 1 and 9999),   -- bumps on a definite failure and on a staff retry: a new action key
  attempts           int not null default 0 check (attempts >= 0),
  next_attempt_at    timestamptz,
  retry_requested    boolean not null default false,
  lease_until        timestamptz,
  lease_owner        text check (lease_owner is null or length(lease_owner) <= 64),
  last_error_code    text check (last_error_code is null or last_error_code ~ '^[a-z][a-z0-9_]{2,47}$'),
  last_event_at      timestamptz,                                        -- the provider time of the newest applied event (out-of-order guard)
  last_polled_at     timestamptz,
  account_created_at timestamptz,
  activated_at       timestamptz,
  version            int not null default 1,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
comment on table payments.linked_account is
  'RAZORPAY-PLAN F3, S4 (C-197): one Razorpay linked account per seller. Ids and a state only; never a PAN, bank value, name or address. S5 reads seller_id, pa_account_id and state = activated.';
create unique index linked_account_pa_account_uq on payments.linked_account (pa_account_id) where pa_account_id is not null;
create index linked_account_due_idx on payments.linked_account (next_attempt_at) where state in ('not_created', 'failed', 'awaiting_bank', 'creating');
create index linked_account_state_idx on payments.linked_account (state, updated_at);
alter table payments.linked_account enable row level security;          -- no policy: deny-all; the functions below are the only path

create table payments.linked_account_event (
  id            bigint generated always as identity primary key,
  event_key     text not null unique check (length(event_key) between 1 and 200),
  seller_id     uuid,                                                    -- null for an unknown account
  pa_account_id text check (pa_account_id is null or pa_account_id ~ '^[A-Za-z0-9_]{3,64}$'),
  event_type    text not null check (length(event_type) between 1 and 100),
  to_state      text check (to_state is null or to_state in ('under_review', 'needs_clarification', 'activated', 'suspended', 'rejected')),
  event_at      timestamptz,
  outcome       text not null check (outcome in ('applied', 'stale', 'unknown_account', 'illegal_move', 'no_change')),
  source        text not null check (source in ('webhook', 'poll')),
  created_at    timestamptz not null default now()
);
create index linked_account_event_seller_idx on payments.linked_account_event (seller_id, id desc);
alter table payments.linked_account_event enable row level security;

-- ===== 4. guards (functions in parties, owned by postgres; the payments ownership test of 0012 lists only r_payments functions) =====
create function parties.linked_account_transition_ok(p_from text, p_to text) returns boolean
language sql immutable set search_path = '' as $$
  select p_from = p_to or (p_from, p_to) in (values
    ('not_created', 'creating'), ('not_created', 'awaiting_bank'), ('not_created', 'failed'),
    ('creating', 'awaiting_bank'), ('creating', 'under_review'), ('creating', 'needs_clarification'), ('creating', 'activated'),
    ('creating', 'suspended'), ('creating', 'rejected'), ('creating', 'failed'),
    ('awaiting_bank', 'creating'), ('awaiting_bank', 'failed'),
    ('under_review', 'needs_clarification'), ('under_review', 'activated'), ('under_review', 'suspended'), ('under_review', 'rejected'),
    ('needs_clarification', 'under_review'), ('needs_clarification', 'activated'), ('needs_clarification', 'suspended'), ('needs_clarification', 'rejected'),
    ('activated', 'suspended'), ('activated', 'needs_clarification'), ('activated', 'under_review'),
    ('suspended', 'activated'), ('suspended', 'under_review'), ('suspended', 'needs_clarification'), ('suspended', 'rejected'),
    ('rejected', 'creating'), ('rejected', 'under_review'), ('rejected', 'needs_clarification'), ('rejected', 'activated'),
    ('failed', 'creating'), ('failed', 'awaiting_bank'), ('failed', 'not_created'))
$$;

create function parties.tg_linked_account_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'append_only: delete on payments.linked_account' using errcode = 'P0001';
  end if;
  if new.seller_id <> old.seller_id or new.provider <> old.provider or new.created_at <> old.created_at then
    raise exception 'append_only: seller_id, provider and created_at never change' using errcode = 'P0001';
  end if;
  if not parties.linked_account_transition_ok(old.state, new.state) then
    raise exception 'invalid_state: linked account % to %', old.state, new.state using errcode = 'P0001';
  end if;
  -- ids are set once; a different value is a bug or an attack
  if old.pa_account_id is not null and new.pa_account_id is distinct from old.pa_account_id
     or old.pa_stakeholder_id is not null and new.pa_stakeholder_id is distinct from old.pa_stakeholder_id
     or old.pa_product_id is not null and new.pa_product_id is distinct from old.pa_product_id then
    raise exception 'append_only: a provider id is set once' using errcode = 'P0001';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger linked_account_guard before update or delete on payments.linked_account
  for each row execute function parties.tg_linked_account_guard();

create function parties.tg_linked_account_event_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'append_only: payments.linked_account_event is insert-only' using errcode = 'P0001';
end $$;
create trigger linked_account_event_guard before update or delete on payments.linked_account_event
  for each row execute function parties.tg_linked_account_event_guard();
create trigger linked_account_event_no_truncate before truncate on payments.linked_account_event
  for each statement execute function parties.tg_linked_account_event_guard();

-- ===== 5. config helpers (owner postgres: they read platform.config_value through payments.approved_cfg) =====
create function parties.route_in_force() returns boolean
language sql stable security definer set search_path = '' as $$
  select payments.provider_in_force() = 'razorpay'
     and coalesce((select v #>> '{}' from (select payments.approved_cfg('payments.model') as v) x where jsonb_typeof(v) = 'string'), '') = 'route'
$$;

create function parties.linked_account_enabled() returns boolean
language sql stable security definer set search_path = '' as $$
  select payments.provider_in_force() = 'razorpay'
     and coalesce((select v = 'true'::jsonb from (select payments.approved_cfg('payments.linked_account.enabled') as v) x), false)
$$;

create function parties.linked_account_cooling_hours() returns int
language sql stable security definer set search_path = '' as $$
  select payments.cfg_int('payments.linked_account.cooling_hours', 24, 0, 720)
$$;

-- A short text config value (profile fields): a plain token, never free text.
create function parties.linked_account_cfg_text(p_key text) returns text
language sql stable security definer set search_path = '' as $$
  select (select v #>> '{}' from (select payments.approved_cfg(p_key) as v) x
           where jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^[A-Za-z0-9_ &,.()/-]{1,80}$')
$$;

-- ===== 6. THE RULE: may this shop take prepaid money? =====
create function parties.shop_prepaid_state(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  a     payments.linked_account%rowtype;
  v_hrs int;
  v_ref timestamptz;
begin
  if not parties.route_in_force() then
    return jsonb_build_object('available', true, 'reason', null, 'enforced', false);      -- the model is not Route: nothing changes
  end if;
  select * into a from payments.linked_account l where l.seller_id = p_seller_id;
  if not found then
    return jsonb_build_object('available', false, 'reason', 'not_created', 'enforced', true);
  end if;
  if a.state <> 'activated' then
    return jsonb_build_object('available', false, 'reason', a.state, 'enforced', true);
  end if;
  v_hrs := parties.linked_account_cooling_hours();
  v_ref := greatest(coalesce(a.account_created_at, a.activated_at, a.created_at), coalesce(a.bank_synced_at, '-infinity'::timestamptz));
  if now() < v_ref + make_interval(hours => v_hrs) then
    return jsonb_build_object('available', false, 'reason', 'cooling', 'enforced', true, 'until', v_ref + make_interval(hours => v_hrs));
  end if;
  return jsonb_build_object('available', true, 'reason', null, 'enforced', true);
end $$;

-- the seller names of a cart or an order that cannot take prepaid right now (empty when the model is not Route)
create function parties.prepaid_blocked_sellers(p_seller_ids uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('seller_id', s.id, 'seller_name', s.display_name, 'reason', st ->> 'reason') order by s.id), '[]'::jsonb)
    from unnest(coalesce(p_seller_ids, '{}'::uuid[])) as x(sid)
    join parties.seller s on s.id = x.sid
    cross join lateral (select parties.shop_prepaid_state(s.id) as st) q
   where not (st ->> 'available')::boolean
$$;

-- ===== 7. internal state setter (the ONE place a state changes) =====
-- Locks the row, checks the move, writes state, reason, requirements; clears the retry flag; stamps activated_at. Returns the row's new state.
create function parties.linked_account_set_state(
  p_seller_id uuid, p_to text, p_reason text, p_requirements jsonb default null, p_event_at timestamptz default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare a payments.linked_account%rowtype;
begin
  select * into a from payments.linked_account l where l.seller_id = p_seller_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if not parties.linked_account_transition_ok(a.state, p_to) then
    raise exception 'invalid_state' using errcode = 'P0001', detail = a.state || ' to ' || p_to;
  end if;
  update payments.linked_account
     set state = p_to,
         reason = p_reason,
         requirements = coalesce(p_requirements, case when p_to = 'needs_clarification' then requirements else '[]'::jsonb end),
         last_event_at = coalesce(p_event_at, last_event_at),
         activated_at = case when p_to = 'activated' and activated_at is null then now() else activated_at end,
         version = version + 1
   where seller_id = p_seller_id;
  if a.state is distinct from p_to and p_to in ('rejected', 'suspended', 'needs_clarification', 'activated') then
    perform platform.emit_outbox_event('payments', p_seller_id::text, 'payments.linked_account_changed',
      jsonb_build_object('seller_id', p_seller_id, 'from', a.state, 'to', p_to, 'reason', p_reason,
                         'severity', case when p_to in ('rejected', 'suspended') then 'high' else 'info' end), null);
  end if;
  return p_to;
end $$;

-- Requirements from the provider reduced to field codes only: [{"field":"settlements.account_number","code":"field_missing"}]. Free text never passes.
create function parties.linked_account_clean_requirements(p_in jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('field', s.e ->> 'field', 'code', s.e ->> 'code') order by s.n) filter (where
           jsonb_typeof(s.e) = 'object' and (s.e ->> 'field') ~ '^[a-z0-9_.\[\]]{1,80}$' and (s.e ->> 'code') ~ '^[a-z][a-z0-9_]{2,47}$'), '[]'::jsonb)
    from jsonb_array_elements(case when jsonb_typeof(p_in) = 'array' then p_in else '[]'::jsonb end) with ordinality as s(e, n)
   where s.n <= 30
$$;

-- one audit row; never a value
create function parties.linked_account_audit(p_actor uuid, p_role text, p_action text, p_seller uuid, p_reason text, p_before jsonb, p_after jsonb) returns void
language sql volatile security definer set search_path = '' as $$
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (p_actor, p_role, p_action, 'parties.seller', p_seller::text, nullif(current_setting('app.request_id', true), ''), p_reason, p_before, p_after)
$$;


-- =====================================================================================================================
-- 8. Worker and Edge Function RPCs (api; service role and r_worker only, never a browser role)
-- =====================================================================================================================

-- The worker job: seed a row for every approved seller, then take a lease on the ones that are due. Idle (returns []) until the approved rows
-- payments.pa_provider = razorpay AND payments.linked_account.enabled = true exist: fail closed.
create function api.linked_account_claim(p_limit int default 5, p_owner text default 'worker:link-approved-sellers', p_lease_seconds int default 300)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 5), 1), 20);
  v_lease int := least(greatest(coalesce(p_lease_seconds, 300), 30), 1800);
  v_max   int := payments.cfg_int('payments.linked_account.max_attempts', 5, 1, 20);
  v_out   jsonb;
  r       record;
begin
  if p_owner is null or p_owner !~ '^[a-z0-9][a-z0-9_.:-]{2,63}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if not parties.linked_account_enabled() then
    return '[]'::jsonb;
  end if;
  -- a run that died with the lease expired and no attempts left stops here instead of looping for ever
  for r in select l.seller_id from payments.linked_account l
            where l.state = 'creating' and (l.lease_until is null or l.lease_until < now()) and l.attempts >= v_max
            order by l.seller_id limit 50 for update skip locked loop
    perform parties.linked_account_set_state(r.seller_id, 'failed', 'too_many_attempts');
    update payments.linked_account set last_error_code = 'too_many_attempts', lease_until = null, lease_owner = null where seller_id = r.seller_id;
  end loop;

  insert into payments.linked_account (seller_id)
  select s.id from parties.seller s
   where s.status in ('approved', 'live') and not exists (select 1 from payments.linked_account l where l.seller_id = s.id)
   order by s.approved_at nulls last, s.id
   limit v_limit * 4
  on conflict (seller_id) do nothing;

  with due as (
    select l.seller_id
      from payments.linked_account l
      join parties.seller s on s.id = l.seller_id
     where s.status in ('approved', 'live')
       and (l.lease_until is null or l.lease_until < now())
       and (
            (l.state = 'not_created' and coalesce(l.next_attempt_at, now()) <= now())
         or (l.state = 'failed' and (l.retry_requested
                                     or (l.attempts < v_max and l.last_error_code is distinct from 'outcome_unknown'
                                         and coalesce(l.next_attempt_at, now()) <= now())))
         or (l.state = 'awaiting_bank' and coalesce(l.next_attempt_at, now()) <= now()
             and exists (select 1 from parties.seller_bank_account b where b.seller_id = l.seller_id and b.status = 'verified' and b.is_primary))
         or (l.state = 'creating' and l.attempts < v_max)
         or (l.state in ('needs_clarification', 'under_review', 'activated', 'suspended') and coalesce(l.next_attempt_at, now()) <= now()
             and (l.retry_requested
                  or (l.pa_product_id is not null and exists (select 1 from parties.seller_bank_account b
                                                               where b.seller_id = l.seller_id and b.status = 'verified' and b.is_primary
                                                                 and b.id is distinct from l.bank_account_id))))
         or (l.state = 'rejected' and l.retry_requested)
       )
     order by l.updated_at, l.seller_id
     limit v_limit
       for update of l skip locked)
  , taken as (
    update payments.linked_account l
       set lease_until = now() + make_interval(secs => v_lease), lease_owner = p_owner
      from due d
     where l.seller_id = d.seller_id
    returning l.seller_id, l.state, l.attempts, l.retry_requested)
  select coalesce(jsonb_agg(jsonb_build_object('seller_id', t.seller_id, 'state', t.state, 'attempts', t.attempts, 'retry_requested', t.retry_requested)
                            order by t.seller_id), '[]'::jsonb)
    into v_out from taken t;
  return v_out;
end $$;

-- Begin a run for one leased seller: the NON-SECRET facts the Edge Function needs to build the provider payloads. No PAN, no account number (those
-- only ever come through api.kyc_decrypt_grant). The owner's email and phone are needed by the provider and go only into the request; the Edge
-- Function logs neither.
create function api.linked_account_begin(p_seller_id uuid, p_request_id text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  a    payments.linked_account%rowtype;
  s    parties.seller%rowtype;
  v_wh record;
  v_bk record;
  v_ow record;
begin
  if p_seller_id is null or p_request_id is null or p_request_id !~ '^[A-Za-z0-9._:-]{8,64}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if not parties.linked_account_enabled() then raise exception 'invalid_state' using errcode = 'P0001', detail = 'disabled'; end if;
  select * into a from payments.linked_account l where l.seller_id = p_seller_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if a.lease_until is null or a.lease_until < now() then raise exception 'invalid_state' using errcode = 'P0001', detail = 'no_lease'; end if;
  select * into s from parties.seller x where x.id = p_seller_id;
  if not found or s.status not in ('approved', 'live') then raise exception 'invalid_state' using errcode = 'P0001', detail = 'seller_not_eligible'; end if;

  update payments.linked_account set attempts = attempts + 1 where seller_id = p_seller_id;
  if a.state in ('not_created', 'failed', 'awaiting_bank', 'rejected') then
    perform parties.linked_account_set_state(p_seller_id, 'creating', null);
  end if;

  select w.address, w.pincode into v_wh from parties.seller_warehouse w where w.seller_id = p_seller_id and w.active order by w.is_pickup desc, w.id limit 1;
  select b.id, b.account_holder, b.ifsc, b.account_last4::text as last4 into v_bk from parties.seller_bank_account b
   where b.seller_id = p_seller_id and b.status = 'verified' and b.is_primary limit 1;
  select u.email, u.phone_e164 into v_ow from identity.user_profile u where u.user_id = s.owner_user_id;

  select * into a from payments.linked_account l where l.seller_id = p_seller_id;
  return jsonb_build_object(
    'seller_id', p_seller_id, 'state', a.state, 'epoch', a.epoch, 'attempts', a.attempts, 'resubmit', a.retry_requested,
    'pa_account_id', a.pa_account_id, 'pa_stakeholder_id', a.pa_stakeholder_id, 'pa_product_id', a.pa_product_id, 'bank_account_id_sent', a.bank_account_id,
    'seller', jsonb_build_object('display_name', s.display_name, 'legal_name', s.legal_name, 'tax_segment', s.tax_segment, 'gstin', s.gstin),
    'owner', jsonb_build_object('email', v_ow.email, 'phone_e164', v_ow.phone_e164),
    'address', case when v_wh.pincode is null then null else jsonb_build_object('address', v_wh.address, 'pincode', v_wh.pincode) end,
    'bank', case when v_bk.id is null then null else jsonb_build_object('id', v_bk.id, 'holder', v_bk.account_holder, 'ifsc', v_bk.ifsc, 'last4', v_bk.last4) end,
    'pan_present', s.pan_enc is not null,
    'config', jsonb_build_object('category', parties.linked_account_cfg_text('payments.linked_account.profile_category'),
                                 'subcategory', parties.linked_account_cfg_text('payments.linked_account.profile_subcategory'),
                                 'business_type', parties.linked_account_cfg_text('payments.linked_account.business_type')));
end $$;

-- The key of a step's action row: stable inside an epoch, so a crashed step is found again and never repeated blindly.
create function parties.linked_account_action_key(p_seller_id uuid, p_step text, p_bank_account_id uuid, p_epoch int) returns text
language sql immutable set search_path = '' as $$
  select 'la:' || p_step || ':' || p_seller_id::text || ':' || p_epoch::text
         || case when p_step = 'bank' then ':' || coalesce(p_bank_account_id::text, 'none') else '' end
$$;

create function api.linked_account_action(p_seller_id uuid, p_step text, p_bank_account_id uuid default null, p_request_hash text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare a payments.linked_account%rowtype;
begin
  if p_seller_id is null or p_step is null or p_step not in ('account', 'stakeholder', 'product', 'stakeholder_patch', 'bank')
     or (p_step = 'bank' and p_bank_account_id is null) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into a from payments.linked_account l where l.seller_id = p_seller_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if a.lease_until is null or a.lease_until < now() then raise exception 'invalid_state' using errcode = 'P0001', detail = 'no_lease'; end if;
  return payments.provider_action_intend(parties.linked_account_action_key(p_seller_id, p_step, p_bank_account_id, a.epoch), 'la', 'razorpay', p_request_hash)
         || jsonb_build_object('epoch', a.epoch);
end $$;

create function api.linked_account_record(
  p_seller_id uuid, p_step text, p_outcome text, p_provider_id text default null, p_code text default null, p_bank_account_id uuid default null
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare a payments.linked_account%rowtype; v_key text;
begin
  if p_seller_id is null or p_step is null or p_step not in ('account', 'stakeholder', 'product', 'stakeholder_patch', 'bank')
     or p_outcome is null or p_outcome not in ('done', 'failed', 'unknown')
     or (p_code is not null and p_code !~ '^[a-z][a-z0-9_]{2,47}$')
     or (p_step = 'bank' and p_bank_account_id is null)
     or (p_outcome = 'done' and p_step in ('account', 'stakeholder', 'product') and (p_provider_id is null or p_provider_id !~ '^[A-Za-z0-9_]{3,64}$')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into a from payments.linked_account l where l.seller_id = p_seller_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  v_key := parties.linked_account_action_key(p_seller_id, p_step, p_bank_account_id, a.epoch);
  perform payments.provider_action_resolve(v_key, p_outcome, p_provider_id, p_code);
  if p_outcome = 'done' then
    update payments.linked_account set
        pa_account_id     = case when p_step = 'account'     then coalesce(pa_account_id, p_provider_id) else pa_account_id end,
        account_created_at = case when p_step = 'account'    then coalesce(account_created_at, now()) else account_created_at end,
        pa_stakeholder_id = case when p_step = 'stakeholder' then coalesce(pa_stakeholder_id, p_provider_id) else pa_stakeholder_id end,
        pa_product_id     = case when p_step = 'product'     then coalesce(pa_product_id, p_provider_id) else pa_product_id end,
        bank_account_id   = case when p_step = 'bank'        then p_bank_account_id else bank_account_id end,
        bank_synced_at    = case when p_step = 'bank'        then now() else bank_synced_at end
     where seller_id = p_seller_id;
  elsif p_outcome = 'failed' then
    update payments.linked_account set epoch = least(epoch + 1, 9999) where seller_id = p_seller_id;   -- a definite refusal: the next try is a new action
  end if;
  return jsonb_build_object('ok', true, 'step', p_step, 'outcome', p_outcome);
end $$;

-- End of a run: the state, the reason as a fixed code, the field codes (never provider text), and when to try again.
create function api.linked_account_finish(
  p_seller_id uuid, p_to_state text, p_reason text default null, p_requirements jsonb default null,
  p_error_code text default null, p_retry_after_seconds int default null
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare a payments.linked_account%rowtype; v_retry int; v_state text;
begin
  if p_seller_id is null
     or (p_to_state is not null and p_to_state not in ('awaiting_bank', 'needs_clarification', 'under_review', 'activated', 'suspended', 'rejected', 'failed'))
     or (p_reason is not null and p_reason !~ '^[a-z][a-z0-9_]{2,47}$')
     or (p_error_code is not null and p_error_code !~ '^[a-z][a-z0-9_]{2,47}$')
     or (p_retry_after_seconds is not null and p_retry_after_seconds not between 0 and 86400) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into a from payments.linked_account l where l.seller_id = p_seller_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  v_state := a.state;
  if p_to_state is not null and p_to_state <> a.state then
    v_state := parties.linked_account_set_state(p_seller_id, p_to_state, p_reason,
                                                case when p_requirements is null then null else parties.linked_account_clean_requirements(p_requirements) end);
  elsif p_to_state is not null then
    update payments.linked_account
       set reason = p_reason, requirements = case when p_requirements is null then requirements else parties.linked_account_clean_requirements(p_requirements) end
     where seller_id = p_seller_id;
  end if;
  v_retry := coalesce(p_retry_after_seconds, case when p_error_code is null then 0 else least(60 * power(2, least(a.attempts, 8))::int, 21600) end);
  update payments.linked_account
     set lease_until = null, lease_owner = null, retry_requested = false,
         last_error_code = p_error_code,
         attempts = case when p_error_code is null then 0 else attempts end,
         next_attempt_at = case when v_retry > 0 then now() + make_interval(secs => v_retry) else null end
   where seller_id = p_seller_id;
  perform parties.linked_account_audit(null, 'system', 'payments.linked_account.run', p_seller_id, p_error_code,
    jsonb_build_object('state', a.state), jsonb_build_object('state', v_state, 'reason', p_reason, 'error', p_error_code));
  return jsonb_build_object('ok', true, 'state', v_state);
end $$;

-- A provider state change from a webhook or a poll: idempotent (event key), safe out of order (provider time), and never for an account we do not know.
create function api.linked_account_apply_event(
  p_provider text, p_event_key text, p_event_type text, p_pa_account_id text, p_to_state text, p_event_at timestamptz,
  p_requirements jsonb default null, p_source text default 'webhook'
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  a      payments.linked_account%rowtype;
  v_id   bigint;
  v_out  text;
begin
  if p_provider is distinct from 'razorpay' or p_event_key is null or length(p_event_key) not between 1 and 200
     or p_event_type is null or length(p_event_type) not between 1 and 100
     or p_pa_account_id is null or p_pa_account_id !~ '^[A-Za-z0-9_]{3,64}$'
     or p_to_state is null or p_to_state not in ('under_review', 'needs_clarification', 'activated', 'suspended', 'rejected')
     or p_source is null or p_source not in ('webhook', 'poll') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into a from payments.linked_account l where l.pa_account_id = p_pa_account_id for update;
  if not found then
    insert into payments.linked_account_event (event_key, pa_account_id, event_type, to_state, event_at, outcome, source)
    values (p_event_key, p_pa_account_id, p_event_type, p_to_state, p_event_at, 'unknown_account', p_source)
    on conflict (event_key) do nothing returning id into v_id;
    if v_id is null then return jsonb_build_object('result', 'duplicate'); end if;
    perform parties.linked_account_audit(null, 'system', 'payments.linked_account.unknown_event', null, 'unknown_account', null,
      jsonb_build_object('event_type', p_event_type, 'source', p_source));
    return jsonb_build_object('result', 'unknown_account');
  end if;

  if p_event_at is not null and a.last_event_at is not null and p_event_at < a.last_event_at then
    v_out := 'stale';
  elsif not parties.linked_account_transition_ok(a.state, p_to_state) then
    v_out := 'illegal_move';
  elsif a.state = p_to_state then
    v_out := 'no_change';
  else
    v_out := 'applied';
  end if;
  insert into payments.linked_account_event (event_key, seller_id, pa_account_id, event_type, to_state, event_at, outcome, source)
  values (p_event_key, a.seller_id, p_pa_account_id, p_event_type, p_to_state, p_event_at, v_out, p_source)
  on conflict (event_key) do nothing returning id into v_id;
  if v_id is null then return jsonb_build_object('result', 'duplicate'); end if;

  if v_out = 'applied' then
    perform parties.linked_account_set_state(a.seller_id, p_to_state, case p_to_state when 'needs_clarification' then 'provider_needs_info' when 'rejected' then 'provider_rejected'
                                                                                   when 'suspended' then 'provider_suspended' else null end,
                                             case when p_requirements is null then null else parties.linked_account_clean_requirements(p_requirements) end, p_event_at);
    perform parties.linked_account_audit(null, 'system', 'payments.linked_account.event', a.seller_id, p_event_type,
      jsonb_build_object('state', a.state), jsonb_build_object('state', p_to_state, 'source', p_source));
  elsif v_out = 'no_change' then
    -- same state again: refresh the field codes and the event time only
    update payments.linked_account
       set requirements = case when p_to_state = 'needs_clarification' and p_requirements is not null then parties.linked_account_clean_requirements(p_requirements) else requirements end,
           last_event_at = greatest(coalesce(last_event_at, p_event_at), coalesce(p_event_at, last_event_at))
     where seller_id = a.seller_id;
  elsif v_out = 'illegal_move' then
    perform parties.linked_account_audit(null, 'system', 'payments.linked_account.illegal_move', a.seller_id, p_event_type,
      jsonb_build_object('state', a.state), jsonb_build_object('to', p_to_state, 'source', p_source));
  end if;
  return jsonb_build_object('result', v_out, 'seller_id', a.seller_id);
end $$;

-- Rows the poller should ask Razorpay about (a missed webhook is repaired here): never settled ones more often than the poll interval.
create function api.linked_account_poll_candidates(p_limit int default 25) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_min   int := payments.cfg_int('payments.linked_account.poll_minutes', 30, 5, 1440);
begin
  if not parties.linked_account_enabled() then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('seller_id', x.seller_id, 'pa_account_id', x.pa_account_id, 'pa_product_id', x.pa_product_id, 'state', x.state)
                                    order by x.sort_at)
                     from (select l.seller_id, l.pa_account_id, l.pa_product_id, l.state, coalesce(l.last_polled_at, '-infinity'::timestamptz) as sort_at
                             from payments.linked_account l
                            where l.pa_account_id is not null and l.pa_product_id is not null
                              and l.state in ('creating', 'under_review', 'needs_clarification', 'suspended', 'activated')
                              and (l.last_polled_at is null
                                   or l.last_polled_at < now() - make_interval(mins => case when l.state = 'activated' then 1440 else v_min end))
                            order by coalesce(l.last_polled_at, '-infinity'::timestamptz), l.seller_id
                            limit v_limit) x), '[]'::jsonb);
end $$;

create function api.linked_account_polled(p_seller_id uuid) returns void
language sql volatile security definer set search_path = '' as $$
  update payments.linked_account set last_polled_at = now() where seller_id = p_seller_id
$$;

-- =====================================================================================================================
-- 9. Staff and seller RPCs
-- =====================================================================================================================
create function api.admin_linked_accounts_list(p_state text default null, p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := parties.require_finance('payments.linked_account.manage');
  v_limit int := least(greatest(coalesce(p_limit, 25), 1), 50);
  v_at    timestamptz; v_sid uuid; v_items jsonb; v_next jsonb; v_n int;
  v_hrs   int := parties.linked_account_cooling_hours();
begin
  if p_state is not null and p_state not in ('not_created', 'creating', 'awaiting_bank', 'needs_clarification', 'under_review', 'activated', 'suspended', 'rejected', 'failed') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_after is not null and p_after <> 'null'::jsonb then
    begin v_at := (p_after ->> 'updated_at')::timestamptz; v_sid := (p_after ->> 'seller_id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
  end if;
  select count(*), coalesce(jsonb_agg(to_jsonb(q) - 'rn' order by q.updated_at desc, q.seller_id desc) filter (where q.rn <= v_limit), '[]'::jsonb)
    into v_n, v_items
    from (select l.seller_id, s.display_name as seller_name, l.state, l.reason, l.requirements, l.staff_note, l.attempts, l.last_error_code,
                 l.pa_account_id is not null as has_account, l.retry_requested, l.version, l.updated_at, l.activated_at,
                 case when l.state = 'activated' then greatest(coalesce(l.account_created_at, l.activated_at, l.created_at), coalesce(l.bank_synced_at, '-infinity'::timestamptz))
                                                       + make_interval(hours => v_hrs) end as cooling_until,
                 exists (select 1 from parties.seller_bank_account b where b.seller_id = l.seller_id and b.status = 'verified' and b.is_primary) as has_verified_bank,
                 row_number() over (order by l.updated_at desc, l.seller_id desc) as rn
            from payments.linked_account l join parties.seller s on s.id = l.seller_id
           where (p_state is null or l.state = p_state)
             and (v_at is null or (l.updated_at, l.seller_id) < (v_at, v_sid))
           order by l.updated_at desc, l.seller_id desc limit v_limit + 1) q;
  if v_n > v_limit then
    select jsonb_build_object('updated_at', i ->> 'updated_at', 'seller_id', i ->> 'seller_id') into v_next
      from jsonb_array_elements(v_items) with ordinality t(i, k) where k = v_limit;
  end if;
  return jsonb_build_object(
    'route_in_force', parties.route_in_force(), 'enabled', parties.linked_account_enabled(),
    'counts', coalesce((select jsonb_object_agg(c.state, c.n) from (select state, count(*) as n from payments.linked_account group by state) c), '{}'::jsonb),
    'items', v_items, 'next', v_next);
end $$;

-- A staff retry. A run that ended 'outcome_unknown' (the call may or may not have reached the provider) needs p_confirm_absent: the person looked
-- in the provider dashboard and nothing was created. Every retry starts a new epoch (a new action key) and resets the attempts.
create function api.admin_linked_account_retry(p_seller_id uuid, p_reason text, p_expected_version int, p_confirm_absent boolean default false) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid    uuid := parties.require_finance('payments.linked_account.manage');
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  a        payments.linked_account%rowtype;
  k        record;
begin
  if p_seller_id is null or v_reason is null or char_length(v_reason) not between 3 and 300 or p_expected_version is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into a from payments.linked_account l where l.seller_id = p_seller_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if a.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if a.state in ('activated', 'under_review', 'suspended')
     or (a.state = 'creating' and a.lease_until is not null and a.lease_until >= now()) then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if a.last_error_code = 'outcome_unknown' then
    if not coalesce(p_confirm_absent, false) then raise exception 'confirm_required' using errcode = 'P0001'; end if;
    for k in select pa.key from payments.provider_action pa
              where pa.key like 'la:%:' || p_seller_id::text || ':%' and pa.status in ('intended', 'unknown') loop
      perform payments.provider_action_resolve(k.key, 'failed', null, 'staff_confirmed_absent');
    end loop;
  end if;
  update payments.linked_account
     set epoch = least(epoch + 1, 9999), attempts = 0, next_attempt_at = null, retry_requested = true,
         lease_until = null, lease_owner = null, last_error_code = null, version = version + 1
   where seller_id = p_seller_id;
  perform parties.linked_account_audit(v_uid, 'staff', 'payments.linked_account.retry', p_seller_id, v_reason,
    jsonb_build_object('state', a.state, 'last_error', a.last_error_code), jsonb_build_object('confirm_absent', coalesce(p_confirm_absent, false)));
  return jsonb_build_object('seller_id', p_seller_id, 'state', a.state, 'version', a.version + 1);
end $$;

-- Staff text for the seller in plain words (never a value), optionally putting the account into "needs clarification" (prepaid is off meanwhile).
create function api.admin_linked_account_note(p_seller_id uuid, p_note text, p_mark_needs_clarification boolean, p_expected_version int) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid  uuid := parties.require_finance('payments.linked_account.manage');
  v_note text := nullif(btrim(regexp_replace(coalesce(p_note, ''), '[[:cntrl:]]', ' ', 'g')), '');
  a      payments.linked_account%rowtype;
begin
  if p_seller_id is null or p_expected_version is null or (v_note is not null and char_length(v_note) not between 3 and 300)
     or (coalesce(p_mark_needs_clarification, false) and v_note is null) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into a from payments.linked_account l where l.seller_id = p_seller_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if a.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if coalesce(p_mark_needs_clarification, false) then
    perform parties.linked_account_set_state(p_seller_id, 'needs_clarification', 'staff_marked');
  end if;
  update payments.linked_account set staff_note = v_note, version = version + 1 where seller_id = p_seller_id;
  -- the audit row keeps the length and the flag, not the text
  perform parties.linked_account_audit(v_uid, 'staff', 'payments.linked_account.note', p_seller_id, null,
    jsonb_build_object('state', a.state, 'had_note', a.staff_note is not null),
    jsonb_build_object('note_length', coalesce(char_length(v_note), 0), 'marked', coalesce(p_mark_needs_clarification, false)));
  return jsonb_build_object('seller_id', p_seller_id, 'version', a.version + 1);
end $$;

-- Staff tie an account that exists at the provider (found in its dashboard after an unknown outcome) to the seller, then the job continues the steps.
create function api.admin_linked_account_attach(p_seller_id uuid, p_pa_account_id text, p_reason text, p_expected_version int) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid    uuid := parties.require_finance('payments.linked_account.manage');
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  a        payments.linked_account%rowtype;
  k        record;
begin
  if p_seller_id is null or p_expected_version is null or v_reason is null or char_length(v_reason) not between 3 and 300
     or p_pa_account_id is null or p_pa_account_id !~ '^[A-Za-z0-9_]{3,64}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into a from payments.linked_account l where l.seller_id = p_seller_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if a.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if a.pa_account_id is not null or a.state not in ('not_created', 'failed') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  for k in select pa.key from payments.provider_action pa
            where pa.key like 'la:account:' || p_seller_id::text || ':%' and pa.status in ('intended', 'unknown') loop
    perform payments.provider_action_resolve(k.key, 'done', p_pa_account_id, 'attached_by_staff');
  end loop;
  begin
    update payments.linked_account
       set pa_account_id = p_pa_account_id, account_created_at = coalesce(account_created_at, now()), retry_requested = true,
           attempts = 0, next_attempt_at = null, last_error_code = null, lease_until = null, lease_owner = null, version = version + 1
     where seller_id = p_seller_id;
  exception when unique_violation then
    raise exception 'duplicate_account' using errcode = 'P0001';
  end;
  perform parties.linked_account_set_state(p_seller_id, 'creating', 'attached_by_staff');
  perform parties.linked_account_audit(v_uid, 'staff', 'payments.linked_account.attach', p_seller_id, v_reason,
    jsonb_build_object('state', a.state), jsonb_build_object('attached', true));
  return jsonb_build_object('seller_id', p_seller_id, 'version', a.version + 1);
end $$;

-- What the shop owner sees (plain words are the app's job; this returns codes). Nothing is shown unless the Route model is in force.
create function api.seller_linked_account_notice(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := parties.finance_seller(p_seller_id);
  a    payments.linked_account%rowtype;
  v_st jsonb;
begin
  if not parties.route_in_force() then
    return jsonb_build_object('applies', false);
  end if;
  v_st := parties.shop_prepaid_state(v_id);
  select * into a from payments.linked_account l where l.seller_id = v_id;
  return jsonb_build_object(
    'applies', true,
    'state', coalesce(a.state, 'not_created'),
    'reason', a.reason,
    'requirements', coalesce(a.requirements, '[]'::jsonb),
    'note', a.staff_note,
    'prepaid_available', (v_st ->> 'available')::boolean,
    'cooling_until', v_st -> 'until');
end $$;


-- =====================================================================================================================
-- 10. The three replaced functions. Each is copied VERBATIM from its latest text on origin/main with the lines marked 0197 added.
--     api.place_order: 0189 text.  api.checkout_preview: 0189 text.  api.create_payment_intent: 0184 text (no later file replaces it).
-- =====================================================================================================================
create or replace function api.place_order(
  p_idempotency_key      text,
  p_payment_method       text   default 'cod',
  p_address_id           uuid   default null,
  p_expected_total_paise bigint default null,
  p_delivery             jsonb  default null     -- 0109: per-seller delivery choice, see the header
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid           uuid := (select auth.uid());
  v_now           timestamptz := now();
  v_scope         text;
  v_hash          bytea;
  v_rows          int;
  v_old_hash      bytea;
  v_old_status    text;
  v_old_body      jsonb;

  v_hold_minutes  int := 15;                 -- PRD 5.2 / DBSCHEMA 25.6 default when reservation.hold_minutes is absent
  v_hold_cfg_id   bigint;
  v_ret_days      int;
  v_ret_cfg_id    bigint;
  v_cod_max       bigint;
  v_cod_max_id    bigint;
  v_cfg_ids       jsonb := '[]'::jsonb;

  v_cart_id       uuid;
  v_cart_ver      int;
  v_addr          record;
  v_addr_id       uuid;
  v_state         text;

  r               record;
  v_n             int := 0;
  v_line          jsonb;
  v_lines         jsonb := '[]'::jsonb;
  v_modes         text[];
  v_mode          text;
  v_rate_id       bigint;
  v_rate_bps      int;
  v_rate_ids      jsonb := '[]'::jsonb;
  v_returnable    boolean;
  v_customised    boolean;
  v_cust          jsonb;
  v_delta         bigint;
  v_tax_id        text;

  v_items_total   bigint;
  v_grand         bigint;
  v_order_id      uuid := gen_random_uuid();
  v_order_no      text;
  v_try           int := 0;
  v_placed_key    text;

  v_ship          record;
  v_ship_id       uuid;
  v_ship_ids      jsonb := '{}'::jsonb;
  v_ship_out      jsonb := '[]'::jsonb;
  v_item_id       uuid;
  v_l             record;
  v_s             record;
  v_loc           uuid;
  v_reserve       jsonb := '[]'::jsonb;
  v_seller_ids    jsonb;
  v_response      jsonb;
  v_prepaid       boolean;
  v_fees          jsonb := '{}'::jsonb;      -- seller id -> delivery fee (paise), 0118
  v_fee_total     bigint := 0;
  v_sfee          bigint;

  v_choice        jsonb := '{}'::jsonb;      -- 0109: the validated p_delivery
  v_cart_sellers  uuid[];
  v_plan          jsonb := '{}'::jsonb;      -- seller id -> { mode, slot, slot_label }
  v_offer         jsonb;
  v_pick          jsonb;
  v_sel           jsonb;
  v_slot          jsonb;
  v_ck            text;
  v_cv            jsonb;
  v_now_ts        timestamptz := now();
  v_cart_code     text;                      -- 0161: coupon
  v_quote         jsonb;
  v_disc          bigint := 0;
  v_coupon_id     uuid;
  v_coupon_code   text;
  v_pu_blocked    jsonb;                     -- 0197: shops that cannot take prepaid (Route model only)
begin
  -- ---------- caller, input ----------
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 1 and 128 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'idempotency key must be 1-128 characters';
  end if;
  if p_payment_method is null or p_payment_method not in ('cod', 'prepaid') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'payment_method must be cod or prepaid';
  end if;
  v_prepaid := (p_payment_method = 'prepaid');   -- 0041: prepaid is built (mock provider); the COD path below is unchanged

  -- ---------- 0109: shape of the delivery choice (strict; checked before anything is claimed or locked) ----------
  if p_delivery is not null then
    if jsonb_typeof(p_delivery) <> 'object' or length(p_delivery::text) > 2048 then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'delivery must be an object of at most 2048 characters';
    end if;
    for v_ck, v_cv in select * from jsonb_each(p_delivery) loop
      if v_ck !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or jsonb_typeof(v_cv) <> 'object' or v_cv = '{}'::jsonb
         or exists (select 1 from jsonb_object_keys(v_cv) k where k not in ('mode', 'slot')) then
        raise exception 'invalid_input' using errcode = 'P0001', detail = 'delivery entries are keyed by seller id and hold mode and/or slot';
      end if;
      if v_cv -> 'mode' is not null
         and (jsonb_typeof(v_cv -> 'mode') <> 'string' or (v_cv ->> 'mode') not in ('SELF', 'HYPERLOCAL', 'PICKUP', 'COURIER')) then
        raise exception 'invalid_input' using errcode = 'P0001', detail = 'unknown delivery mode';
      end if;
      if v_cv -> 'slot' is not null
         and (jsonb_typeof(v_cv -> 'slot') <> 'object'
              or exists (select 1 from jsonb_object_keys(v_cv -> 'slot') k where k not in ('day', 'index'))
              or jsonb_typeof(v_cv -> 'slot' -> 'day') is distinct from 'string'
              or jsonb_typeof(v_cv -> 'slot' -> 'index') is distinct from 'number'
              or (v_cv -> 'slot' ->> 'index') !~ '^[1-6]$') then
        raise exception 'invalid_input' using errcode = 'P0001', detail = 'slot is {day, index}';
      end if;
    end loop;
    v_choice := p_delivery;
  end if;

  -- ---------- idempotency: claim -> replay or conflict -> work -> store response (DBSCHEMA 4.1) ----------
  v_scope := 'place_order:' || v_uid::text;
  -- 0109: the delivery choice is part of the request; without one the hash is the old one (a replayed key keeps working)
  v_hash  := sha256(convert_to(
               (jsonb_build_object('payment_method', p_payment_method, 'address_id', p_address_id,
                                   'expected_total_paise', p_expected_total_paise)
                || case when p_delivery is null then '{}'::jsonb else jsonb_build_object('delivery', p_delivery) end)::text, 'UTF8'));
  insert into platform.idempotency_key (scope, key, request_hash, locked_until)
  values (v_scope, p_idempotency_key, v_hash, v_now + interval '60 seconds')
  on conflict (scope, key) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    select k.request_hash, k.status, k.response_body into v_old_hash, v_old_status, v_old_body
      from platform.idempotency_key k where k.scope = v_scope and k.key = p_idempotency_key;
    if v_old_hash is distinct from v_hash then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
    if v_old_status = 'completed' and v_old_body is not null then
      return v_old_body || jsonb_build_object('replayed', true);
    end if;
    raise exception 'request_in_progress' using errcode = 'P0001';
  end if;

  -- ---------- kill switch and config (read only rows that are approved and in force) ----------
  -- 0120: staff switches (platform.flag_on: a missing row or a read error means "not applied")
  if platform.flag_on('checkout.disabled') then
    raise exception 'checkout_disabled' using errcode = 'P0001';
  end if;
  if not v_prepaid and platform.flag_on('cod.disabled') then
    raise exception 'cod_not_available' using errcode = 'P0001';
  end if;
  -- 0189: the prepaid switch (0184) also refuses the ORDER, not only the payment intent; cash on delivery is untouched
  if v_prepaid and platform.flag_on('prepaid.disabled') then
    raise exception 'prepaid_disabled' using errcode = 'P0001';
  end if;

  select (c.value #>> '{}')::int, c.id into v_hold_minutes, v_hold_cfg_id
    from platform.config_value c
   where c.key = 'reservation.hold_minutes' and c.scope = 'global' and c.approved_by is not null and c.valid @> v_now
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,4}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_hold_cfg_id is null or v_hold_minutes <= 0 then
    v_hold_minutes := 15;                                  -- PRD 5.2 default
  else
    v_cfg_ids := v_cfg_ids || to_jsonb(v_hold_cfg_id);
  end if;

  select (c.value #>> '{}')::int, c.id into v_ret_days, v_ret_cfg_id
    from platform.config_value c
   where c.key = 'returns.window_days.default' and c.scope = 'global' and c.approved_by is not null and c.valid @> v_now
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,4}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_ret_cfg_id is not null then v_cfg_ids := v_cfg_ids || to_jsonb(v_ret_cfg_id); end if;   -- value stays null while [TBD]

  select (c.value #>> '{}')::bigint, c.id into v_cod_max, v_cod_max_id
    from platform.config_value c
   where c.key = 'cod.max_order_paise' and c.scope = 'global' and c.approved_by is not null and c.valid @> v_now
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,15}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_cod_max_id is not null then v_cfg_ids := v_cfg_ids || to_jsonb(v_cod_max_id); end if;

  -- ---------- cart (lock order: cart row first, then stock rows ascending inside inventory.reserve) ----------
  select c.id, c.version, c.coupon_code into v_cart_id, v_cart_ver, v_cart_code
    from cart.cart c where c.user_id = v_uid and c.status = 'active' for update;
  if not found or not exists (select 1 from cart.cart_item ci where ci.cart_id = v_cart_id) then
    raise exception 'cart_empty' using errcode = 'P0001';
  end if;
  v_placed_key := 'place:' || v_cart_id::text || ':' || v_cart_ver::text;     -- business key, DBSCHEMA 11.2

  -- 0109: the choice may only name sellers that are in this cart, and never more keys than sellers
  select array_agg(distinct ci.seller_id) into v_cart_sellers from cart.cart_item ci where ci.cart_id = v_cart_id;
  if (select count(*) from jsonb_object_keys(v_choice)) > cardinality(v_cart_sellers) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'more delivery entries than sellers in the cart';
  end if;
  for v_ck in select jsonb_object_keys(v_choice) loop
    if not (v_ck::uuid = any (v_cart_sellers)) then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'delivery names a seller that is not in the cart';
    end if;
  end loop;

  -- 0197 (RAZORPAY-PLAN F4): when the Route model is in force a PREPAID order needs every shop's linked account to be activated and cooled.
  -- The rule is evaluated HERE (a linked account can be suspended between the preview and this call); nothing changes for cash on delivery,
  -- and nothing changes at all unless provider = razorpay AND payments.model = route (parties.shop_prepaid_state).
  if v_prepaid then
    v_pu_blocked := parties.prepaid_blocked_sellers(v_cart_sellers);
    if jsonb_array_length(v_pu_blocked) > 0 then
      raise exception 'prepaid_unavailable_shop' using errcode = 'P0001',
        detail = 'seller ' || (v_pu_blocked -> 0 ->> 'seller_id'), hint = v_pu_blocked -> 0 ->> 'seller_name';
    end if;
  end if;

  -- ---------- ship-to address (own, not deleted); snapshot below ----------
  v_addr_id := p_address_id;
  if v_addr_id is null then
    select cp.default_address_id into v_addr_id from parties.customer_profile cp where cp.user_id = v_uid;
    if v_addr_id is null then
      raise exception 'address_required' using errcode = 'P0001';
    end if;
  end if;
  select a.* into v_addr from parties.customer_address a
   where a.id = v_addr_id and a.user_id = v_uid and a.deleted_at is null;
  if not found then
    raise exception 'address_not_found' using errcode = 'P0001';
  end if;
  v_state := v_addr.state_code::text;

  -- ---------- revalidate every line with LIVE data; never added_price_paise ----------
  for r in
    select ci.id as cart_item_id, ci.sku_id, ci.seller_id as cart_seller_id, ci.qty, ci.customisation,
           k.id as k_id, k.active as sku_active, k.product_id, k.stock_type, k.lead_time_days, k.variant, k.handling_flags,
           p.seller_id as product_seller_id, p.category_id, p.title, p.hsn_code, p.status as product_status,
           l.id as listing_id,
           s.status as seller_status, s.tax_segment, s.home_state_code, s.legal_name, s.display_name,
           s.gstin, s.enrolment_number, s.udyam_number, s.cod_status,
           pr.id as price_id, pr.selling_paise, pr.mrp_paise,
           ds.modes
      from cart.cart_item ci
      left join catalog.sku k       on k.id = ci.sku_id
      left join catalog.product p   on p.id = k.product_id
      left join catalog.listing l   on l.product_id = p.id and l.status = 'live'
      left join parties.seller s    on s.id = ci.seller_id
      left join pricing.price pr    on pr.sku_id = ci.sku_id and pr.valid @> v_now
      left join parties.seller_delivery_settings ds on ds.seller_id = ci.seller_id
     where ci.cart_id = v_cart_id
     order by ci.created_at, ci.id
  loop
    v_n := v_n + 1;
    if r.k_id is null or not r.sku_active or r.product_status is distinct from 'published' or r.listing_id is null
       or r.seller_status is distinct from 'approved' or r.product_seller_id is distinct from r.cart_seller_id
       or r.price_id is null then
      raise exception 'unavailable' using errcode = 'P0001', detail = 'sku ' || r.sku_id::text;
    end if;
    -- 0120: a category staff switched off (catalog.category.active, the flag search and the product page already obey)
    if not exists (select 1 from catalog.category cat where cat.id = r.category_id and cat.active) then
      raise exception 'unavailable' using errcode = 'P0001', detail = 'category of sku ' || r.sku_id::text;
    end if;
    -- 0120: COD switched off for this shop
    if not v_prepaid and platform.seller_switch_on('cod', r.cart_seller_id) then
      raise exception 'cod_not_available' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;

    v_customised := r.customisation <> '{}'::jsonb;
    if not v_prepaid and (r.stock_type = 'made_to_order' or v_customised) then
      raise exception 'cod_not_available' using errcode = 'P0001',
        detail = 'made-to-order or customised item is prepaid only (PRD 5.3); sku ' || r.sku_id::text;
    end if;
    -- 0083: the values are re-validated against the LIVE field definitions (required, choices, max_len); the delta is billed
    v_cust := catalog.validate_customisation(r.product_id, r.customisation);
    v_delta := (v_cust ->> 'delta_paise')::bigint;

    -- Segment B and C sellers sell intra-state only (DBSCHEMA 6 / 11 intra-state lock)
    if r.tax_segment in ('B', 'C') and r.home_state_code::text is distinct from v_state then
      raise exception 'interstate_not_allowed' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;

    v_tax_id := coalesce(r.gstin, r.enrolment_number, r.udyam_number);
    if v_tax_id is null then
      raise exception 'seller_tax_id_missing' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;

    -- delivery mode (0109, PRD 5.9): the one serviceability rule, once per seller. Never a silent fallback to a mode that was not offered.
    if v_plan -> r.cart_seller_id::text is null then
      v_offer := parties.delivery_offer(r.cart_seller_id, v_addr.pincode::text, v_now_ts);
      if v_offer ->> 'recommended' is null then
        raise exception 'delivery_mode_unavailable' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
      end if;
      v_sel  := v_choice -> r.cart_seller_id::text;
      v_mode := coalesce(v_sel ->> 'mode', v_offer ->> 'recommended');
      if not (v_offer -> 'offered' @> to_jsonb(v_mode)) then
        raise exception 'delivery_choice_invalid' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
      end if;
      v_pick := null;
      if v_sel -> 'slot' is not null then
        if v_mode <> 'SELF' then
          raise exception 'invalid_input' using errcode = 'P0001', detail = 'a delivery slot is only for SELF; seller ' || r.cart_seller_id::text;
        end if;
        v_pick := parties.resolve_delivery_slot(v_offer, v_sel -> 'slot' ->> 'day', (v_sel -> 'slot' ->> 'index')::int, v_now_ts);
        if v_pick is null then
          raise exception 'delivery_slot_invalid' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
        end if;
      end if;
      v_plan := v_plan || jsonb_build_object(r.cart_seller_id::text,
                  jsonb_build_object('mode', v_mode, 'slot', v_pick ->> 'range', 'slot_label', v_pick ->> 'label'));
    end if;
    v_mode := v_plan -> r.cart_seller_id::text ->> 'mode';
    if not v_prepaid and v_mode = 'SELF' and r.cod_status is distinct from 'enabled' then
      raise exception 'cod_not_available' using errcode = 'P0001',
        detail = 'seller ' || r.cart_seller_id::text || ' self-delivery COD is not enabled';
    end if;

    -- commission lookup (0130): the ONE function pricing.commission_rate_for = product -> per category level (nearest first: price band, then the
    -- category row) -> platform; approved rows, valid @> the order placed time. No row at all raises commission_rate_missing inside it (never a default).
    select x.rate_id, x.rate_bps into v_rate_id, v_rate_bps from pricing.commission_rate_for(r.product_id, r.category_id, v_now, r.selling_paise) x;
    if not v_rate_ids @> to_jsonb(v_rate_id) then v_rate_ids := v_rate_ids || to_jsonb(v_rate_id); end if;

    v_returnable := not ('perishable' = any (r.handling_flags));   -- PRD 4: perishable items are not returnable for change of mind

    v_line := jsonb_build_object(
      'line_no', v_n, 'seller_id', r.cart_seller_id, 'product_id', r.product_id, 'category_id', r.category_id, 'sku_id', r.sku_id, 'qty', r.qty,
      'title', r.title, 'variant', r.variant, 'customisation', v_cust -> 'snapshot', 'delta', v_delta,
      'legal_name', coalesce(r.legal_name, r.display_name), 'tax_id', v_tax_id, 'segment', r.tax_segment,
      'hsn', r.hsn_code, 'mrp', r.mrp_paise + v_delta, 'unit', r.selling_paise + v_delta, 'line_total', (r.selling_paise + v_delta) * r.qty,
      'commission_bps', v_rate_bps, 'commission_rate_id', v_rate_id,
      'stock_type', r.stock_type, 'lead_time_days', r.lead_time_days,
      'return_policy', jsonb_build_object('window_days', v_ret_days, 'returnable', v_returnable, 'reasons', '[]'::jsonb),
      'delivery_mode', v_mode);
    v_lines := v_lines || jsonb_build_array(v_line);
  end loop;

  -- ---------- totals. PLACEHOLDER [TBD]: no GST, COD fee 0, round_off 0; the delivery fee is real since 0118 ----------
  select sum((l ->> 'line_total')::bigint)::bigint into v_items_total from jsonb_array_elements(v_lines) l;
  -- delivery fee per shop (0118, PRD 5.9): the one rule parties.delivery_fee, the same number the checkout preview showed.
  for v_ship in
    select (l ->> 'seller_id')::uuid as seller_id, sum((l ->> 'line_total')::bigint)::bigint as total
      from jsonb_array_elements(v_lines) l group by 1 order by 1
  loop
    v_sfee := parties.delivery_fee(v_ship.seller_id, v_addr.pincode::text, v_plan -> v_ship.seller_id::text ->> 'mode', v_ship.total);
    v_fees := v_fees || jsonb_build_object(v_ship.seller_id::text, v_sfee);
    v_fee_total := v_fee_total + v_sfee;
  end loop;
  -- ---------- 0161: coupon. The one rule pricing.coupon_quote, the same lines in the same order as the cart preview. ----------
  select coalesce(jsonb_agg(jsonb_build_object('k', (t.l ->> 'line_no'), 'seller_id', t.l ->> 'seller_id', 'product_id', t.l ->> 'product_id',
                   'category_id', t.l ->> 'category_id', 'amount', (t.l ->> 'line_total')::bigint) order by t.o), '[]'::jsonb)
    into v_quote from jsonb_array_elements(v_lines) with ordinality as t(l, o);
  v_quote := pricing.coupon_quote(v_uid, v_cart_code, v_quote, v_now);
  if coalesce((v_quote ->> 'applied')::boolean, false) then
    -- lock the coupon row, then decide again on what is true now (budget and the per-user count can have moved)
    perform 1 from pricing.coupon where id = (v_quote ->> 'coupon_id')::uuid for update;
    select coalesce(jsonb_agg(jsonb_build_object('k', (t.l ->> 'line_no'), 'seller_id', t.l ->> 'seller_id', 'product_id', t.l ->> 'product_id',
                     'category_id', t.l ->> 'category_id', 'amount', (t.l ->> 'line_total')::bigint) order by t.o), '[]'::jsonb)
      into v_quote from jsonb_array_elements(v_lines) with ordinality as t(l, o);
    v_quote := pricing.coupon_quote(v_uid, v_cart_code, v_quote, v_now);
  end if;
  if v_cart_code is not null and not coalesce((v_quote ->> 'applied')::boolean, false) and p_expected_total_paise is null then
    raise exception 'coupon_unavailable' using errcode = 'P0001', detail = coalesce(v_quote ->> 'reason', 'invalid');
  end if;
  if coalesce((v_quote ->> 'applied')::boolean, false) then
    v_disc := (v_quote ->> 'discount_paise')::bigint;
    v_coupon_id := (v_quote ->> 'coupon_id')::uuid;
    v_coupon_code := v_quote ->> 'code';
    -- from here line_total is the NET amount of the line; gross_total keeps the old value
    select jsonb_agg(t.l || jsonb_build_object('gross_total', (t.l ->> 'line_total')::bigint,
                       'line_total', (t.l ->> 'line_total')::bigint - coalesce((q.v ->> 'd')::bigint, 0),
                       'discount', coalesce((q.v ->> 'd')::bigint, 0), 'dseller', coalesce((q.v ->> 'ds')::bigint, 0),
                       'dplat', coalesce((q.v ->> 'dp')::bigint, 0)) order by t.o)
      into v_lines
      from jsonb_array_elements(v_lines) with ordinality as t(l, o)
      left join jsonb_array_elements(v_quote -> 'lines') as q(v) on q.v ->> 'k' = t.l ->> 'line_no';
  end if;
  v_grand := v_items_total - v_disc + v_fee_total;   -- items - discount (0161) + delivery_fee (0118) + cod_fee(0, [TBD - client]) + round_off(0)
  if p_expected_total_paise is not null and p_expected_total_paise <> v_grand then
    raise exception 'price_changed' using errcode = 'P0001', detail = 'live total is ' || v_grand::text;
  end if;
  if not v_prepaid and v_cod_max is not null and v_grand > v_cod_max then
    raise exception 'cod_not_available' using errcode = 'P0001', detail = 'above cod.max_order_paise';
  end if;

  -- ---------- order number (collision-safe: existence check + retry, UNIQUE index is the backstop) ----------
  loop
    v_order_no := 'KZ-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
    exit when not exists (select 1 from oms."order" o where o.order_no = v_order_no);
    v_try := v_try + 1;
    if v_try >= 5 then
      raise exception 'order_no_generation_failed' using errcode = 'P0001';
    end if;
  end loop;

  -- ---------- order (status pending_payment; COD confirmation edge is [TBD], see header) ----------
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to,
                           items_total_paise, discount_paise, delivery_fee_paise, cod_fee_paise, round_off_paise, grand_total_paise,
                           fee_config_snapshot, placed_idem_key, placed_at, expires_at, coupon_id, coupon_code)
  values (v_order_id, v_order_no, v_uid, 'pending_payment', p_payment_method, v_state,
          jsonb_build_object('name', v_addr.name, 'phone_e164', v_addr.phone_e164, 'line1', v_addr.line1, 'line2', v_addr.line2,
                             'landmark', v_addr.landmark, 'city', v_addr.city, 'state_code', v_state,
                             'pincode', v_addr.pincode::text, 'address_id', v_addr.id),
          v_items_total, v_disc, v_fee_total, 0, 0, v_grand,
          jsonb_build_object('config_value_ids', v_cfg_ids, 'commission_rate_ids', v_rate_ids,
                             'hsn_rate_ids', '[]'::jsonb, 'fee_band_ids', '[]'::jsonb, 'tax_mode', 'placeholder_no_gst'),
          v_placed_key, v_now, v_now + (v_hold_minutes * interval '1 minute'), v_coupon_id, v_coupon_code);

  -- ---------- 0161: redemption. One guarded UPDATE is the budget gate (the coupon row is already locked by this transaction). ----------
  if v_coupon_id is not null then
    update pricing.coupon set used_paise = used_paise + v_disc
     where id = v_coupon_id and (budget_paise is null or used_paise + v_disc <= budget_paise);
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'price_changed' using errcode = 'P0001', detail = 'coupon budget';
    end if;
    insert into pricing.coupon_redemption (coupon_id, user_id, order_id, discount_paise, status)
    values (v_coupon_id, v_uid, v_order_id, v_disc, 'held');
  end if;

  -- ---------- one shipment per (order x seller); one delivery mode per seller, so per (seller x mode) ----------
  for v_ship in
    select (l ->> 'seller_id')::uuid as seller_id, min(l ->> 'delivery_mode') as delivery_mode,
           sum((l ->> 'line_total')::bigint)::bigint as total
      from jsonb_array_elements(v_lines) l
     group by 1 order by 1
  loop
    v_ship_id := gen_random_uuid();
    v_sfee := (v_fees ->> v_ship.seller_id::text)::bigint;
    insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise, slot, slot_label, delivery_fee_paise)
    values (v_ship_id, v_order_id, v_ship.seller_id, v_ship.delivery_mode, 'pending_payment', p_payment_method,
            case when v_prepaid then 0 else v_ship.total + v_sfee end,
            (v_plan -> v_ship.seller_id::text ->> 'slot')::tstzrange, v_plan -> v_ship.seller_id::text ->> 'slot_label', v_sfee);
    insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source)
    values (v_ship_id, null, 'pending_payment', v_uid, 'customer', 'order_placed', 'rpc');
    v_ship_ids := v_ship_ids || jsonb_build_object(v_ship.seller_id::text, v_ship_id);
    v_ship_out := v_ship_out || jsonb_build_array(jsonb_build_object(
      'shipment_id', v_ship_id, 'seller_id', v_ship.seller_id, 'delivery_mode', v_ship.delivery_mode,
      'status', 'pending_payment', 'cod_amount_paise', case when v_prepaid then 0 else v_ship.total + v_sfee end,
      'delivery_fee_paise', v_sfee,
      'slot', parties.slot_json((v_plan -> v_ship.seller_id::text ->> 'slot')::tstzrange, v_plan -> v_ship.seller_id::text ->> 'slot_label')));
  end loop;

  -- ---------- immutable item snapshot rows + shipment items ----------
  for v_l in select t.e as e from jsonb_array_elements(v_lines) with ordinality as t(e, n) order by t.n loop
    v_item_id := gen_random_uuid();
    insert into oms.order_item (
      id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, sku_attributes, customisation_values,
      seller_legal_name, seller_tax_id, tax_segment, hsn, gst_rate_bps, hsn_rate_id, place_of_supply_state,
      mrp_paise, unit_price_paise, discount_alloc_paise, taxable_value_paise, cgst_paise, sgst_paise, igst_paise,
      round_off_paise, line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version,
      stock_type, lead_time_days, return_policy, delivery_mode, promise_at,
      discount_seller_paise, discount_platform_paise, coupon_id, coupon_code)
    values (
      v_item_id, v_order_id, (v_l.e ->> 'line_no')::smallint, (v_l.e ->> 'seller_id')::uuid,
      (v_l.e ->> 'product_id')::uuid, (v_l.e ->> 'sku_id')::uuid, (v_l.e ->> 'qty')::int,
      jsonb_build_object('en', v_l.e ->> 'title'), v_l.e -> 'variant', v_l.e -> 'customisation',
      v_l.e ->> 'legal_name', v_l.e ->> 'tax_id', v_l.e ->> 'segment', v_l.e ->> 'hsn',
      0, null, v_state,                                              -- PLACEHOLDER [VERIFY - CA]: gst_rate_bps 0, no hsn_rate row
      (v_l.e ->> 'mrp')::bigint, (v_l.e ->> 'unit')::bigint, coalesce((v_l.e ->> 'discount')::bigint, 0),
      (v_l.e ->> 'line_total')::bigint, 0, 0, 0,                      -- taxable = line total; cgst/sgst/igst = 0 (placeholder)
      0, (v_l.e ->> 'line_total')::bigint,
      (v_l.e ->> 'commission_bps')::int, (v_l.e ->> 'commission_rate_id')::bigint, 'm1-placeholder-no-gst',
      v_l.e ->> 'stock_type', (v_l.e ->> 'lead_time_days')::int, v_l.e -> 'return_policy', v_l.e ->> 'delivery_mode', null,
      coalesce((v_l.e ->> 'dseller')::bigint, 0), coalesce((v_l.e ->> 'dplat')::bigint, 0),
      case when coalesce((v_l.e ->> 'discount')::bigint, 0) > 0 then v_coupon_id end,
      case when coalesce((v_l.e ->> 'discount')::bigint, 0) > 0 then v_coupon_code end);
    insert into oms.shipment_item (shipment_id, order_item_id, qty)
    values ((v_ship_ids ->> (v_l.e ->> 'seller_id'))::uuid, v_item_id, (v_l.e ->> 'qty')::int);
  end loop;

  -- ---------- reserve stock (last: holds the stock row locks for the shortest time) ----------
  -- One reserve line per sku (qty summed over customisation variants); location = the seller's active warehouse with the
  -- most available stock. Sufficiency is decided atomically by inventory.reserve (out_of_stock rolls everything back).
  for v_s in
    select (l ->> 'sku_id')::uuid as sku_id, (l ->> 'seller_id')::uuid as seller_id, sum((l ->> 'qty')::int)::int as qty
      from jsonb_array_elements(v_lines) l group by 1, 2 order by 1
  loop
    select st.location_id into v_loc
      from inventory.stock st
      join parties.seller_warehouse w on w.id = st.location_id and w.seller_id = st.seller_id and w.active
     where st.sku_id = v_s.sku_id and st.seller_id = v_s.seller_id
     order by (st.on_hand - st.reserved) desc, st.location_id
     limit 1;
    if not found then
      raise exception 'out_of_stock' using errcode = 'P0001', detail = 'sku ' || v_s.sku_id::text;
    end if;
    v_reserve := v_reserve || jsonb_build_array(jsonb_build_object('sku_id', v_s.sku_id, 'location_id', v_loc, 'qty', v_s.qty));
  end loop;
  perform inventory.reserve(v_placed_key, v_order_id, v_reserve, v_hold_minutes);
  -- COD: reservations stay 'held'; inventory.commit happens at COD confirmation (PRD 5.3).
  -- PREPAID: reservations stay 'held' for the same hold minutes; api.apply_payment_captured (0039) commits them on capture, the
  -- sweeper expires them otherwise (api.expire_unpaid_prepaid_orders then moves the order to payment_expired). No ledger entry and
  -- no invoice here: both happen on capture.

  -- TODO(0032+): hook point for the two steps the owner deferred (C-25d).
  --   (1) invoice: tax.allocate_invoice_no(...) + tax.invoice rows, once the GST rounding rule is fixed [VERIFY - CA];
  --   (2) COD ledger entry via ledger.post_entry(...), once the COD accounting flow is specified.
  -- Neither runs here. Do not add them without the placeholder removal above.

  -- ---------- clear the cart: converted (items stay until retention deletes them) ----------
  update cart.cart set status = 'converted', version = version + 1, updated_at = v_now where id = v_cart_id;

  -- ---------- outbox (D7), same transaction; no PII in the payload ----------
  select jsonb_agg(distinct (l ->> 'seller_id')) into v_seller_ids from jsonb_array_elements(v_lines) l;
  perform platform.emit_outbox_event(
    'order', v_order_id::text, 'order.placed',
    jsonb_build_object('order_id', v_order_id, 'order_no', v_order_no, 'customer_id', v_uid, 'payment_method', p_payment_method,
                       'status', 'pending_payment', 'grand_total_paise', v_grand, 'seller_ids', v_seller_ids,
                       'shipment_ids', (select jsonb_agg(s ->> 'shipment_id') from jsonb_array_elements(v_ship_out) s),
                       'tax_mode', 'placeholder_no_gst'),
    v_uid);

  -- ---------- response, stored for replay ----------
  v_response := jsonb_build_object(
    'order_id', v_order_id, 'order_no', v_order_no, 'status', 'pending_payment', 'payment_method', p_payment_method,
    'items_total_paise', v_items_total, 'discount_paise', v_disc, 'coupon_code', v_coupon_code, 'delivery_fee_paise', v_fee_total, 'cod_fee_paise', 0,
    'round_off_paise', 0, 'grand_total_paise', v_grand, 'expires_at', v_now + (v_hold_minutes * interval '1 minute'),
    'tax_mode', 'placeholder_no_gst', 'shipments', v_ship_out);
  update platform.idempotency_key
     set status = 'completed', response_code = 200, response_body = v_response
   where scope = v_scope and key = p_idempotency_key;
  return v_response;
end $$;

create or replace function api.checkout_preview(p_address_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_cart_id uuid;
  v_prev    jsonb;
  v_pin     text;
  v_now     timestamptz := now();
  v_rows    jsonb;
  v_ok      boolean;
  v_sw      jsonb;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select c.id into v_cart_id from cart.cart c where c.user_id = v_uid and c.status = 'active';
  v_prev := cart.preview_for(v_cart_id);
  -- 0120: what staff switched off, so the page can say it before the customer fills a form (additive key; the server enforces in place_order)
  v_sw := jsonb_build_object(
    'checkout_open', not platform.flag_on('checkout.disabled'),
    'cod_available', not platform.flag_on('cod.disabled'),
    'prepaid_open', not platform.flag_on('prepaid.disabled'),
    -- 0197: shops whose linked account cannot take prepaid money yet (empty unless the Route model is in force); place_order enforces the same rule
    'prepaid_blocked_sellers', parties.prepaid_blocked_sellers((select array_agg(distinct ci.seller_id) from cart.cart_item ci where ci.cart_id = v_cart_id)),
    'cod_blocked_sellers', coalesce((select jsonb_agg(jsonb_build_object('seller_id', s.id, 'seller_name', s.display_name) order by s.id)
                                       from (select distinct ci.seller_id from cart.cart_item ci where ci.cart_id = v_cart_id) x
                                       join parties.seller s on s.id = x.seller_id
                                      where platform.seller_switch_on('cod', x.seller_id)), '[]'::jsonb));
  v_prev := v_prev || jsonb_build_object('switches', v_sw);
  if p_address_id is null then
    return v_prev;                                         -- the old answer plus the switches: no serviceability
  end if;
  -- the caller's own, live address; unknown, deleted and someone else's are one and the same answer
  select a.pincode::text into v_pin
    from parties.customer_address a where a.id = p_address_id and a.user_id = v_uid and a.deleted_at is null;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(f.o || jsonb_build_object('seller_name', s.display_name, 'subtotal_paise', sub.v, 'fee_paise', ff.fees) order by s.id), '[]'::jsonb),
         (count(*) > 0 and bool_and((f.o ->> 'recommended') is not null))
    into v_rows, v_ok
    from (select distinct ci.seller_id from cart.cart_item ci where ci.cart_id = v_cart_id) x
    join parties.seller s on s.id = x.seller_id
    cross join lateral (select coalesce((select (e ->> 'subtotal_paise')::bigint from jsonb_array_elements(v_prev -> 'sellers') e
                                          where (e ->> 'seller_id')::uuid = x.seller_id), 0) as v) sub
    cross join lateral (select parties.delivery_offer(x.seller_id, v_pin, v_now) as o) f
    -- 0118: what each offered mode would cost this shop, from the same rule place_order uses
    cross join lateral (select coalesce(jsonb_object_agg(m.mode, parties.delivery_fee(x.seller_id, v_pin, m.mode, sub.v)), '{}'::jsonb) as fees
                          from jsonb_array_elements_text(f.o -> 'offered') as m(mode)) ff;
  return v_prev || jsonb_build_object('delivery', jsonb_build_object(
    'address_id', p_address_id, 'pincode', v_pin, 'ok', coalesce(v_ok, false), 'sellers', v_rows));
end $$;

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
  v_pu_blocked jsonb;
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

  -- 0197: re-evaluated on EVERY call (also for an intent that already exists): a linked account suspended after the order was placed refuses the payment
  -- and the order stays pending_payment (the customer is offered cash on delivery and the sweeper releases the stock). Only when the Route model is in force.
  if v_provider = 'razorpay' and parties.route_in_force() then
    select parties.prepaid_blocked_sellers(array_agg(distinct oi.seller_id)) into v_pu_blocked from oms.order_item oi where oi.order_id = p_order_id;
    if jsonb_array_length(coalesce(v_pu_blocked, '[]'::jsonb)) > 0 then
      raise exception 'prepaid_unavailable_shop' using errcode = 'P0001',
        detail = 'seller ' || (v_pu_blocked -> 0 ->> 'seller_id'), hint = v_pu_blocked -> 0 ->> 'seller_name';
    end if;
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

-- =====================================================================================================================
-- 11. ownership and grants
-- =====================================================================================================================
alter table payments.linked_account       owner to r_payments;
alter table payments.linked_account_event owner to r_payments;
revoke all on payments.linked_account, payments.linked_account_event from public, anon, authenticated, service_role;

revoke all on function parties.linked_account_transition_ok(text, text), parties.tg_linked_account_guard(), parties.tg_linked_account_event_guard(),
  parties.route_in_force(), parties.linked_account_enabled(), parties.linked_account_cooling_hours(), parties.linked_account_cfg_text(text),
  parties.shop_prepaid_state(uuid), parties.prepaid_blocked_sellers(uuid[]), parties.linked_account_set_state(uuid, text, text, jsonb, timestamptz),
  parties.linked_account_clean_requirements(jsonb), parties.linked_account_audit(uuid, text, text, uuid, text, jsonb, jsonb),
  parties.linked_account_action_key(uuid, text, uuid, int)
  from public, anon, authenticated, service_role;

-- worker (r_worker, direct database connection)
revoke all on function api.linked_account_claim(int, text, int), api.linked_account_apply_event(text, text, text, text, text, timestamptz, jsonb, text),
  api.linked_account_poll_candidates(int), api.linked_account_polled(uuid) from public, anon, authenticated, service_role;
grant execute on function api.linked_account_claim(int, text, int), api.linked_account_apply_event(text, text, text, text, text, timestamptz, jsonb, text),
  api.linked_account_poll_candidates(int), api.linked_account_polled(uuid) to r_worker, postgres;

-- Edge Function razorpay-link-seller (service role over REST)
revoke all on function api.linked_account_begin(uuid, text), api.linked_account_action(uuid, text, uuid, text),
  api.linked_account_record(uuid, text, text, text, text, uuid), api.linked_account_finish(uuid, text, text, jsonb, text, int)
  from public, anon, authenticated, service_role;
grant execute on function api.linked_account_begin(uuid, text), api.linked_account_action(uuid, text, uuid, text),
  api.linked_account_record(uuid, text, text, text, text, uuid), api.linked_account_finish(uuid, text, text, jsonb, text, int)
  to service_role, postgres;

-- staff and seller (signed in; every function checks its own permission or ownership)
revoke all on function api.admin_linked_accounts_list(text, int, jsonb), api.admin_linked_account_retry(uuid, text, int, boolean),
  api.admin_linked_account_note(uuid, text, boolean, int), api.admin_linked_account_attach(uuid, text, text, int),
  api.seller_linked_account_notice(uuid) from public, anon, service_role;
grant execute on function api.admin_linked_accounts_list(text, int, jsonb), api.admin_linked_account_retry(uuid, text, int, boolean),
  api.admin_linked_account_note(uuid, text, boolean, int), api.admin_linked_account_attach(uuid, text, text, int),
  api.seller_linked_account_notice(uuid) to authenticated;
