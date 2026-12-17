-- 0193_payments_reconciliation
-- Source: docs/RAZORPAY-PLAN.md D4 (one poller), B2/B3 (ledger accounts and postings), J "S6", edge cases 1, 19, 36, 52; docs/05-system-design.md section 31
-- (recon_run + recon_break, tolerance zero, a fix is a posted adjustment with maker-checker); docs/DBSCHEMA.md 29.1 (C-193). Depends on 0010 / 0162 / 0174
-- (ledger accounts and the account_code_check list), 0012 / 0183 / 0184 (payments tables), 0170 (provider_action), 0175 (the sweep and invariant pattern).
--
-- NO RAZORPAY CALL IS MADE HERE and nothing in this file can make one. The worker (apps/worker/src/payments/poller) reads Razorpay's settlement
-- reconciliation report (GET /v1/settlements/recon/combined) and hands the rows to the functions below. Until a razorpay provider is in force and a worker
-- holds test keys, the schedule function returns nothing and no row is written.
--
-- 1. LEDGER  two platform accounts, both debit-normal assets: gst_input_on_fees (GST Razorpay charged on its fee, ITC treatment [VERIFY - CA]) and
--    bank_operating (Korza's own bank, to book a Razorpay settlement). account_code_check is rebuilt from the codes it holds now (so chargeback_expense of 0192 stays) plus the two codes.
-- 2. EVIDENCE  payments.recon_run (one row per fetch of one settlement day), payments.recon_row (every report row, insert-only), payments.recon_settlement
--    (the net of one settlement and whether its books are posted), payments.recon_break (a finding; insert-only evidence: only status and the seen counters
--    move), payments.poller_state (the lease and schedule of the single poller, D4). RLS on, no client grant, written only by the functions below.
-- 3. MATCHING  parties.recon_evaluate(run) after every completed run, tolerance ZERO paise, matched by payment id, refund id and settlement id / UTR.
--    Break types: unknown_payment (captured at Razorpay, no payment attempt of ours; or captured on an attempt that never reached captured), amount_mismatch,
--    refund_mismatch (no refund of ours, amount, state, wrong payment, or a processed refund the report does not show after the lag), duplicate_payment (a
--    second payment on an order; refunded and processed = no break), missing_settlement (our attempt is captured, the report never showed it, Razorpay says it
--    is captured), not_at_provider (our attempt is captured, Razorpay says it is not), no_data_day (a daily run that returned no rows: a FINDING, never a
--    pass), unmatched_transfer (no transfer table exists yet: slice S5 replaces parties.recon_known_transfer), adjustment_row (an adjustment row nobody
--    posts yet: slice S7), row_inconsistent (credit - debit does not equal amount - fee - tax [UNVERIFIED formula]), settlement_inconsistent, books_post_failed,
--    recon_stale (no successful run for payments.recon.stale_hours), malformed_row.
--    A break that stops being true clears itself (status cleared, history kept); a money break is fixed by the finance desk (a posted adjustment with
--    maker-checker, through the EXISTING finance functions; this slice builds no adjustment screen; the next slice, S7, lists them).
-- 4. BOOKS  from CLEAN rows only (matched, consistent, no open break for the row):
--      pgfee:{payment id}   D gateway_fee_expense (fee), D gst_input_on_fees (tax) / C pa_escrow_clearing      kind fee
--      trffee:{transfer id} the same shape for a transfer row (only for a known transfer; none exist yet)
--      pasettle:{settlement id}  D bank_operating / C pa_escrow_clearing (net = sum credit - sum debit; a negative net is the mirror)   kind adjustment
--    A settlement is posted only when EVERY row of it is clean and every fee entry of it exists. The fee and tax are the report's own numbers, never an
--    estimate; no GST rate is written anywhere. A repeated run posts nothing twice (idempotency keys).
-- 5. ALERTS  one audit row (system) and one outbox event payments.recon_break (severity info, warning or critical) per NEW or REOPENED break; the existing
--    outbox is the alert path (nothing consumes it yet, as for payments.invariant_broken). parties.check_recon_freshness() runs every 30 minutes.
-- 6. POLLER STATE  api.poller_acquire / api.poller_complete: a database lease and "next due" per handler, so two workers never run one handler and a
--    failure backs off for as long as the worker says.
--
-- Config (nothing seeded; every value is a developer default, a technical value and not a business rule):
--   payments.recon.settlement_lag_days  default 5 (1 to 30)   calendar days after a capture before a missing report row counts (T+2 working days plus a weekend)
--   payments.recon.lookback_days        default 45 (1 to 365) how far back matching, clearing and fee posting look
--   payments.recon.stale_hours          default 36 (1 to 720) no successful run for this long raises recon_stale
--   payments.recon.daily_after_ist_hour default 9 (0 to 23)   the daily run of yesterday is due from this IST hour
--   payments.recon.intraday_minutes     default 120 (15 to 1440) gap between intraday runs of today
--   payments.recon.backfill_days        default 3 (1 to 14)   how many past days a missed daily run is made up
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. ledger accounts (list copied from 0174, the latest text, plus the two codes)
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare v_def text; v_codes text[]; v_add text;
begin
  select pg_get_constraintdef(c.oid) into v_def from pg_constraint c where c.conrelid = 'ledger.account'::regclass and c.conname = 'account_code_check';
  if v_def is null then raise exception '0193: ledger.account.account_code_check not found'; end if;
  select array_agg(distinct t.x[1] order by t.x[1]) into v_codes from regexp_matches(v_def, '''([a-z_]+)''', 'g') as t(x);
  foreach v_add in array array['gst_input_on_fees', 'bank_operating'] loop
    if not (v_add = any (v_codes)) then v_codes := v_codes || v_add; end if;
  end loop;
  alter table ledger.account drop constraint account_code_check;
  execute format('alter table ledger.account add constraint account_code_check check (code in (%s))',
                 (select string_agg(quote_literal(x), ',' order by x) from unnest(v_codes) x));
end $$;
insert into ledger.account (code, owner_type, owner_id, normal_side) values
  ('gst_input_on_fees', 'platform', null, 'debit'),
  ('bank_operating',    'platform', null, 'debit') on conflict do nothing;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. tables (payments schema, owner r_payments, RLS on, no client grant)
-- ---------------------------------------------------------------------------------------------------------------------
create table payments.recon_run (
  id            bigint generated always as identity primary key,
  provider      text not null check (provider ~ '^[a-z_]{1,32}$'),
  kind          text not null check (kind in ('daily', 'intraday')),
  recon_date    date not null,                                          -- the settlement day asked for (IST)
  status        text not null default 'running' check (status in ('running', 'completed', 'no_data', 'failed')),
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  pages         int not null default 0,
  rows_seen     int not null default 0,
  rows_new      int not null default 0,
  rows_rejected int not null default 0,
  error_code    text check (error_code is null or error_code ~ '^[a-z0-9_]{1,64}$'),
  summary       jsonb,
  check ((status = 'running') = (finished_at is null))
);
create index recon_run_lookup_idx on payments.recon_run (provider, recon_date, kind, status);
create index recon_run_finished_idx on payments.recon_run (provider, finished_at desc) where status in ('completed', 'no_data');

create table payments.recon_row (
  id                  bigint generated always as identity primary key,
  provider            text not null,
  row_key             text not null,                                    -- type:entity_id:settlement_id
  type                text not null check (type in ('payment', 'refund', 'transfer', 'adjustment')),
  entity_id           text not null check (entity_id ~ '^[A-Za-z0-9_]{3,64}$'),
  payment_id          text check (payment_id is null or payment_id ~ '^[A-Za-z0-9_]{3,64}$'),
  order_id            text check (order_id is null or order_id ~ '^[A-Za-z0-9_]{3,64}$'),
  order_receipt       text check (order_receipt is null or length(order_receipt) <= 64),
  settlement_id       text check (settlement_id is null or settlement_id ~ '^[A-Za-z0-9_]{3,64}$'),
  settlement_utr      text check (settlement_utr is null or length(settlement_utr) <= 64),
  dispute_id          text check (dispute_id is null or dispute_id ~ '^[A-Za-z0-9_]{3,64}$'),
  method              text check (method is null or length(method) <= 20),
  amount_paise        bigint not null check (amount_paise >= 0),
  debit_paise         bigint not null default 0 check (debit_paise >= 0),
  credit_paise        bigint not null default 0 check (credit_paise >= 0),
  fee_paise           bigint not null default 0 check (fee_paise >= 0),
  tax_paise           bigint not null default 0 check (tax_paise >= 0),
  on_hold             boolean not null default false,
  settled             boolean,
  settled_at          timestamptz,
  created_at_provider timestamptz,
  first_run_id        bigint not null references payments.recon_run(id) on delete restrict,
  fetched_at          timestamptz not null default now(),
  unique (provider, row_key)
);
create index recon_row_entity_idx on payments.recon_row (provider, type, entity_id);
create index recon_row_settlement_idx on payments.recon_row (provider, settlement_id) where settlement_id is not null;
create index recon_row_order_idx on payments.recon_row (provider, order_id) where type = 'payment' and order_id is not null;
create index recon_row_fetched_idx on payments.recon_row (provider, fetched_at);

create table payments.recon_settlement (
  provider         text not null,
  settlement_id    text not null check (settlement_id ~ '^[A-Za-z0-9_]{3,64}$'),
  utr              text,
  net_paise        bigint not null,                                      -- sum credit - sum debit of its rows (signed)
  row_count        int not null,
  status           text not null default 'open' check (status in ('open', 'blocked', 'posted')),
  blocked_reason   text check (blocked_reason is null or length(blocked_reason) <= 100),
  posted_key       text,                                                 -- ledger idempotency key; null when the net is zero
  posted_net_paise bigint,
  first_run_id     bigint references payments.recon_run(id) on delete restrict,
  updated_at       timestamptz not null default now(),
  primary key (provider, settlement_id),
  check ((status = 'posted') = (posted_net_paise is not null))
);
create index recon_settlement_open_idx on payments.recon_settlement (provider) where status in ('open', 'blocked');

create table payments.recon_break (
  id            bigint generated always as identity primary key,
  provider      text not null,
  break_key     text not null check (length(break_key) between 3 and 200),    -- type:subject; one row per finding, re-seen not duplicated
  type          text not null check (type in ('unknown_payment', 'amount_mismatch', 'refund_mismatch', 'duplicate_payment', 'missing_settlement',
                  'not_at_provider', 'no_data_day', 'unmatched_transfer', 'adjustment_row', 'row_inconsistent', 'settlement_inconsistent',
                  'books_post_failed', 'recon_stale', 'malformed_row')),
  severity      text not null check (severity in ('info', 'warning', 'critical')),
  amount_paise  bigint check (amount_paise is null or amount_paise >= 0),       -- the money at issue (the difference for a mismatch)
  expected_paise bigint check (expected_paise is null or expected_paise >= 0),   -- our side
  actual_paise  bigint check (actual_paise is null or actual_paise >= 0),        -- the provider's side
  subject_type  text not null check (subject_type in ('payment', 'refund', 'settlement', 'transfer', 'adjustment', 'day', 'system')),
  subject_id    text not null check (length(subject_id) between 1 and 100),
  detail        jsonb not null default '{}'::jsonb,                              -- small, no personal data (ids, codes, counts)
  suggested_fix text not null check (length(suggested_fix) between 3 and 500),
  owner         text not null default 'finance' check (owner in ('finance')),
  status        text not null default 'open' check (status in ('open', 'cleared')),
  first_run_id  bigint references payments.recon_run(id) on delete restrict,
  last_run_id   bigint references payments.recon_run(id) on delete restrict,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  seen_count    int not null default 1,
  cleared_at    timestamptz,
  cleared_run_id bigint references payments.recon_run(id) on delete restrict,
  unique (provider, break_key),
  check ((status = 'cleared') = (cleared_at is not null))
);
create index recon_break_open_idx on payments.recon_break (severity, id desc) where status = 'open';
create index recon_break_type_idx on payments.recon_break (provider, type, status);

create table payments.poller_state (
  name                 text primary key check (name ~ '^[a-z_]{1,40}$'),
  holder               text check (holder is null or length(holder) between 1 and 100),
  lease_until          timestamptz,
  next_due_at          timestamptz not null default now(),
  last_started_at      timestamptz,
  last_ok_at           timestamptz,
  last_error_at        timestamptz,
  consecutive_failures int not null default 0 check (consecutive_failures >= 0),
  last_error_class     text check (last_error_class is null or last_error_class ~ '^[A-Za-z0-9_]{1,60}$')
);

alter table payments.recon_run        enable row level security;
alter table payments.recon_row        enable row level security;
alter table payments.recon_settlement enable row level security;
alter table payments.recon_break      enable row level security;
alter table payments.poller_state     enable row level security;
alter table payments.recon_run        owner to r_payments;
alter table payments.recon_row        owner to r_payments;
alter table payments.recon_settlement owner to r_payments;
alter table payments.recon_break      owner to r_payments;
alter table payments.poller_state     owner to r_payments;
revoke all on payments.recon_run, payments.recon_row, payments.recon_settlement, payments.recon_break, payments.poller_state
  from public, anon, authenticated, service_role;

-- evidence guards. run: only running -> final, then summary once; row: never changes; break: only the status and seen counters; no deletes anywhere.
create function parties.tg_recon_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'append_only: delete on %.%', tg_table_schema, tg_table_name using errcode = 'P0001';
  end if;
  if tg_table_name = 'recon_row' then
    raise exception 'append_only: recon_row is insert-only' using errcode = 'P0001';
  elsif tg_table_name = 'recon_run' then
    if (to_jsonb(new) - 'status' - 'finished_at' - 'pages' - 'rows_seen' - 'rows_new' - 'rows_rejected' - 'error_code' - 'summary')
       <> (to_jsonb(old) - 'status' - 'finished_at' - 'pages' - 'rows_seen' - 'rows_new' - 'rows_rejected' - 'error_code' - 'summary') then
      raise exception 'append_only: recon_run identity is fixed' using errcode = 'P0001';
    end if;
    if old.status <> 'running' and (new.status <> old.status or new.pages <> old.pages or new.rows_seen <> old.rows_seen
         or new.rows_new <> old.rows_new or new.rows_rejected <> old.rows_rejected or new.error_code is distinct from old.error_code
         or new.finished_at is distinct from old.finished_at or (old.summary is not null and new.summary is distinct from old.summary)) then
      raise exception 'invalid_state: recon_run is final' using errcode = 'P0001';
    end if;
  elsif tg_table_name = 'recon_break' then
    if (to_jsonb(new) - 'status' - 'last_run_id' - 'last_seen_at' - 'seen_count' - 'cleared_at' - 'cleared_run_id')
       <> (to_jsonb(old) - 'status' - 'last_run_id' - 'last_seen_at' - 'seen_count' - 'cleared_at' - 'cleared_run_id') then
      raise exception 'append_only: only the status and seen counters of recon_break may change' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger recon_run_guard   before update or delete on payments.recon_run   for each row execute function parties.tg_recon_guard();
create trigger recon_row_guard   before update or delete on payments.recon_row   for each row execute function parties.tg_recon_guard();
create trigger recon_break_guard before update or delete on payments.recon_break for each row execute function parties.tg_recon_guard();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. internal helpers (parties schema, owner postgres: they read config, the ledger and payments)
-- ---------------------------------------------------------------------------------------------------------------------
-- slice S5 replaces this with a lookup in its transfer table; until then no transfer is known, so a transfer row is a break.
create function parties.recon_known_transfer(p_entity_id text) returns boolean
language sql stable security definer set search_path = '' as $$ select false $$;

-- opens a break, or touches an open one, or reopens a cleared one; true when it is new or reopened (that one alone raises an alert)
create function parties.recon_open_break(
  p_provider text, p_key text, p_type text, p_severity text, p_amount bigint, p_expected bigint, p_actual bigint,
  p_subject_type text, p_subject_id text, p_detail jsonb, p_fix text, p_run bigint
) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare v_id bigint; v_status text; v_new boolean := false;
begin
  select b.id, b.status into v_id, v_status from payments.recon_break b where b.provider = p_provider and b.break_key = p_key for update;
  if not found then
    insert into payments.recon_break (provider, break_key, type, severity, amount_paise, expected_paise, actual_paise, subject_type, subject_id, detail,
                                      suggested_fix, first_run_id, last_run_id)
    values (p_provider, p_key, p_type, p_severity, p_amount, p_expected, p_actual, p_subject_type, p_subject_id, coalesce(p_detail, '{}'::jsonb), p_fix,
            p_run, p_run)
    returning id into v_id;
    v_new := true;
  elsif v_status = 'cleared' then
    update payments.recon_break set status = 'open', cleared_at = null, cleared_run_id = null, last_run_id = p_run, last_seen_at = now(), seen_count = seen_count + 1
     where id = v_id;
    v_new := true;
  else
    update payments.recon_break set last_run_id = p_run, last_seen_at = now(), seen_count = seen_count + 1 where id = v_id;
  end if;
  if v_new then
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
    values (null, 'system', 'payments.recon_break', 'payments.recon_break', v_id::text, nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('type', p_type, 'severity', p_severity, 'subject_type', p_subject_type, 'subject_id', p_subject_id, 'amount_paise', p_amount));
    perform platform.emit_outbox_event('payments', v_id::text, 'payments.recon_break',
      jsonb_build_object('break_id', v_id, 'provider', p_provider, 'type', p_type, 'severity', p_severity, 'subject_type', p_subject_type,
                         'subject_id', p_subject_id, 'amount_paise', p_amount), null);
  end if;
  return v_new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. parties.recon_evaluate: matching, clearing, fee and settlement posting for one finished run
-- ---------------------------------------------------------------------------------------------------------------------
create function parties.recon_evaluate(p_run_id bigint) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  run        payments.recon_run%rowtype;
  v_lag      int;
  v_look     int;
  v_from     timestamptz;
  v_covered  date;
  r          record;
  s          record;
  v_new      int := 0;
  v_cleared  int := 0;
  v_fees     int := 0;
  v_setl     int := 0;
  v_blocked  int := 0;
  v_net      bigint;
  v_clean    boolean;
  v_system   constant uuid := '00000000-0000-7000-8000-000000000002';   -- worker system actor (0005)
  v_key      text;
  v_fix_pay  constant text := 'Compare the payment in the Razorpay dashboard with our order; if it is ours, link it by a posted adjustment (maker and checker); if not, treat it as a foreign payment.';
begin
  select * into run from payments.recon_run where id = p_run_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if run.status not in ('completed', 'no_data') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('payments.recon_evaluate:' || run.provider, 0));
  v_lag  := payments.cfg_int('payments.recon.settlement_lag_days', 5, 1, 30);
  v_look := payments.cfg_int('payments.recon.lookback_days', 45, 1, 365);
  v_from := now() - make_interval(days => v_look);
  select max(x.recon_date) into v_covered from payments.recon_run x
   where x.provider = run.provider and x.kind = 'daily' and x.status in ('completed', 'no_data');

  create temp table if not exists _recon_want (
    break_key text primary key, type text not null, severity text not null, amount_paise bigint, expected_paise bigint, actual_paise bigint,
    subject_type text not null, subject_id text not null, detail jsonb not null, fix text not null) on commit drop;
  create temp table if not exists _recon_block (entity_id text primary key) on commit drop;
  truncate pg_temp._recon_want;
  truncate pg_temp._recon_block;

  -- ---- settlement aggregate (net of the rows we hold; late rows change it and are caught below) ----
  insert into payments.recon_settlement as t (provider, settlement_id, utr, net_paise, row_count, first_run_id)
  select r2.provider, r2.settlement_id, max(r2.settlement_utr), sum(r2.credit_paise) - sum(r2.debit_paise), count(*), p_run_id
    from payments.recon_row r2
   where r2.provider = run.provider and r2.settlement_id is not null and r2.fetched_at >= v_from
   group by r2.provider, r2.settlement_id
  on conflict (provider, settlement_id) do update
    set utr = excluded.utr, net_paise = excluded.net_paise, row_count = excluded.row_count, updated_at = now()
    where t.net_paise is distinct from excluded.net_paise or t.row_count is distinct from excluded.row_count or t.utr is distinct from excluded.utr;

  -- ---- payment rows: no matching attempt (or a second payment on a known order) ----
  insert into pg_temp._recon_want
  select (case when dup then 'duplicate_payment:' else 'unknown_payment:' end) || q.entity_id,
         case when dup then 'duplicate_payment' else 'unknown_payment' end, 'critical', q.amount_paise, null, q.amount_paise, 'payment', q.entity_id,
         jsonb_build_object('order_known', q.order_known, 'attempt_status', q.attempt_status, 'reason', case when dup then 'second_payment_unknown' else 'no_matching_capture' end),
         case when dup then 'A second payment landed on an order that already has one and we do not know it: refund the extra payment (finance desk) and record why the webhook was missed.'
              else v_fix_pay end
    from (select r2.entity_id, r2.amount_paise,
                 exists (select 1 from payments.payment_intent i where i.pa_order_id = r2.order_id) as order_known,
                 (select a.status from payments.payment_attempt a where a.pa_payment_id = r2.entity_id) as attempt_status,
                 (r2.order_id is not null and exists (select 1 from payments.recon_row o where o.provider = r2.provider and o.type = 'payment'
                                                      and o.order_id = r2.order_id and o.entity_id <> r2.entity_id)) as dup
            from payments.recon_row r2
           where r2.provider = run.provider and r2.type = 'payment' and r2.fetched_at >= v_from
             and not exists (select 1 from payments.payment_attempt a where a.pa_payment_id = r2.entity_id
                              and (a.status = 'captured' or (a.status = 'failed' and a.failure_code = 'duplicate_capture')))) q;

  -- ---- payment rows: amount differs from our captured attempt (zero tolerance) ----
  insert into pg_temp._recon_want
  select 'amount_mismatch:' || r2.entity_id, 'amount_mismatch', 'critical', abs(a.amount_paise - r2.amount_paise), a.amount_paise, r2.amount_paise,
         'payment', r2.entity_id, jsonb_build_object('attempt_id', a.id),
         'Find which side is right (order total and the Razorpay payment); correct the books with a posted adjustment (maker and checker).'
    from payments.recon_row r2 join payments.payment_attempt a on a.pa_payment_id = r2.entity_id and a.status = 'captured'
   where r2.provider = run.provider and r2.type = 'payment' and r2.fetched_at >= v_from and a.amount_paise <> r2.amount_paise;

  -- ---- a payment we stored as a duplicate capture: critical until it has a refund, warning while the refund is open, no break once processed ----
  insert into pg_temp._recon_want
  select 'duplicate_payment:' || r2.entity_id, 'duplicate_payment', case when f.status is null then 'critical' else 'warning' end, r2.amount_paise, null, r2.amount_paise,
         'payment', r2.entity_id, jsonb_build_object('attempt_id', a.id, 'refund_status', f.status, 'reason', 'duplicate_capture'),
         'Refund the duplicate payment (the refund executor does this on its own; check the Refunds tab if it is stuck).'
    from payments.recon_row r2 join payments.payment_attempt a on a.pa_payment_id = r2.entity_id and a.status = 'failed' and a.failure_code = 'duplicate_capture'
    left join lateral (select f2.status from payments.refund f2 where f2.attempt_id = a.id order by (f2.status = 'processed') desc, f2.initiated_at desc limit 1) f on true
   where r2.provider = run.provider and r2.type = 'payment' and r2.fetched_at >= v_from and f.status is distinct from 'processed'
  on conflict (break_key) do nothing;

  -- ---- refund rows ----
  insert into pg_temp._recon_want
  select 'refund_mismatch:' || q.entity_id, 'refund_mismatch', case when q.reason in ('state', 'in_report_not_processed') then 'warning' else 'critical' end,
         case when q.f_amount is null then q.amount_paise else abs(q.f_amount - q.amount_paise) end, q.f_amount, q.amount_paise, 'refund', q.entity_id,
         jsonb_build_object('reason', q.reason, 'refund_status', q.f_status),
         'Open the refund in the Refunds tab and compare it with the Razorpay refund; correct with a posted adjustment (maker and checker) or fix the refund state.'
    from (select r2.entity_id, r2.amount_paise, f.amount_paise as f_amount, f.status as f_status,
                 case when f.id is null then 'no_refund'
                      when f.amount_paise <> r2.amount_paise then 'amount'
                      when r2.payment_id is not null and r2.payment_id is distinct from
                           coalesce(f.pa_payment_id, (select a.pa_payment_id from payments.payment_attempt a where a.intent_id = f.intent_id and a.status = 'captured' limit 1)) then 'wrong_payment'
                      when f.status <> 'processed' then 'in_report_not_processed' end as reason
            from payments.recon_row r2 left join payments.refund f on f.pa_refund_id = r2.entity_id
           where r2.provider = run.provider and r2.type = 'refund' and r2.fetched_at >= v_from) q
   where q.reason is not null;
  -- a processed refund of ours that the report never shows, once the report has covered the lag
  insert into pg_temp._recon_want
  select 'refund_mismatch:' || f.pa_refund_id, 'refund_mismatch', 'warning', f.amount_paise, f.amount_paise, null, 'refund', f.pa_refund_id,
         jsonb_build_object('reason', 'not_in_report', 'refund_status', f.status),
         'Check the refund at Razorpay; it may settle on a later day. If it never shows, the refund did not reach the customer.'
    from payments.refund f join payments.payment_intent i on i.id = f.intent_id
   where i.pa_provider = run.provider and f.status = 'processed' and f.pa_refund_id is not null
     and f.processed_at is not null and f.processed_at >= v_from
     and v_covered is not null and (f.processed_at at time zone 'Asia/Kolkata')::date + v_lag <= v_covered
     and not exists (select 1 from payments.recon_row r2 where r2.provider = run.provider and r2.type = 'refund' and r2.entity_id = f.pa_refund_id)
  on conflict (break_key) do nothing;

  -- ---- row arithmetic [UNVERIFIED]: payment credit - debit = amount - fee - tax ; refund debit - credit = amount ----
  insert into pg_temp._recon_want
  select 'row_inconsistent:' || r2.entity_id, 'row_inconsistent', 'critical',
         abs((r2.credit_paise - r2.debit_paise) - (r2.amount_paise - r2.fee_paise - r2.tax_paise)), null, null, r2.type, r2.entity_id,
         jsonb_build_object('amount', r2.amount_paise, 'fee', r2.fee_paise, 'tax', r2.tax_paise, 'debit', r2.debit_paise, 'credit', r2.credit_paise),
         'The report row does not add up. Read the row at Razorpay; the formula this check uses is unverified, so confirm it against a real report first.'
    from payments.recon_row r2
   where r2.provider = run.provider and r2.fetched_at >= v_from and r2.type = 'payment'
     and (r2.credit_paise - r2.debit_paise) <> (r2.amount_paise - r2.fee_paise - r2.tax_paise)
  on conflict (break_key) do nothing;
  insert into pg_temp._recon_want
  select 'row_inconsistent:' || r2.entity_id, 'row_inconsistent', 'critical', abs((r2.debit_paise - r2.credit_paise) - r2.amount_paise), null, null, 'refund', r2.entity_id,
         jsonb_build_object('amount', r2.amount_paise, 'debit', r2.debit_paise, 'credit', r2.credit_paise),
         'The report row does not add up. Read the row at Razorpay; the formula this check uses is unverified, so confirm it against a real report first.'
    from payments.recon_row r2
   where r2.provider = run.provider and r2.fetched_at >= v_from and r2.type = 'refund' and (r2.debit_paise - r2.credit_paise) <> r2.amount_paise
  on conflict (break_key) do nothing;

  -- ---- transfers (slice S5 replaces parties.recon_known_transfer) and adjustments (slice S7 posts them) ----
  insert into pg_temp._recon_want
  select 'unmatched_transfer:' || r2.entity_id, 'unmatched_transfer', 'warning', r2.amount_paise, null, r2.amount_paise, 'transfer', r2.entity_id, '{}'::jsonb,
         'No transfer of ours matches this row. Find who created it at Razorpay.'
    from payments.recon_row r2
   where r2.provider = run.provider and r2.type = 'transfer' and r2.fetched_at >= v_from and not parties.recon_known_transfer(r2.entity_id)
  on conflict (break_key) do nothing;
  insert into pg_temp._recon_want
  select 'adjustment_row:' || r2.entity_id, 'adjustment_row', 'warning', r2.amount_paise, null, r2.amount_paise, 'adjustment', r2.entity_id,
         jsonb_build_object('dispute', r2.dispute_id is not null),
         'An adjustment (for example a dispute debit) nobody books yet. Post it with a maker-checker adjustment once the cause is known.'
    from payments.recon_row r2
   where r2.provider = run.provider and r2.type = 'adjustment' and r2.fetched_at >= v_from
  on conflict (break_key) do nothing;

  -- ---- a day with no data is a finding, never a pass (a later run of the same day with rows clears it) ----
  insert into pg_temp._recon_want
  select 'no_data_day:' || d.recon_date::text, 'no_data_day',
         case when exists (select 1 from payments.payment_attempt a join payments.payment_intent i on i.id = a.intent_id
                            where i.pa_provider = run.provider and a.status = 'captured'
                              and a.captured_at >= (d.recon_date - v_lag)::timestamptz and a.captured_at < d.recon_date::timestamptz) then 'warning' else 'info' end,
         null, null, null, 'day', d.recon_date::text, jsonb_build_object('lag_days', v_lag),
         'Razorpay returned no settlement rows for this day. Check the Razorpay dashboard (bank holiday or a held settlement); a day we expected money for needs a call.'
    from (select distinct x.recon_date from payments.recon_run x
           where x.provider = run.provider and x.kind = 'daily' and x.status = 'no_data' and x.recon_date >= (v_from at time zone 'Asia/Kolkata')::date) d
   where not exists (select 1 from payments.recon_run y where y.provider = run.provider and y.recon_date = d.recon_date and y.status = 'completed' and y.rows_seen > 0);

  -- ---- a posted settlement whose rows changed afterwards, or whose rows disagree on the UTR ----
  insert into pg_temp._recon_want
  select 'settlement_inconsistent:' || st.settlement_id, 'settlement_inconsistent', 'critical', abs(st.net_paise - coalesce(st.posted_net_paise, st.net_paise)), st.posted_net_paise, st.net_paise,
         'settlement', st.settlement_id, jsonb_build_object('reason', 'changed_after_posting'),
         'A row arrived for a settlement that is already booked. Book the difference with an adjustment (maker and checker).'
    from payments.recon_settlement st
   where st.provider = run.provider and st.status = 'posted' and st.net_paise <> st.posted_net_paise
  on conflict (break_key) do nothing;
  insert into pg_temp._recon_want
  select 'settlement_inconsistent:' || r2.settlement_id, 'settlement_inconsistent', 'critical', null, null, null, 'settlement', r2.settlement_id,
         jsonb_build_object('reason', 'utr_conflict'), 'The rows of one settlement carry different UTRs. Read the settlement at Razorpay.'
    from payments.recon_row r2
   where r2.provider = run.provider and r2.settlement_id is not null and r2.fetched_at >= v_from
   group by r2.settlement_id having count(distinct r2.settlement_utr) > 1
  on conflict (break_key) do nothing;

  -- rows with a blocking break are not clean: no fee and no settlement is booked from them
  insert into pg_temp._recon_block
  select distinct w.subject_id from pg_temp._recon_want w
   where w.subject_type in ('payment', 'refund', 'transfer', 'adjustment')
     and w.type in ('unknown_payment', 'amount_mismatch', 'refund_mismatch', 'duplicate_payment', 'row_inconsistent', 'unmatched_transfer', 'adjustment_row');

  -- ---- books 1: the fee of every clean payment row (the report's own numbers) ----
  for r in
    select r2.entity_id, r2.type, r2.fee_paise, r2.tax_paise, coalesce(r2.settled_at, now()) as eff
      from payments.recon_row r2
     where r2.provider = run.provider and r2.type in ('payment', 'transfer') and (r2.fee_paise + r2.tax_paise) > 0 and r2.fetched_at >= v_from
       and not exists (select 1 from pg_temp._recon_block b where b.entity_id = r2.entity_id)
       and (r2.type = 'payment' or parties.recon_known_transfer(r2.entity_id))
       and not exists (select 1 from ledger.journal_key k where k.idempotency_key = (case when r2.type = 'payment' then 'pgfee:' else 'trffee:' end) || r2.entity_id)
     order by r2.id
  loop
    v_key := (case when r.type = 'payment' then 'pgfee:' else 'trffee:' end) || r.entity_id;
    begin
      perform ledger.post_entry(v_key, 'fee', 'posted', r.eff, 'recon_row', r.entity_id,
        (select jsonb_agg(l) from (
           select jsonb_build_object('account', 'gateway_fee_expense', 'd', r.fee_paise) as l where r.fee_paise > 0
           union all select jsonb_build_object('account', 'gst_input_on_fees', 'd', r.tax_paise) where r.tax_paise > 0
           union all select jsonb_build_object('account', 'pa_escrow_clearing', 'c', r.fee_paise + r.tax_paise)) q),
        v_system);
      v_fees := v_fees + 1;
      update payments.recon_break set status = 'cleared', cleared_at = now(), cleared_run_id = p_run_id
       where provider = run.provider and break_key = 'books_post_failed:' || v_key and status = 'open';
    exception when others then
      perform parties.recon_open_break(run.provider, 'books_post_failed:' || v_key, 'books_post_failed', 'critical', r.fee_paise + r.tax_paise, null, null,
        'payment', r.entity_id, jsonb_build_object('sqlstate', sqlstate, 'entry', v_key),
        'The fee entry could not be posted (a key with different lines, or a closed period). Read the ledger entry with this key and correct it with an adjustment.', p_run_id);
    end;
  end loop;

  -- ---- books 2: a settlement whose every row is clean (and whose fee entries exist) ----
  for s in
    select st.settlement_id from payments.recon_settlement st
     where st.provider = run.provider and st.status in ('open', 'blocked') order by st.settlement_id
  loop
    select coalesce(bool_and(r2.type in ('payment', 'refund')
                             and not exists (select 1 from pg_temp._recon_block b where b.entity_id = r2.entity_id)
                             and (r2.type <> 'payment' or (r2.fee_paise + r2.tax_paise) = 0
                                  or exists (select 1 from ledger.journal_key k where k.idempotency_key = 'pgfee:' || r2.entity_id))), false),
           coalesce(sum(r2.credit_paise) - sum(r2.debit_paise), 0)
      into v_clean, v_net
      from payments.recon_row r2 where r2.provider = run.provider and r2.settlement_id = s.settlement_id;
    if not v_clean then
      update payments.recon_settlement set status = 'blocked', blocked_reason = 'rows_not_clean', updated_at = now()
       where provider = run.provider and settlement_id = s.settlement_id and (status <> 'blocked' or blocked_reason is distinct from 'rows_not_clean');
      v_blocked := v_blocked + 1;
      continue;
    end if;
    v_key := 'pasettle:' || s.settlement_id;
    begin
      if v_net > 0 then
        perform ledger.post_entry(v_key, 'adjustment', 'posted', now(), 'recon_settlement', s.settlement_id,
          jsonb_build_array(jsonb_build_object('account', 'bank_operating', 'd', v_net), jsonb_build_object('account', 'pa_escrow_clearing', 'c', v_net)), v_system);
      elsif v_net < 0 then
        perform ledger.post_entry(v_key, 'adjustment', 'posted', now(), 'recon_settlement', s.settlement_id,
          jsonb_build_array(jsonb_build_object('account', 'pa_escrow_clearing', 'd', -v_net), jsonb_build_object('account', 'bank_operating', 'c', -v_net)), v_system);
      end if;
      update payments.recon_settlement
         set status = 'posted', posted_net_paise = v_net, posted_key = case when v_net = 0 then null else v_key end, blocked_reason = null, updated_at = now()
       where provider = run.provider and settlement_id = s.settlement_id;
      v_setl := v_setl + 1;
      update payments.recon_break set status = 'cleared', cleared_at = now(), cleared_run_id = p_run_id
       where provider = run.provider and break_key = 'books_post_failed:' || v_key and status = 'open';
    exception when others then
      perform parties.recon_open_break(run.provider, 'books_post_failed:' || v_key, 'books_post_failed', 'critical', abs(v_net), null, null,
        'settlement', s.settlement_id, jsonb_build_object('sqlstate', sqlstate, 'entry', v_key),
        'The settlement entry could not be posted. Read the ledger entry with this key and correct it with an adjustment.', p_run_id);
    end;
  end loop;

  -- ---- findings: open or touch each wanted break (a new or reopened one alerts) ----
  for r in select * from pg_temp._recon_want order by break_key loop
    if parties.recon_open_break(run.provider, r.break_key, r.type, r.severity, r.amount_paise, r.expected_paise, r.actual_paise, r.subject_type, r.subject_id,
                                r.detail, r.fix, p_run_id) then
      v_new := v_new + 1;
    end if;
  end loop;

  -- ---- findings that are no longer true clear themselves (the history stays) ----
  with c as (
    update payments.recon_break b set status = 'cleared', cleared_at = now(), cleared_run_id = p_run_id
     where b.provider = run.provider and b.status = 'open' and b.first_seen_at >= v_from
       and b.type in ('unknown_payment', 'amount_mismatch', 'refund_mismatch', 'duplicate_payment', 'no_data_day', 'unmatched_transfer', 'adjustment_row',
                      'row_inconsistent', 'settlement_inconsistent')
       and not exists (select 1 from pg_temp._recon_want w where w.break_key = b.break_key)
    returning b.id)
  select count(*) into v_cleared from c;
  -- a captured payment of ours that the report now shows is no longer missing
  update payments.recon_break b set status = 'cleared', cleared_at = now(), cleared_run_id = p_run_id
   where b.provider = run.provider and b.status = 'open' and b.type in ('missing_settlement', 'not_at_provider')
     and exists (select 1 from payments.recon_row r2 where r2.provider = run.provider and r2.type = 'payment' and r2.entity_id = b.subject_id);

  update payments.recon_run set summary = jsonb_build_object('breaks_new', v_new, 'breaks_cleared', v_cleared, 'fees_posted', v_fees,
                                                           'settlements_posted', v_setl, 'settlements_blocked', v_blocked,
                                                           'breaks_wanted', (select count(*) from pg_temp._recon_want))
   where id = p_run_id and summary is null;
  return jsonb_build_object('breaks_new', v_new, 'breaks_cleared', v_cleared, 'fees_posted', v_fees, 'settlements_posted', v_setl, 'settlements_blocked', v_blocked);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. freshness: no successful reconciliation for too long is itself a finding
-- ---------------------------------------------------------------------------------------------------------------------
create function parties.check_recon_freshness() returns int
language plpgsql volatile security definer set search_path = '' as $$
declare v_hours int; v_expected boolean; v_fresh boolean; v_day date := (now() at time zone 'Asia/Kolkata')::date; v_n int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('parties.check_recon_freshness')) then return 0; end if;
  v_hours := payments.cfg_int('payments.recon.stale_hours', 36, 1, 720);
  v_expected := payments.provider_in_force() = 'razorpay'
    or exists (select 1 from payments.payment_attempt a join payments.payment_intent i on i.id = a.intent_id where i.pa_provider = 'razorpay' and a.status = 'captured');
  if not v_expected then return 0; end if;
  v_fresh := exists (select 1 from payments.recon_run x where x.provider = 'razorpay' and x.status in ('completed', 'no_data')
                      and x.finished_at > now() - make_interval(hours => v_hours));
  if v_fresh then
    update payments.recon_break set status = 'cleared', cleared_at = now() where provider = 'razorpay' and type = 'recon_stale' and status = 'open';
    return 0;
  end if;
  if parties.recon_open_break('razorpay', 'recon_stale:' || v_day::text, 'recon_stale', 'critical', null, null, null, 'system', 'razorpay_recon',
       jsonb_build_object('stale_hours', v_hours), 'No reconciliation has finished for a long time: check the worker, the Razorpay keys and the poller state.', null) then
    v_n := 1;
  end if;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. worker functions (api schema, service role of the worker only)
-- ---------------------------------------------------------------------------------------------------------------------
-- what is due now, in IST. Empty while no razorpay provider is in force and no razorpay payment was ever captured, so a mock environment never calls out.
create function api.recon_schedule_due(p_provider text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_hour  int  := extract(hour from (now() at time zone 'Asia/Kolkata'))::int;
  v_after int  := payments.cfg_int('payments.recon.daily_after_ist_hour', 9, 0, 23);
  v_gap   int  := payments.cfg_int('payments.recon.intraday_minutes', 120, 15, 1440);
  v_back  int  := payments.cfg_int('payments.recon.backfill_days', 3, 1, 14);
  v_out   jsonb := '[]'::jsonb; d date;
begin
  if p_provider is null or p_provider !~ '^[a-z_]{1,32}$' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not (payments.provider_in_force() = p_provider
          or exists (select 1 from payments.payment_attempt a join payments.payment_intent i on i.id = a.intent_id where i.pa_provider = p_provider and a.status = 'captured')) then
    return v_out;
  end if;
  for d in select g::date from generate_series(v_today - v_back, v_today - 1, interval '1 day') g order by 1 loop
    continue when d = v_today - 1 and v_hour < v_after;
    continue when exists (select 1 from payments.recon_run x where x.provider = p_provider and x.kind = 'daily' and x.recon_date = d and x.status in ('completed', 'no_data'));
    continue when exists (select 1 from payments.recon_run x where x.provider = p_provider and x.kind = 'daily' and x.recon_date = d and x.status = 'running' and x.started_at > now() - interval '30 minutes');
    v_out := v_out || jsonb_build_object('date', d, 'kind', 'daily');
  end loop;
  if not exists (select 1 from payments.recon_run x where x.provider = p_provider and x.kind = 'intraday' and x.recon_date = v_today
                    and ((x.status in ('completed', 'no_data') and x.finished_at > now() - make_interval(mins => v_gap))
                         or (x.status = 'running' and x.started_at > now() - interval '30 minutes'))) then
    v_out := v_out || jsonb_build_object('date', v_today, 'kind', 'intraday');
  end if;
  return v_out;
end $$;

create function api.recon_begin_run(p_provider text, p_date date, p_kind text) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date; v_id bigint;
begin
  if p_provider is null or p_provider !~ '^[a-z_]{1,32}$' or p_kind is null or p_kind not in ('daily', 'intraday')
     or p_date is null or p_date > v_today or p_date < v_today - 60 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('payments.recon_begin:' || p_provider, 0));
  update payments.recon_run set status = 'failed', finished_at = now(), error_code = 'abandoned'
   where provider = p_provider and status = 'running' and started_at < now() - interval '1 hour';
  if exists (select 1 from payments.recon_run x where x.provider = p_provider and x.kind = p_kind and x.recon_date = p_date and x.status = 'running') then
    raise exception 'run_in_progress' using errcode = 'P0001';
  end if;
  insert into payments.recon_run (provider, kind, recon_date) values (p_provider, p_kind, p_date) returning id into v_id;
  return v_id;
end $$;

-- one page of report rows. Strict: a malformed row is counted and rejected (and raises malformed_row), never guessed at. Rows are insert-only and
-- keyed by type:entity:settlement, so a repeated page changes nothing.
create function api.recon_ingest_rows(p_run bigint, p_rows jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  run payments.recon_run%rowtype; e jsonb; n int := 0; v_new int := 0; v_rej int := 0; v_ok boolean; v_rc int;
  v_type text; v_ent text; v_amount bigint; v_set text; v_cur text;
  c_int constant text := '^[0-9]{1,15}$';
begin
  select * into run from payments.recon_run where id = p_run for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if run.status <> 'running' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  for e in select x from jsonb_array_elements(p_rows) x loop
    n := n + 1;
    v_ok := jsonb_typeof(e) = 'object';
    v_type := e ->> 'type'; v_ent := e ->> 'entity_id'; v_set := nullif(e ->> 'settlement_id', ''); v_cur := coalesce(e ->> 'currency', 'INR');
    if v_ok then
      v_ok := v_type in ('payment', 'refund', 'transfer', 'adjustment') and v_ent ~ '^[A-Za-z0-9_]{3,64}$' and v_cur = 'INR'
              and jsonb_typeof(e -> 'amount') = 'number' and (e ->> 'amount') ~ c_int
              and (v_set is null or v_set ~ '^[A-Za-z0-9_]{3,64}$')
              and not exists (select 1 from unnest(array['debit', 'credit', 'fee', 'tax']) k
                               where jsonb_exists(e, k) and e -> k <> 'null'::jsonb and not (jsonb_typeof(e -> k) = 'number' and (e ->> k) ~ c_int));
    end if;
    if v_ok then
      begin
        insert into payments.recon_row (provider, row_key, type, entity_id, payment_id, order_id, order_receipt, settlement_id, settlement_utr, dispute_id, method,
                                        amount_paise, debit_paise, credit_paise, fee_paise, tax_paise, on_hold, settled, settled_at, created_at_provider, first_run_id)
        values (run.provider, v_type || ':' || v_ent || ':' || coalesce(v_set, ''), v_type, v_ent,
                nullif(e ->> 'payment_id', ''), nullif(e ->> 'order_id', ''), left(nullif(e ->> 'order_receipt', ''), 64), v_set,
                left(nullif(e ->> 'settlement_utr', ''), 64), nullif(e ->> 'dispute_id', ''), left(nullif(e ->> 'method', ''), 20),
                (e ->> 'amount')::bigint, coalesce((e ->> 'debit')::bigint, 0), coalesce((e ->> 'credit')::bigint, 0),
                coalesce((e ->> 'fee')::bigint, 0), coalesce((e ->> 'tax')::bigint, 0),
                coalesce((e ->> 'on_hold') = 'true', false),
                case when e ->> 'settled' in ('true', 'false') then (e ->> 'settled')::boolean end,
                case when (e ->> 'settled_at') ~ '^[0-9]{9,11}$' then to_timestamp((e ->> 'settled_at')::bigint) end,
                case when (e ->> 'created_at') ~ '^[0-9]{9,11}$' then to_timestamp((e ->> 'created_at')::bigint) end,
                p_run)
        on conflict (provider, row_key) do nothing;
        get diagnostics v_rc = row_count;
        v_new := v_new + v_rc;
      exception when others then v_ok := false;                       -- a value a column check refused (an id or a length): count it, do not guess
      end;
    end if;
    if not v_ok then
      v_rej := v_rej + 1;
      -- keyed by the content of the row, so the same bad row on a repeated fetch is one finding
      perform parties.recon_open_break(run.provider, 'malformed_row:' || left(md5(e::text), 16), 'malformed_row', 'warning', null, null, null, 'system',
        'row_' || left(md5(e::text), 16), jsonb_build_object('run', p_run, 'position', n), 'Open the Razorpay report for this day and read the row; the format may have changed.', p_run);
    end if;
  end loop;
  update payments.recon_run set pages = pages + 1, rows_seen = rows_seen + n, rows_new = rows_new + v_new, rows_rejected = rows_rejected + v_rej where id = p_run;
  return jsonb_build_object('seen', n, 'new', v_new, 'rejected', v_rej);
end $$;

-- ends a run. A completed run with no rows at all becomes no_data (a finding). A failed run is never evaluated.
create function api.recon_finish_run(p_run bigint, p_status text, p_error text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare run payments.recon_run%rowtype; v_status text; v_sum jsonb := '{}'::jsonb;
begin
  if p_status is null or p_status not in ('completed', 'failed') or (p_error is not null and p_error !~ '^[a-z0-9_]{1,64}$') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into run from payments.recon_run where id = p_run for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if run.status <> 'running' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  v_status := case when p_status = 'failed' then 'failed' when run.rows_seen = 0 then 'no_data' else 'completed' end;
  update payments.recon_run set status = v_status, finished_at = now(), error_code = case when v_status = 'failed' then coalesce(p_error, 'unknown') end where id = p_run;
  if v_status <> 'failed' then v_sum := parties.recon_evaluate(p_run); end if;
  return jsonb_build_object('status', v_status, 'summary', v_sum);
end $$;

-- captured payments of ours that the report never showed, once the report has covered the lag; the worker asks Razorpay about each (bounded)
create function api.recon_unsettled_candidates(p_provider text, p_limit int default 20) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_lag int := payments.cfg_int('payments.recon.settlement_lag_days', 5, 1, 30); v_look int := payments.cfg_int('payments.recon.lookback_days', 45, 1, 365);
        v_covered date; v_out jsonb;
begin
  if p_provider is null or p_provider !~ '^[a-z_]{1,32}$' or p_limit is null or p_limit not between 1 and 200 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select max(x.recon_date) into v_covered from payments.recon_run x where x.provider = p_provider and x.kind = 'daily' and x.status in ('completed', 'no_data');
  if v_covered is null then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('attempt_id', q.id, 'provider_payment_id', q.pa_payment_id, 'provider_order_id', q.pa_order_id,
                                               'amount_paise', q.amount_paise, 'captured_at', q.captured_at) order by q.captured_at, q.id), '[]'::jsonb)
    into v_out
    from (select a.id, a.pa_payment_id, i.pa_order_id, a.amount_paise, a.captured_at
            from payments.payment_attempt a join payments.payment_intent i on i.id = a.intent_id
           where i.pa_provider = p_provider and a.status = 'captured' and a.pa_payment_id is not null and i.pa_order_id is not null
             and a.captured_at >= now() - make_interval(days => v_look)
             and (a.captured_at at time zone 'Asia/Kolkata')::date + v_lag <= v_covered
             and not exists (select 1 from payments.recon_row r where r.provider = p_provider and r.type = 'payment' and r.entity_id = a.pa_payment_id)
             and not exists (select 1 from payments.recon_break b where b.provider = p_provider and b.status = 'open'
                              and b.break_key in ('missing_settlement:' || a.pa_payment_id, 'not_at_provider:' || a.pa_payment_id))
           order by a.captured_at, a.id limit p_limit) q;
  return v_out;
end $$;

-- the worker's answer to "does Razorpay hold this payment as captured?": captured -> missing_settlement, not_captured -> not_at_provider
create function api.recon_report_provider_check(p_provider text, p_attempt_id uuid, p_state text, p_observed_payment_id text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare a payments.payment_attempt%rowtype; v_lag int := payments.cfg_int('payments.recon.settlement_lag_days', 5, 1, 30); v_new boolean; v_type text; v_sev text;
begin
  if p_provider is null or p_provider !~ '^[a-z_]{1,32}$' or p_attempt_id is null or p_state is null or p_state not in ('captured', 'not_captured')
     or (p_observed_payment_id is not null and p_observed_payment_id !~ '^[A-Za-z0-9_]{3,64}$') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into a from payments.payment_attempt x where x.id = p_attempt_id;
  if not found or a.status <> 'captured' or a.pa_payment_id is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  v_type := case when p_state = 'captured' then 'missing_settlement' else 'not_at_provider' end;
  v_sev  := case when p_state = 'not_captured' or a.captured_at < now() - make_interval(days => 2 * v_lag) then 'critical' else 'warning' end;
  v_new := parties.recon_open_break(p_provider, v_type || ':' || a.pa_payment_id, v_type, v_sev, a.amount_paise, a.amount_paise, null, 'payment', a.pa_payment_id,
    jsonb_build_object('attempt_id', a.id, 'observed_payment_id', p_observed_payment_id),
    case when p_state = 'captured' then 'Razorpay holds the payment but has not settled it. Ask Razorpay (a held settlement?) and keep the order open for finance.'
         else 'Our books say captured but Razorpay does not. Do NOT ship from this payment until finance has checked; reverse the capture with an adjustment (maker and checker) if it never happened.' end,
    null);
  return jsonb_build_object('type', v_type, 'new', v_new);
end $$;

-- the single poller's lease and schedule (D4). acquire = free (or mine) AND due; complete sets the next due time, so a failure backs off for as long as asked.
create function api.poller_acquire(p_name text, p_holder text, p_lease_seconds int) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare v_got boolean;
begin
  if p_name is null or p_name !~ '^[a-z_]{1,40}$' or p_holder is null or length(p_holder) not between 1 and 100 or p_lease_seconds is null or p_lease_seconds not between 5 and 3600 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  insert into payments.poller_state (name) values (p_name) on conflict (name) do nothing;
  update payments.poller_state set holder = p_holder, lease_until = now() + make_interval(secs => p_lease_seconds), last_started_at = now()
   where name = p_name and next_due_at <= now() and (lease_until is null or lease_until < now() or holder = p_holder)
  returning true into v_got;
  return coalesce(v_got, false);
end $$;

create function api.poller_complete(p_name text, p_holder text, p_ok boolean, p_error_class text, p_delay_seconds int) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare v_done boolean;
begin
  if p_name is null or p_name !~ '^[a-z_]{1,40}$' or p_holder is null or p_ok is null or p_delay_seconds is null or p_delay_seconds not between 0 and 86400
     or (p_error_class is not null and p_error_class !~ '^[A-Za-z0-9_]{1,60}$') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  update payments.poller_state
     set holder = null, lease_until = null, next_due_at = now() + make_interval(secs => p_delay_seconds),
         last_ok_at = case when p_ok then now() else last_ok_at end,
         last_error_at = case when p_ok then last_error_at else now() end,
         consecutive_failures = case when p_ok then 0 else consecutive_failures + 1 end,
         last_error_class = case when p_ok then last_error_class else p_error_class end
   where name = p_name and holder = p_holder
  returning true into v_done;
  return coalesce(v_done, false);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. admin reads (staff with a finance key; read only; ids, codes and amounts, no personal data)
-- ---------------------------------------------------------------------------------------------------------------------
create function parties.recon_require_reader() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('settlement.prepare')) or (select api.has_permission('settlement.approve'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return v_uid;
end $$;

create function api.admin_recon_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_look int := payments.cfg_int('payments.recon.lookback_days', 45, 1, 365);
begin
  perform parties.recon_require_reader();
  return jsonb_build_object(
    'open_by_severity', coalesce((select jsonb_object_agg(s.severity, s.n) from (select b.severity, count(*) as n from payments.recon_break b where b.status = 'open' group by 1) s), '{}'::jsonb),
    'open_by_type', coalesce((select jsonb_object_agg(s.type, s.n) from (select b.type, count(*) as n from payments.recon_break b where b.status = 'open' group by 1) s), '{}'::jsonb),
    'last_runs', coalesce((select jsonb_agg(jsonb_build_object('kind', x.kind, 'recon_date', x.recon_date, 'status', x.status, 'finished_at', x.finished_at,
                                                               'rows_seen', x.rows_seen, 'summary', x.summary))
                             from (select distinct on (r.kind) r.* from payments.recon_run r order by r.kind, r.id desc) x), '[]'::jsonb),
    'awaiting_settlement', (select jsonb_build_object('payments', count(*), 'amount_paise', coalesce(sum(a.amount_paise), 0))
                              from payments.payment_attempt a join payments.payment_intent i on i.id = a.intent_id
                             where i.pa_provider = 'razorpay' and a.status = 'captured' and a.captured_at >= now() - make_interval(days => v_look)
                               and not exists (select 1 from payments.recon_row r where r.type = 'payment' and r.entity_id = a.pa_payment_id)),
    'pollers', coalesce((select jsonb_agg(jsonb_build_object('name', p.name, 'last_ok_at', p.last_ok_at, 'last_error_at', p.last_error_at,
                                                             'consecutive_failures', p.consecutive_failures, 'next_due_at', p.next_due_at) order by p.name)
                           from payments.poller_state p), '[]'::jsonb));
end $$;

create function api.admin_recon_breaks(p_status text default 'open', p_type text default null, p_severity text default null, p_limit int default 25, p_after bigint default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_limit int := least(greatest(coalesce(p_limit, 25), 1), 100); v_items jsonb; v_n int;
begin
  perform parties.recon_require_reader();
  if (p_status is not null and p_status not in ('open', 'cleared')) or (p_severity is not null and p_severity not in ('info', 'warning', 'critical')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(to_jsonb(q) order by q.id desc), '[]'::jsonb), count(*)
    into v_items, v_n
    from (select b.id, b.type, b.severity, b.status, b.amount_paise, b.expected_paise, b.actual_paise, b.subject_type, b.subject_id, b.detail, b.suggested_fix,
                 b.owner, b.first_seen_at, b.last_seen_at, b.seen_count, b.cleared_at
            from payments.recon_break b
           where (p_status is null or b.status = p_status) and (p_type is null or b.type = p_type) and (p_severity is null or b.severity = p_severity)
             and (p_after is null or b.id < p_after)
           order by b.id desc limit v_limit + 1) q;
  if v_n > v_limit then
    return jsonb_build_object('items', (select jsonb_agg(i) from (select i from jsonb_array_elements(v_items) with ordinality t(i, o) order by o limit v_limit) z), 'next_after', (select (i ->> 'id')::bigint from jsonb_array_elements(v_items) with ordinality t(i, o) order by o offset v_limit - 1 limit 1));
  end if;
  return jsonb_build_object('items', v_items, 'next_after', null);
end $$;

create function api.admin_recon_runs(p_limit int default 20) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_limit int := least(greatest(coalesce(p_limit, 20), 1), 100);
begin
  perform parties.recon_require_reader();
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'recon_date', x.recon_date, 'status', x.status, 'started_at', x.started_at,
                                                       'finished_at', x.finished_at, 'pages', x.pages, 'rows_seen', x.rows_seen, 'rows_new', x.rows_new,
                                                       'rows_rejected', x.rows_rejected, 'error_code', x.error_code, 'summary', x.summary) order by x.id desc)
                     from (select * from payments.recon_run r order by r.id desc limit v_limit) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. ownership and grants
-- ---------------------------------------------------------------------------------------------------------------------
alter function parties.tg_recon_guard()                                                      owner to postgres;
alter function parties.recon_known_transfer(text)                                            owner to postgres;
alter function parties.recon_open_break(text, text, text, text, bigint, bigint, bigint, text, text, jsonb, text, bigint) owner to postgres;
alter function parties.recon_evaluate(bigint)                                                owner to postgres;
alter function parties.check_recon_freshness()                                               owner to postgres;
alter function parties.recon_require_reader()                                                owner to postgres;
revoke all on function parties.tg_recon_guard(), parties.recon_known_transfer(text),
  parties.recon_open_break(text, text, text, text, bigint, bigint, bigint, text, text, jsonb, text, bigint), parties.recon_evaluate(bigint),
  parties.check_recon_freshness(), parties.recon_require_reader() from public, anon, authenticated, service_role;

revoke all on function api.recon_schedule_due(text), api.recon_begin_run(text, date, text), api.recon_ingest_rows(bigint, jsonb), api.recon_finish_run(bigint, text, text),
  api.recon_unsettled_candidates(text, int), api.recon_report_provider_check(text, uuid, text, text), api.poller_acquire(text, text, int),
  api.poller_complete(text, text, boolean, text, int) from public, anon, authenticated, service_role;
grant execute on function api.recon_schedule_due(text), api.recon_begin_run(text, date, text), api.recon_ingest_rows(bigint, jsonb), api.recon_finish_run(bigint, text, text),
  api.recon_unsettled_candidates(text, int), api.recon_report_provider_check(text, uuid, text, text), api.poller_acquire(text, text, int),
  api.poller_complete(text, text, boolean, text, int) to r_worker, postgres;

revoke all on function api.admin_recon_overview(), api.admin_recon_breaks(text, text, text, int, bigint), api.admin_recon_runs(int) from public, anon, service_role;
grant execute on function api.admin_recon_overview(), api.admin_recon_breaks(text, text, text, int, bigint), api.admin_recon_runs(int) to authenticated;

-- the freshness check (every 30 minutes, pg_cron runs it as postgres)
select cron.schedule('payments-recon-freshness', '*/30 * * * *', $$select parties.check_recon_freshness()$$);
