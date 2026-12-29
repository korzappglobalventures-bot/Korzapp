-- 0287_cod_refund_queue
-- Source: docs/RETURNS-COD-PLAN.md sections 2 and 4 (slice R4b), DBSCHEMA C-287, owner answer 2026-12-29 ("we pay the customer and recover from the seller").
-- The staff side of a cash on delivery refund, by hand, with a maker and a different checker (the same pattern as the seller payout, 0073). NOTHING MOVES
-- MONEY and NOTHING IS POSTED: staff record, with a reference, a transfer they made elsewhere. The books, the credit note and the recovery from the
-- seller are the next slices and wait for the CA ([VERIFY - CA], plan section 2).
--   * returns.cod_refund: one row per COD return, created the first time staff touch it (the queue itself only reads). Status to_pay > approved >
--     processing > paid, or rejected / failed. The amount is the sum of the exact per-line refunds, FROZEN on the row when it is created.
--   * returns.cod_refund_lines(return): the per-line amounts. It repeats the arithmetic of returns.issue_refund (0162 text: pro rata, the last unit takes
--     the remainder, platform coupon part, commission floored by pricing.commission_paise) WITHOUT touching issue_refund, which prepaid returns use. A pgTAP
--     test pins the two to the same figures. When the row is created the lines are written to returns.return_line (line_refund_paise and friends), so a
--     later return of the same item counts what was already refunded.
--   * Rights: the existing finance keys, not a new one (the plan proposed refunds.cod.prepare): settlement.approve (the checker) approves or rejects,
--     settlement.prepare (the maker) starts, records and fails. Both AAL2 through api.has_permission. The person who approved never starts or records.
--   * api.admin_cod_refund_queue, admin_cod_refund_approve (approve or reject, a reason is required to reject), admin_cod_refund_start,
--     admin_cod_refund_record (method upi / imps / neft, a UTR of 6 to 30 letters and digits that no other refund or payout used, a date not in the
--     future), admin_cod_refund_fail (a reason). Every call writes an audit row; every transition is checked under a row lock.
--   * When the transfer is recorded the return moves qc_passed > refunded (the existing edge) and the shop gets the in-app note return_update.
--   * The customer: api.get_return_refund_destination (0286 text) gains a `refund` object with the stage needs_destination / with_us / sent /
--     could_not_pay and, once sent, the amount, method, date and UTR; once processing starts or the money is recorded the destination is LOCKED. A
--     destination changed before that sends the refund back to to_pay (a fresh approval is needed). api.set_return_refund_destination follows.
--   * The staff screens show only kind, last four, IFSC and holder name. The FULL destination is NOT readable by anyone yet (the reveal function needs
--     KMS): until it exists the transfer cannot really be made from the screen, so this slice is the workflow only.
--   * returns.destination_export_json (0286 text) adds the refund's status, amount, method, date and reference.
-- Error codes (P0001): not_authenticated, forbidden, invalid_input, not_found, invalid_state, stale_version, maker_checker, destination_missing,
-- duplicate_reference, reason_required (reject), too_many_changes.
set lock_timeout = '5s';

create table returns.cod_refund (
  return_id               uuid        primary key references returns.return_request(id),
  status                  text        not null default 'to_pay' check (status in ('to_pay', 'approved', 'processing', 'paid', 'failed', 'rejected')),
  amount_paise            bigint      not null check (amount_paise > 0),
  commission_reversed_paise bigint    not null check (commission_reversed_paise >= 0),
  promo_reversed_paise    bigint      not null default 0 check (promo_reversed_paise >= 0),
  version                 int         not null default 0,
  approved_by             uuid,
  approved_at             timestamptz,
  decision_reason         text        check (decision_reason is null or char_length(decision_reason) <= 500),
  started_by              uuid,
  started_at              timestamptz,
  paid_by                 uuid,
  paid_at                 timestamptz,
  method                  text        check (method is null or method in ('upi', 'imps', 'neft')),
  utr                     text        check (utr is null or utr ~ '^[A-Z0-9]{6,30}$'),
  transfer_date           date,
  fail_reason             text        check (fail_reason is null or char_length(fail_reason) <= 500),
  posted_at               timestamptz,                                                -- set by the books slice; null today
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  check ((status = 'paid') = (utr is not null and method is not null and transfer_date is not null and paid_by is not null and paid_at is not null))
);
create unique index cod_refund_utr_uidx on returns.cod_refund (utr) where utr is not null;
create index cod_refund_status_idx on returns.cod_refund (status, created_at desc);

create table returns.cod_refund_event (                                               -- insert-only history of the refund
  id          bigint      generated always as identity primary key,
  return_id   uuid        not null references returns.return_request(id),
  action      text        not null check (action in ('created', 'approved', 'rejected', 'started', 'paid', 'failed', 'destination_changed')),
  actor_id    uuid,
  reason      text        check (reason is null or char_length(reason) <= 500),
  occurred_at timestamptz not null default clock_timestamp()
);
create index cod_refund_event_return_idx on returns.cod_refund_event (return_id, id);
create trigger cod_refund_event_append_only before update or delete on returns.cod_refund_event for each row execute function returns.freeze();

alter table returns.cod_refund       enable row level security;
alter table returns.cod_refund_event enable row level security;
alter table returns.cod_refund       owner to r_returns;
alter table returns.cod_refund_event owner to r_returns;
revoke all on all tables in schema returns from public, anon, authenticated, service_role;

-- =====================================================================================================================
-- The exact per-line amounts (the arithmetic of returns.issue_refund, 0162 text; keep the two in step: pgTAP returns/005 pins them)
-- =====================================================================================================================
create function returns.cod_refund_lines(p_id uuid)
returns table (line_id uuid, refund_paise bigint, commission_paise bigint, promo_paise bigint)
language plpgsql stable security definer set search_path = '' as $$
declare l record; v_prev_qty int; v_prev_money bigint; v_prev_comm bigint; v_prev_promo bigint; v_total_comm bigint; v_a bigint; v_c bigint; v_p bigint;
begin
  for l in select rl.id as rl_id, rl.qty, rl.order_item_id, i.qty as item_qty, i.line_total_paise, i.commission_rate_bps, i.commission_rounding,
                  i.commission_base_paise, i.discount_platform_paise
             from returns.return_line rl join oms.order_item i on i.id = rl.order_item_id
            where rl.return_id = p_id order by rl.order_item_id loop
    select coalesce(sum(x.qty), 0)::int, coalesce(sum(x.line_refund_paise), 0)::bigint, coalesce(sum(x.commission_reversed_paise), 0)::bigint,
           coalesce(sum(x.promo_reversed_paise), 0)::bigint
      into v_prev_qty, v_prev_money, v_prev_comm, v_prev_promo
      from returns.return_line x where x.order_item_id = l.order_item_id and x.return_id <> p_id and x.line_refund_paise is not null;
    if v_prev_qty + l.qty > l.item_qty then raise exception 'invalid_state' using errcode = 'P0001', detail = 'more returned than bought'; end if;
    v_total_comm := pricing.commission_paise(l.commission_base_paise, l.commission_rate_bps, l.commission_rounding);
    if v_prev_qty + l.qty = l.item_qty then
      v_a := l.line_total_paise - v_prev_money;
      v_c := v_total_comm - v_prev_comm;
      v_p := l.discount_platform_paise - v_prev_promo;
    else
      v_a := (l.line_total_paise * l.qty) / l.item_qty;
      v_c := (v_total_comm * l.qty) / l.item_qty;
      v_p := (l.discount_platform_paise * l.qty) / l.item_qty;
    end if;
    v_p := least(greatest(v_p, 0), l.discount_platform_paise);
    v_c := least(greatest(v_c, 0), v_a + v_p);
    line_id := l.rl_id; refund_paise := v_a; commission_paise := v_c; promo_paise := v_p;
    return next;
  end loop;
end $$;
revoke all on function returns.cod_refund_lines(uuid) from public, anon, authenticated, service_role;

-- the cash order's refund row, created the first time staff touch the return (never by a read)
create function returns.cod_refund_ensure(p_id uuid) returns returns.cod_refund
language plpgsql security definer set search_path = '' as $$
declare r returns.return_request%rowtype; c returns.cod_refund%rowtype; v_cod boolean; v_a bigint; v_c bigint; v_p bigint;
begin
  select * into r from returns.return_request x where x.id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into c from returns.cod_refund x where x.return_id = r.id;
  if found then return c; end if;
  select (o.payment_method = 'cod') into v_cod from oms."order" o where o.id = r.order_id;
  if not coalesce(v_cod, false) or r.status <> 'qc_passed' or r.refund_id is not null then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'not a cash order at qc_passed';
  end if;
  if not exists (select 1 from returns.refund_destination d where d.return_id = r.id and d.erased_at is null) then
    raise exception 'destination_missing' using errcode = 'P0001';
  end if;
  select coalesce(sum(x.refund_paise), 0), coalesce(sum(x.commission_paise), 0), coalesce(sum(x.promo_paise), 0) into v_a, v_c, v_p
    from returns.cod_refund_lines(r.id) x;
  if v_a <= 0 then raise exception 'invalid_state' using errcode = 'P0001', detail = 'nothing to refund'; end if;
  update returns.return_line rl set line_refund_paise = x.refund_paise, commission_reversed_paise = x.commission_paise, promo_reversed_paise = x.promo_paise
    from returns.cod_refund_lines(r.id) x where rl.id = x.line_id;
  insert into returns.cod_refund (return_id, amount_paise, commission_reversed_paise, promo_reversed_paise) values (r.id, v_a, v_c, v_p) returning * into c;
  insert into returns.cod_refund_event (return_id, action, actor_id) values (r.id, 'created', (select auth.uid()));
  return c;
end $$;
revoke all on function returns.cod_refund_ensure(uuid) from public, anon, authenticated, service_role;

-- =====================================================================================================================
-- Staff: the queue (a cash return at qc_passed, or one that already has a refund row)
-- =====================================================================================================================
create function returns.cod_refund_state(p_return uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(c.status, case when exists (select 1 from returns.refund_destination d where d.return_id = r.id and d.erased_at is null)
                                 then 'to_pay' else 'awaiting_destination' end)
    from returns.return_request r left join returns.cod_refund c on c.return_id = r.id where r.id = p_return
$$;
revoke all on function returns.cod_refund_state(uuid) from public, anon, authenticated, service_role;

create function api.admin_cod_refund_queue(p_status text default null, p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_limit int := least(greatest(coalesce(p_limit, 25), 1), 50); v_at timestamptz; v_rid uuid; v_items jsonb; v_next jsonb; v_n int; v_counts jsonb;
begin
  if not ((select api.has_permission('settlement.prepare')) or (select api.has_permission('settlement.approve'))) then
    if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_status is not null and p_status not in ('awaiting_destination', 'to_pay', 'approved', 'processing', 'paid', 'failed', 'rejected') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_after is not null and p_after <> 'null'::jsonb then
    begin v_at := (p_after ->> 'created_at')::timestamptz; v_rid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
  end if;
  select coalesce(jsonb_object_agg(q.st, q.n), '{}'::jsonb) into v_counts
    from (select returns.cod_refund_state(r.id) as st, count(*) as n
            from returns.return_request r
            join oms."order" o on o.id = r.order_id and o.payment_method = 'cod'
           where r.status = 'qc_passed' or exists (select 1 from returns.cod_refund c where c.return_id = r.id)
           group by 1) q;
  with base as (
    select r.id, r.created_at, r.order_id, r.seller_id, returns.cod_refund_state(r.id) as st
      from returns.return_request r
      join oms."order" o on o.id = r.order_id and o.payment_method = 'cod'
     where r.status = 'qc_passed' or exists (select 1 from returns.cod_refund c where c.return_id = r.id)),
  page as (
    select b.* from base b
     where (v_at is null or (b.created_at, b.id) < (v_at, v_rid)) and (p_status is null or b.st = p_status)
     order by b.created_at desc, b.id desc limit v_limit + 1),
  numbered as (select pg.*, row_number() over (order by pg.created_at desc, pg.id desc) as rn from page pg)
  select count(*),
         coalesce(jsonb_agg(jsonb_build_object(
           'return_id', n.id, 'short_code', returns.short_code(n.id), 'status', n.st,
           'version', coalesce((select c.version from returns.cod_refund c where c.return_id = n.id), 0), 'created_at', n.created_at,
           'order_no', (select o.order_no from oms."order" o where o.id = n.order_id),
           'seller_name', (select sl.display_name from parties.seller sl where sl.id = n.seller_id),
           'amount_paise', coalesce((select c.amount_paise from returns.cod_refund c where c.return_id = n.id),
                                    (select sum(x.refund_paise) from returns.cod_refund_lines(n.id) x)),
           'destination', (select jsonb_build_object('kind', d.kind, 'last4', d.last4, 'ifsc', d.ifsc, 'holder_name', d.holder_name)
                             from returns.refund_destination d where d.return_id = n.id and d.erased_at is null),
           'refund', (select jsonb_strip_nulls(jsonb_build_object('approved_at', c.approved_at, 'decision_reason', c.decision_reason,
                        'started_at', c.started_at, 'paid_at', c.paid_at, 'method', c.method, 'utr', c.utr, 'transfer_date', c.transfer_date,
                        'fail_reason', c.fail_reason, 'booked', c.posted_at is not null))
                        from returns.cod_refund c where c.return_id = n.id)) order by n.created_at desc, n.id desc) filter (where n.rn <= v_limit),
           '[]'::jsonb),
         (select jsonb_build_object('created_at', n2.created_at, 'id', n2.id) from numbered n2 where n2.rn = v_limit)
    into v_n, v_items, v_next
    from numbered n;
  return jsonb_build_object('items', v_items, 'next', case when v_n > v_limit then v_next end, 'counts', v_counts);
end $$;

-- =====================================================================================================================
-- Staff: the checker approves or rejects; the maker starts, records or fails
-- =====================================================================================================================
create function returns.cod_refund_audit(p_actor uuid, p_role text, p_action text, p_return uuid, p_reason text, p_before jsonb, p_after jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (p_actor, p_role, p_action, 'returns.cod_refund', p_return::text, nullif(current_setting('app.request_id', true), ''), p_reason, p_before, p_after);
end $$;
revoke all on function returns.cod_refund_audit(uuid, text, text, uuid, text, jsonb, jsonb) from public, anon, authenticated, service_role;

create function api.admin_cod_refund_approve(p_return_id uuid, p_decision text, p_reason text, p_expected_version int) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := parties.require_finance('settlement.approve'); c returns.cod_refund%rowtype; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
        v_to text;
begin
  if p_return_id is null or p_decision is null or p_decision not in ('approve', 'reject') or p_expected_version is null
     or (p_decision = 'reject' and (v_reason is null or char_length(v_reason) not between 3 and 500))
     or (v_reason is not null and char_length(v_reason) > 500) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_to := case p_decision when 'approve' then 'approved' else 'rejected' end;
  c := returns.cod_refund_ensure(p_return_id);
  select * into c from returns.cod_refund x where x.return_id = p_return_id for update;
  if c.status = v_to then return jsonb_build_object('return_id', c.return_id, 'status', c.status, 'version', c.version); end if;   -- the same decision again
  if c.status not in ('to_pay', 'rejected') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if p_decision = 'approve' and not exists (select 1 from returns.refund_destination d where d.return_id = c.return_id and d.erased_at is null) then
    raise exception 'destination_missing' using errcode = 'P0001';
  end if;
  update returns.cod_refund
     set status = v_to, approved_by = case when v_to = 'approved' then v_uid end, approved_at = case when v_to = 'approved' then now() end,
         decision_reason = v_reason, version = version + 1, updated_at = now()
   where return_id = c.return_id;
  insert into returns.cod_refund_event (return_id, action, actor_id, reason) values (c.return_id, case v_to when 'approved' then 'approved' else 'rejected' end, v_uid, v_reason);
  perform returns.cod_refund_audit(v_uid, 'finance_checker', 'finance.cod_refund.' || p_decision, c.return_id, v_reason,
    jsonb_build_object('status', c.status), jsonb_build_object('status', v_to, 'amount_paise', c.amount_paise));
  return jsonb_build_object('return_id', c.return_id, 'status', v_to, 'version', c.version + 1);
end $$;

create function api.admin_cod_refund_start(p_return_id uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := parties.require_finance('settlement.prepare'); c returns.cod_refund%rowtype;
begin
  if p_return_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into c from returns.cod_refund x where x.return_id = p_return_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.status = 'processing' then return jsonb_build_object('return_id', c.return_id, 'status', c.status, 'version', c.version); end if;
  if c.status <> 'approved' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if v_uid = c.approved_by then raise exception 'maker_checker' using errcode = 'P0001'; end if;        -- the checker never sends the money
  if not exists (select 1 from returns.refund_destination d where d.return_id = c.return_id and d.erased_at is null) then
    raise exception 'destination_missing' using errcode = 'P0001';
  end if;
  update returns.cod_refund set status = 'processing', started_by = v_uid, started_at = now(), version = version + 1, updated_at = now() where return_id = c.return_id;
  insert into returns.cod_refund_event (return_id, action, actor_id) values (c.return_id, 'started', v_uid);
  perform returns.cod_refund_audit(v_uid, 'finance_maker', 'finance.cod_refund.start', c.return_id, null,
    jsonb_build_object('status', 'approved'), jsonb_build_object('status', 'processing', 'amount_paise', c.amount_paise));
  return jsonb_build_object('return_id', c.return_id, 'status', 'processing', 'version', c.version + 1);
end $$;

create function api.admin_cod_refund_record(p_return_id uuid, p_method text, p_utr text, p_transfer_date date) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := parties.require_finance('settlement.prepare'); c returns.cod_refund%rowtype; v_utr text := upper(btrim(coalesce(p_utr, '')));
        r returns.return_request%rowtype;
begin
  if p_return_id is null or p_method is null or p_method not in ('upi', 'imps', 'neft') or v_utr !~ '^[A-Z0-9]{6,30}$'
     or p_transfer_date is null or p_transfer_date > current_date then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into r from returns.return_request x where x.id = p_return_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into c from returns.cod_refund x where x.return_id = p_return_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.status = 'paid' then
    if c.utr = v_utr then return jsonb_build_object('return_id', c.return_id, 'status', 'paid', 'replayed', true); end if;
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if c.status not in ('approved', 'processing') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if v_uid = c.approved_by then raise exception 'maker_checker' using errcode = 'P0001'; end if;        -- the checker never records the transfer
  if exists (select 1 from returns.cod_refund x where x.utr = v_utr) or exists (select 1 from ledger.payout x where x.utr = v_utr) then
    raise exception 'duplicate_reference' using errcode = 'P0001';
  end if;
  update returns.cod_refund
     set status = 'paid', method = p_method, utr = v_utr, transfer_date = p_transfer_date, paid_by = v_uid, paid_at = now(),
         started_by = coalesce(started_by, v_uid), started_at = coalesce(started_at, now()), version = version + 1, updated_at = now()
   where return_id = c.return_id;
  insert into returns.cod_refund_event (return_id, action, actor_id) values (c.return_id, 'paid', v_uid);
  perform returns.step(c.return_id, 'refunded', 'staff', null);                                           -- the existing edge qc_passed > refunded
  perform returns.notify_seller(r.seller_id, 'return_update', r.id, 'return:' || r.id::text || ':cod_paid');
  perform returns.cod_refund_audit(v_uid, 'finance_maker', 'finance.cod_refund.record', c.return_id, null,
    jsonb_build_object('status', c.status), jsonb_build_object('status', 'paid', 'amount_paise', c.amount_paise, 'method', p_method, 'utr', v_utr));
  return jsonb_build_object('return_id', c.return_id, 'status', 'paid', 'replayed', false);
exception when unique_violation then
  raise exception 'duplicate_reference' using errcode = 'P0001';
end $$;

create function api.admin_cod_refund_fail(p_return_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := parties.require_finance('settlement.prepare'); c returns.cod_refund%rowtype; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if p_return_id is null or v_reason is null or char_length(v_reason) not between 3 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into c from returns.cod_refund x where x.return_id = p_return_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.status = 'failed' then return jsonb_build_object('return_id', c.return_id, 'status', 'failed', 'version', c.version); end if;
  if c.status not in ('approved', 'processing') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  update returns.cod_refund set status = 'failed', fail_reason = v_reason, version = version + 1, updated_at = now() where return_id = c.return_id;
  insert into returns.cod_refund_event (return_id, action, actor_id, reason) values (c.return_id, 'failed', v_uid, v_reason);
  perform returns.cod_refund_audit(v_uid, 'finance_maker', 'finance.cod_refund.fail', c.return_id, v_reason,
    jsonb_build_object('status', c.status), jsonb_build_object('status', 'failed'));
  return jsonb_build_object('return_id', c.return_id, 'status', 'failed', 'version', c.version + 1);
end $$;

revoke all on function api.admin_cod_refund_queue(text, int, jsonb), api.admin_cod_refund_approve(uuid, text, text, int), api.admin_cod_refund_start(uuid),
  api.admin_cod_refund_record(uuid, text, text, date), api.admin_cod_refund_fail(uuid, text) from public, anon, service_role;
grant execute on function api.admin_cod_refund_queue(text, int, jsonb), api.admin_cod_refund_approve(uuid, text, text, int), api.admin_cod_refund_start(uuid),
  api.admin_cod_refund_record(uuid, text, text, date), api.admin_cod_refund_fail(uuid, text) to authenticated;

-- =====================================================================================================================
-- Customer: the 0286 functions again (their only text), with the refund stage and the lock
-- =====================================================================================================================
create or replace function returns.destination_can_set(p_status text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when coalesce(returns.cfg_json('returns.cod_destination_when') #>> '{}', 'qc_passed') = 'accepted'
              then p_status in ('pickup_scheduled', 'dropoff_pending', 'return_picked_up', 'qc_passed', 'qc_failed_claim')
              else p_status in ('qc_passed', 'qc_failed_claim') end
$$;

-- what the customer may know about the refund: a stage in plain words, and once it is sent the amount, method, date and reference
create function returns.cod_refund_customer_json(p_return uuid, p_has_destination boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when c.return_id is null then jsonb_build_object('stage', case when p_has_destination then 'with_us' else 'needs_destination' end)
              when c.status = 'paid' then jsonb_build_object('stage', 'sent', 'amount_paise', c.amount_paise, 'method', c.method,
                                                              'transfer_date', c.transfer_date, 'utr', c.utr)
              when c.status = 'failed' then jsonb_build_object('stage', 'could_not_pay', 'amount_paise', c.amount_paise)
              else jsonb_build_object('stage', 'with_us', 'amount_paise', c.amount_paise) end
    from (select 1) x left join returns.cod_refund c on c.return_id = p_return
$$;
revoke all on function returns.cod_refund_customer_json(uuid, boolean) from public, anon, authenticated, service_role;

create or replace function api.get_return_refund_destination(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r returns.return_request%rowtype; d returns.refund_destination%rowtype; c returns.cod_refund%rowtype;
        v_cod boolean; v_max int := returns.cfg_int('returns.cod_destination_change_max', 0, 50, 5); v_can boolean; v_state text; v_saved boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from returns.return_request x where x.id = p_id and x.customer_id = v_uid;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select (o.payment_method = 'cod') into v_cod from oms."order" o where o.id = r.order_id;
  if not coalesce(v_cod, false) then return jsonb_build_object('return_id', r.id, 'applies', false); end if;
  select * into d from returns.refund_destination x where x.return_id = r.id;
  select * into c from returns.cod_refund x where x.return_id = r.id;
  v_saved := d.return_id is not null and d.erased_at is null;
  -- locked once the transfer has started or the money is recorded
  v_can := returns.destination_can_set(r.status) and (d.return_id is null or d.changes < v_max) and coalesce(c.status not in ('processing', 'paid'), true);
  v_state := case when v_saved then 'saved'
                  when returns.destination_can_set(r.status) then 'needed'
                  when r.status in ('refunded', 'refund_denied', 'return_cancelled', 'pickup_rejected', 'not_returnable') then 'closed'
                  else 'not_yet' end;
  return jsonb_strip_nulls(jsonb_build_object(
    'return_id', r.id, 'applies', true, 'state', v_state, 'can_set', v_can,
    'kind', d.kind, 'last4', case when d.erased_at is null then d.last4 end, 'ifsc', d.ifsc, 'holder_name', d.holder_name,
    'changes_left', case when d.return_id is null then v_max else greatest(v_max - d.changes, 0) end,
    'updated_at', d.updated_at,
    'refund', case when v_state in ('saved', 'needed') or c.return_id is not null then returns.cod_refund_customer_json(r.id, v_saved) end));
end $$;

create or replace function api.set_return_refund_destination(p_id uuid, p_kind text, p_enc text, p_key_id text, p_last4 text,
                                                              p_ifsc text default null, p_holder_name text default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := (select auth.uid()); r returns.return_request%rowtype; d returns.refund_destination%rowtype; c returns.cod_refund%rowtype; v_cod boolean;
        v_max int := returns.cfg_int('returns.cod_destination_change_max', 0, 50, 5);
        v_ifsc text := nullif(upper(btrim(p_ifsc)), ''); v_name text := nullif(btrim(p_holder_name), ''); v_had boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_id is null or p_kind is null or p_kind not in ('upi', 'bank')
     or p_enc is null or p_enc !~ '^[A-Za-z0-9+/]+={0,2}$' or char_length(p_enc) not between 40 and 1024
     or p_key_id is null or p_key_id !~ '^[A-Za-z0-9._:/-]{1,128}$'
     or p_last4 is null or p_last4 !~ '^[A-Za-z0-9@._-]{4}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_kind = 'bank' then
    if v_ifsc is null or v_ifsc !~ '^[A-Z]{4}0[A-Z0-9]{6}$' or v_name is null or char_length(v_name) not between 2 and 80 then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
  else
    v_ifsc := null; v_name := null;
  end if;
  select * into r from returns.return_request x where x.id = p_id and x.customer_id = v_uid for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select (o.payment_method = 'cod') into v_cod from oms."order" o where o.id = r.order_id;
  if not coalesce(v_cod, false) then raise exception 'invalid_state' using errcode = 'P0001', detail = 'not a cash on delivery order'; end if;
  if not returns.destination_can_set(r.status) then raise exception 'invalid_state' using errcode = 'P0001', detail = 'return is ' || r.status; end if;
  select * into c from returns.cod_refund x where x.return_id = r.id for update;
  if found and c.status in ('processing', 'paid') then raise exception 'invalid_state' using errcode = 'P0001', detail = 'the transfer has started'; end if;
  select * into d from returns.refund_destination x where x.return_id = r.id for update;
  v_had := found and d.erased_at is null;
  if v_had and d.changes >= v_max then raise exception 'too_many_changes' using errcode = 'P0001'; end if;
  insert into returns.refund_destination (return_id, kind, value_enc, key_id, last4, ifsc, holder_name)
  values (r.id, p_kind, p_enc, p_key_id, p_last4, v_ifsc, v_name)
  on conflict (return_id) do update
     set kind = excluded.kind, value_enc = excluded.value_enc, key_id = excluded.key_id, last4 = excluded.last4, ifsc = excluded.ifsc,
         holder_name = excluded.holder_name, changes = returns.refund_destination.changes + 1, updated_at = now(), erased_at = null;
  insert into returns.refund_destination_event (return_id, action, kind) values (r.id, case when v_had then 'changed' else 'set' end, p_kind);
  -- an approval given for the old destination does not carry over: back to the queue for a fresh decision
  if c.return_id is not null and c.status in ('approved', 'failed', 'rejected') then
    update returns.cod_refund set status = 'to_pay', approved_by = null, approved_at = null, decision_reason = null, fail_reason = null,
           version = version + 1, updated_at = now() where return_id = c.return_id;
    insert into returns.cod_refund_event (return_id, action, actor_id) values (c.return_id, 'destination_changed', v_uid);
  end if;
  return api.get_return_refund_destination(r.id);
end $$;

create or replace function returns.destination_export_json(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('return', returns.short_code(d.return_id), 'kind', d.kind,
           'last4', case when d.erased_at is null then d.last4 end, 'ifsc', d.ifsc, 'saved_at', d.created_at, 'changed_at', d.updated_at,
           'changes', d.changes, 'erased_at', d.erased_at,
           'refund', (select jsonb_build_object('status', c.status, 'amount_paise', c.amount_paise, 'method', c.method,
                                                'transfer_date', c.transfer_date, 'reference', c.utr)
                        from returns.cod_refund c where c.return_id = d.return_id)) order by d.created_at, d.return_id), '[]'::jsonb)
    from returns.refund_destination d join returns.return_request r on r.id = d.return_id where r.customer_id = p_user
$$;
