-- 0010_ledger
-- Source: docs/DBSCHEMA.md sections 13.1 (accounts and balances), 13.2 (journal, monthly partitions),
-- 13.3 (triggers: balanced at commit, append-only, two-phase pending entries) and the 13.8 invariants that apply
-- to those parts. Depends on 0002 only (partman, outbox, aggregate_counter). Nothing here references oms,
-- catalog or parties tables; every such link is a plain column with a "ref:" comment (docs/DBSCHEMA.md 3.2 rule 3).
--
-- NOT in this file (later migrations): settlement_run, payout, hold, seller_reserve, seller_receivable,
-- security_deposit, deposit_movement and their RLS (13.4-13.6, migration 0016); the chart-of-accounts seed
-- (25.5, migration 0014); reverse_entry / recompute_balances / the other owner RPCs.
--
-- Money rules enforced here: bigint paise only; every entry nets to zero (deferred constraint trigger AND an
-- in-function check in post_entry, because constraint-trigger propagation to partitions on PG17 is unverified,
-- docs/DBSCHEMA.md C-4 / C-7); posted and voided entries are immutable; lines are insert-only; corrections are
-- reversing entries.
set lock_timeout = '5s';

grant usage on schema ledger to r_ledger;
alter schema ledger owner to r_ledger;

-- ===== 13.1 Accounts and balances =====
create table ledger.account (
  id          bigint generated always as identity primary key,
  code        text not null check (code in (
    'seller_payable','seller_receivable','seller_reserve','seller_deposit_liability',
    'commission_revenue','delivery_fee_revenue','gst_output_on_fees','tcs_payable','tds_payable',
    'pa_escrow_clearing','courier_cod_receivable','gateway_fee_expense','promise_payout_expense',
    'customer_refund_payable','wallet_credit_liability','customer_order_liability')),
  owner_type  text not null check (owner_type in ('platform','seller','customer','provider')),
  owner_id    uuid,                                  -- ref: parties.seller(id) | identity.user_profile(user_id) | provider id; no FK (3.2)
  normal_side text not null check (normal_side in ('debit','credit')),
  created_at  timestamptz not null default now(),
  check ((owner_type = 'platform') = (owner_id is null)),
  unique nulls not distinct (code, owner_type, owner_id)   -- a plain UNIQUE would allow duplicate platform accounts
);

create table ledger.account_balance (
  account_id    bigint not null references ledger.account(id) on delete restrict,
  shard         smallint not null default 0,
  posted_paise  bigint not null default 0,           -- in the account's normal-side direction
  pending_paise bigint not null default 0,
  last_line_id  bigint not null default 0,
  version       int not null default 0,
  primary key (account_id, shard)
);

-- ===== 13.2 Journal (monthly partitions) =====
create table ledger.journal_key (                    -- the real double-post guard (a UNIQUE on the partitioned entry cannot be global)
  idempotency_key  text primary key,                 -- 'order_item:{id}:delivered', 'settle:{run}:{seller}', 'rf_{return_id}'
  entry_id         bigint not null,
  entry_created_at timestamptz not null
);

create table ledger.journal_entry (
  id                  bigint generated always as identity,
  created_at          timestamptz not null default now(),          -- partition key
  idempotency_key     text not null,
  kind                text not null check (kind in ('sale','fee','refund','netting','reversal','deposit','payout','adjustment','capture')),
  status              text not null default 'posted' check (status in ('pending','posted','voided')),
  reverses_id         bigint,
  reverses_created_at timestamptz,
  source_type         text,
  source_id           text,                                         -- ref: oms.order_item(id) | payments.payment_intent(id) | ledger.settlement_run(id); no FK
  effective_at        timestamptz not null,
  resolved_at         timestamptz,
  created_by          uuid not null,                                -- ref: identity.user_profile(user_id) (human or system actor)
  primary key (id, created_at),
  foreign key (reverses_id, reverses_created_at) references ledger.journal_entry (id, created_at) on delete restrict,
  check ((reverses_id is null) = (reverses_created_at is null)),
  check (kind <> 'reversal' or reverses_id is not null)
) partition by range (created_at);
create index on ledger.journal_entry (source_type, source_id);
create index journal_entry_pending_idx on ledger.journal_entry (created_at) where status = 'pending';
create index journal_entry_reverses_idx on ledger.journal_entry (reverses_id, reverses_created_at) where reverses_id is not null;
create index journal_entry_created_brin on ledger.journal_entry using brin (created_at);

create table ledger.journal_line (
  id               bigint generated always as identity,
  entry_id         bigint not null,
  entry_created_at timestamptz not null,                            -- partition key (denormalised from entry)
  account_id       bigint not null references ledger.account(id) on delete restrict,
  direction        char(1) not null check (direction in ('D','C')),
  amount_paise     bigint not null check (amount_paise > 0),
  primary key (id, entry_created_at),
  foreign key (entry_id, entry_created_at) references ledger.journal_entry (id, created_at) on delete restrict
) partition by range (entry_created_at);
create index on ledger.journal_line (entry_id, entry_created_at);
create index on ledger.journal_line (account_id, id);                 -- statements, balance recompute

-- pg_partman 5.x named-argument form, copied from 0002 (docs/DBSCHEMA.md C-11).
select partman.create_parent(
  p_parent_table => 'ledger.journal_entry', p_control => 'created_at', p_interval => '1 month', p_type => 'range', p_premake => 3
);
select partman.create_parent(
  p_parent_table => 'ledger.journal_line', p_control => 'entry_created_at', p_interval => '1 month', p_type => 'range', p_premake => 3
);
-- permanent: partitions are never dropped, only archived [VERIFY - CA]
update partman.part_config set retention_keep_table = true, retention = null
 where parent_table in ('ledger.journal_entry', 'ledger.journal_line');

-- ===== Row level security: deny-all, ledger tables are never exposed to clients (D2, D5) =====
alter table ledger.account         enable row level security;
alter table ledger.account_balance enable row level security;
alter table ledger.journal_key     enable row level security;
alter table ledger.journal_entry   enable row level security;
alter table ledger.journal_line    enable row level security;

-- ===== Composite type returned by post_entry / resolve_entry =====
create type ledger.entry_ref as (
  entry_id   bigint,
  entry_created_at timestamptz,
  status     text,
  replayed   boolean
);

-- ===== 13.3 Triggers =====
-- Strictly insert-only guard. (docs/DBSCHEMA.md 13.3 names platform.tg_forbid_mutation(), which does not exist
-- in 0002; the ledger carries its own copy so the money module has no hidden dependency.)
create function ledger.tg_forbid_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'append_only: % on %.%', tg_op, tg_table_schema, tg_table_name using errcode = 'P0001';
end $$;

-- Sum(D) = Sum(C) and at least two lines, per entry. Deferred to commit; post_entry repeats the check in-function.
-- A trigger cloned onto a partition reports the PARTITION name in tg_table_name, so the entry/line variants are
-- told apart by a trigger argument, not by table name.
-- SECURITY DEFINER (owner r_ledger): a deferred constraint trigger runs at COMMIT as the role that is current then (r_worker),
-- which has no SELECT on journal_line; as the table owner this function reads the lines regardless of RLS and grants.
create function ledger.tg_check_entry_balanced() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_at timestamptz; d bigint; c bigint; n int;
begin
  if tg_argv[0] = 'entry' then
    v_id := new.id;       v_at := new.created_at;
  else
    v_id := new.entry_id; v_at := new.entry_created_at;
  end if;
  select coalesce(sum(amount_paise) filter (where direction = 'D'), 0),
         coalesce(sum(amount_paise) filter (where direction = 'C'), 0), count(*)
    into d, c, n
    from ledger.journal_line where entry_id = v_id and entry_created_at = v_at;
  if n < 2 or d <> c then
    raise exception 'unbalanced_entry: entry % debits % credits % lines %', v_id, d, c, n using errcode = 'P0001';
  end if;
  return null;
end $$;

create constraint trigger journal_entry_balanced after insert on ledger.journal_entry
  deferrable initially deferred for each row execute function ledger.tg_check_entry_balanced('entry');
create constraint trigger journal_line_balanced after insert on ledger.journal_line
  deferrable initially deferred for each row execute function ledger.tg_check_entry_balanced('line');

-- journal_line: strictly insert-only
create trigger journal_line_append_only before update or delete on ledger.journal_line
  for each row execute function ledger.tg_forbid_mutation();
create trigger journal_line_no_truncate before truncate on ledger.journal_line
  for each statement execute function ledger.tg_forbid_mutation();

-- journal_entry: only pending -> posted|voided (+ resolved_at) may change; never delete
create function ledger.tg_entry_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'append_only: delete on journal_entry' using errcode = 'P0001';
  end if;
  if old.status = 'pending' and new.status in ('posted', 'voided') and new.resolved_at is not null
     and (to_jsonb(new) - 'status' - 'resolved_at') = (to_jsonb(old) - 'status' - 'resolved_at') then
    return new;
  end if;
  raise exception 'append_only: posted/voided entries are immutable (%->%)', old.status, new.status using errcode = 'P0001';
end $$;
create trigger journal_entry_immutable before update or delete on ledger.journal_entry
  for each row execute function ledger.tg_entry_immutable();
create trigger journal_entry_no_truncate before truncate on ledger.journal_entry
  for each statement execute function ledger.tg_forbid_mutation();

-- journal_key and account are never updated or deleted (a code/owner change would rewrite history).
create trigger journal_key_append_only before update or delete on ledger.journal_key
  for each row execute function ledger.tg_forbid_mutation();
create trigger journal_key_no_truncate before truncate on ledger.journal_key
  for each statement execute function ledger.tg_forbid_mutation();
create trigger account_append_only before update or delete on ledger.account
  for each row execute function ledger.tg_forbid_mutation();

-- ===== Outbox helper (D7). One generic helper in platform, owned by the platform role so it passes the
-- deny-all RLS on platform.outbox_event / aggregate_counter without adding any policy to them. =====
create or replace function platform.emit_outbox_event(
  p_aggregate_type text, p_aggregate_id text, p_event_type text, p_payload jsonb, p_actor_id uuid default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_seq bigint; v_id bigint;
begin
  insert into platform.aggregate_counter as c (aggregate_type, aggregate_id, last_seq)
  values (p_aggregate_type, p_aggregate_id, 1)
  on conflict (aggregate_type, aggregate_id) do update set last_seq = c.last_seq + 1
  returning c.last_seq into v_seq;
  insert into platform.outbox_event (aggregate_type, aggregate_id, aggregate_seq, event_type, payload, actor_id)
  values (p_aggregate_type, p_aggregate_id, v_seq, p_event_type, p_payload, p_actor_id)
  returning id into v_id;
  return v_id;
end $$;
alter function platform.emit_outbox_event(text, text, text, jsonb, uuid) owner to r_platform;
revoke all on function platform.emit_outbox_event(text, text, text, jsonb, uuid) from public, anon, authenticated;
grant usage on schema platform to r_ledger;
grant execute on function platform.emit_outbox_event(text, text, text, jsonb, uuid) to r_ledger;

-- ===== Balance shard: hot platform accounts are spread over N rows (05 section 16). N = 8 is assumption [U]
-- (docs/DBSCHEMA.md 29.3 item 3). Deterministic per entry, so resolve_entry hits the same shard as post_entry. =====
create function ledger.balance_shard(p_code text, p_owner_type text, p_entry_id bigint) returns smallint
language sql immutable set search_path = '' as $$
  select (case when p_owner_type = 'platform' and p_code in ('pa_escrow_clearing', 'commission_revenue')
               then (hashtext(p_entry_id::text) & 2147483647) % 8
               else 0 end)::smallint
$$;

-- ===== ledger.post_entry (internal, never exposed) =====
-- p_lines: jsonb array. Each line has exactly one of "d" / "c" (positive integer paise, number or string) and
-- either "account_id" (bigint) or "account" (code) plus optional "owner_id" (uuid; absent = platform account).
--   [{"account":"customer_order_liability","owner_id":"<uuid>","d":105000},{"account":"commission_revenue","c":8000}, ...]
-- p_created_by is required (13.7 examples omit it, but journal_entry.created_by is NOT NULL and a module-owned
-- function must not call auth.uid()). p_reverses_* are only for kind = 'reversal' (used by reverse_entry, 0016).
create function ledger.post_entry(
  p_key text, p_kind text, p_status text, p_effective_at timestamptz,
  p_source_type text, p_source_id text, p_lines jsonb, p_created_by uuid,
  p_reverses_id bigint default null, p_reverses_created_at timestamptz default null
) returns ledger.entry_ref
language plpgsql security definer set search_path = '' as $$
declare
  v_el        jsonb;
  v_has_d     boolean;
  v_has_c     boolean;
  v_dir       text;
  v_amt_txt   text;
  v_amt       bigint;
  v_acct_id   bigint;
  v_code      text;
  v_owner_txt text;
  v_owner_id  uuid;
  v_cnt       int;
  v_norm      jsonb := '[]'::jsonb;
  v_d         numeric := 0;
  v_c         numeric := 0;
  v_n         int := 0;
  v_id        bigint;
  v_at        timestamptz := now();
  v_rows      int;
  v_exist     ledger.journal_entry;
  v_exist_lines jsonb;
  v_rev       ledger.journal_entry;
  v_rev_lines jsonb;
begin
  -- ---- header validation (nothing is written until all of it passes) ----
  if p_key is null or length(p_key) not between 1 and 200 then
    raise exception 'invalid_input: idempotency key required (1-200 chars)' using errcode = 'P0001';
  end if;
  if p_kind is null or p_kind not in ('sale','fee','refund','netting','reversal','deposit','payout','adjustment','capture') then
    raise exception 'invalid_input: unknown kind %', p_kind using errcode = 'P0001';
  end if;
  if p_status is null or p_status not in ('pending', 'posted') then
    raise exception 'invalid_input: status must be pending or posted (voided only via resolve_entry)' using errcode = 'P0001';
  end if;
  if p_effective_at is null then
    raise exception 'invalid_input: effective_at required' using errcode = 'P0001';
  end if;
  if p_created_by is null then
    raise exception 'invalid_input: created_by required' using errcode = 'P0001';
  end if;
  if (p_reverses_id is null) <> (p_reverses_created_at is null)
     or (p_reverses_id is not null) <> (p_kind = 'reversal') then
    raise exception 'invalid_input: reverses_id/reverses_created_at are required for, and only for, kind reversal' using errcode = 'P0001';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'invalid_input: lines must be a json array' using errcode = 'P0001';
  end if;

  -- ---- line validation and normalisation ----
  for v_el in select jsonb_array_elements(p_lines) loop
    v_n := v_n + 1;
    if jsonb_typeof(v_el) <> 'object' then
      raise exception 'invalid_input: line % is not an object', v_n using errcode = 'P0001';
    end if;
    v_has_d := jsonb_exists(v_el, 'd');
    v_has_c := jsonb_exists(v_el, 'c');
    if v_has_d = v_has_c then
      raise exception 'invalid_input: line % needs exactly one of d or c', v_n using errcode = 'P0001';
    end if;
    v_dir := case when v_has_d then 'D' else 'C' end;
    v_amt_txt := v_el ->> (case when v_has_d then 'd' else 'c' end);
    if v_amt_txt is null or v_amt_txt !~ '^[1-9][0-9]{0,17}$' then
      raise exception 'invalid_input: line % amount must be a positive integer number of paise', v_n using errcode = 'P0001';
    end if;
    v_amt := v_amt_txt::bigint;

    if jsonb_exists(v_el, 'account_id') and jsonb_exists(v_el, 'account') then
      raise exception 'invalid_input: line % gives both account_id and account', v_n using errcode = 'P0001';
    elsif jsonb_exists(v_el, 'account_id') then
      if (v_el ->> 'account_id') is null or (v_el ->> 'account_id') !~ '^[1-9][0-9]{0,17}$' then
        raise exception 'invalid_input: line % account_id invalid', v_n using errcode = 'P0001';
      end if;
      v_acct_id := (v_el ->> 'account_id')::bigint;
      perform 1 from ledger.account a where a.id = v_acct_id;
      if not found then
        raise exception 'not_found: line % account_id %', v_n, v_acct_id using errcode = 'P0001';
      end if;
    else
      v_code := v_el ->> 'account';
      if v_code is null then
        raise exception 'invalid_input: line % needs account or account_id', v_n using errcode = 'P0001';
      end if;
      v_owner_txt := v_el ->> 'owner_id';
      if v_owner_txt is null then
        v_owner_id := null;
      elsif v_owner_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'invalid_input: line % owner_id is not a uuid', v_n using errcode = 'P0001';
      else
        v_owner_id := v_owner_txt::uuid;
      end if;
      select count(*), min(a.id) into v_cnt, v_acct_id
        from ledger.account a where a.code = v_code and a.owner_id is not distinct from v_owner_id;
      if v_cnt <> 1 then
        raise exception 'not_found: line % account % owner % (matches %)', v_n, v_code, v_owner_txt, v_cnt using errcode = 'P0001';
      end if;
    end if;

    if v_dir = 'D' then v_d := v_d + v_amt; else v_c := v_c + v_amt; end if;
    v_norm := v_norm || jsonb_build_object('account_id', v_acct_id, 'direction', v_dir, 'amount_paise', v_amt);
  end loop;

  -- ---- balance check inside the function (backstop for the deferred constraint trigger, C-4 / C-7) ----
  if v_n < 2 or v_d <> v_c then
    raise exception 'unbalanced_entry: key % debits % credits % lines %', p_key, v_d, v_c, v_n using errcode = 'P0001';
  end if;

  -- canonical order, so a replay can be compared line for line
  select jsonb_agg(x order by (x ->> 'account_id')::bigint, x ->> 'direction', (x ->> 'amount_paise')::bigint)
    into v_norm
    from jsonb_array_elements(v_norm) as x;

  -- ---- reversal target must exist and be posted ----
  if p_reverses_id is not null then
    select * into v_rev from ledger.journal_entry e
     where e.id = p_reverses_id and e.created_at = p_reverses_created_at
       for update;   -- serialises concurrent reversals of the same entry
    if not found then
      raise exception 'not_found: reversed entry % does not exist', p_reverses_id using errcode = 'P0001';
    end if;
    if v_rev.status <> 'posted' then
      raise exception 'illegal_transition: only a posted entry can be reversed (entry % is %)', p_reverses_id, v_rev.status
        using errcode = 'P0001';
    end if;
  end if;

  -- ---- (1) idempotency: the unique key lives in journal_key (unpartitioned). The id is taken first because
  -- journal_key.entry_id is NOT NULL; a replay therefore burns one id (ids are not required to be gap-free). ----
  v_id := nextval(pg_get_serial_sequence('ledger.journal_entry', 'id')::regclass);
  insert into ledger.journal_key (idempotency_key, entry_id, entry_created_at)
  values (p_key, v_id, v_at)
  on conflict (idempotency_key) do nothing;
  get diagnostics v_rows = row_count;

  if v_rows = 0 then
    -- replay (a concurrent first writer makes the INSERT above wait until it commits or aborts)
    select k.entry_id, k.entry_created_at into v_id, v_at
      from ledger.journal_key k where k.idempotency_key = p_key;
    if not found then
      raise exception 'idempotency_conflict: key % not readable yet, retry', p_key using errcode = '40001';
    end if;
    select * into v_exist from ledger.journal_entry e where e.id = v_id and e.created_at = v_at;
    if not found then
      raise exception 'idempotency_conflict: entry for key % not readable yet, retry', p_key using errcode = '40001';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('account_id', l.account_id, 'direction', l.direction::text,
                                                 'amount_paise', l.amount_paise)
                              order by l.account_id, l.direction, l.amount_paise), '[]'::jsonb)
      into v_exist_lines
      from ledger.journal_line l where l.entry_id = v_id and l.entry_created_at = v_at;
    if v_exist.kind is distinct from p_kind
       or v_exist.source_type is distinct from p_source_type
       or v_exist.source_id is distinct from p_source_id
       or v_exist_lines <> v_norm
       or (p_status = 'posted' and v_exist.status <> 'posted') then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
    return (v_id, v_at, v_exist.status, true)::ledger.entry_ref;
  end if;

  -- ---- reversal rules (first writer only): a posted entry is reversed at most once, and the reversal mirrors it ----
  -- (A unique index on reverses_id is impossible: a unique index on a partitioned table must include the partition key.)
  if p_reverses_id is not null then
    if exists (select 1 from ledger.journal_entry e
                where e.reverses_id = p_reverses_id and e.reverses_created_at = p_reverses_created_at) then
      raise exception 'illegal_transition: entry % is already reversed', p_reverses_id using errcode = 'P0001';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('account_id', m.account_id, 'direction', m.direction,
                                                 'amount_paise', m.amount_paise)
                              order by m.account_id, m.direction, m.amount_paise), '[]'::jsonb)
      into v_rev_lines
      from (select l.account_id, case l.direction::text when 'D' then 'C' else 'D' end as direction, l.amount_paise
              from ledger.journal_line l
             where l.entry_id = p_reverses_id and l.entry_created_at = p_reverses_created_at) m;
    if v_rev_lines <> v_norm then
      raise exception 'invalid_input: a reversal must mirror the lines of entry % with directions swapped', p_reverses_id
        using errcode = 'P0001';
    end if;
  end if;

  -- ---- (2) entry, then lines ----
  insert into ledger.journal_entry
    (id, created_at, idempotency_key, kind, status, reverses_id, reverses_created_at,
     source_type, source_id, effective_at, created_by)
  overriding system value
  values (v_id, v_at, p_key, p_kind, p_status, p_reverses_id, p_reverses_created_at,
          p_source_type, p_source_id, p_effective_at, p_created_by);

  -- ---- (2)+(3) lines and balances in one statement; balance rows are upserted in account-id order
  -- (fixed lock order, no deadlocks). Sign: a line adds to the balance when its direction equals the
  -- account's normal side, otherwise it subtracts. pending entries move pending_paise only. ----
  with ins as (
    insert into ledger.journal_line (entry_id, entry_created_at, account_id, direction, amount_paise)
    select v_id, v_at, n.account_id, n.direction, n.amount_paise
      from jsonb_to_recordset(v_norm) as n(account_id bigint, direction text, amount_paise bigint)
     order by n.account_id, n.direction, n.amount_paise
    returning id, account_id, direction, amount_paise
  ), delta as (
    select i.account_id,
           ledger.balance_shard(a.code, a.owner_type, v_id) as shard,
           sum(case when i.direction = (case a.normal_side when 'debit' then 'D' else 'C' end)
                    then i.amount_paise else -i.amount_paise end)::bigint as amt,
           max(i.id) as last_id
      from ins i join ledger.account a on a.id = i.account_id
     group by i.account_id, 2
  )
  insert into ledger.account_balance as b (account_id, shard, posted_paise, pending_paise, last_line_id, version)
  select d.account_id, d.shard,
         case when p_status = 'posted'  then d.amt else 0 end,
         case when p_status = 'pending' then d.amt else 0 end,
         d.last_id, 0
    from delta d
   order by d.account_id, d.shard
  on conflict (account_id, shard) do update
     set posted_paise  = b.posted_paise  + excluded.posted_paise,
         pending_paise = b.pending_paise + excluded.pending_paise,
         last_line_id  = greatest(b.last_line_id, excluded.last_line_id),
         version       = b.version + 1;

  -- ---- (4) outbox, same transaction (D7) ----
  perform platform.emit_outbox_event(
    'ledger_entry', v_id::text, 'ledger.entry_' || p_status,
    jsonb_build_object('entry_id', v_id, 'entry_created_at', v_at, 'idempotency_key', p_key, 'kind', p_kind,
                       'status', p_status, 'source_type', p_source_type, 'source_id', p_source_id,
                       'total_paise', v_d),
    p_created_by);

  return (v_id, v_at, p_status, false)::ledger.entry_ref;
end $$;

-- ===== ledger.resolve_entry: the only code path that changes journal_entry.status =====
-- pending -> posted: pending_paise moves to posted_paise. pending -> voided: pending_paise is discarded.
-- Exactly once: repeating the same outcome is a no-op replay, a different outcome is illegal_transition.
create function ledger.resolve_entry(
  p_entry_id bigint, p_entry_created_at timestamptz, p_outcome text, p_actor_id uuid default null
) returns ledger.entry_ref
language plpgsql security definer set search_path = '' as $$
declare
  v_e        ledger.journal_entry;
  v_expected int;
  v_rows     int;
begin
  if p_entry_id is null or p_entry_created_at is null then
    raise exception 'invalid_input: entry id and created_at required' using errcode = 'P0001';
  end if;
  if p_outcome is null or p_outcome not in ('posted', 'voided') then
    raise exception 'invalid_input: outcome must be posted or voided' using errcode = 'P0001';
  end if;

  select * into v_e from ledger.journal_entry e
   where e.id = p_entry_id and e.created_at = p_entry_created_at
   for update;
  if not found then
    raise exception 'not_found: entry %', p_entry_id using errcode = 'P0001';
  end if;

  if v_e.resolved_at is not null and v_e.status = p_outcome then
    return (v_e.id, v_e.created_at, v_e.status, true)::ledger.entry_ref;       -- replay
  end if;
  if v_e.status <> 'pending' then
    raise exception 'illegal_transition: entry % is % and cannot become %', p_entry_id, v_e.status, p_outcome
      using errcode = 'P0001';
  end if;

  -- lock the balance rows in (account_id, shard) order, then move the amounts
  perform 1
    from ledger.account_balance b
   where (b.account_id, b.shard) in (
           select l.account_id, ledger.balance_shard(a.code, a.owner_type, p_entry_id)
             from ledger.journal_line l join ledger.account a on a.id = l.account_id
            where l.entry_id = p_entry_id and l.entry_created_at = p_entry_created_at)
   order by b.account_id, b.shard
     for update;

  with delta as (
    select l.account_id,
           ledger.balance_shard(a.code, a.owner_type, p_entry_id) as shard,
           sum(case when l.direction = (case a.normal_side when 'debit' then 'D' else 'C' end)
                    then l.amount_paise else -l.amount_paise end)::bigint as amt
      from ledger.journal_line l join ledger.account a on a.id = l.account_id
     where l.entry_id = p_entry_id and l.entry_created_at = p_entry_created_at
     group by l.account_id, 2
  )
  select count(*) into v_expected from delta;

  update ledger.account_balance b
     set pending_paise = b.pending_paise - d.amt,
         posted_paise  = b.posted_paise + case when p_outcome = 'posted' then d.amt else 0 end,
         version       = b.version + 1
    from (
      select l.account_id,
             ledger.balance_shard(a.code, a.owner_type, p_entry_id) as shard,
             sum(case when l.direction = (case a.normal_side when 'debit' then 'D' else 'C' end)
                      then l.amount_paise else -l.amount_paise end)::bigint as amt
        from ledger.journal_line l join ledger.account a on a.id = l.account_id
       where l.entry_id = p_entry_id and l.entry_created_at = p_entry_created_at
       group by l.account_id, 2
    ) d
   where b.account_id = d.account_id and b.shard = d.shard;
  get diagnostics v_rows = row_count;
  if v_rows <> v_expected then
    raise exception 'invariant_violation: entry % balance rows % of %', p_entry_id, v_rows, v_expected
      using errcode = 'P0001';
  end if;

  update ledger.journal_entry
     set status = p_outcome, resolved_at = now()
   where id = p_entry_id and created_at = p_entry_created_at;

  perform platform.emit_outbox_event(
    'ledger_entry', p_entry_id::text, 'ledger.entry_' || p_outcome,
    jsonb_build_object('entry_id', p_entry_id, 'entry_created_at', p_entry_created_at,
                       'idempotency_key', v_e.idempotency_key, 'kind', v_e.kind, 'status', p_outcome,
                       'source_type', v_e.source_type, 'source_id', v_e.source_id),
    p_actor_id);

  return (p_entry_id, p_entry_created_at, p_outcome, false)::ledger.entry_ref;
end $$;

-- Convenience for webhook handlers that know the idempotency key but not the entry id.
create function ledger.resolve_entry_by_key(p_key text, p_outcome text, p_actor_id uuid default null)
returns ledger.entry_ref
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_at timestamptz;
begin
  select k.entry_id, k.entry_created_at into v_id, v_at from ledger.journal_key k where k.idempotency_key = p_key;
  if not found then
    raise exception 'not_found: key %', p_key using errcode = 'P0001';
  end if;
  return ledger.resolve_entry(v_id, v_at, p_outcome, p_actor_id);
end $$;

-- ===== Ownership (hosted pattern from 0002/0004: the migrating role is not a superuser) =====
alter table ledger.account         owner to r_ledger;
alter table ledger.account_balance owner to r_ledger;
alter table ledger.journal_key     owner to r_ledger;
alter table ledger.journal_entry   owner to r_ledger;
alter table ledger.journal_line    owner to r_ledger;
alter type  ledger.entry_ref       owner to r_ledger;

-- partitions pg_partman has already created; later ones are created by partman maintenance
do $$
declare r record;
begin
  for r in
    select i.inhrelid::regclass as child
      from pg_inherits i
     where i.inhparent in ('ledger.journal_entry'::regclass, 'ledger.journal_line'::regclass)
  loop
    execute format('alter table %s owner to r_ledger', r.child);
  end loop;
end $$;

alter function ledger.tg_forbid_mutation()        owner to r_ledger;
alter function ledger.tg_check_entry_balanced()   owner to r_ledger;
alter function ledger.tg_entry_immutable()        owner to r_ledger;
alter function ledger.balance_shard(text, text, bigint) owner to r_ledger;
alter function ledger.post_entry(text, text, text, timestamptz, text, text, jsonb, uuid, bigint, timestamptz) owner to r_ledger;
alter function ledger.resolve_entry(bigint, timestamptz, text, uuid)  owner to r_ledger;
alter function ledger.resolve_entry_by_key(text, text, uuid)          owner to r_ledger;

-- ===== Grants: RPC-only writes (D2, D5). Nothing for clients; the worker may call the internal RPCs. =====
revoke all on all tables    in schema ledger from public, anon, authenticated, service_role;
revoke all on all sequences in schema ledger from public, anon, authenticated, service_role;
revoke all on all functions in schema ledger from public, anon, authenticated, service_role;
revoke all on schema ledger from public, anon, authenticated, service_role;

grant usage on schema ledger to r_worker;
grant execute on function ledger.post_entry(text, text, text, timestamptz, text, text, jsonb, uuid, bigint, timestamptz) to r_worker;
grant execute on function ledger.resolve_entry(bigint, timestamptz, text, uuid) to r_worker;
grant execute on function ledger.resolve_entry_by_key(text, text, uuid) to r_worker;
