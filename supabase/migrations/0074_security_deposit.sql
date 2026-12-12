-- 0074_security_deposit
-- Source: docs/03-PRD.md 5.10 (security deposit for seller-collected COD), docs/DBSCHEMA.md 13.5 (security_deposit, deposit_movement), 13.8 (maker != checker on
-- forfeit and refund), 29.1 (C-75). Depends on 0073 (receivables, parties.finance_seller, parties.require_finance, ledger.apply_to_receivables).
--
-- The AMOUNT of a deposit is a client decision [TBD]. Nothing here invents one: a finance maker types the amount a given seller must hold
-- (ledger.security_deposit.required_paise, null = none required) and every received rupee is recorded by hand with its UTR / reference. No UPI, no gateway.
--   api.admin_set_deposit_requirement(seller, required_paise, reason)             deposits.manage
--   api.admin_record_deposit_received(seller, amount, method, reference, date, note, key)   deposits.manage; D pa_escrow_clearing / C seller_deposit_liability
--   api.admin_propose_deposit_forfeit(seller, amount, reason)                     deposits.manage (maker); only against what the seller owes (open receivables)
--   api.seller_request_deposit_refund(amount, reason, key, seller)                the shop owner asks for part or all of the refundable balance back
--   api.admin_decide_deposit_request(request, decision, note, utr, date)          deposits.refund.approve (checker, never the proposer)
--        forfeit approved:  D seller_deposit_liability / C seller_receivable, applied to the oldest receivables, movement 'forfeited' with its reason
--        refund approved:   needs the UTR and date of the manual bank transfer; D seller_deposit_liability / C pa_escrow_clearing, movement 'refunded'
--   api.seller_deposit(seller) / api.admin_seller_deposit(seller)                 balances, movements, requests (one shape)
--   api.admin_deposit_queue()                                                      pending requests and sellers with a requirement
-- Outstanding = max(0, required - balance). Refundable = max(0, balance - open receivables - pending forfeits - pending refund requests).
-- Movements are insert-only; the balance on the deposit row is a cache of the seller_deposit_liability account (the ledger is the truth).
-- Whether a forfeited deposit must be topped up, the forfeit age, tiers, interest and the GST / accounting treatment are [TBD] / [VERIFY - CA]; none is built.
-- Error codes (P0001): not_authenticated, forbidden, invalid_input, not_found, invalid_state, exceeds_available, exceeds_outstanding, maker_checker,
-- duplicate_reference, idempotency_conflict, seller_not_active.
set lock_timeout = '5s';

create table ledger.security_deposit (
  id               uuid primary key default gen_random_uuid(),
  seller_id        uuid not null unique,
  required_paise   bigint check (required_paise is null or required_paise >= 0),
  balance_paise    bigint not null default 0 check (balance_paise >= 0),
  version          int not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table ledger.deposit_request (
  id               uuid primary key default gen_random_uuid(),
  deposit_id       uuid not null references ledger.security_deposit(id),
  seller_id        uuid not null,
  kind             text not null check (kind in ('forfeit', 'refund')),
  amount_paise     bigint not null check (amount_paise > 0),
  reason           text not null check (char_length(reason) between 3 and 500),
  status           text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  proposed_by      uuid not null,
  decided_by       uuid,
  decided_at       timestamptz,
  decision_note    text check (decision_note is null or char_length(decision_note) <= 500),
  idempotency_key  text,
  version          int not null default 1,
  created_at       timestamptz not null default clock_timestamp(),
  check (decided_by is null or decided_by <> proposed_by)
);
create unique index deposit_request_key on ledger.deposit_request (proposed_by, idempotency_key) where idempotency_key is not null;
create index deposit_request_seller on ledger.deposit_request (seller_id, created_at desc);
create index deposit_request_pending on ledger.deposit_request (created_at) where status = 'pending';

create table ledger.deposit_movement (
  id               bigint generated always as identity primary key,
  deposit_id       uuid not null references ledger.security_deposit(id),
  kind             text not null check (kind in ('received', 'forfeited', 'refunded')),
  amount_paise     bigint not null check (amount_paise > 0),
  method           text check (method is null or method in ('cash', 'upi', 'neft', 'imps', 'rtgs')),
  reference        text check (reference is null or char_length(reference) between 3 and 60),
  transfer_date    date,
  reason           text check (reason is null or char_length(reason) <= 500),
  request_id       uuid references ledger.deposit_request(id),
  recorded_by      uuid not null,
  approved_by      uuid,
  idempotency_key  text not null unique,                     -- the ledger key is 'dep:' || id
  created_at       timestamptz not null default clock_timestamp(),
  check (kind <> 'received' or (reference is not null and method is not null)),
  check (kind <> 'refunded' or (reference is not null and transfer_date is not null)),
  check (kind not in ('forfeited', 'refunded') or (approved_by is not null and approved_by <> recorded_by and request_id is not null)),
  check (kind <> 'forfeited' or reason is not null)
);
create unique index deposit_movement_reference on ledger.deposit_movement (kind, upper(reference)) where reference is not null and kind in ('received', 'refunded');
create index deposit_movement_deposit on ledger.deposit_movement (deposit_id, id);
create trigger deposit_movement_append_only before update or delete on ledger.deposit_movement for each row execute function ledger.forbid_mutation();

alter table ledger.security_deposit enable row level security;
alter table ledger.deposit_request enable row level security;
alter table ledger.deposit_movement enable row level security;
alter table ledger.security_deposit owner to r_ledger;
alter table ledger.deposit_request owner to r_ledger;
alter table ledger.deposit_movement owner to r_ledger;

-- ---------------------------------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------------------------------
create function parties.deposit_row(p_seller_id uuid) returns ledger.security_deposit
language plpgsql security definer set search_path = '' as $$
declare d ledger.security_deposit%rowtype;
begin
  insert into ledger.security_deposit (seller_id) values (p_seller_id) on conflict (seller_id) do nothing;
  select * into d from ledger.security_deposit where seller_id = p_seller_id for update;
  return d;
end $$;

create function parties.deposit_json(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare d ledger.security_deposit%rowtype; v_rec bigint; v_pf bigint; v_pr bigint; v_req bigint;
begin
  select * into d from ledger.security_deposit where seller_id = p_seller_id;
  select coalesce(sum(r.outstanding_paise), 0)::bigint into v_rec from ledger.seller_receivable r where r.seller_id = p_seller_id and r.status in ('open', 'partially_netted');
  select coalesce(sum(q.amount_paise) filter (where q.kind = 'forfeit'), 0)::bigint, coalesce(sum(q.amount_paise) filter (where q.kind = 'refund'), 0)::bigint
    into v_pf, v_pr from ledger.deposit_request q where q.seller_id = p_seller_id and q.status = 'pending';
  v_req := d.required_paise;
  return jsonb_build_object(
    'seller_id', p_seller_id, 'required_paise', v_req, 'balance_paise', coalesce(d.balance_paise, 0),
    'outstanding_paise', case when v_req is null then 0 else greatest(0, v_req - coalesce(d.balance_paise, 0)) end,
    'refundable_paise', greatest(0, coalesce(d.balance_paise, 0) - v_rec - v_pf - v_pr), 'receivable_paise', v_rec,
    'movements', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'amount_paise', m.amount_paise, 'method', m.method,
                'reference', m.reference, 'transfer_date', m.transfer_date, 'reason', m.reason, 'at', m.created_at) order by m.id desc)
              from (select * from ledger.deposit_movement x where x.deposit_id = d.id order by x.id desc limit 50) m), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'amount_paise', q.amount_paise, 'reason', q.reason,
                'status', q.status, 'decision_note', q.decision_note, 'created_at', q.created_at, 'version', q.version) order by q.created_at desc, q.id desc)
              from (select * from ledger.deposit_request x where x.seller_id = p_seller_id order by x.created_at desc, x.id desc limit 30) q), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------------------------------------------------
create function api.seller_deposit(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return parties.deposit_json(parties.finance_seller(p_seller_id));
end $$;

create function api.admin_seller_deposit(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not ((select api.has_permission('deposits.manage')) or (select api.has_permission('deposits.refund.approve'))) then
    if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_seller_id is null or not exists (select 1 from parties.seller s where s.id = p_seller_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  return parties.deposit_json(p_seller_id);
end $$;

create function api.admin_deposit_queue() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not ((select api.has_permission('deposits.manage')) or (select api.has_permission('deposits.refund.approve'))) then
    if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'pending', coalesce((select jsonb_agg(jsonb_build_object(
        'id', q.id, 'seller_id', q.seller_id, 'seller_name', (select s.display_name from parties.seller s where s.id = q.seller_id), 'kind', q.kind,
        'amount_paise', q.amount_paise, 'reason', q.reason, 'created_at', q.created_at, 'version', q.version,
        'proposed_by_me', q.proposed_by = (select auth.uid())) order by q.created_at, q.id)
        from ledger.deposit_request q where q.status = 'pending'), '[]'::jsonb),
    'sellers', coalesce((select jsonb_agg(jsonb_build_object(
        'seller_id', d.seller_id, 'seller_name', (select s.display_name from parties.seller s where s.id = d.seller_id),
        'required_paise', d.required_paise, 'balance_paise', d.balance_paise,
        'outstanding_paise', case when d.required_paise is null then 0 else greatest(0, d.required_paise - d.balance_paise) end) order by d.updated_at desc)
        from (select * from ledger.security_deposit x order by x.updated_at desc limit 100) d), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Maker actions
-- ---------------------------------------------------------------------------------------------------------------------
create function api.admin_set_deposit_requirement(p_seller_id uuid, p_required_paise bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('deposits.manage'); d ledger.security_deposit%rowtype; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if p_seller_id is null or (p_required_paise is not null and p_required_paise < 0) or v_reason is null or char_length(v_reason) not between 3 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if not exists (select 1 from parties.seller s where s.id = p_seller_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  d := parties.deposit_row(p_seller_id);
  update ledger.security_deposit set required_paise = p_required_paise, version = version + 1, updated_at = now() where id = d.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_maker', 'finance.deposit.requirement', 'ledger.security_deposit', d.id::text, nullif(current_setting('app.request_id', true), ''),
          v_reason, jsonb_build_object('required_paise', d.required_paise), jsonb_build_object('required_paise', p_required_paise));
  return parties.deposit_json(p_seller_id);
end $$;

create function api.admin_record_deposit_received(p_seller_id uuid, p_amount_paise bigint, p_method text, p_reference text, p_received_on date,
                                                  p_note text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('deposits.manage'); v_ref text := btrim(coalesce(p_reference, '')); v_note text := nullif(btrim(coalesce(p_note, '')), '');
        d ledger.security_deposit%rowtype; m ledger.deposit_movement%rowtype; v_key text; v_mid bigint;
begin
  if p_seller_id is null or p_amount_paise is null or p_amount_paise < 1 or p_method is null or p_method not in ('cash', 'upi', 'neft', 'imps', 'rtgs')
     or char_length(v_ref) not between 3 and 60 or p_received_on is null or p_received_on > current_date or (v_note is not null and char_length(v_note) > 500)
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into m from ledger.deposit_movement x where x.idempotency_key = p_idempotency_key;
  if found then
    if m.kind = 'received' and m.amount_paise = p_amount_paise and upper(m.reference) = upper(v_ref) then return parties.deposit_json(p_seller_id); end if;
    raise exception 'idempotency_conflict' using errcode = 'P0001';
  end if;
  if not exists (select 1 from parties.seller s where s.id = p_seller_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  if exists (select 1 from ledger.deposit_movement x where x.kind = 'received' and upper(x.reference) = upper(v_ref)) then raise exception 'duplicate_reference' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.deposit:' || p_seller_id::text, 0));
  d := parties.deposit_row(p_seller_id);
  perform ledger.ensure_seller_accounts(p_seller_id);
  insert into ledger.deposit_movement (deposit_id, kind, amount_paise, method, reference, transfer_date, reason, recorded_by, idempotency_key)
  values (d.id, 'received', p_amount_paise, p_method, v_ref, p_received_on, v_note, v_uid, p_idempotency_key)
  returning id into v_mid;
  v_key := 'dep:' || v_mid::text;
  perform ledger.post_entry(v_key, 'deposit', 'posted', now(), 'deposit_movement', v_mid::text,
    jsonb_build_array(jsonb_build_object('account', 'pa_escrow_clearing', 'd', p_amount_paise),
                      jsonb_build_object('account', 'seller_deposit_liability', 'owner_id', p_seller_id, 'c', p_amount_paise)), v_uid);
  update ledger.security_deposit set balance_paise = balance_paise + p_amount_paise, version = version + 1, updated_at = now() where id = d.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'finance_maker', 'finance.deposit.received', 'ledger.deposit_movement', v_mid::text, nullif(current_setting('app.request_id', true), ''),
          null, jsonb_build_object('seller_id', p_seller_id, 'amount_paise', p_amount_paise, 'method', p_method, 'reference', v_ref));
  return parties.deposit_json(p_seller_id);
exception when unique_violation then
  raise exception 'duplicate_reference' using errcode = 'P0001';
end $$;

create function api.admin_propose_deposit_forfeit(p_seller_id uuid, p_amount_paise bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('deposits.manage'); d ledger.security_deposit%rowtype; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
        j jsonb; v_pend bigint; v_id uuid := gen_random_uuid();
begin
  if p_seller_id is null or p_amount_paise is null or p_amount_paise < 1 or v_reason is null or char_length(v_reason) not between 3 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if not exists (select 1 from parties.seller s where s.id = p_seller_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.deposit:' || p_seller_id::text, 0));
  d := parties.deposit_row(p_seller_id);
  select coalesce(sum(q.amount_paise), 0)::bigint into v_pend from ledger.deposit_request q where q.seller_id = p_seller_id and q.status = 'pending' and q.kind = 'forfeit';
  j := parties.deposit_json(p_seller_id);
  -- a deduction can only clear what the seller owes, and never more than the deposit holds
  if p_amount_paise + v_pend > least(d.balance_paise, (j ->> 'receivable_paise')::bigint) then raise exception 'exceeds_available' using errcode = 'P0001'; end if;
  insert into ledger.deposit_request (id, deposit_id, seller_id, kind, amount_paise, reason, proposed_by) values (v_id, d.id, p_seller_id, 'forfeit', p_amount_paise, v_reason, v_uid);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_maker', 'finance.deposit.forfeit.propose', 'ledger.deposit_request', v_id::text, nullif(current_setting('app.request_id', true), ''),
          v_reason, null, jsonb_build_object('seller_id', p_seller_id, 'amount_paise', p_amount_paise));
  return parties.deposit_json(p_seller_id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Seller: ask for the refundable part back
-- ---------------------------------------------------------------------------------------------------------------------
create function api.seller_request_deposit_refund(p_amount_paise bigint, p_reason text, p_idempotency_key text, p_seller_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_id uuid; d ledger.security_deposit%rowtype; v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); j jsonb;
begin
  v_id := parties.finance_seller(p_seller_id, true);
  if p_amount_paise is null or p_amount_paise < 1 or v_reason is null or char_length(v_reason) not between 3 and 500
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if exists (select 1 from ledger.deposit_request q where q.proposed_by = v_uid and q.idempotency_key = p_idempotency_key) then
    return parties.deposit_json(v_id);                                                          -- the same tap again
  end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.deposit:' || v_id::text, 0));
  select * into d from ledger.security_deposit x where x.seller_id = v_id for update;
  if not found then raise exception 'exceeds_available' using errcode = 'P0001'; end if;
  j := parties.deposit_json(v_id);
  if p_amount_paise > (j ->> 'refundable_paise')::bigint then raise exception 'exceeds_available' using errcode = 'P0001'; end if;
  insert into ledger.deposit_request (deposit_id, seller_id, kind, amount_paise, reason, proposed_by, idempotency_key)
  values (d.id, v_id, 'refund', p_amount_paise, v_reason, v_uid, p_idempotency_key);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'seller', 'finance.deposit.refund.request', 'ledger.security_deposit', d.id::text, nullif(current_setting('app.request_id', true), ''),
          v_reason, null, jsonb_build_object('amount_paise', p_amount_paise));
  return parties.deposit_json(v_id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Checker: decide a forfeit or a refund
-- ---------------------------------------------------------------------------------------------------------------------
create function api.admin_decide_deposit_request(p_request_id uuid, p_decision text, p_note text, p_utr text, p_transfer_date date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := parties.require_finance('deposits.refund.approve'); q ledger.deposit_request%rowtype; d ledger.security_deposit%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_utr text := nullif(upper(btrim(coalesce(p_utr, ''))), ''); v_to text; v_mid bigint; v_key text; j jsonb;
begin
  if p_request_id is null or p_decision not in ('approve', 'reject') or (v_note is not null and char_length(v_note) > 500)
     or (p_decision = 'reject' and v_note is null) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into q from ledger.deposit_request x where x.id = p_request_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  v_to := case p_decision when 'approve' then 'approved' else 'rejected' end;
  if q.status = v_to then return parties.deposit_json(q.seller_id); end if;
  if q.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if v_uid = q.proposed_by then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.deposit:' || q.seller_id::text, 0));
  if p_decision = 'approve' then
    select * into d from ledger.security_deposit x where x.id = q.deposit_id for update;
    if q.amount_paise > d.balance_paise then raise exception 'exceeds_available' using errcode = 'P0001'; end if;
    if q.kind = 'refund' then
      if v_utr is null or v_utr !~ '^[A-Z0-9]{6,30}$' or p_transfer_date is null or p_transfer_date > current_date then raise exception 'invalid_input' using errcode = 'P0001'; end if;
      if exists (select 1 from ledger.deposit_movement x where x.kind = 'refunded' and upper(x.reference) = v_utr) then raise exception 'duplicate_reference' using errcode = 'P0001'; end if;
      -- what is left after this refund must still cover what the seller owes
      if d.balance_paise - q.amount_paise < (select coalesce(sum(r.outstanding_paise), 0) from ledger.seller_receivable r
                                              where r.seller_id = q.seller_id and r.status in ('open', 'partially_netted')) then
        raise exception 'exceeds_available' using errcode = 'P0001';
      end if;
    end if;
    insert into ledger.deposit_movement (deposit_id, kind, amount_paise, method, reference, transfer_date, reason, request_id, recorded_by, approved_by, idempotency_key)
    values (d.id, case q.kind when 'forfeit' then 'forfeited' else 'refunded' end, q.amount_paise, null, case q.kind when 'refund' then v_utr end,
            case q.kind when 'refund' then p_transfer_date end, q.reason, q.id, q.proposed_by, v_uid, 'dreq:' || q.id::text)
    returning id into v_mid;
    v_key := 'dep:' || v_mid::text;
    if q.kind = 'forfeit' then
      perform ledger.apply_to_receivables(q.seller_id, q.amount_paise, 'deposit_forfeit', v_mid::text);      -- raises exceeds_outstanding when nothing is owed
      perform ledger.post_entry(v_key, 'deposit', 'posted', now(), 'deposit_movement', v_mid::text,
        jsonb_build_array(jsonb_build_object('account', 'seller_deposit_liability', 'owner_id', q.seller_id, 'd', q.amount_paise),
                          jsonb_build_object('account', 'seller_receivable', 'owner_id', q.seller_id, 'c', q.amount_paise)), v_uid);
    else
      perform ledger.post_entry(v_key, 'deposit', 'posted', now(), 'deposit_movement', v_mid::text,
        jsonb_build_array(jsonb_build_object('account', 'seller_deposit_liability', 'owner_id', q.seller_id, 'd', q.amount_paise),
                          jsonb_build_object('account', 'pa_escrow_clearing', 'c', q.amount_paise)), v_uid);
    end if;
    update ledger.security_deposit set balance_paise = balance_paise - q.amount_paise, version = version + 1, updated_at = now() where id = d.id;
  end if;
  update ledger.deposit_request set status = v_to, decided_by = v_uid, decided_at = now(), decision_note = v_note, version = version + 1 where id = q.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_checker', 'finance.deposit.' || q.kind || '.' || p_decision, 'ledger.deposit_request', q.id::text, nullif(current_setting('app.request_id', true), ''),
          v_note, jsonb_build_object('status', 'pending'), jsonb_build_object('status', v_to, 'amount_paise', q.amount_paise));
  return parties.deposit_json(q.seller_id);
exception when unique_violation then
  raise exception 'duplicate_reference' using errcode = 'P0001';
end $$;

revoke all on function parties.deposit_row(uuid), parties.deposit_json(uuid) from public, anon, authenticated, service_role;
revoke all on function api.seller_deposit(uuid), api.admin_seller_deposit(uuid), api.admin_deposit_queue(), api.admin_set_deposit_requirement(uuid, bigint, text),
  api.admin_record_deposit_received(uuid, bigint, text, text, date, text, text), api.admin_propose_deposit_forfeit(uuid, bigint, text),
  api.seller_request_deposit_refund(bigint, text, text, uuid), api.admin_decide_deposit_request(uuid, text, text, text, date) from public, anon, service_role;
grant execute on function api.seller_deposit(uuid), api.admin_seller_deposit(uuid), api.admin_deposit_queue(), api.admin_set_deposit_requirement(uuid, bigint, text),
  api.admin_record_deposit_received(uuid, bigint, text, text, date, text, text), api.admin_propose_deposit_forfeit(uuid, bigint, text),
  api.seller_request_deposit_refund(bigint, text, text, uuid), api.admin_decide_deposit_request(uuid, text, text, text, date) to authenticated;
