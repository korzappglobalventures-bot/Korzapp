-- 0175_payout_mode_eligibility
-- Source: docs/RAZORPAY-PLAN.md section C1 (eligibility sweep, fails closed), B6 item 9 (exclusive payout rail per seller), item 4 (netting), G1,
-- J slice S5a, edge cases 41 and 42; docs/DBSCHEMA.md 29.1 (C-170). Depends on 0011 (oms.shipment.settlement_eligible_at), 0012 (payments schema),
-- 0073 / 0080 / 0143 (finance RPCs, finance_json), 0121 / 0132 / 0134 (return states), 0066 (support.grievance), 0099 (the sweep pattern).
--
-- NO RAZORPAY CALL EXISTS HERE and no money moves. This slice makes the manual rail and the future Route rail unable to pay the same money twice, and
-- adds the one writer that nothing had: "a delivered prepaid shipment whose return window is over".
--
-- 1. SWEEP  parties.sweep_settlement_eligibility()  (pg_cron hourly, advisory lock, batch of 500)
--    Sets oms.shipment.settlement_eligible_at = now() (the status column is NOT touched; 'settlement_eligible' stays a value nobody sets). FAILS CLOSED:
--      * approved config row payments.release.enabled = true must exist, else the sweep does nothing (no row = OFF);
--      * approved config row returns.window_days.default must exist (the key place_order reads), else nothing is eligible (no row = never eligible,
--        NOT "no wait" as in 0073 for the human-approved manual rail);
--      * prepaid only (COD money is the manual receivable flow); status delivered or picked_up_by_customer; delivery time known;
--      * the shipment window = the longest item window: each order_item.return_policy.window_days (snapshotted at order time), or the default when the
--        snapshot is null; delivered time + window must be in the past;
--      * parties.release_blockers(shipment) is empty (below).
--    A shipment that became blocked AFTER it was marked is NOT cleared: the release job of slice S5 must call parties.release_blockers again at pick time
--    (plan C2). The sweep writes one audit row per run that marked something. It reads and writes nothing that moves money.
-- 2. BLOCKERS  parties.release_blockers(shipment) returns text[] (empty = none)
--      not_delivered (status), open_return (any return request of the shipment not in a final state), open_refund (payments.refund initiated, pending or
--      manual for the shipment or its returns), open_grievance (support.grievance on the order not resolved or rejected).
--    NOT blockers, on purpose: a return 'pickup_rejected' (the seller said no and the customer has not been given a way to go on; blocking would hold
--    the seller's money for ever; staff can still overrule and the S5 reversal path handles that, PHASES 15 #104), a return that is refunded, cancelled,
--    not_returnable or refund_denied. NOT built because no source exists: open dispute (slice S7 adds it here), an order-level staff hold (the schema
--    has none; nothing is invented).
-- 3. PAYOUT MODE  payments.seller_payout_mode (seller_id, mode manual | route, reason, changed_by); NO ROW = manual. Written only by
--    api.admin_set_payout_mode (permission payments.payout_mode.manage, draft holder super_admin only, AAL2 through api.has_permission, one person plus a
--    required reason, audit row, never the seller). To route: refused while a settlement request is open (request_open). Back to manual: refused while any
--    held money exists (route_managed). Nothing here checks a linked account (S4 does not exist yet); S4 must add that precondition.
-- 4. HELD MONEY  payments.shipment_hold (shipment_id, seller_id, amount_paise, state). The minimal marker that slice S5 fills (one row per Razorpay
--    transfer, amount = what is still at Razorpay; S5 may replace this table by payments.transfer and re-point parties.payout_held_paise, the single
--    reader). States follow plan C2: held, release_intended, released, reversing, partially_reversed, unknown, failed, settled, reversed. Money counts as
--    HELD in every state except settled and reversed (fail closed: unknown and failed count). NOTHING WRITES THIS TABLE IN S5a; the pgTAP tests insert
--    rows by hand.
-- 5. THE MANUAL RAIL  parties.finance_json: available = max(0, payable - held - reserved - receivable), and it returns held_paise and payout_mode.
--    seller_request_settlement, admin_settlement_decide (approve) and admin_record_payout answer 'route_managed' instead of 'exceeds_available' when the
--    amount only fits because held money is counted; admin_net_receivable refuses a route seller outright (plan B6 item 4: the netting entry would clear
--    the receivable while the held transfer still pays the seller in full) and, for any seller, nets only payable - reserved - held.
--    Every function replaced here starts from its LATEST text on origin/main: finance_json 0143, seller_request_settlement and admin_settlement_decide
--    0080, admin_record_payout and admin_net_receivable 0073. Only the lines marked [0175] differ.
-- 6. INVARIANT  parties.check_payout_invariant() (pg_cron daily 02:40 UTC, advisory lock). For every seller with open held money or mode route, kinds:
--      held_exceeds_payable (held > seller_payable posted: held money was paid out some other way) and reserved_overlaps_held (open settlement requests
--      + held > payable: the manual rail has promised money that sits in a transfer). One payments.invariant_break row per (seller, kind, IST day), one
--      audit row (system) and one outbox event payments.invariant_broken (severity critical) per new row; the existing outbox is the alert path.
--
-- Config (no business value is invented; nothing is seeded): payments.release.enabled (bool, no row = OFF), returns.window_days.default (exists; no row =
-- never eligible). Technical, not business: batch size 500 per run, hourly and daily cadence.
-- Error codes added (P0001): route_managed. UI strings to add by the owner of those screens: seller and admin finance error maps for route_managed.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- Permission (draft holder, [TBD, client]; same rule as every staff key: AAL2 through api.has_permission)
-- ---------------------------------------------------------------------------------------------------------------------
insert into identity.permission (role_id, code)
select r.id, 'payments.payout_mode.manage' from identity.role r where r.code = 'super_admin'
on conflict do nothing;

-- ---------------------------------------------------------------------------------------------------------------------
-- Tables (payments schema, owner r_payments, RLS on, no client grant: read and written through the functions below)
-- ---------------------------------------------------------------------------------------------------------------------
create table payments.seller_payout_mode (
  seller_id   uuid primary key,                                          -- ref: parties.seller(id) (no FK across schemas)
  mode        text not null check (mode in ('manual', 'route')),
  reason      text not null check (char_length(reason) between 3 and 500),
  changed_by  uuid not null,
  changed_at  timestamptz not null default now(),
  version     int not null default 1
);

create table payments.shipment_hold (
  shipment_id   uuid primary key,                                        -- ref: oms.shipment(id)
  seller_id     uuid not null,
  amount_paise  bigint not null check (amount_paise > 0),                -- what is still at Razorpay for this shipment
  state         text not null check (state in ('held', 'release_intended', 'released', 'reversing', 'partially_reversed', 'unknown', 'failed', 'settled', 'reversed')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  version       int not null default 0
);
create index shipment_hold_open_idx on payments.shipment_hold (seller_id) where state not in ('settled', 'reversed');

create table payments.invariant_break (
  id            bigint generated always as identity primary key,
  seller_id     uuid not null,
  kind          text not null check (kind in ('held_exceeds_payable', 'reserved_overlaps_held')),
  check_date    date not null,                                           -- the IST day of the run
  payable_paise bigint not null,
  held_paise    bigint not null,
  reserved_paise bigint not null,
  detected_at   timestamptz not null default now(),
  unique (seller_id, kind, check_date)
);

alter table payments.seller_payout_mode enable row level security;
alter table payments.shipment_hold      enable row level security;
alter table payments.invariant_break    enable row level security;
alter table payments.seller_payout_mode owner to r_payments;
alter table payments.shipment_hold      owner to r_payments;
alter table payments.invariant_break    owner to r_payments;
revoke all on payments.seller_payout_mode, payments.shipment_hold, payments.invariant_break from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- Readers (parties schema: they read oms, returns, support and payments, which a payments-owned function may not)
-- ---------------------------------------------------------------------------------------------------------------------
create function parties.payments_release_enabled() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from platform.config_value c
                  where c.key = 'payments.release.enabled' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
                    and c.value = 'true'::jsonb)
$$;

-- the key place_order reads into order_item.return_policy; null = no approved row in force
create function parties.returns_window_default_days() returns int
language sql stable security definer set search_path = '' as $$
  select (c.value #>> '{}')::int
    from platform.config_value c
   where c.key = 'returns.window_days.default' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,4}$'
   order by lower(c.valid) desc, c.id desc limit 1
$$;

create function parties.payout_mode_of(p_seller_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select m.mode from payments.seller_payout_mode m where m.seller_id = p_seller_id), 'manual')
$$;

-- the single reader of "money that sits in a Razorpay transfer" (slice S5 may re-point it to payments.transfer)
create function parties.payout_held_paise(p_seller_id uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(h.amount_paise), 0)::bigint from payments.shipment_hold h
   where h.seller_id = p_seller_id and h.state not in ('settled', 'reversed')
$$;

create function parties.release_blockers(p_shipment_id uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare s oms.shipment%rowtype; v_b text[] := '{}';
begin
  select * into s from oms.shipment x where x.id = p_shipment_id;
  if not found then return array['no_shipment']; end if;
  if s.status not in ('delivered', 'picked_up_by_customer', 'settlement_eligible') then v_b := v_b || 'not_delivered'::text; end if;
  if exists (select 1 from returns.return_request r
              where r.shipment_id = s.id
                and r.status not in ('refunded', 'return_cancelled', 'not_returnable', 'refund_denied', 'pickup_rejected')) then
    v_b := v_b || 'open_return'::text;
  end if;
  if exists (select 1 from payments.refund f
              where f.status in ('initiated', 'pending', 'manual')
                and (f.shipment_id = s.id or f.return_id in (select r.id from returns.return_request r where r.shipment_id = s.id))) then
    v_b := v_b || 'open_refund'::text;
  end if;
  if exists (select 1 from support.grievance g where g.order_id = s.order_id and g.status not in ('resolved', 'rejected')) then
    v_b := v_b || 'open_grievance'::text;
  end if;
  return v_b;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The eligibility sweep (fails closed; one run at a time; read-only for money)
-- ---------------------------------------------------------------------------------------------------------------------
create function parties.sweep_settlement_eligibility(p_limit int default 500) returns int
language plpgsql volatile security definer set search_path = '' as $$
declare v_default int; v_limit int := least(greatest(coalesce(p_limit, 500), 1), 2000); v_n int := 0; r record; v_rows int;
begin
  if not pg_try_advisory_xact_lock(hashtext('parties.sweep_settlement_eligibility')) then return 0; end if;   -- another run is in progress
  if not parties.payments_release_enabled() then return 0; end if;                                              -- no row = OFF
  v_default := parties.returns_window_default_days();
  if v_default is null then return 0; end if;                                                                    -- no window row = never eligible
  for r in
    with cand as (
      select s.id,
             coalesce(s.delivered_at, (select max(e.occurred_at) from oms.shipment_event e
                                        where e.shipment_id = s.id and e.to_status in ('delivered', 'picked_up_by_customer'))) as delivered_at,
             (select max(coalesce(case when (i.return_policy ->> 'window_days') ~ '^[0-9]{1,4}$' then (i.return_policy ->> 'window_days')::int end, v_default))
                from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id where si.shipment_id = s.id) as win
        from oms.shipment s
       where s.settlement_eligible_at is null and s.payment_method = 'prepaid' and s.status in ('delivered', 'picked_up_by_customer'))
    select c.id from cand c
     where c.delivered_at is not null and c.win is not null and c.delivered_at + make_interval(days => c.win) <= now()
       and cardinality(parties.release_blockers(c.id)) = 0
     order by c.delivered_at, c.id
     limit v_limit
  loop
    update oms.shipment set settlement_eligible_at = now()
     where id = r.id and settlement_eligible_at is null and payment_method = 'prepaid' and status in ('delivered', 'picked_up_by_customer');
    get diagnostics v_rows = row_count;
    v_n := v_n + v_rows;
  end loop;
  if v_n > 0 then
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
    values (null, 'system', 'payments.eligibility_sweep', 'oms.shipment', 'batch', nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('marked', v_n, 'window_default_days', v_default));
  end if;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The daily invariant check
-- ---------------------------------------------------------------------------------------------------------------------
create function parties.check_payout_invariant() returns int
language plpgsql volatile security definer set search_path = '' as $$
declare r record; v_n int := 0; v_id bigint; v_day date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not pg_try_advisory_xact_lock(hashtext('parties.check_payout_invariant')) then return 0; end if;
  for r in
    with s as (
      select h.seller_id from payments.shipment_hold h where h.state not in ('settled', 'reversed')
      union
      select m.seller_id from payments.seller_payout_mode m where m.mode = 'route'),
    f as (
      select s.seller_id,
             ledger.seller_balance(s.seller_id, 'seller_payable') as payable,
             parties.payout_held_paise(s.seller_id) as held,
             coalesce((select sum(q.amount_paise) from ledger.settlement_request q
                        where q.seller_id = s.seller_id and q.status in ('pending', 'approved', 'processing')), 0)::bigint as reserved
        from s)
    select f.seller_id, f.payable, f.held, f.reserved,
           case when f.held > f.payable then 'held_exceeds_payable'
                when f.held + f.reserved > f.payable then 'reserved_overlaps_held' end as kind
      from f
  loop
    continue when r.kind is null;
    v_id := null;
    insert into payments.invariant_break (seller_id, kind, check_date, payable_paise, held_paise, reserved_paise)
    values (r.seller_id, r.kind, v_day, r.payable, r.held, r.reserved)
    on conflict (seller_id, kind, check_date) do nothing
    returning id into v_id;
    if v_id is not null then
      insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
      values (null, 'system', 'payments.invariant_break', 'parties.seller', r.seller_id::text, nullif(current_setting('app.request_id', true), ''),
              jsonb_build_object('kind', r.kind, 'payable_paise', r.payable, 'held_paise', r.held, 'reserved_paise', r.reserved));
      perform platform.emit_outbox_event('payments', r.seller_id::text, 'payments.invariant_broken',
        jsonb_build_object('seller_id', r.seller_id, 'kind', r.kind, 'severity', 'critical',
                           'payable_paise', r.payable, 'held_paise', r.held, 'reserved_paise', r.reserved), null);
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The admin switch
-- ---------------------------------------------------------------------------------------------------------------------
create function api.admin_set_payout_mode(p_seller_id uuid, p_mode text, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('payments.payout_mode.manage'); v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_old text;
begin
  if p_seller_id is null or p_mode is null or p_mode not in ('manual', 'route') or v_reason is null or char_length(v_reason) not between 3 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if not exists (select 1 from parties.seller s where s.id = p_seller_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.settlement:' || p_seller_id::text, 0));      -- the same lock the request, approval and payout take
  v_old := parties.payout_mode_of(p_seller_id);
  if v_old = p_mode then return jsonb_build_object('seller_id', p_seller_id, 'mode', v_old, 'changed', false); end if;
  if p_mode = 'route' and exists (select 1 from ledger.settlement_request q where q.seller_id = p_seller_id and q.status in ('pending', 'approved', 'processing')) then
    raise exception 'request_open' using errcode = 'P0001';
  end if;
  if p_mode = 'manual' and parties.payout_held_paise(p_seller_id) > 0 then raise exception 'route_managed' using errcode = 'P0001'; end if;
  insert into payments.seller_payout_mode (seller_id, mode, reason, changed_by)
  values (p_seller_id, p_mode, v_reason, v_uid)
  on conflict (seller_id) do update set mode = excluded.mode, reason = excluded.reason, changed_by = excluded.changed_by, changed_at = now(),
         version = payments.seller_payout_mode.version + 1;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'super_admin', 'payments.payout_mode.set', 'parties.seller', p_seller_id::text, nullif(current_setting('app.request_id', true), ''),
          v_reason, jsonb_build_object('mode', v_old), jsonb_build_object('mode', p_mode));
  return jsonb_build_object('seller_id', p_seller_id, 'mode', p_mode, 'changed', true);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The manual rail, replaced from the latest text
-- ---------------------------------------------------------------------------------------------------------------------
-- which of the two errors an over-limit amount deserves: route_managed when it only fails because held money is counted
create function parties.finance_exceeds_error(p_fin jsonb, p_amount bigint) returns text
language sql immutable set search_path = '' as $$
  select case when coalesce((p_fin ->> 'held_paise')::bigint, 0) > 0
               and p_amount <= greatest(0, (p_fin ->> 'payable_paise')::bigint - (p_fin ->> 'reserved_paise')::bigint - (p_fin ->> 'receivable_paise')::bigint)
              then 'route_managed' else 'exceeds_available' end
$$;

-- parties.finance_json: text of 0143 (the one commission rule), plus held money and the payout mode                                   [0175]
-- 0162 (coupons): sales and commission are on oms.order_item.commission_base_paise (net paid + the platform-funded part of a coupon), see C-162.
create or replace function parties.finance_json(p_seller_id uuid, p_exclude_request uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_pay bigint; v_rec bigint; v_res bigint; v_av bigint; v_bank jsonb; v_pending_bank jsonb; v_open jsonb; v_prog bigint; v_held bigint;
begin
  v_pay := ledger.seller_balance(p_seller_id, 'seller_payable');
  v_held := parties.payout_held_paise(p_seller_id);                                                                                   -- [0175]
  select coalesce(sum(r.outstanding_paise), 0)::bigint into v_rec from ledger.seller_receivable r
   where r.seller_id = p_seller_id and r.status in ('open', 'partially_netted');
  select coalesce(sum(q.amount_paise), 0)::bigint into v_res from ledger.settlement_request q
   where q.seller_id = p_seller_id and q.status in ('pending', 'approved', 'processing') and q.id is distinct from p_exclude_request;
  v_av := greatest(0, v_pay - v_held - v_res - v_rec);                                                                                -- [0175]
  select jsonb_build_object('id', b.id, 'holder', b.account_holder, 'ifsc', b.ifsc, 'last4', b.account_last4) into v_bank
    from parties.seller_bank_account b where b.seller_id = p_seller_id and b.status = 'verified' and b.is_primary limit 1;
  select jsonb_build_object('id', b.id, 'holder', b.account_holder, 'ifsc', b.ifsc, 'last4', b.account_last4, 'status', b.status) into v_pending_bank
    from parties.seller_bank_account b where b.seller_id = p_seller_id and b.status in ('pending', 'failed') order by b.created_at desc limit 1;
  select jsonb_build_object('id', q.id, 'amount_paise', q.amount_paise, 'status', q.status, 'requested_at', q.requested_at) into v_open
    from ledger.settlement_request q where q.seller_id = p_seller_id and q.status in ('pending', 'approved', 'processing') limit 1;
  -- delivered-not-yet money: prepaid shipments still on their way (net of commission), from the order snapshot
  select coalesce(sum(m.sales - m.commission), 0)::bigint into v_prog from (
    select coalesce(sum(i.commission_base_paise), 0) as sales, coalesce(sum(pricing.commission_paise(i.commission_base_paise, i.commission_rate_bps, i.commission_rounding)), 0) as commission
      from oms.shipment s
      join oms.shipment_item si on si.shipment_id = s.id
      join oms.order_item i on i.id = si.order_item_id
     where s.seller_id = p_seller_id and s.payment_method = 'prepaid'
       and s.status in ('confirmed','seller_accepted','in_production','ready','packed','out_for_delivery','partner_booked','partner_assigned',
                        'ready_for_pickup','ready_to_ship','picked_up','in_transit')
     group by s.id) m;
  return jsonb_build_object(
    'seller_id', p_seller_id, 'payable_paise', v_pay, 'receivable_paise', v_rec, 'reserved_paise', v_res, 'available_paise', v_av,
    'held_paise', v_held, 'payout_mode', parties.payout_mode_of(p_seller_id),                                                         -- [0175]
    'in_progress_prepaid_net_paise', v_prog, 'bank', v_bank, 'bank_pending', v_pending_bank,
    'open_request', v_open);
end $$;

-- api.seller_request_settlement: text of 0080; the over-limit error names held money                                                  [0175]
create or replace function api.seller_request_settlement(p_amount_paise bigint, p_idempotency_key text, p_seller_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_id uuid; v_scope text; v_hash bytea; v_replay jsonb; v_fin jsonb; v_bank uuid; v_req uuid := gen_random_uuid(); v_body jsonb;
begin
  v_id := parties.finance_seller(p_seller_id, true);                       -- the shop owner only
  if p_amount_paise is null or p_amount_paise < 1 or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'seller_request_settlement:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', v_id, 'a', p_amount_paise)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.settlement:' || v_id::text, 0));
  perform catalog.guard_seller(v_id);                                      -- seller_not_active when not approved / live / warned
  if exists (select 1 from ledger.settlement_request q where q.seller_id = v_id and q.status in ('pending', 'approved', 'processing')) then
    raise exception 'request_open' using errcode = 'P0001';
  end if;
  -- a CHANGE: a pending account next to a verified one. With no verified account the answer stays bank_not_verified.
  if exists (select 1 from parties.seller_bank_account b where b.seller_id = v_id and b.status = 'pending')
     and exists (select 1 from parties.seller_bank_account b where b.seller_id = v_id and b.status = 'verified' and b.is_primary) then
    raise exception 'bank_change_pending' using errcode = 'P0001';        -- [VERIFY] default: money does not move to an account change nobody has checked
  end if;
  v_fin := parties.finance_json(v_id);
  if v_fin -> 'bank' is null or jsonb_typeof(v_fin -> 'bank') = 'null' then raise exception 'bank_not_verified' using errcode = 'P0001'; end if;
  v_bank := (v_fin -> 'bank' ->> 'id')::uuid;
  if p_amount_paise > (v_fin ->> 'available_paise')::bigint then
    raise exception using errcode = 'P0001', message = parties.finance_exceeds_error(v_fin, p_amount_paise);                             -- [0175]
  end if;
  insert into ledger.settlement_request (id, seller_id, amount_paise, bank_account_id, requested_by, idempotency_key)
  values (v_req, v_id, p_amount_paise, v_bank, v_uid, p_idempotency_key);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'finance.settlement.request', 'ledger.settlement_request', v_req::text, nullif(current_setting('app.request_id', true), ''),
          null, jsonb_build_object('seller_id', v_id, 'amount_paise', p_amount_paise));
  perform platform.emit_outbox_event('settlement', v_req::text, 'settlement.requested',
    jsonb_build_object('request_id', v_req, 'seller_id', v_id, 'amount_paise', p_amount_paise), v_uid);
  v_body := jsonb_build_object('id', v_req, 'amount_paise', p_amount_paise, 'status', 'pending');
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- api.admin_settlement_decide: text of 0080; the approve branch names held money                                                       [0175]
create or replace function api.admin_settlement_decide(p_request_id uuid, p_decision text, p_reason text, p_expected_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('settlement.approve'); q ledger.settlement_request%rowtype; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
        v_fin jsonb; v_to text;
begin
  if p_request_id is null or p_decision not in ('approve', 'reject') or p_expected_version is null
     or (p_decision = 'reject' and (v_reason is null or char_length(v_reason) not between 3 and 500))
     or (v_reason is not null and char_length(v_reason) > 500) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_to := case p_decision when 'approve' then 'approved' else 'rejected' end;
  select * into q from ledger.settlement_request x where x.id = p_request_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if q.status = v_to then return jsonb_build_object('id', q.id, 'status', q.status, 'version', q.version); end if;   -- the same decision again
  if q.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if q.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if v_uid = q.requested_by then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  if p_decision = 'approve' then
    perform pg_advisory_xact_lock(hashtextextended('finance.settlement:' || q.seller_id::text, 0));
    if exists (select 1 from parties.seller_bank_account b where b.seller_id = q.seller_id and b.status = 'pending') then
      raise exception 'bank_change_pending' using errcode = 'P0001';
    end if;
    v_fin := parties.finance_json(q.seller_id, q.id);
    if not exists (select 1 from parties.seller_bank_account b where b.id = q.bank_account_id and b.status = 'verified') then
      raise exception 'bank_not_verified' using errcode = 'P0001';
    end if;
    if q.amount_paise > (v_fin ->> 'available_paise')::bigint then
      raise exception using errcode = 'P0001', message = parties.finance_exceeds_error(v_fin, q.amount_paise);                           -- [0175]
    end if;
  end if;
  update ledger.settlement_request set status = v_to, reviewed_by = v_uid, reviewed_at = now(), decision_reason = v_reason,
         version = version + 1, updated_at = now() where id = q.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_checker', 'finance.settlement.' || p_decision, 'ledger.settlement_request', q.id::text, nullif(current_setting('app.request_id', true), ''),
          v_reason, jsonb_build_object('status', 'pending'), jsonb_build_object('status', v_to, 'amount_paise', q.amount_paise));
  perform platform.emit_outbox_event('settlement', q.id::text, 'settlement.' || v_to,
    jsonb_build_object('request_id', q.id, 'seller_id', q.seller_id, 'amount_paise', q.amount_paise), v_uid);
  return jsonb_build_object('id', q.id, 'status', v_to, 'version', q.version + 1);
end $$;

-- api.admin_record_payout: text of 0073; the amount check names held money                                                             [0175]
create or replace function api.admin_record_payout(p_request_id uuid, p_method text, p_utr text, p_transfer_date date, p_proof_path text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := parties.require_finance('settlement.prepare'); q ledger.settlement_request%rowtype; v_utr text := upper(btrim(coalesce(p_utr, '')));
  v_pid uuid := gen_random_uuid(); v_key text; v_pay bigint; p ledger.payout%rowtype; v_fin jsonb;
begin
  if p_request_id is null or p_method is null or p_method not in ('neft', 'imps', 'rtgs') or v_utr !~ '^[A-Z0-9]{6,30}$'
     or p_transfer_date is null or p_transfer_date > current_date
     or (p_proof_path is not null and p_proof_path !~ ('^payouts/' || p_request_id::text || '/[0-9a-f-]{36}\.(webp|jpg|png|pdf)$')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into q from ledger.settlement_request x where x.id = p_request_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into p from ledger.payout x where x.request_id = q.id;
  if found then                                                              -- already recorded: the same UTR is a replay, another one is a conflict
    if p.utr = v_utr then return jsonb_build_object('id', q.id, 'status', q.status, 'payout_id', p.id, 'replayed', true); end if;
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if q.status not in ('approved', 'processing') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if v_uid = q.reviewed_by then raise exception 'maker_checker' using errcode = 'P0001'; end if;      -- the checker never records the transfer
  if p_proof_path is not null and not exists (select 1 from storage.objects o where o.bucket_id = 'payout-proof' and o.name = p_proof_path) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if exists (select 1 from ledger.payout x where x.utr = v_utr) then raise exception 'duplicate_reference' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.settlement:' || q.seller_id::text, 0));
  -- the same figure the approval used, read again now: payable - held - other open requests - what the seller owes (a COD receivable or a held transfer may have appeared since)
  v_fin := parties.finance_json(q.seller_id, q.id);                                                                                   -- [0175]
  v_pay := (v_fin ->> 'available_paise')::bigint;
  if q.amount_paise > v_pay then
    raise exception using errcode = 'P0001', message = parties.finance_exceeds_error(v_fin, q.amount_paise);                           -- [0175]
  end if;
  if q.amount_paise > ledger.seller_balance(q.seller_id, 'seller_payable') then
    raise exception 'exceeds_available' using errcode = 'P0001';                                           -- never pay more than the ledger owes
  end if;
  v_key := 'payout:' || q.id::text;
  perform ledger.post_entry(v_key, 'payout', 'posted', now(), 'settlement_request', q.id::text,
    jsonb_build_array(jsonb_build_object('account', 'seller_payable', 'owner_id', q.seller_id, 'd', q.amount_paise),
                      jsonb_build_object('account', 'pa_escrow_clearing', 'c', q.amount_paise)), v_uid);
  insert into ledger.payout (id, request_id, seller_id, amount_paise, method, utr, transfer_date, proof_path, bank_account_id, recorded_by, approved_by, journal_key)
  values (v_pid, q.id, q.seller_id, q.amount_paise, p_method, v_utr, p_transfer_date, p_proof_path, q.bank_account_id, v_uid, q.reviewed_by, v_key);
  update ledger.settlement_request set status = 'completed', version = version + 1, updated_at = now() where id = q.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'finance_maker', 'finance.payout.record', 'ledger.payout', v_pid::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', q.status), jsonb_build_object('status', 'completed', 'amount_paise', q.amount_paise, 'method', p_method, 'utr', v_utr));
  perform platform.emit_outbox_event('settlement', q.id::text, 'settlement.completed',
    jsonb_build_object('request_id', q.id, 'seller_id', q.seller_id, 'amount_paise', q.amount_paise, 'payout_id', v_pid), v_uid);
  return jsonb_build_object('id', q.id, 'status', 'completed', 'payout_id', v_pid, 'replayed', false);
exception when unique_violation then
  raise exception 'duplicate_reference' using errcode = 'P0001';
end $$;

-- api.admin_net_receivable: text of 0073; a route seller is refused, and held money is never netted                                   [0175]
create or replace function api.admin_net_receivable(p_seller_id uuid, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('settlement.prepare'); v_fin jsonb; v_amt bigint; v_key text; v_have jsonb;
begin
  if p_seller_id is null or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_key := 'net:' || p_seller_id::text || ':' || p_idempotency_key;
  select jsonb_build_object('replayed', true) into v_have from ledger.journal_key k where k.idempotency_key = v_key;
  if v_have is not null then return v_have; end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.settlement:' || p_seller_id::text, 0));
  if parties.payout_mode_of(p_seller_id) = 'route' then raise exception 'route_managed' using errcode = 'P0001'; end if;             -- [0175]
  v_fin := parties.finance_json(p_seller_id);
  -- what can move: the payable not already promised to an open request and not held at Razorpay, up to what the seller owes
  v_amt := least(greatest(0, (v_fin ->> 'payable_paise')::bigint - (v_fin ->> 'held_paise')::bigint - (v_fin ->> 'reserved_paise')::bigint),   -- [0175]
                 (v_fin ->> 'receivable_paise')::bigint);
  if v_amt <= 0 then raise exception 'exceeds_available' using errcode = 'P0001'; end if;
  perform ledger.apply_to_receivables(p_seller_id, v_amt, 'netting', v_key);
  perform ledger.post_entry(v_key, 'netting', 'posted', now(), 'seller', p_seller_id::text,
    jsonb_build_array(jsonb_build_object('account', 'seller_payable', 'owner_id', p_seller_id, 'd', v_amt),
                      jsonb_build_object('account', 'seller_receivable', 'owner_id', p_seller_id, 'c', v_amt)), v_uid);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'finance_maker', 'finance.netting', 'parties.seller', p_seller_id::text, nullif(current_setting('app.request_id', true), ''),
          null, jsonb_build_object('amount_paise', v_amt));
  return jsonb_build_object('netted_paise', v_amt, 'replayed', false);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Privileges and schedule
-- ---------------------------------------------------------------------------------------------------------------------
alter function parties.payments_release_enabled()          owner to postgres;
alter function parties.returns_window_default_days()       owner to postgres;
alter function parties.payout_mode_of(uuid)                owner to postgres;
alter function parties.payout_held_paise(uuid)             owner to postgres;
alter function parties.release_blockers(uuid)              owner to postgres;
alter function parties.sweep_settlement_eligibility(int)   owner to postgres;
alter function parties.check_payout_invariant()            owner to postgres;
alter function parties.finance_exceeds_error(jsonb, bigint) owner to postgres;
revoke all on function parties.payments_release_enabled(), parties.returns_window_default_days(), parties.payout_mode_of(uuid), parties.payout_held_paise(uuid),
  parties.release_blockers(uuid), parties.sweep_settlement_eligibility(int), parties.check_payout_invariant(), parties.finance_exceeds_error(jsonb, bigint)
  from public, anon, authenticated, service_role;

revoke all on function api.admin_set_payout_mode(uuid, text, text) from public, anon, service_role;
grant execute on function api.admin_set_payout_mode(uuid, text, text) to authenticated;

select cron.schedule('payments-eligibility-sweep', '7 * * * *', $$select parties.sweep_settlement_eligibility()$$);
select cron.schedule('payments-payout-invariant', '40 2 * * *', $$select parties.check_payout_invariant()$$);
