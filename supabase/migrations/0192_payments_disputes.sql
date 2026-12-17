-- 0192_payments_disputes
-- Source: docs/RAZORPAY-PLAN.md B1, B3 ("Chargeback lost"), D3, J "S7", edge case 18; docs/DBSCHEMA.md 12, 25.5, C-192.
-- Depends on 0010 (ledger.post_entry), 0012 (payments), 0073 (finance keys), 0175 (release_blockers, shipment_hold, invariant_break),
-- 0180 (the kyc decrypt refusal audit row), 0183 (manual refunds, awaiting float).
--
-- NO RAZORPAY CALL EXISTS HERE. The dispute response desk and the evidence pack are NOT built (plan: they wait for the first real chargeback).
--
-- 1. LEDGER   account 'chargeback_expense' (platform, debit side). The CHECK list is rebuilt from the constraint as it stands, plus the one name, so
--             another slice that also adds accounts cannot be undone by the order of the files (still: re-check after a merge).
-- 2. TABLE    payments.dispute: one row per provider dispute, matched to the payment through the payment's order id (else the payment id).
--             An event that cannot be matched is recorded and flagged (needs_review), never applied.
-- 3. RPC      api.apply_dispute_event (worker): one function for created / action_required / under_review / won / lost / closed, any order.
--             States only move forward (open < under_review < closed < won or lost). A won or lost row never changes again: a different final
--             answer, or a later reopening, only sets needs_review and writes an audit row (a person decides; a posted loss is never undone here).
-- 4. BLOCK    parties.release_blockers (0175 text) gains 'open_dispute': a dispute in state open or under_review on the shipment's order.
-- 5. BOOKS    on 'lost', ONE entry 'dispute:{id}:lost' (kind adjustment, balanced, posted once through the unique key):
--               no shipment of the order delivered yet:  D customer_order_liability (customer) / C pa_escrow_clearing
--               otherwise:                               D chargeback_expense / C pa_escrow_clearing
--             The amount is amount_deducted when the provider sent a positive one, else the dispute amount. "Seller bears it" (PHASES 15 #95) and the
--             transfer reversal are slice S5 and a client decision: nothing here moves a seller's balance. Tax on a chargeback stays 0 [VERIFY - CA].
-- 6. ALERTS   outbox events payments.dispute_opened (a dispute needs action; carries respond_by) and payments.dispute_lost, and an hourly job that emits
--             payments.dispute_respond_by_near once per respond_by value when it is within the alert window (config payments.dispute.alert_hours,
--             developer default 72, no row seeded). Nothing consumes these events yet except the finance desk, which reads the table.
-- 7. DESK     api.admin_payments_alerts (everything unresolved that nothing showed a person) and api.admin_payments_overview (held markers with ages and
--             disputes). Read only, gated on the EXISTING finance keys settlement.prepare / settlement.approve (AAL2 through has_permission). No customer
--             personal data is returned (order numbers, payment ids and shop names only), so no audit row is written.
--             EXTENSION POINTS: the key `transfers` (table arrives with S5) and `recon` (S6, 0187) are returned as {"available": false}.
set lock_timeout = '5s';

-- ===== 1. ledger account =====
do $$
declare v_def text; v_codes text[];
begin
  select pg_get_constraintdef(c.oid) into v_def from pg_constraint c where c.conrelid = 'ledger.account'::regclass and c.conname = 'account_code_check';
  if v_def is null then raise exception '0192: ledger.account.account_code_check not found'; end if;
  select array_agg(distinct t.x[1] order by t.x[1]) into v_codes from regexp_matches(v_def, '''([a-z_]+)''', 'g') as t(x);
  if not ('chargeback_expense' = any (v_codes)) then v_codes := v_codes || 'chargeback_expense'::text; end if;
  alter table ledger.account drop constraint account_code_check;
  execute format('alter table ledger.account add constraint account_code_check check (code in (%s))',
                 (select string_agg(quote_literal(x), ',' order by x) from unnest(v_codes) x));
end $$;
insert into ledger.account (code, owner_type, owner_id, normal_side) values ('chargeback_expense', 'platform', null, 'debit') on conflict do nothing;

-- ===== 2. payments.dispute =====
create table payments.dispute (
  id                      uuid primary key default gen_random_uuid(),
  provider                text not null check (length(provider) between 1 and 64),
  pa_dispute_id           text not null check (length(pa_dispute_id) between 1 and 200),
  pa_payment_id           text not null check (length(pa_payment_id) between 1 and 200),
  intent_id               uuid references payments.payment_intent(id) on delete restrict,   -- null = not matched (needs_review)
  order_id                uuid,                                                              -- ref: oms.order(id) (no FK across schemas)
  amount_paise            bigint not null check (amount_paise > 0),
  amount_deducted_paise   bigint not null default 0 check (amount_deducted_paise >= 0),
  reason_code             text check (reason_code is null or length(reason_code) <= 100),
  phase                   text check (phase is null or length(phase) <= 40),                 -- fraud, retrieval, chargeback, pre_arbitration, arbitration [V S-DISP]
  status                  text not null check (status in ('open', 'under_review', 'won', 'lost', 'closed')),
  respond_by              timestamptz,
  raised_at               timestamptz not null default now(),
  last_event              text not null check (last_event in ('created', 'action_required', 'under_review', 'won', 'lost', 'closed')),
  last_event_at           timestamptz not null default now(),
  closed_at               timestamptz,
  alerted_at              timestamptz,                                                       -- the near-deadline alert was sent for the current respond_by
  needs_review            boolean not null default false,
  lost_posted_at          timestamptz,
  lost_basis              text check (lost_basis is null or lost_basis in ('delivered', 'undelivered')),
  version                 int not null default 0,
  created_at              timestamptz not null default now(),
  unique (provider, pa_dispute_id),
  check ((lost_posted_at is null) = (lost_basis is null))
);
create index dispute_order_open_idx on payments.dispute (order_id) where status in ('open', 'under_review');
create index dispute_intent_idx on payments.dispute (intent_id) where intent_id is not null;                     -- FK index
create index dispute_action_idx on payments.dispute (respond_by) where status = 'open';
create index dispute_review_idx on payments.dispute (created_at) where needs_review;
alter table payments.dispute enable row level security;   -- no policy: deny-all; read and written only through the functions below
alter table payments.dispute owner to r_payments;
revoke all on payments.dispute from public, anon, authenticated, service_role;

-- ===== 3. the alert window (approved config row, else the developer default) =====
create function parties.dispute_alert_hours() returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select (c.value #>> '{}')::int
                     from platform.config_value c
                    where c.key = 'payments.dispute.alert_hours' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
                      and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,4}$'
                      and (c.value #>> '{}')::int between 1 and 720
                    order by lower(c.valid) desc, c.id desc limit 1), 72)
$$;

-- ===== 4. the release block (0175 text, one condition added) =====
create or replace function parties.release_blockers(p_shipment_id uuid) returns text[]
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
  if exists (select 1 from payments.dispute d where d.order_id = s.order_id and d.status in ('open', 'under_review')) then
    v_b := v_b || 'open_dispute'::text;
  end if;
  return v_b;
end $$;

-- ===== 5. dispute events from the provider (webhooks), in any order =====
create function api.apply_dispute_event(
  p_provider text, p_event text, p_pa_dispute_id text, p_pa_payment_id text, p_pa_order_id text default null,
  p_amount_paise bigint default null, p_amount_deducted_paise bigint default null, p_reason_code text default null, p_phase text default null,
  p_respond_by timestamptz default null, p_raised_at timestamptz default null, p_event_at timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_system constant uuid := '00000000-0000-7000-8000-000000000002';
  v_iid uuid; v_oid uuid;
  d payments.dispute%rowtype;
  v_new text; v_at timestamptz := coalesce(p_event_at, now());
  v_result text; v_dup boolean; v_rank_old int; v_rank_new int; v_accept boolean; v_newer boolean;
  v_alert boolean := false; v_cust uuid; v_delivered boolean; v_amt bigint; v_lines jsonb; v_basis text;
begin
  if p_provider is null or length(p_provider) not between 1 and 64
     or p_event is null or p_event not in ('created', 'action_required', 'under_review', 'won', 'lost', 'closed')
     or p_pa_dispute_id is null or length(p_pa_dispute_id) not between 1 and 200
     or p_pa_payment_id is null or length(p_pa_payment_id) not between 1 and 200
     or (p_pa_order_id is not null and length(p_pa_order_id) > 200)
     or (p_amount_paise is not null and p_amount_paise <= 0)
     or (p_amount_deducted_paise is not null and p_amount_deducted_paise < 0)
     or (p_reason_code is not null and length(p_reason_code) > 100)
     or (p_phase is not null and length(p_phase) > 40) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_new := case p_event when 'created' then 'open' when 'action_required' then 'open' else p_event end;
  perform pg_advisory_xact_lock(hashtextextended('payments.dispute:' || p_provider || ':' || p_pa_dispute_id, 0));

  -- match: the payment's order id first (our pa_order_id), else the payment id; the provider must be the intent's provider
  if p_pa_order_id is not null then
    select i.id, i.order_id into v_iid, v_oid from payments.payment_intent i where i.pa_provider = p_provider and i.pa_order_id = p_pa_order_id;
  end if;
  if v_iid is null then
    select i.id, i.order_id into v_iid, v_oid
      from payments.payment_attempt a join payments.payment_intent i on i.id = a.intent_id
     where a.pa_payment_id = p_pa_payment_id and i.pa_provider = p_provider;
  end if;

  select * into d from payments.dispute x where x.provider = p_provider and x.pa_dispute_id = p_pa_dispute_id for update;
  if not found then
    if p_amount_paise is null then raise exception 'invalid_input' using errcode = 'P0001', detail = 'amount required for a new dispute'; end if;
    insert into payments.dispute (provider, pa_dispute_id, pa_payment_id, intent_id, order_id, amount_paise, amount_deducted_paise, reason_code, phase,
                                  status, respond_by, raised_at, last_event, last_event_at, closed_at, needs_review)
    values (p_provider, p_pa_dispute_id, p_pa_payment_id, v_iid, v_oid, p_amount_paise, coalesce(p_amount_deducted_paise, 0), p_reason_code, p_phase,
            v_new, p_respond_by, coalesce(p_raised_at, v_at), p_event, v_at, case when v_new in ('won', 'lost', 'closed') then v_at end, v_iid is null)
    returning * into d;
    v_result := 'created';
    v_alert := v_new = 'open';
  else
    if d.intent_id is null and v_iid is not null then
      update payments.dispute set intent_id = v_iid, order_id = v_oid, needs_review = false where id = d.id returning * into d;
    end if;
    v_newer := v_at > d.last_event_at;
    v_rank_old := case d.status when 'open' then 0 when 'under_review' then 1 when 'closed' then 2 else 3 end;
    v_rank_new := case v_new    when 'open' then 0 when 'under_review' then 1 when 'closed' then 2 else 3 end;
    if d.status in ('won', 'lost') then
      -- final answers never change here
      if v_new = d.status or v_new = 'closed' or ((not v_newer) and v_new in ('open', 'under_review')) then
        v_result := case when v_new = d.status then 'duplicate' else 'ignored' end;
      else
        v_result := 'conflict';
        update payments.dispute set needs_review = true, version = version + 1 where id = d.id returning * into d;
        insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
        values (null, 'system', 'payments.dispute_conflict', 'payments.dispute', d.id::text, nullif(current_setting('app.request_id', true), ''),
                jsonb_build_object('status', d.status, 'event', p_event, 'event_at', v_at));
      end if;
    else
      v_dup := p_event = d.last_event and v_at = d.last_event_at and v_new = d.status;
      v_accept := (not v_dup) and (v_rank_new > v_rank_old
                  or (v_rank_new = v_rank_old and v_new = d.status)
                  or (d.status = 'under_review' and p_event = 'action_required' and v_newer));
      if v_dup then
        v_result := 'duplicate';
      elsif not v_accept then
        v_result := 'ignored';
      else
        update payments.dispute
           set status = v_new,
               amount_deducted_paise = coalesce(p_amount_deducted_paise, amount_deducted_paise),
               reason_code = coalesce(p_reason_code, reason_code),
               phase = coalesce(p_phase, phase),
               respond_by = case when v_at >= last_event_at then coalesce(p_respond_by, respond_by) else respond_by end,
               alerted_at = case when v_at >= last_event_at and p_respond_by is not null and p_respond_by is distinct from respond_by then null else alerted_at end,
               last_event = case when v_at >= last_event_at then p_event else last_event end,
               last_event_at = greatest(last_event_at, v_at),
               closed_at = case when v_new in ('won', 'lost', 'closed') and closed_at is null then v_at else closed_at end,
               version = version + 1
         where id = d.id
        returning * into d;
        v_result := 'updated';
        v_alert := v_new = 'open' and p_event = 'action_required';
      end if;
    end if;
  end if;

  if v_alert and d.respond_by is not null then
    perform platform.emit_outbox_event('payments', d.id::text, 'payments.dispute_opened',
      jsonb_build_object('dispute_id', d.id, 'pa_dispute_id', d.pa_dispute_id, 'order_id', d.order_id, 'amount_paise', d.amount_paise,
                         'phase', d.phase, 'respond_by', d.respond_by, 'matched', d.intent_id is not null, 'severity', 'high'), null);
  end if;

  -- the books: once, when the dispute is lost and we know the order
  if d.status = 'lost' and d.lost_posted_at is null then
    if d.order_id is null then
      update payments.dispute set needs_review = true where id = d.id returning * into d;
      v_result := 'lost_unmatched';
    else
      select o.customer_id into v_cust from oms."order" o where o.id = d.order_id;
      v_delivered := exists (select 1 from oms.shipment s where s.order_id = d.order_id
                              and s.status in ('delivered', 'picked_up_by_customer', 'settlement_eligible', 'delivered_disputed'));
      v_amt := case when d.amount_deducted_paise > 0 then d.amount_deducted_paise else d.amount_paise end;
      if v_delivered then
        v_basis := 'delivered';
        v_lines := jsonb_build_array(jsonb_build_object('account', 'chargeback_expense', 'd', v_amt),
                                     jsonb_build_object('account', 'pa_escrow_clearing', 'c', v_amt));
      else
        v_basis := 'undelivered';
        perform ledger.ensure_customer_account(v_cust);
        v_lines := jsonb_build_array(jsonb_build_object('account', 'customer_order_liability', 'owner_id', v_cust, 'd', v_amt),
                                     jsonb_build_object('account', 'pa_escrow_clearing', 'c', v_amt));
      end if;
      perform ledger.post_entry('dispute:' || d.id::text || ':lost', 'adjustment', 'posted', now(), 'dispute', d.id::text, v_lines, v_system);
      update payments.dispute set lost_posted_at = now(), lost_basis = v_basis, version = version + 1 where id = d.id returning * into d;
      insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
      values (null, 'system', 'payments.dispute_lost_posted', 'payments.dispute', d.id::text, nullif(current_setting('app.request_id', true), ''),
              jsonb_build_object('amount_paise', v_amt, 'basis', v_basis, 'order_id', d.order_id));
      perform platform.emit_outbox_event('payments', d.id::text, 'payments.dispute_lost',
        jsonb_build_object('dispute_id', d.id, 'order_id', d.order_id, 'amount_paise', v_amt, 'basis', v_basis, 'severity', 'high'), null);
    end if;
  end if;

  return jsonb_build_object('result', v_result, 'dispute_id', d.id, 'status', d.status, 'matched', d.intent_id is not null, 'needs_review', d.needs_review);
end $$;

-- ===== 6. near-deadline alert (hourly, one run at a time) =====
create function parties.sweep_dispute_alerts() returns int
language plpgsql volatile security definer set search_path = '' as $$
declare r record; v_n int := 0; v_hours int := parties.dispute_alert_hours();
begin
  if not pg_try_advisory_xact_lock(hashtext('parties.sweep_dispute_alerts')) then return 0; end if;
  for r in
    select d.id, d.pa_dispute_id, d.order_id, d.amount_paise, d.respond_by from payments.dispute d
     where d.status = 'open' and d.respond_by is not null and d.alerted_at is null and d.respond_by <= now() + make_interval(hours => v_hours)
     order by d.respond_by, d.id limit 200
       for update of d skip locked
  loop
    update payments.dispute set alerted_at = now() where id = r.id;
    perform platform.emit_outbox_event('payments', r.id::text, 'payments.dispute_respond_by_near',
      jsonb_build_object('dispute_id', r.id, 'pa_dispute_id', r.pa_dispute_id, 'order_id', r.order_id, 'amount_paise', r.amount_paise,
                         'respond_by', r.respond_by, 'alert_hours', v_hours, 'overdue', r.respond_by <= now(), 'severity', 'critical'), null);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ===== 7. finance desk lists (read only) =====
create function api.admin_payments_alerts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_hours int := parties.dispute_alert_hours();
  v_refunds jsonb; v_breaks jsonb; v_disputes jsonb; v_kyc jsonb;
  v_n_ref int; v_n_brk int; v_n_dis int; v_n_kyc int;
begin
  if not ((select api.has_permission('settlement.prepare')) or (select api.has_permission('settlement.approve'))) then
    if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  -- refunds held for float or waiting for a person (the Refunds tab acts on them)
  select count(*)::int into v_n_ref from payments.refund f where f.status = 'manual' or f.awaiting_float_since is not null;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'state', case when x.status = 'manual' then 'manual' else 'awaiting_float' end, 'reason', x.reason,
           'amount_paise', x.amount_paise, 'since', coalesce(x.awaiting_float_since, x.initiated_at), 'order_no', x.order_no)
         order by coalesce(x.awaiting_float_since, x.initiated_at), x.id), '[]'::jsonb)
    into v_refunds
    from (select f.id, f.status, f.reason, f.amount_paise, f.awaiting_float_since, f.initiated_at, o.order_no
            from payments.refund f
            join payments.payment_intent i on i.id = f.intent_id
            left join oms."order" o on o.id = i.order_id
           where f.status = 'manual' or f.awaiting_float_since is not null
           order by coalesce(f.awaiting_float_since, f.initiated_at), f.id limit 50) x;

  -- payout invariant breaks of the last 14 days (the table has no "resolved" flag: a break stays listed for the window)
  select count(*)::int into v_n_brk from payments.invariant_break b where b.detected_at > now() - interval '14 days';
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'seller_id', x.seller_id, 'seller_name', x.seller_name, 'kind', x.kind, 'check_date', x.check_date,
           'payable_paise', x.payable_paise, 'held_paise', x.held_paise, 'reserved_paise', x.reserved_paise, 'detected_at', x.detected_at)
         order by x.detected_at desc, x.id desc), '[]'::jsonb)
    into v_breaks
    from (select b.*, (select s.display_name from parties.seller s where s.id = b.seller_id) as seller_name
            from payments.invariant_break b where b.detected_at > now() - interval '14 days'
           order by b.detected_at desc, b.id desc limit 50) x;

  -- KYC decrypt bursts: the refusal audit row is written for every refused call, the outbox event once a minute (0180); the audit table is indexed by time
  select count(*)::int into v_n_kyc from audit.audit_log a where a.action = 'payments.kyc_decrypt_refused' and a.at > now() - interval '14 days';
  select jsonb_build_object('count', v_n_kyc, 'last_at', (select max(a.at) from audit.audit_log a
                              where a.action = 'payments.kyc_decrypt_refused' and a.at > now() - interval '14 days'))
    into v_kyc;

  -- disputes that need a person: waiting for our answer, flagged for review (unmatched, reopened, conflicting)
  select count(*)::int into v_n_dis from payments.dispute d where d.status = 'open' or d.needs_review;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'pa_dispute_id', x.pa_dispute_id, 'status', x.status, 'phase', x.phase, 'amount_paise', x.amount_paise,
           'respond_by', x.respond_by, 'near', x.near, 'overdue', x.overdue, 'needs_review', x.needs_review,
           'matched', x.intent_id is not null, 'order_no', x.order_no)
         order by x.respond_by nulls last, x.created_at, x.id), '[]'::jsonb)
    into v_disputes
    from (select d.id, d.pa_dispute_id, d.status, d.phase, d.amount_paise, d.respond_by, d.needs_review, d.intent_id, d.created_at, o.order_no,
                 (d.status = 'open' and d.respond_by is not null and d.respond_by <= now() + make_interval(hours => v_hours)) as near,
                 (d.status = 'open' and d.respond_by is not null and d.respond_by <= now()) as overdue
            from payments.dispute d left join oms."order" o on o.id = d.order_id
           where d.status = 'open' or d.needs_review
           order by d.respond_by nulls last, d.created_at, d.id limit 50) x;

  return jsonb_build_object(
    'counts', jsonb_build_object('refunds', v_n_ref, 'invariant_breaks', v_n_brk, 'kyc_decrypt_refusals', v_n_kyc, 'disputes', v_n_dis,
                                 'total', v_n_ref + v_n_brk + v_n_dis + (case when v_n_kyc > 0 then 1 else 0 end)),
    'alert_hours', v_hours, 'refunds', v_refunds, 'invariant_breaks', v_breaks, 'kyc_decrypt', v_kyc, 'disputes', v_disputes);
end $$;

create function api.admin_payments_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_held jsonb; v_held_total bigint; v_held_n int; v_disputes jsonb;
begin
  if not ((select api.has_permission('settlement.prepare')) or (select api.has_permission('settlement.approve'))) then
    if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  select coalesce(sum(h.amount_paise), 0)::bigint, count(*)::int into v_held_total, v_held_n
    from payments.shipment_hold h where h.state not in ('settled', 'reversed');
  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', x.shipment_id, 'order_no', x.order_no, 'seller_id', x.seller_id, 'seller_name', x.seller_name,
           'amount_paise', x.amount_paise, 'state', x.state, 'since', x.created_at,
           'age_days', floor(extract(epoch from (now() - x.created_at)) / 86400)::int)
         order by x.created_at, x.shipment_id), '[]'::jsonb)
    into v_held
    from (select h.*, o.order_no, (select s.display_name from parties.seller s where s.id = h.seller_id) as seller_name
            from payments.shipment_hold h
            left join oms.shipment sh on sh.id = h.shipment_id
            left join oms."order" o on o.id = sh.order_id
           where h.state not in ('settled', 'reversed')
           order by h.created_at, h.shipment_id limit 100) x;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'pa_dispute_id', x.pa_dispute_id, 'status', x.status, 'phase', x.phase, 'reason_code', x.reason_code,
           'amount_paise', x.amount_paise, 'amount_deducted_paise', x.amount_deducted_paise, 'respond_by', x.respond_by, 'raised_at', x.raised_at,
           'needs_review', x.needs_review, 'matched', x.intent_id is not null, 'lost_posted', x.lost_posted_at is not null, 'lost_basis', x.lost_basis,
           'order_no', x.order_no)
         order by x.raised_at desc, x.id desc), '[]'::jsonb)
    into v_disputes
    from (select d.*, o.order_no from payments.dispute d left join oms."order" o on o.id = d.order_id
           order by d.raised_at desc, d.id desc limit 100) x;

  return jsonb_build_object(
    'held', jsonb_build_object('total_paise', v_held_total, 'count', v_held_n, 'items', v_held),
    'disputes', v_disputes,
    -- extension points: S5 (payments.transfer) and S6 (reconciliation breaks, 0187) fill these in; until then the desk shows "not available"
    'transfers', jsonb_build_object('available', false),
    'recon', jsonb_build_object('available', false));
end $$;

-- ===== privileges and schedule =====
alter function parties.dispute_alert_hours()   owner to postgres;
alter function parties.sweep_dispute_alerts()  owner to postgres;
revoke all on function parties.dispute_alert_hours(), parties.sweep_dispute_alerts() from public, anon, authenticated, service_role;

alter function api.apply_dispute_event(text, text, text, text, text, bigint, bigint, text, text, timestamptz, timestamptz, timestamptz) owner to postgres;
revoke all on function api.apply_dispute_event(text, text, text, text, text, bigint, bigint, text, text, timestamptz, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function api.apply_dispute_event(text, text, text, text, text, bigint, bigint, text, text, timestamptz, timestamptz, timestamptz)
  to r_worker, postgres;

revoke all on function api.admin_payments_alerts(), api.admin_payments_overview() from public, anon, service_role;
grant execute on function api.admin_payments_alerts(), api.admin_payments_overview() to authenticated;

select cron.schedule('payments-dispute-alerts', '17 * * * *', $$select parties.sweep_dispute_alerts()$$);
