-- 0073_finance_core
-- Source: docs/03-PRD.md 6 (fees, settlement), 10/11 (seller payments panel, COD account), docs/05-system-design.md 16 (ledger), docs/DBSCHEMA.md 13.4-13.7
-- (settlement, payout, seller_receivable, worked examples A and B), 29.1 (C-74).
-- Depends on 0010 (ledger.post_entry, resolve_entry_by_key), 0035 (cod_pending entry, ensure_seller_accounts), 0039 (ensure_customer_account), 0053
-- (parties.idem_claim / idem_done), 0071 (delivered events), 0006 (parties.seller_bank_account), 0005 (settlement.* permissions).
--
-- NO PAYMENT GATEWAY. Every transfer in this file is a MANUAL bank transfer that an authorised person records with its reference. Nothing here talks to a
-- bank or a provider, and nothing marks money as moved unless a human with the right permission supplied the UTR / reference. The shapes are provider
-- independent: a gateway later fills the same payout and remittance rows through its own webhook function.
--
-- WHAT IS POSTED WHEN (parties.finance_on_delivered, a trigger on oms.shipment_event, delivered / picked_up_by_customer)
--   COD:     the PENDING entry cod_pending:{shipment} written at confirmation (0035: D seller_receivable / C commission_revenue) is resolved to POSTED, and a
--            ledger.seller_receivable row records what the seller now owes Korza. If no pending entry exists a posted one is written instead.
--   PREPAID: delivered:{shipment}: D customer_order_liability (customer) / C seller_payable (sales - commission) / C commission_revenue.
--   Commission = floor(line total x rate bps / 10000) per item, the 0035 placeholder. GST on the commission, TCS and TDS are [VERIFY - CA] and are NOT
--   posted; the commission base is [TBD - client]. A failure here ROLLS BACK the delivery: a delivered shipment without its ledger entry is worse than a
--   delivery that must be retried.
--
-- BALANCES (parties.finance_json)
--   payable     seller_payable posted balance (Korza owes the seller)
--   receivable  sum of open ledger.seller_receivable (the seller owes Korza commission on COD shipments)
--   reserved    sum of the seller's open settlement requests (pending, approved, processing)
--   available   max(0, payable - reserved - receivable)     what may be asked for now
--   There is no waiting period (return window) before a delivered order counts: the number of days is a client decision [TBD]; no row, no wait.
--
-- SETTLEMENT (manual): seller_request_settlement -> pending; a finance checker (settlement.approve) approves or rejects; a finance maker
--   (settlement.prepare) marks it processing, then RECORDS the payout (method NEFT / IMPS / RTGS, UTR, transfer date, optional proof file) which posts
--   D seller_payable / C pa_escrow_clearing (the platform's money-in-transit account) and completes the request; or marks it failed with a reason.
--   Maker and checker are different people (the approver can never record the payout). One open request per seller (unique index); a UTR can be used once.
-- COD REMITTANCE: what the seller pays Korza against receivables (cash handover, UPI or bank transfer). A finance maker records it with a reference;
--   it is applied to the oldest receivables first (ledger.receivable_allocation) and posts D pa_escrow_clearing / C seller_receivable. A DIFFERENT person
--   reconciles it against the bank / cash book: confirmed amount equal -> reconciled, different -> discrepancy (nothing is auto-corrected).
-- NETTING: api.admin_net_receivable moves min(available payable, receivable) D seller_payable / C seller_receivable, oldest receivables first.
-- Not built here: adjustments (the counter account is an accounting choice [VERIFY - CA]), reversal screens, partial payouts, payout batches, settlement
-- schedules, holds and reserves, TCS / TDS, bank account change after approval, revealing a full account number to staff (needs the KMS key and an
-- Edge Function; dev key only today).
-- Error codes (P0001): not_authenticated, forbidden, invalid_input, not_found, invalid_state, seller_selection_required, seller_not_active,
-- bank_not_verified, request_open, exceeds_available, exceeds_outstanding, maker_checker, duplicate_reference, stale_version, idempotency_conflict.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- Tables (ledger schema, deny-all RLS: clients read through the RPCs below, never the tables)
-- ---------------------------------------------------------------------------------------------------------------------
create table ledger.seller_receivable (
  id                 uuid primary key default gen_random_uuid(),
  seller_id          uuid   not null,                                  -- ref: parties.seller(id)
  shipment_id        uuid   not null unique,                           -- ref: oms.shipment(id); one receivable per COD shipment
  commission_paise   bigint not null check (commission_paise > 0),
  gst_on_fees_paise  bigint not null default 0 check (gst_on_fees_paise >= 0),   -- [VERIFY - CA]: 0 until the CA fixes it
  tcs_paise          bigint not null default 0 check (tcs_paise >= 0),
  tds_paise          bigint not null default 0 check (tds_paise >= 0),
  amount_paise       bigint generated always as (commission_paise + gst_on_fees_paise + tcs_paise + tds_paise) stored,
  outstanding_paise  bigint not null check (outstanding_paise >= 0),
  status             text   not null default 'open' check (status in ('open', 'partially_netted', 'settled')),
  since              timestamptz not null,
  journal_key        text   not null,
  version            int    not null default 0,
  check (outstanding_paise <= commission_paise + gst_on_fees_paise + tcs_paise + tds_paise)
);
create index seller_receivable_open on ledger.seller_receivable (seller_id, since, id) where status in ('open', 'partially_netted');

create table ledger.cod_remittance (
  id                 uuid primary key default gen_random_uuid(),
  seller_id          uuid   not null,
  amount_paise       bigint not null check (amount_paise > 0),
  method             text   not null check (method in ('cash', 'upi', 'neft', 'imps', 'rtgs')),
  reference          text   not null check (char_length(reference) between 3 and 60),
  received_on        date   not null,
  note               text   check (note is null or char_length(note) <= 500),
  status             text   not null default 'recorded' check (status in ('recorded', 'reconciled', 'discrepancy')),
  recorded_by        uuid   not null,
  recorded_at        timestamptz not null default clock_timestamp(),
  reconciled_by      uuid,
  reconciled_at      timestamptz,
  confirmed_paise    bigint check (confirmed_paise is null or confirmed_paise >= 0),
  reconcile_note     text   check (reconcile_note is null or char_length(reconcile_note) <= 500),
  idempotency_key    text   not null unique,
  journal_key        text   not null,
  check (reconciled_by is null or reconciled_by <> recorded_by)
);
create unique index cod_remittance_reference on ledger.cod_remittance (method, upper(reference));
create index cod_remittance_seller on ledger.cod_remittance (seller_id, recorded_at desc);

create table ledger.receivable_allocation (
  id             bigint generated always as identity primary key,
  receivable_id  uuid   not null references ledger.seller_receivable(id),
  amount_paise   bigint not null check (amount_paise > 0),
  source_type    text   not null check (source_type in ('cod_remittance', 'netting', 'deposit_forfeit')),
  source_id      text   not null,
  created_at     timestamptz not null default now()
);
create index receivable_allocation_receivable on ledger.receivable_allocation (receivable_id);
create index receivable_allocation_source on ledger.receivable_allocation (source_type, source_id);

create table ledger.settlement_request (
  id                 uuid primary key default gen_random_uuid(),
  seller_id          uuid   not null,
  amount_paise       bigint not null check (amount_paise > 0),
  status             text   not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'processing', 'completed', 'failed', 'cancelled')),
  bank_account_id    uuid   not null,                                  -- ref: parties.seller_bank_account(id), the account at request time
  requested_by       uuid   not null,
  requested_at       timestamptz not null default clock_timestamp(),
  reviewed_by        uuid,
  reviewed_at        timestamptz,
  decision_reason    text   check (decision_reason is null or char_length(decision_reason) <= 500),
  idempotency_key    text   not null,
  version            int    not null default 1,
  updated_at         timestamptz not null default now(),
  unique (seller_id, idempotency_key),
  check (reviewed_by is null or reviewed_by <> requested_by)
);
create unique index one_open_settlement_per_seller on ledger.settlement_request (seller_id) where status in ('pending', 'approved', 'processing');
create index settlement_request_seller on ledger.settlement_request (seller_id, requested_at desc, id desc);
create index settlement_request_queue on ledger.settlement_request (status, requested_at, id);

create table ledger.payout (                                           -- one manual transfer per request; insert-only
  id                 uuid primary key default gen_random_uuid(),
  request_id         uuid   not null unique references ledger.settlement_request(id),
  seller_id          uuid   not null,
  amount_paise       bigint not null check (amount_paise > 0),
  method             text   not null check (method in ('neft', 'imps', 'rtgs')),
  utr                text   not null check (utr ~ '^[A-Z0-9]{6,30}$'),
  transfer_date      date   not null,
  proof_path         text,
  bank_account_id    uuid   not null,
  recorded_by        uuid   not null,
  approved_by        uuid   not null,                                 -- the checker who approved the request
  recorded_at        timestamptz not null default clock_timestamp(),
  journal_key        text   not null,
  check (recorded_by <> approved_by)                                  -- maker and checker are different people, also enforced here
);
create unique index payout_utr_unique on ledger.payout (utr);
create index payout_seller on ledger.payout (seller_id, recorded_at desc);

create function ledger.forbid_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin raise exception '% is insert-only', tg_table_name; end $$;
create trigger payout_append_only before update or delete on ledger.payout for each row execute function ledger.forbid_mutation();
create trigger receivable_allocation_append_only before update or delete on ledger.receivable_allocation for each row execute function ledger.forbid_mutation();

alter table ledger.seller_receivable enable row level security;
alter table ledger.cod_remittance enable row level security;
alter table ledger.receivable_allocation enable row level security;
alter table ledger.settlement_request enable row level security;
alter table ledger.payout enable row level security;
alter table ledger.seller_receivable owner to r_ledger;
alter table ledger.cod_remittance owner to r_ledger;
alter table ledger.receivable_allocation owner to r_ledger;
alter table ledger.settlement_request owner to r_ledger;
alter table ledger.payout owner to r_ledger;

-- private bucket for the optional proof of a manual transfer (a bank screenshot or advice PDF); finance staff only
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payout-proof', 'payout-proof', false, 2097152, array['image/webp', 'image/jpeg', 'image/png', 'application/pdf'])
on conflict (id) do nothing;
create policy payout_proof_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'payout-proof' and name ~ '^payouts/[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg|png|pdf)$' and (select api.has_permission('settlement.prepare')));
create policy payout_proof_select on storage.objects for select to authenticated
  using (bucket_id = 'payout-proof' and ((select api.has_permission('settlement.prepare')) or (select api.has_permission('settlement.approve'))));

-- ---------------------------------------------------------------------------------------------------------------------
-- Helpers (not callable by clients)
-- ---------------------------------------------------------------------------------------------------------------------
-- The seller a finance call is about: the caller's only seller, or the one named. p_owner_only: the shop owner, not a staff member.
create function parties.finance_seller(p_seller_id uuid, p_owner_only boolean default false) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_ids uuid[]; v_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
  if cardinality(v_ids) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_seller_id is null then
    if cardinality(v_ids) > 1 then raise exception 'seller_selection_required' using errcode = 'P0001', detail = array_to_string(v_ids, ','); end if;
    v_id := v_ids[1];
  else
    if not (p_seller_id = any (v_ids)) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_id := p_seller_id;
  end if;
  if p_owner_only and not exists (select 1 from parties.seller s where s.id = v_id and s.owner_user_id = v_uid) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  -- the seller's money is for the owner and for staff whose role may see it: a delivery agent has "no prices, no payouts" (0005)
  if not exists (select 1 from parties.seller s where s.id = v_id and s.owner_user_id = v_uid)
     and not exists (
       select 1 from identity.user_role ur join identity.role r on r.id = ur.role_id
        where ur.user_id = v_uid and ur.seller_id = v_id and ur.revoked_at is null and r.code <> 'seller_delivery_agent'
       union all
       select 1 from identity.staff_membership sm join identity.role r on r.id = sm.role_id
        where sm.user_id = v_uid and sm.seller_id = v_id and sm.status = 'active' and r.code <> 'seller_delivery_agent') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  return v_id;
end $$;

create function ledger.seller_balance(p_seller_id uuid, p_code text, p_pending boolean default false) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case when p_pending then b.pending_paise else b.posted_paise end), 0)::bigint
    from ledger.account a join ledger.account_balance b on b.account_id = a.id
   where a.owner_type = 'seller' and a.owner_id = p_seller_id and a.code = p_code
$$;

-- payable, receivable, reserved and what may be asked for, in one place so the request, the approval and the screens agree
create function parties.finance_json(p_seller_id uuid, p_exclude_request uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_pay bigint; v_rec bigint; v_res bigint; v_av bigint; v_bank jsonb; v_pending_bank jsonb; v_open jsonb; v_prog bigint;
begin
  v_pay := ledger.seller_balance(p_seller_id, 'seller_payable');
  select coalesce(sum(r.outstanding_paise), 0)::bigint into v_rec from ledger.seller_receivable r
   where r.seller_id = p_seller_id and r.status in ('open', 'partially_netted');
  select coalesce(sum(q.amount_paise), 0)::bigint into v_res from ledger.settlement_request q
   where q.seller_id = p_seller_id and q.status in ('pending', 'approved', 'processing') and q.id is distinct from p_exclude_request;
  v_av := greatest(0, v_pay - v_res - v_rec);
  select jsonb_build_object('id', b.id, 'holder', b.account_holder, 'ifsc', b.ifsc, 'last4', b.account_last4) into v_bank
    from parties.seller_bank_account b where b.seller_id = p_seller_id and b.status = 'verified' and b.is_primary limit 1;
  select jsonb_build_object('id', b.id, 'holder', b.account_holder, 'ifsc', b.ifsc, 'last4', b.account_last4, 'status', b.status) into v_pending_bank
    from parties.seller_bank_account b where b.seller_id = p_seller_id and b.status in ('pending', 'failed') order by b.created_at desc limit 1;
  select jsonb_build_object('id', q.id, 'amount_paise', q.amount_paise, 'status', q.status, 'requested_at', q.requested_at) into v_open
    from ledger.settlement_request q where q.seller_id = p_seller_id and q.status in ('pending', 'approved', 'processing') limit 1;
  -- delivered-not-yet money: prepaid shipments still on their way (net of commission), from the order snapshot
  select coalesce(sum(m.sales - m.commission), 0)::bigint into v_prog from (
    select coalesce(sum(i.line_total_paise), 0) as sales, coalesce(sum((i.line_total_paise * i.commission_rate_bps::bigint) / 10000), 0) as commission
      from oms.shipment s
      join oms.shipment_item si on si.shipment_id = s.id
      join oms.order_item i on i.id = si.order_item_id
     where s.seller_id = p_seller_id and s.payment_method = 'prepaid'
       and s.status in ('confirmed','seller_accepted','in_production','ready','packed','out_for_delivery','partner_booked','partner_assigned',
                        'ready_for_pickup','ready_to_ship','picked_up','in_transit')
     group by s.id) m;
  return jsonb_build_object(
    'seller_id', p_seller_id, 'payable_paise', v_pay, 'receivable_paise', v_rec, 'reserved_paise', v_res, 'available_paise', v_av,
    'in_progress_prepaid_net_paise', v_prog, 'bank', v_bank, 'bank_pending', case when v_bank is null then v_pending_bank end,
    'open_request', v_open);
end $$;

-- Apply an amount to the seller's open receivables, oldest first. Raises exceeds_outstanding when there is not enough owed.
create function ledger.apply_to_receivables(p_seller_id uuid, p_amount bigint, p_source_type text, p_source_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare r ledger.seller_receivable%rowtype; v_left bigint := p_amount; v_take bigint;
begin
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  for r in select * from ledger.seller_receivable x where x.seller_id = p_seller_id and x.status in ('open', 'partially_netted')
            order by x.since, x.id for update loop
    exit when v_left = 0;
    v_take := least(v_left, r.outstanding_paise);
    update ledger.seller_receivable set outstanding_paise = outstanding_paise - v_take, version = version + 1,
           status = case when outstanding_paise - v_take = 0 then 'settled' else 'partially_netted' end where id = r.id;
    insert into ledger.receivable_allocation (receivable_id, amount_paise, source_type, source_id) values (r.id, v_take, p_source_type, p_source_id);
    v_left := v_left - v_take;
  end loop;
  if v_left > 0 then raise exception 'exceeds_outstanding' using errcode = 'P0001'; end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The delivery posting
-- ---------------------------------------------------------------------------------------------------------------------
create function parties.finance_on_delivered() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  s oms.shipment%rowtype; o oms."order"%rowtype; v_sales bigint; v_comm bigint; v_actor uuid;
  v_key text; v_status text;
begin
  if new.to_status not in ('delivered', 'picked_up_by_customer') then return null; end if;
  select * into s from oms.shipment where id = new.shipment_id;
  if not found then return null; end if;
  select * into o from oms."order" where id = s.order_id;
  v_actor := coalesce(new.actor_id, '00000000-0000-7000-8000-000000000001'::uuid);
  select coalesce(sum(i.line_total_paise), 0)::bigint, coalesce(sum((i.line_total_paise * i.commission_rate_bps::bigint) / 10000), 0)::bigint
    into v_sales, v_comm
    from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id where si.shipment_id = s.id;
  perform ledger.ensure_seller_accounts(s.seller_id);

  if s.payment_method = 'cod' then
    if v_comm > 0 then
      v_key := 'cod_pending:' || s.id::text;
      select e.status into v_status from ledger.journal_key k
        join ledger.journal_entry e on e.id = k.entry_id and e.created_at = k.entry_created_at where k.idempotency_key = v_key;
      if v_status = 'pending' then
        perform ledger.resolve_entry_by_key(v_key, 'posted', v_actor);
      elsif v_status is null then
        v_key := 'cod_delivered:' || s.id::text;
        perform ledger.post_entry(v_key, 'fee', 'posted', now(), 'shipment', s.id::text,
          jsonb_build_array(jsonb_build_object('account', 'seller_receivable', 'owner_id', s.seller_id, 'd', v_comm),
                            jsonb_build_object('account', 'commission_revenue', 'c', v_comm)), v_actor);
      end if;
      insert into ledger.seller_receivable (seller_id, shipment_id, commission_paise, outstanding_paise, since, journal_key)
      values (s.seller_id, s.id, v_comm, v_comm, now(), v_key) on conflict (shipment_id) do nothing;
    end if;
  else
    if v_sales > 0 then
      perform ledger.ensure_customer_account(o.customer_id);
      perform ledger.post_entry('delivered:' || s.id::text, 'sale', 'posted', now(), 'shipment', s.id::text,
        (select jsonb_agg(l) from (
           select jsonb_build_object('account', 'customer_order_liability', 'owner_id', o.customer_id, 'd', v_sales) as l
           union all select jsonb_build_object('account', 'seller_payable', 'owner_id', s.seller_id, 'c', v_sales - v_comm) where v_sales - v_comm > 0
           union all select jsonb_build_object('account', 'commission_revenue', 'c', v_comm) where v_comm > 0) q), v_actor);
    end if;
  end if;
  return null;
end $$;
create trigger finance_on_delivered after insert on oms.shipment_event
  for each row execute function parties.finance_on_delivered();

-- ---------------------------------------------------------------------------------------------------------------------
-- Seller reads
-- ---------------------------------------------------------------------------------------------------------------------
create function api.seller_finance_summary(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid := parties.finance_seller(p_seller_id);
begin
  return parties.finance_json(v_id);
end $$;

-- the seller's ledger lines, newest first, with the order they belong to
create function api.seller_statement(p_limit int default 25, p_after jsonb default null, p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid := parties.finance_seller(p_seller_id); v_limit int := least(greatest(coalesce(p_limit, 25), 1), 50);
        v_lid bigint; v_items jsonb; v_next jsonb; v_n int;
begin
  if p_after is not null and p_after <> 'null'::jsonb then
    begin v_lid := (p_after ->> 'line_id')::bigint; exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
  end if;
  with page as (
    select l.id as line_id, l.direction, l.amount_paise, a.code as account, e.kind, e.status, e.effective_at, e.source_type, e.source_id, e.idempotency_key
      from ledger.account a
      join ledger.journal_line l on l.account_id = a.id
      join ledger.journal_entry e on e.id = l.entry_id and e.created_at = l.entry_created_at
     where a.owner_type = 'seller' and a.owner_id = v_id and (v_lid is null or l.id < v_lid)
     order by l.id desc limit v_limit + 1)
  select count(*), coalesce(jsonb_agg(jsonb_build_object(
           'line_id', x.line_id, 'direction', x.direction, 'amount_paise', x.amount_paise, 'account', x.account, 'kind', x.kind, 'status', x.status,
           'at', x.effective_at, 'source_type', x.source_type,
           'order_no', (select o.order_no from oms.shipment sh join oms."order" o on o.id = sh.order_id
                         where x.source_type = 'shipment' and sh.id::text = x.source_id and sh.seller_id = v_id),
           'reference', case when x.kind = 'payout' then (select p.utr from ledger.payout p where p.request_id::text = x.source_id)
                             when x.idempotency_key like 'cod_remit:%' then (select r.reference from ledger.cod_remittance r where r.id::text = x.source_id) end)
           order by x.line_id desc) filter (where x.rn <= v_limit), '[]'::jsonb)
    into v_n, v_items from (select p.*, row_number() over (order by p.line_id desc) as rn from page p) x;
  if v_n > v_limit then
    select jsonb_build_object('line_id', t.line_id) into v_next from (
      select l.id as line_id from ledger.account a join ledger.journal_line l on l.account_id = a.id
       where a.owner_type = 'seller' and a.owner_id = v_id and (v_lid is null or l.id < v_lid)
       order by l.id desc offset v_limit - 1 limit 1) t;
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next);
end $$;

create function api.seller_settlement_requests(p_limit int default 20, p_after jsonb default null, p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid := parties.finance_seller(p_seller_id); v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
        v_at timestamptz; v_rid uuid; v_items jsonb; v_next jsonb; v_n int;
begin
  if p_after is not null and p_after <> 'null'::jsonb then
    begin v_at := (p_after ->> 'requested_at')::timestamptz; v_rid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
  end if;
  with page as (
    select q.* from ledger.settlement_request q where q.seller_id = v_id and (v_at is null or (q.requested_at, q.id) < (v_at, v_rid))
     order by q.requested_at desc, q.id desc limit v_limit + 1)
  select count(*), coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'amount_paise', x.amount_paise, 'status', x.status, 'requested_at', x.requested_at, 'reviewed_at', x.reviewed_at,
           'decision_reason', x.decision_reason,
           'payout', (select jsonb_build_object('method', p.method, 'utr', p.utr, 'transfer_date', p.transfer_date) from ledger.payout p where p.request_id = x.id))
           order by x.requested_at desc, x.id desc) filter (where x.rn <= v_limit), '[]'::jsonb)
    into v_n, v_items from (select p.*, row_number() over (order by p.requested_at desc, p.id desc) as rn from page p) x;
  if v_n > v_limit then
    select jsonb_build_object('requested_at', t.requested_at, 'id', t.id) into v_next from (
      select q.requested_at, q.id from ledger.settlement_request q where q.seller_id = v_id and (v_at is null or (q.requested_at, q.id) < (v_at, v_rid))
       order by q.requested_at desc, q.id desc offset v_limit - 1 limit 1) t;
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next);
end $$;

-- the COD account: what was collected on delivery, what the seller owes Korza for it, what was paid back and reconciled
create function api.seller_cod_account(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid := parties.finance_seller(p_seller_id);
begin
  return jsonb_build_object(
    'seller_id', v_id,
    'totals', (select jsonb_build_object(
        'delivered_shipments', count(*), 'collected_paise', coalesce(sum(s.cod_amount_paise), 0),
        'owed_paise', coalesce(sum(r.commission_paise + r.gst_on_fees_paise + r.tcs_paise + r.tds_paise), 0),
        'outstanding_paise', coalesce(sum(r.outstanding_paise), 0))
       from oms.shipment s left join ledger.seller_receivable r on r.shipment_id = s.id
      where s.seller_id = v_id and s.payment_method = 'cod' and s.status in ('delivered', 'picked_up_by_customer', 'settlement_eligible')),
    'remitted_paise', (select coalesce(sum(m.amount_paise), 0) from ledger.cod_remittance m where m.seller_id = v_id),
    'reconciled_paise', (select coalesce(sum(m.amount_paise), 0) from ledger.cod_remittance m where m.seller_id = v_id and m.status = 'reconciled'),
    'discrepancy_paise', (select coalesce(sum(m.amount_paise), 0) from ledger.cod_remittance m where m.seller_id = v_id and m.status = 'discrepancy'),
    'receivables', coalesce((select jsonb_agg(jsonb_build_object(
        'shipment_id', r.shipment_id, 'order_no', o.order_no, 'collected_paise', s.cod_amount_paise, 'owed_paise', r.amount_paise,
        'outstanding_paise', r.outstanding_paise, 'status', r.status, 'since', r.since) order by r.since desc, r.id desc)
       from (select * from ledger.seller_receivable x where x.seller_id = v_id order by x.since desc, x.id desc limit 50) r
       join oms.shipment s on s.id = r.shipment_id join oms."order" o on o.id = s.order_id), '[]'::jsonb),
    'remittances', coalesce((select jsonb_agg(jsonb_build_object(
        'id', m.id, 'amount_paise', m.amount_paise, 'method', m.method, 'reference', m.reference, 'received_on', m.received_on,
        'status', m.status) order by m.recorded_at desc, m.id desc)
       from (select * from ledger.cod_remittance y where y.seller_id = v_id order by y.recorded_at desc, y.id desc limit 50) m), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Seller writes
-- ---------------------------------------------------------------------------------------------------------------------
create function api.seller_request_settlement(p_amount_paise bigint, p_idempotency_key text, p_seller_id uuid default null) returns jsonb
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
  v_fin := parties.finance_json(v_id);
  if v_fin -> 'bank' is null or jsonb_typeof(v_fin -> 'bank') = 'null' then raise exception 'bank_not_verified' using errcode = 'P0001'; end if;
  v_bank := (v_fin -> 'bank' ->> 'id')::uuid;
  if p_amount_paise > (v_fin ->> 'available_paise')::bigint then raise exception 'exceeds_available' using errcode = 'P0001'; end if;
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

create function api.seller_cancel_settlement(p_request_id uuid, p_seller_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_id uuid; q ledger.settlement_request%rowtype;
begin
  v_id := parties.finance_seller(p_seller_id, true);
  if p_request_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into q from ledger.settlement_request x where x.id = p_request_id and x.seller_id = v_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if q.status = 'cancelled' then return jsonb_build_object('id', q.id, 'status', 'cancelled'); end if;
  if q.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;   -- once approved it is finance's to close
  update ledger.settlement_request set status = 'cancelled', version = version + 1, updated_at = now() where id = q.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'finance.settlement.cancel', 'ledger.settlement_request', q.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', 'pending'), jsonb_build_object('status', 'cancelled'));
  return jsonb_build_object('id', q.id, 'status', 'cancelled');
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Admin: settlement queue and the manual payout
-- ---------------------------------------------------------------------------------------------------------------------
create function parties.require_finance(p_key text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission(p_key)) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return v_uid;
end $$;

create function api.admin_settlement_queue(p_status text default null, p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_limit int := least(greatest(coalesce(p_limit, 25), 1), 50); v_at timestamptz; v_rid uuid; v_items jsonb; v_next jsonb; v_n int;
begin
  if not ((select api.has_permission('settlement.prepare')) or (select api.has_permission('settlement.approve'))) then
    if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_status is not null and p_status not in ('pending', 'approved', 'rejected', 'processing', 'completed', 'failed', 'cancelled') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_after is not null and p_after <> 'null'::jsonb then
    begin v_at := (p_after ->> 'requested_at')::timestamptz; v_rid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
  end if;
  with page as (
    select q.* from ledger.settlement_request q
     where (p_status is null or q.status = p_status) and (v_at is null or (q.requested_at, q.id) < (v_at, v_rid))
     order by q.requested_at desc, q.id desc limit v_limit + 1)
  select count(*), coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'seller_id', x.seller_id, 'seller_name', (select s.display_name from parties.seller s where s.id = x.seller_id),
           'amount_paise', x.amount_paise, 'status', x.status, 'requested_at', x.requested_at, 'reviewed_at', x.reviewed_at,
           'decision_reason', x.decision_reason, 'version', x.version,
           'bank', (select jsonb_build_object('holder', b.account_holder, 'ifsc', b.ifsc, 'last4', b.account_last4) from parties.seller_bank_account b where b.id = x.bank_account_id),
           'payable_paise', ledger.seller_balance(x.seller_id, 'seller_payable'),
           'payout', (select jsonb_build_object('method', p.method, 'utr', p.utr, 'transfer_date', p.transfer_date, 'has_proof', p.proof_path is not null)
                        from ledger.payout p where p.request_id = x.id))
           order by x.requested_at desc, x.id desc) filter (where x.rn <= v_limit), '[]'::jsonb)
    into v_n, v_items from (select p.*, row_number() over (order by p.requested_at desc, p.id desc) as rn from page p) x;
  if v_n > v_limit then
    select jsonb_build_object('requested_at', t.requested_at, 'id', t.id) into v_next from (
      select q.requested_at, q.id from ledger.settlement_request q
       where (p_status is null or q.status = p_status) and (v_at is null or (q.requested_at, q.id) < (v_at, v_rid))
       order by q.requested_at desc, q.id desc offset v_limit - 1 limit 1) t;
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next);
end $$;

create function api.admin_settlement_decide(p_request_id uuid, p_decision text, p_reason text, p_expected_version int) returns jsonb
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
    v_fin := parties.finance_json(q.seller_id, q.id);
    if not exists (select 1 from parties.seller_bank_account b where b.id = q.bank_account_id and b.status = 'verified') then
      raise exception 'bank_not_verified' using errcode = 'P0001';
    end if;
    if q.amount_paise > (v_fin ->> 'available_paise')::bigint then raise exception 'exceeds_available' using errcode = 'P0001'; end if;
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

create function api.admin_settlement_start(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('settlement.prepare'); q ledger.settlement_request%rowtype;
begin
  if p_request_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into q from ledger.settlement_request x where x.id = p_request_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if q.status = 'processing' then return jsonb_build_object('id', q.id, 'status', 'processing', 'version', q.version); end if;
  if q.status <> 'approved' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  update ledger.settlement_request set status = 'processing', version = version + 1, updated_at = now() where id = q.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'finance_maker', 'finance.settlement.processing', 'ledger.settlement_request', q.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', 'approved'), jsonb_build_object('status', 'processing'));
  return jsonb_build_object('id', q.id, 'status', 'processing', 'version', q.version + 1);
end $$;

create function api.admin_record_payout(p_request_id uuid, p_method text, p_utr text, p_transfer_date date, p_proof_path text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := parties.require_finance('settlement.prepare'); q ledger.settlement_request%rowtype; v_utr text := upper(btrim(coalesce(p_utr, '')));
  v_pid uuid := gen_random_uuid(); v_key text; v_pay bigint; p ledger.payout%rowtype;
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
  -- the same figure the approval used, read again now: payable - other open requests - what the seller owes (a COD receivable may have appeared since)
  v_pay := (parties.finance_json(q.seller_id, q.id) ->> 'available_paise')::bigint;
  if q.amount_paise > v_pay or q.amount_paise > ledger.seller_balance(q.seller_id, 'seller_payable') then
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

create function api.admin_settlement_fail(p_request_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('settlement.prepare'); q ledger.settlement_request%rowtype; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if p_request_id is null or v_reason is null or char_length(v_reason) not between 3 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into q from ledger.settlement_request x where x.id = p_request_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if q.status = 'failed' then return jsonb_build_object('id', q.id, 'status', 'failed'); end if;
  if q.status not in ('approved', 'processing') or exists (select 1 from ledger.payout x where x.request_id = q.id) then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  update ledger.settlement_request set status = 'failed', decision_reason = v_reason, version = version + 1, updated_at = now() where id = q.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_maker', 'finance.settlement.fail', 'ledger.settlement_request', q.id::text, nullif(current_setting('app.request_id', true), ''),
          v_reason, jsonb_build_object('status', q.status), jsonb_build_object('status', 'failed'));
  perform platform.emit_outbox_event('settlement', q.id::text, 'settlement.failed',
    jsonb_build_object('request_id', q.id, 'seller_id', q.seller_id, 'amount_paise', q.amount_paise), v_uid);
  return jsonb_build_object('id', q.id, 'status', 'failed');
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Admin: COD receivables, remittances, reconciliation, netting
-- ---------------------------------------------------------------------------------------------------------------------
create function api.admin_cod_accounts(p_limit int default 25) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_limit int := least(greatest(coalesce(p_limit, 25), 1), 100);
begin
  if not ((select api.has_permission('settlement.prepare')) or (select api.has_permission('settlement.approve'))) then
    if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'sellers', coalesce((select jsonb_agg(jsonb_build_object(
        'seller_id', t.seller_id, 'seller_name', (select s.display_name from parties.seller s where s.id = t.seller_id),
        'outstanding_paise', t.outstanding, 'owed_paise', t.owed, 'open_receivables', t.n,
        'payable_paise', ledger.seller_balance(t.seller_id, 'seller_payable'),
        'oldest_since', t.oldest) order by t.outstanding desc, t.seller_id)
       from (select r.seller_id, sum(r.outstanding_paise)::bigint outstanding, sum(r.amount_paise)::bigint owed, count(*)::int n, min(r.since) oldest
               from ledger.seller_receivable r where r.status in ('open', 'partially_netted') group by r.seller_id
              order by sum(r.outstanding_paise) desc limit v_limit) t), '[]'::jsonb),
    'unreconciled', coalesce((select jsonb_agg(jsonb_build_object(
        'id', m.id, 'seller_id', m.seller_id, 'seller_name', (select s.display_name from parties.seller s where s.id = m.seller_id),
        'amount_paise', m.amount_paise, 'method', m.method, 'reference', m.reference, 'received_on', m.received_on, 'status', m.status,
        'recorded_by_me', m.recorded_by = (select auth.uid()), 'reconcile_note', m.reconcile_note) order by m.recorded_at desc)
       from (select * from ledger.cod_remittance x where x.status in ('recorded', 'discrepancy') order by x.recorded_at desc limit v_limit) m), '[]'::jsonb));
end $$;

create function api.admin_record_cod_remittance(p_seller_id uuid, p_amount_paise bigint, p_method text, p_reference text, p_received_on date,
                                                p_note text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := parties.require_finance('settlement.prepare'); v_ref text := btrim(coalesce(p_reference, '')); v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_id uuid := gen_random_uuid(); m ledger.cod_remittance%rowtype; v_out bigint; v_key text;
begin
  if p_seller_id is null or p_amount_paise is null or p_amount_paise < 1 or p_method is null or p_method not in ('cash', 'upi', 'neft', 'imps', 'rtgs')
     or char_length(v_ref) not between 3 and 60 or p_received_on is null or p_received_on > current_date
     or (v_note is not null and char_length(v_note) > 500) or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into m from ledger.cod_remittance x where x.idempotency_key = p_idempotency_key;
  if found then
    if m.seller_id = p_seller_id and m.amount_paise = p_amount_paise and m.method = p_method and upper(m.reference) = upper(v_ref) then
      return jsonb_build_object('id', m.id, 'status', m.status, 'replayed', true);
    end if;
    raise exception 'idempotency_conflict' using errcode = 'P0001';
  end if;
  if not exists (select 1 from parties.seller s where s.id = p_seller_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  if exists (select 1 from ledger.cod_remittance x where x.method = p_method and upper(x.reference) = upper(v_ref)) then
    raise exception 'duplicate_reference' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.settlement:' || p_seller_id::text, 0));
  select coalesce(sum(r.outstanding_paise), 0)::bigint into v_out from ledger.seller_receivable r where r.seller_id = p_seller_id and r.status in ('open', 'partially_netted');
  if p_amount_paise > v_out then raise exception 'exceeds_outstanding' using errcode = 'P0001'; end if;      -- more than is owed is an overpayment, not a credit
  v_key := 'cod_remit:' || v_id::text;
  insert into ledger.cod_remittance (id, seller_id, amount_paise, method, reference, received_on, note, recorded_by, idempotency_key, journal_key)
  values (v_id, p_seller_id, p_amount_paise, p_method, v_ref, p_received_on, v_note, v_uid, p_idempotency_key, v_key);
  perform ledger.apply_to_receivables(p_seller_id, p_amount_paise, 'cod_remittance', v_id::text);
  perform ledger.post_entry(v_key, 'fee', 'posted', now(), 'cod_remittance', v_id::text,
    jsonb_build_array(jsonb_build_object('account', 'pa_escrow_clearing', 'd', p_amount_paise),
                      jsonb_build_object('account', 'seller_receivable', 'owner_id', p_seller_id, 'c', p_amount_paise)), v_uid);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'finance_maker', 'finance.cod_remittance.record', 'ledger.cod_remittance', v_id::text, nullif(current_setting('app.request_id', true), ''),
          null, jsonb_build_object('seller_id', p_seller_id, 'amount_paise', p_amount_paise, 'method', p_method, 'reference', v_ref));
  return jsonb_build_object('id', v_id, 'status', 'recorded', 'replayed', false);
exception when unique_violation then
  raise exception 'duplicate_reference' using errcode = 'P0001';
end $$;

create function api.admin_reconcile_cod_remittance(p_remittance_id uuid, p_confirmed_paise bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('settlement.approve'); m ledger.cod_remittance%rowtype; v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_to text;
begin
  if p_remittance_id is null or p_confirmed_paise is null or p_confirmed_paise < 0 or (v_note is not null and char_length(v_note) > 500) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into m from ledger.cod_remittance x where x.id = p_remittance_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if m.status = 'reconciled' then return jsonb_build_object('id', m.id, 'status', 'reconciled'); end if;
  if v_uid = m.recorded_by then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  v_to := case when p_confirmed_paise = m.amount_paise then 'reconciled' else 'discrepancy' end;
  if v_to = 'discrepancy' and v_note is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;   -- say what differs
  update ledger.cod_remittance set status = v_to, reconciled_by = v_uid, reconciled_at = now(), confirmed_paise = p_confirmed_paise, reconcile_note = v_note
   where id = m.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_checker', 'finance.cod_remittance.reconcile', 'ledger.cod_remittance', m.id::text, nullif(current_setting('app.request_id', true), ''),
          v_note, jsonb_build_object('status', m.status), jsonb_build_object('status', v_to, 'confirmed_paise', p_confirmed_paise));
  return jsonb_build_object('id', m.id, 'status', v_to);
end $$;

create function api.admin_net_receivable(p_seller_id uuid, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('settlement.prepare'); v_fin jsonb; v_amt bigint; v_key text; v_have jsonb;
begin
  if p_seller_id is null or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_key := 'net:' || p_seller_id::text || ':' || p_idempotency_key;
  select jsonb_build_object('replayed', true) into v_have from ledger.journal_key k where k.idempotency_key = v_key;
  if v_have is not null then return v_have; end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.settlement:' || p_seller_id::text, 0));
  v_fin := parties.finance_json(p_seller_id);
  -- what can move: the payable not already promised to an open request, up to what the seller owes
  v_amt := least(greatest(0, (v_fin ->> 'payable_paise')::bigint - (v_fin ->> 'reserved_paise')::bigint), (v_fin ->> 'receivable_paise')::bigint);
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

-- a finance reader's one-seller view (the same numbers the seller sees)
create function api.admin_seller_finance(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not ((select api.has_permission('settlement.prepare')) or (select api.has_permission('settlement.approve'))) then
    if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_seller_id is null or not exists (select 1 from parties.seller s where s.id = p_seller_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  return parties.finance_json(p_seller_id);
end $$;

-- A finance maker verifies the seller's pending bank account (the cheque / statement check is done outside the system).
create function api.admin_verify_bank_account(p_bank_account_id uuid, p_decision text, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('settlement.prepare'); b parties.seller_bank_account%rowtype; v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_to text;
begin
  if p_bank_account_id is null or p_decision not in ('verify', 'reject') or (p_decision = 'reject' and (v_reason is null or char_length(v_reason) not between 3 and 500)) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into b from parties.seller_bank_account x where x.id = p_bank_account_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  v_to := case p_decision when 'verify' then 'verified' else 'failed' end;      -- a CASE inside an IF condition would end the condition at its THEN
  if b.status = v_to then return jsonb_build_object('id', b.id, 'status', b.status); end if;
  if b.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if p_decision = 'verify' then
    update parties.seller_bank_account set status = 'retired', is_primary = false where seller_id = b.seller_id and is_primary and status = 'verified';
    update parties.seller_bank_account set status = 'verified', verified_at = now(), is_primary = true where id = b.id;
  else
    update parties.seller_bank_account set status = 'failed' where id = b.id;
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_maker', 'finance.bank_account.' || p_decision, 'parties.seller_bank_account', b.id::text, nullif(current_setting('app.request_id', true), ''),
          v_reason, jsonb_build_object('status', b.status), jsonb_build_object('status', v_to));
  return jsonb_build_object('id', b.id, 'status', v_to);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------------------------------------------------
-- ledger functions touch only ledger tables: owned by r_ledger like every other function in that schema (ledger/001 pins it).
-- The two that also read oms live in parties (owner postgres, a member of every module role), like the 0062 helpers.
alter function ledger.seller_balance(uuid, text, boolean) owner to r_ledger;
alter function ledger.apply_to_receivables(uuid, bigint, text, text) owner to r_ledger;
alter function ledger.forbid_mutation() owner to r_ledger;
revoke all on function parties.finance_seller(uuid, boolean), parties.require_finance(text), ledger.seller_balance(uuid, text, boolean),
  parties.finance_json(uuid, uuid), ledger.apply_to_receivables(uuid, bigint, text, text), parties.finance_on_delivered(), ledger.forbid_mutation()
  from public, anon, authenticated, service_role;
grant execute on function ledger.seller_balance(uuid, text, boolean), ledger.apply_to_receivables(uuid, bigint, text, text) to postgres;
grant execute on function ledger.post_entry(text, text, text, timestamptz, text, text, jsonb, uuid, bigint, timestamptz) to postgres;
grant execute on function ledger.resolve_entry_by_key(text, text, uuid) to postgres;

revoke all on function api.seller_finance_summary(uuid), api.seller_statement(int, jsonb, uuid), api.seller_settlement_requests(int, jsonb, uuid),
  api.seller_cod_account(uuid), api.seller_request_settlement(bigint, text, uuid), api.seller_cancel_settlement(uuid, uuid),
  api.admin_settlement_queue(text, int, jsonb), api.admin_settlement_decide(uuid, text, text, int), api.admin_settlement_start(uuid),
  api.admin_record_payout(uuid, text, text, date, text), api.admin_settlement_fail(uuid, text), api.admin_cod_accounts(int),
  api.admin_record_cod_remittance(uuid, bigint, text, text, date, text, text), api.admin_reconcile_cod_remittance(uuid, bigint, text),
  api.admin_net_receivable(uuid, text), api.admin_seller_finance(uuid), api.admin_verify_bank_account(uuid, text, text)
  from public, anon, service_role;
grant execute on function api.seller_finance_summary(uuid), api.seller_statement(int, jsonb, uuid), api.seller_settlement_requests(int, jsonb, uuid),
  api.seller_cod_account(uuid), api.seller_request_settlement(bigint, text, uuid), api.seller_cancel_settlement(uuid, uuid),
  api.admin_settlement_queue(text, int, jsonb), api.admin_settlement_decide(uuid, text, text, int), api.admin_settlement_start(uuid),
  api.admin_record_payout(uuid, text, text, date, text), api.admin_settlement_fail(uuid, text), api.admin_cod_accounts(int),
  api.admin_record_cod_remittance(uuid, bigint, text, text, date, text, text), api.admin_reconcile_cod_remittance(uuid, bigint, text),
  api.admin_net_receivable(uuid, text), api.admin_seller_finance(uuid), api.admin_verify_bank_account(uuid, text, text)
  to authenticated;
