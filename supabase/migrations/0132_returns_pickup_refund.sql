-- 0132_returns_pickup_refund
-- Source: docs/RETURNS-PLAN.md section 2 (flow), 3.1 to 3.5 (data model, state machine, timers, money), 6.2 slice R2; DBSCHEMA C-136 (this entry),
-- C-125 (R1), C-72 (0071 delivery codes: the same wrong-code rules), C-74 (ledger at delivery), 0044 (api.request_refund), 0013 (tax.credit_note).
-- Depends on 0121 (returns.*), 0118 (parties.finance_on_delivered: the posting this one reverses), 0044, 0013 / 0035 (tax.allocate_invoice_no),
-- 0009 (inventory.adjust_stock), 0071 (audit shape of a wrong code), pg_cron (0099).
--
-- SLICE R2: the item comes back, the seller checks it, the customer is refunded. Money moves only on the dev mock provider (a real gateway is R5).
--   * Handover: when a request is accepted a 6-digit code is issued (returns.pickup_code, readable by no client role). The customer sees it on the return
--     page; the seller (owner or staff of the shop, not a delivery-agent-only account) types it when the item changes hands, with optional GPS and photos
--     (returns.pickup_proof, insert-only). A wrong code is an answer, not an error: attempts are counted, five wrong codes lock for 30 minutes (the same
--     config keys and defaults as 0071: delivery.code_max_attempts, delivery.code_lock_minutes). Staff can mark a return picked up with a reason.
--   * QC: the seller records pass or fail (returns.qc_result, one per return, insert-only) with notes; a pass can restock units (inventory.adjust_stock,
--     reason return_restock); a fail needs notes and at least one photo and moves the return to qc_failed_claim (R3 decides what happens next).
--   * Refund (prepaid): returns.issue_refund. ONE transaction: (1) per line the refund amount, floor(line total x qty / item qty), and for the LAST unit of
--     an item the remainder, so the refunds of one item add up to its line total exactly, in any order; commission reversed the same way from the same
--     per-line floor the delivery posting used; (2) the ledger entry return_reversal:{id} (kind adjustment): D seller_payable (amount - commission),
--     D commission_revenue (commission), C customer_order_liability (amount); (3) api.request_refund(intent, 'return', amount, shipment, 'rf_return_{id}')
--     which posts the pending refund entry and the worker pays it; (4) a zero-tax credit note (series CN, [VERIFY - CA]); (5) status refunded. The business
--     key makes a retry a replay. seller_payable may go negative (a seller already paid): nothing forbids it, the finance desk shows it.
--   * When the refund is created: config returns.refund_trigger = 'pickup' (at verified pickup) or 'qc' (after a pass). NO row = 'qc' ("after the check",
--     the plan's default until the client answers, PHASES section 15 #63). A refund is never created for a COD order here (R4): the return reaches
--     qc_passed and stays, and issue_refund answers {manual_required: true}.
--   * Promise tracking: config returns.refund_sla_hours (no row = no timer). returns.sweep_refund_sla runs every 5 minutes: at 75% of the time an
--     alert event and a flag, at 100% an insert-only breach row and an overdue event, while the refund is not processed. Own table returns.refund_breach,
--     NOT support.sla_breach (the plan widened that one; a separate table leaves the support module and the compliance counts alone).
--   * Staff: api.admin_return_mark_picked_up (returns.manage, reason) and api.admin_return_retry_refund (returns.manage).
--   * New edges of machine return: pickup_scheduled and dropoff_pending -> return_picked_up; return_picked_up -> refunded (trigger pickup);
--     return_picked_up -> qc_failed_claim (reason required).
--   * Evidence: sellers upload to return-evidence/sellers/{seller}/returns/{uuid}.webp (a second insert policy); files are recorded as evidence rows
--     of kind pickup_photo or qc_photo.
-- NOT built here: claims and disputes and the way out of qc_failed_claim (R3), COD refunds (R4), a real gateway (R5), a delivery-agent pickup, GST on the
-- credit note and any TCS or TDS reversal ([VERIFY - CA]), the orphan-sweep rule for the bucket (0133).
-- Error codes (SQLSTATE P0001): not_authenticated, forbidden, invalid_input, not_found, invalid_state, reason_required, code_not_issued,
-- photo_invalid, refund_exceeds_captured (from request_refund). A wrong or locked code answers {ok:false, error}.
set lock_timeout = '5s';

-- =====================================================================================================================
-- Columns and tables
-- =====================================================================================================================
alter table returns.return_request
  add column refund_id         uuid,
  add column refund_trigger    text check (refund_trigger in ('pickup', 'qc')),
  add column refund_due_at     timestamptz,
  add column refund_alerted_at timestamptz,
  add column picked_up_at      timestamptz;
create index return_request_refund_due_idx on returns.return_request (refund_due_at) where refund_due_at is not null;

alter table returns.return_line
  add column line_refund_paise        bigint check (line_refund_paise is null or line_refund_paise >= 0),
  add column commission_reversed_paise bigint check (commission_reversed_paise is null or commission_reversed_paise >= 0),
  add column restock_qty              int not null default 0 check (restock_qty >= 0);
alter table returns.return_line add constraint return_line_restock_le_qty check (restock_qty <= qty);
alter table returns.return_line add constraint return_line_refund_pair check ((line_refund_paise is null) = (commission_reversed_paise is null));

create function returns.freeze() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception '% is insert-only', tg_table_name;
end $$;

create table returns.pickup_code (
  return_id    uuid        primary key references returns.return_request(id),
  code         text        not null check (code ~ '^[0-9]{6}$'),
  attempts     smallint    not null default 0 check (attempts >= 0),
  locked_until timestamptz,
  issued_at    timestamptz not null default now(),
  verified_at  timestamptz
);

create table returns.pickup_proof (
  return_id      uuid        primary key references returns.return_request(id),
  gps_lat        numeric(9, 6) check (gps_lat between -90 and 90),
  gps_lng        numeric(9, 6) check (gps_lng between -180 and 180),
  gps_accuracy_m int check (gps_accuracy_m is null or gps_accuracy_m >= 0),
  handed_by      text check (handed_by is null or char_length(handed_by) <= 100),
  confirmed_by   uuid        not null,
  confirm_kind   text        not null check (confirm_kind in ('code', 'staff_override')),
  captured_at    timestamptz not null,
  created_at     timestamptz not null default now(),
  check ((gps_lat is null) = (gps_lng is null))
);
create trigger pickup_proof_append_only before update or delete on returns.pickup_proof for each row execute function returns.freeze();

create table returns.qc_result (
  return_id   uuid        primary key references returns.return_request(id),
  outcome     text        not null check (outcome in ('pass', 'fail')),
  notes       text        check (notes is null or char_length(notes) <= 500),
  recorded_by uuid        not null,
  created_at  timestamptz not null default now(),
  check (outcome = 'pass' or char_length(btrim(coalesce(notes, ''))) >= 3)
);
create trigger qc_result_append_only before update or delete on returns.qc_result for each row execute function returns.freeze();

create table returns.refund_breach (
  return_id   uuid        primary key references returns.return_request(id),
  due_at      timestamptz not null,
  detected_at timestamptz not null default now()
);
create trigger refund_breach_append_only before update or delete on returns.refund_breach for each row execute function returns.freeze();

alter table returns.pickup_code   enable row level security;
alter table returns.pickup_proof  enable row level security;
alter table returns.qc_result     enable row level security;
alter table returns.refund_breach enable row level security;
alter table returns.pickup_code   owner to r_returns;
alter table returns.pickup_proof  owner to r_returns;
alter table returns.qc_result     owner to r_returns;
alter table returns.refund_breach owner to r_returns;
revoke all on all tables in schema returns from public, anon, authenticated, service_role;

-- edges (reason rules are checked in returns.step)
insert into oms.transition (machine, from_state, to_state, delivery_mode, required_permission, requires_reason, guard) values
  ('return', 'pickup_scheduled', 'return_picked_up', '*', null, false, 'pickup_proof_verified'),
  ('return', 'dropoff_pending',  'return_picked_up', '*', null, false, 'pickup_proof_verified'),
  ('return', 'return_picked_up', 'refunded',         '*', null, false, 'has_return_picked_up'),
  ('return', 'return_picked_up', 'qc_failed_claim',  '*', null, true,  null)
on conflict do nothing;

-- =====================================================================================================================
-- Storage: the seller's folder
-- =====================================================================================================================
create policy return_evidence_seller_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'return-evidence'
    and case when name ~ '^sellers/[0-9a-f-]{36}/returns/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]))
             else false end);

-- =====================================================================================================================
-- Helpers
-- =====================================================================================================================
-- the refund trigger, from the approved config row; no row or an unknown word reads as 'qc'
create function returns.refund_trigger() returns text
language sql stable security definer set search_path = '' as $$
  select case when returns.cfg_json('returns.refund_trigger') #>> '{}' = 'pickup' then 'pickup' else 'qc' end
$$;

-- what the customer or the seller needs to know about the code (the code itself only for the customer)
create function returns.code_json(p_id uuid, p_customer boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when c.return_id is null or c.verified_at is not null or r.status not in ('pickup_scheduled', 'dropoff_pending') then null
         else jsonb_strip_nulls(jsonb_build_object(
                'code', case when p_customer then c.code end,
                'attempts_left', greatest(logistics.config_int('delivery.code_max_attempts', 1, 10, 5) - c.attempts, 0),
                'locked_until', case when c.locked_until > now() then c.locked_until end)) end
    from returns.return_request r left join returns.pickup_code c on c.return_id = r.id where r.id = p_id
$$;

-- the refund of a return: its state from the payment row, the amount only when the caller may see money
create function returns.refund_json(p_id uuid, p_amount boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when r.refund_id is null then jsonb_build_object('state', 'none')
         else jsonb_strip_nulls(jsonb_build_object('state', f.status, 'due_at', r.refund_due_at, 'trigger', r.refund_trigger,
                'amount_paise', case when p_amount then f.amount_paise end, 'processed_at', f.processed_at)) end
    from returns.return_request r left join payments.refund f on f.id = r.refund_id where r.id = p_id
$$;

create function returns.qc_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select (select jsonb_build_object('outcome', q.outcome, 'notes', q.notes, 'at', q.created_at,
            'restocked', (select coalesce(sum(l.restock_qty), 0)::int from returns.return_line l where l.return_id = p_id))
            from returns.qc_result q where q.return_id = p_id)
$$;

-- photo paths of a seller upload: sellers/{seller}/returns/{uuid}.webp, at most five, no repeats, none already recorded
create function returns.check_seller_photos(p_seller uuid, p_photos text[]) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare v text[] := coalesce(p_photos, '{}'::text[]); p text;
begin
  if cardinality(v) > 5 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if (select count(distinct x) from unnest(v) x) <> cardinality(v) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  foreach p in array v loop
    if p is null or p !~ ('^sellers/' || p_seller::text || '/returns/[0-9a-f-]{36}\.webp$')
       or not exists (select 1 from storage.objects o where o.bucket_id = 'return-evidence' and o.name = p)
       or exists (select 1 from returns.return_evidence e where e.storage_path = p) then
      raise exception 'photo_invalid' using errcode = 'P0001';
    end if;
  end loop;
  return v;
end $$;

-- =====================================================================================================================
-- returns.step: R1 text plus one block: a code is issued when a return is accepted
-- =====================================================================================================================
create or replace function returns.step(p_id uuid, p_to text, p_actor_kind text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare r returns.return_request%rowtype; e oms.transition%rowtype; v_mode text; v_reason text := nullif(btrim(p_reason), '');
begin
  select * into r from returns.return_request where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select s.delivery_mode into v_mode from oms.shipment s where s.id = r.shipment_id;
  select * into e from oms.transition t
   where t.machine = 'return' and t.from_state = r.status and t.to_state = p_to and t.delivery_mode in ('*', v_mode) limit 1;
  if not found then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'no ' || r.status || ' -> ' || p_to || ' transition';
  end if;
  if e.requires_reason and v_reason is null then raise exception 'reason_required' using errcode = 'P0001'; end if;
  if e.required_permission is not null and not (p_actor_kind = 'staff' and (select api.has_permission(e.required_permission))) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  update returns.return_request
     set status = p_to, version = version + 1, updated_at = now(),
         pickup_by = case p_to when 'pickup_scheduled' then 'seller' when 'dropoff_pending' then 'shop' else pickup_by end,
         decided_by = case when p_to in ('pickup_scheduled', 'dropoff_pending', 'pickup_rejected') then (select auth.uid()) else decided_by end,
         decided_at = case when p_to in ('pickup_scheduled', 'dropoff_pending', 'pickup_rejected') then now() else decided_at end,
         decision_reason = case when p_to in ('pickup_scheduled', 'dropoff_pending', 'pickup_rejected') then v_reason else decision_reason end
   where id = p_id;
  insert into returns.return_event (return_id, from_status, to_status, actor_id, actor_kind, reason)
  values (p_id, r.status, p_to, (select auth.uid()), p_actor_kind, v_reason);
  perform platform.emit_outbox_event('return', p_id::text, 'return.' || case p_to
            when 'pickup_scheduled' then 'accepted' when 'dropoff_pending' then 'accepted' when 'pickup_rejected' then 'rejected'
            when 'return_cancelled' then 'cancelled' else p_to end,
          jsonb_build_object('return_id', p_id, 'order_id', r.order_id, 'shipment_id', r.shipment_id, 'seller_id', r.seller_id,
                             'status', p_to, 'actor_kind', p_actor_kind), (select auth.uid()));
  if p_to in ('pickup_scheduled', 'dropoff_pending') then
    insert into returns.pickup_code (return_id, code)
    select p_id, lpad(((get_byte(x.d, 0) * 65536 + get_byte(x.d, 1) * 256 + get_byte(x.d, 2)) % 1000000)::text, 6, '0')
      from (select decode(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6), 'hex') as d) x
    on conflict (return_id) do update set code = excluded.code, issued_at = now(), attempts = 0, locked_until = null
     where returns.pickup_code.verified_at is null;
  end if;
end $$;

-- =====================================================================================================================
-- The refund (prepaid). One transaction; a retry replays.
-- =====================================================================================================================
create function returns.issue_refund(p_id uuid, p_actor_kind text default 'system', p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  r returns.return_request%rowtype; o oms."order"%rowtype; l record;
  v_system constant uuid := '00000000-0000-7000-8000-000000000002';
  v_trigger text := returns.refund_trigger(); v_intent uuid; v_res jsonb; v_refund uuid; v_hours int;
  v_a bigint; v_c bigint; v_total_comm bigint; v_prev_qty int; v_prev_money bigint; v_prev_comm bigint;
  v_amount bigint := 0; v_comm bigint := 0;
  inv tax.invoice%rowtype; v_d date; v_fy text; v_seq int; v_number text;
begin
  select * into r from returns.return_request where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if r.refund_id is not null then
    return jsonb_build_object('return_id', r.id, 'refund_id', r.refund_id, 'duplicate', true);
  end if;
  if r.status = 'return_picked_up' and v_trigger <> 'pickup' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'refund waits for the check'; end if;
  if r.status not in ('return_picked_up', 'qc_passed') and not (r.status = 'qc_failed_claim' and p_actor_kind = 'staff') then   -- a failed check is refunded only by a staff decision (0134)
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'return is ' || r.status;
  end if;
  select * into o from oms."order" where id = r.order_id;
  if o.payment_method = 'cod' then
    return jsonb_build_object('return_id', r.id, 'manual_required', true);        -- R4: no money is invented for cash
  end if;

  for l in select rl.id, rl.qty, rl.order_item_id, i.qty as item_qty, i.line_total_paise, i.commission_rate_bps
             from returns.return_line rl join oms.order_item i on i.id = rl.order_item_id
            where rl.return_id = r.id order by rl.order_item_id loop
    select coalesce(sum(x.qty), 0)::int, coalesce(sum(x.line_refund_paise), 0)::bigint, coalesce(sum(x.commission_reversed_paise), 0)::bigint
      into v_prev_qty, v_prev_money, v_prev_comm
      from returns.return_line x where x.order_item_id = l.order_item_id and x.return_id <> r.id and x.line_refund_paise is not null;
    if v_prev_qty + l.qty > l.item_qty then raise exception 'invalid_state' using errcode = 'P0001', detail = 'more returned than bought'; end if;
    v_total_comm := (l.line_total_paise * l.commission_rate_bps::bigint) / 10000;            -- the same floor the delivery posting used
    if v_prev_qty + l.qty = l.item_qty then
      v_a := l.line_total_paise - v_prev_money;
      v_c := v_total_comm - v_prev_comm;
    else
      v_a := (l.line_total_paise * l.qty) / l.item_qty;
      v_c := (v_total_comm * l.qty) / l.item_qty;
    end if;
    v_c := least(greatest(v_c, 0), v_a);
    update returns.return_line set line_refund_paise = v_a, commission_reversed_paise = v_c where id = l.id;
    v_amount := v_amount + v_a; v_comm := v_comm + v_c;
  end loop;

  if v_amount > 0 then
    select i.id into v_intent from payments.payment_intent i where i.order_id = r.order_id and i.status = 'captured' order by i.created_at limit 1;
    if v_intent is null then raise exception 'invalid_state' using errcode = 'P0001', detail = 'no captured payment'; end if;
    perform ledger.ensure_seller_accounts(r.seller_id);
    perform ledger.ensure_customer_account(r.customer_id);
    perform ledger.post_entry('return_reversal:' || r.id::text, 'adjustment', 'posted', now(), 'return', r.id::text,
      (select jsonb_agg(x) from (
         select jsonb_build_object('account', 'seller_payable', 'owner_id', r.seller_id, 'd', v_amount - v_comm) as x where v_amount - v_comm > 0
         union all select jsonb_build_object('account', 'commission_revenue', 'd', v_comm) where v_comm > 0
         union all select jsonb_build_object('account', 'customer_order_liability', 'owner_id', r.customer_id, 'c', v_amount)) q), v_system);
    v_res := api.request_refund(v_intent, 'return', v_amount, r.shipment_id, 'rf_return_' || r.id::text);
    v_refund := (v_res ->> 'refund_id')::uuid;
    update payments.refund set return_id = r.id where id = v_refund and return_id is null;

    select * into inv from tax.invoice where shipment_id = r.shipment_id and doc_type in ('INV', 'BOS', 'SIM') order by issued_at limit 1;
    if found then
      v_d := (now() at time zone 'Asia/Kolkata')::date;
      v_fy := case when extract(month from v_d) >= 4 then extract(year from v_d)::int::text || '-' || lpad(((extract(year from v_d)::int + 1) % 100)::text, 2, '0')
                   else (extract(year from v_d)::int - 1)::text || '-' || lpad((extract(year from v_d)::int % 100)::text, 2, '0') end;
      v_seq := tax.allocate_invoice_no(inv.issuer_id, 'CN', v_fy);
      v_number := 'CN/' || substr(v_fy, 3, 2) || substr(v_fy, 6, 2) || '/' || lpad(v_seq::text, 6, '0');
      insert into tax.credit_note (id, invoice_id, issuer_id, fy, number, reason, refund_id, taxable_paise, total_paise)   -- all tax components 0: [VERIFY - CA]
      values (gen_random_uuid(), inv.id, inv.issuer_id, v_fy, v_number, 'return', v_refund, v_amount, v_amount);
    end if;
  end if;

  v_hours := returns.cfg_int('returns.refund_sla_hours', 1, 720, null);
  update returns.return_request
     set refund_id = v_refund, refund_trigger = v_trigger,
         refund_due_at = case when v_hours is not null then now() + make_interval(hours => v_hours) end
   where id = r.id;
  perform returns.step(r.id, 'refunded', p_actor_kind, p_reason);
  return jsonb_build_object('return_id', r.id, 'refund_id', v_refund, 'amount_paise', v_amount, 'commission_reversed_paise', v_comm, 'duplicate', false);
end $$;

-- =====================================================================================================================
-- Seller: the handover
-- =====================================================================================================================
create function api.seller_confirm_return_pickup(p_id uuid, p_code text, p_gps jsonb default null, p_handed_by text default null,
                                                 p_photos text[] default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  r returns.return_request%rowtype; c returns.pickup_code%rowtype; v_uid uuid := (select auth.uid());
  v_max int := logistics.config_int('delivery.code_max_attempts', 1, 10, 5);
  v_lock int := logistics.config_int('delivery.code_lock_minutes', 1, 1440, 30);
  v_lat numeric; v_lng numeric; v_acc int; v_photos text[]; v_who text := nullif(btrim(coalesce(p_handed_by, '')), ''); p text; v_refund jsonb := null;
begin
  r := returns.seller_row(p_id);
  if r.status = 'return_picked_up' or r.status = 'refunded' or r.status = 'qc_passed' or r.status = 'qc_failed_claim' then
    if exists (select 1 from returns.pickup_proof where return_id = r.id) then
      return jsonb_build_object('ok', true, 'status', r.status, 'duplicate', true);
    end if;
  end if;
  if r.status not in ('pickup_scheduled', 'dropoff_pending') then raise exception 'invalid_state' using errcode = 'P0001', detail = 'return is ' || r.status; end if;
  select * into c from returns.pickup_code where return_id = r.id for update;
  if not found then raise exception 'code_not_issued' using errcode = 'P0001'; end if;
  if p_code is null or p_code !~ '^[0-9]{6}$' or (v_who is not null and char_length(v_who) > 100) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_gps is not null then
    if jsonb_typeof(p_gps) <> 'object' or coalesce(jsonb_typeof(p_gps -> 'lat'), '') <> 'number' or coalesce(jsonb_typeof(p_gps -> 'lng'), '') <> 'number'
       or (p_gps ? 'accuracy_m' and jsonb_typeof(p_gps -> 'accuracy_m') <> 'number') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_lat := (p_gps ->> 'lat')::numeric; v_lng := (p_gps ->> 'lng')::numeric;
    v_acc := case when p_gps ? 'accuracy_m' then least(round((p_gps ->> 'accuracy_m')::numeric), 100000)::int end;
    if v_lat not between -90 and 90 or v_lng not between -180 and 180 or coalesce(v_acc, 0) < 0 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  v_photos := returns.check_seller_photos(r.seller_id, p_photos);

  if c.locked_until is not null and c.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'code_locked', 'attempts_left', 0, 'locked_until', c.locked_until);
  end if;
  if c.code <> p_code then
    if c.attempts + 1 >= v_max then
      update returns.pickup_code set attempts = 0, locked_until = now() + make_interval(mins => v_lock) where return_id = r.id;
    else
      update returns.pickup_code set attempts = attempts + 1 where return_id = r.id;
    end if;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'seller', 'returns.pickup_code.wrong', 'returns.return_request', r.id::text, nullif(current_setting('app.request_id', true), ''),
            null, jsonb_build_object('attempt', c.attempts + 1, 'locked', c.attempts + 1 >= v_max));
    if c.attempts + 1 >= v_max then
      return jsonb_build_object('ok', false, 'error', 'code_locked', 'attempts_left', 0, 'locked_until', now() + make_interval(mins => v_lock));
    end if;
    return jsonb_build_object('ok', false, 'error', 'code_invalid', 'attempts_left', v_max - (c.attempts + 1), 'locked_until', null);
  end if;

  insert into returns.pickup_proof (return_id, gps_lat, gps_lng, gps_accuracy_m, handed_by, confirmed_by, confirm_kind, captured_at)
  values (r.id, v_lat, v_lng, v_acc, v_who, v_uid, 'code', now());
  update returns.pickup_code set verified_at = now(), attempts = 0, locked_until = null where return_id = r.id;
  foreach p in array v_photos loop
    insert into returns.return_evidence (return_id, kind, storage_path, uploaded_by) values (r.id, 'pickup_photo', p, v_uid);
  end loop;
  update returns.return_request set picked_up_at = now() where id = r.id;
  perform returns.step(r.id, 'return_picked_up', 'seller', null);
  if returns.refund_trigger() = 'pickup' then v_refund := returns.issue_refund(r.id); end if;
  return jsonb_build_object('ok', true, 'status', (select status from returns.return_request where id = r.id), 'duplicate', false,
                            'refund', case when v_refund is not null then v_refund - 'amount_paise' - 'commission_reversed_paise' end);
end $$;

-- =====================================================================================================================
-- Seller: the check
-- =====================================================================================================================
create function api.seller_record_return_qc(p_id uuid, p_outcome text, p_notes text default null, p_restock jsonb default '[]'::jsonb,
                                            p_photos text[] default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  r returns.return_request%rowtype; v_uid uuid := (select auth.uid()); v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_photos text[]; p text; el jsonb; l returns.return_line%rowtype; v_item uuid; v_q int; v_sku uuid; v_loc uuid; v_refund jsonb := null;
begin
  if p_outcome is null or p_outcome not in ('pass', 'fail') or (v_notes is not null and char_length(v_notes) > 500)
     or p_restock is null or jsonb_typeof(p_restock) <> 'array' or jsonb_array_length(p_restock) > 50 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  r := returns.seller_row(p_id);
  if exists (select 1 from returns.qc_result where return_id = r.id) then
    if (select outcome from returns.qc_result where return_id = r.id) = p_outcome then
      return jsonb_build_object('return_id', r.id, 'status', r.status, 'duplicate', true);
    end if;
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'a check was already recorded';
  end if;
  if r.status not in ('return_picked_up', 'refunded') or r.picked_up_at is null then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'return is ' || r.status;
  end if;
  v_photos := returns.check_seller_photos(r.seller_id, p_photos);
  if p_outcome = 'fail' and (v_notes is null or char_length(v_notes) < 3 or cardinality(v_photos) < 1) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'a failed check needs notes and a photo';
  end if;
  if p_outcome = 'fail' and r.status <> 'return_picked_up' then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'already refunded; record a pass or open a grievance';
  end if;

  if p_outcome = 'pass' then
    for el in select value from jsonb_array_elements(p_restock) loop
      if jsonb_typeof(el) <> 'object' or coalesce(el ->> 'order_item_id', '') !~ '^[0-9a-f-]{36}$' or coalesce(el ->> 'qty', '') !~ '^[0-9]{1,4}$' then
        raise exception 'invalid_input' using errcode = 'P0001';
      end if;
      v_item := (el ->> 'order_item_id')::uuid; v_q := (el ->> 'qty')::int;
      select * into l from returns.return_line where return_id = r.id and order_item_id = v_item for update;
      if not found or v_q > l.qty or l.restock_qty > 0 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
      if v_q > 0 then
        select i.sku_id into v_sku from oms.order_item i where i.id = v_item;
        select s.location_id into v_loc from inventory.stock s where s.sku_id = v_sku order by s.on_hand desc, s.location_id limit 1;
        if v_loc is not null then
          perform inventory.adjust_stock(v_sku, v_loc, v_q, 'return_restock', v_uid, 'return', r.id);
          update returns.return_line set restock_qty = v_q where id = l.id;
        end if;                                                  -- a made-to-order item has no stock row: nothing to put back
      end if;
    end loop;
  end if;

  insert into returns.qc_result (return_id, outcome, notes, recorded_by) values (r.id, p_outcome, v_notes, v_uid);
  foreach p in array v_photos loop
    insert into returns.return_evidence (return_id, kind, storage_path, uploaded_by) values (r.id, 'qc_photo', p, v_uid);
  end loop;

  if r.status = 'return_picked_up' then
    if p_outcome = 'pass' then
      perform returns.step(r.id, 'qc_passed', 'seller', v_notes);
      if returns.refund_trigger() = 'qc' then v_refund := returns.issue_refund(r.id); end if;
    else
      perform returns.step(r.id, 'qc_failed_claim', 'seller', v_notes);
    end if;
  end if;
  return jsonb_build_object('return_id', r.id, 'status', (select status from returns.return_request where id = r.id), 'duplicate', false,
                            'refund', case when v_refund is not null then v_refund - 'amount_paise' - 'commission_reversed_paise' end);
end $$;

-- =====================================================================================================================
-- Staff: override the handover, retry the refund
-- =====================================================================================================================
create function api.admin_return_mark_picked_up(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare r returns.return_request%rowtype; v_uid uuid := (select auth.uid()); v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_refund jsonb := null;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('returns.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if v_reason is null or char_length(v_reason) not between 3 and 300 then raise exception 'reason_required' using errcode = 'P0001'; end if;
  select * into r from returns.return_request where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if r.status = 'return_picked_up' or exists (select 1 from returns.pickup_proof where return_id = r.id) then
    return jsonb_build_object('return_id', r.id, 'status', r.status, 'duplicate', true);
  end if;
  if r.status not in ('pickup_scheduled', 'dropoff_pending') then raise exception 'invalid_state' using errcode = 'P0001', detail = 'return is ' || r.status; end if;
  insert into returns.pickup_proof (return_id, confirmed_by, confirm_kind, captured_at) values (r.id, v_uid, 'staff_override', now());
  update returns.pickup_code set verified_at = now() where return_id = r.id;
  update returns.return_request set picked_up_at = now() where id = r.id;
  perform returns.step(r.id, 'return_picked_up', 'staff', v_reason);
  if returns.refund_trigger() = 'pickup' then v_refund := returns.issue_refund(r.id); end if;
  return jsonb_build_object('return_id', r.id, 'status', (select status from returns.return_request where id = r.id), 'duplicate', false);
end $$;

create function api.admin_return_retry_refund(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare r returns.return_request%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('returns.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select * into r from returns.return_request where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if r.status = 'return_picked_up' and returns.refund_trigger() <> 'pickup' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'waits for the check'; end if;
  return returns.issue_refund(p_id) - 'commission_reversed_paise';
end $$;

-- =====================================================================================================================
-- The promise: alert at 75 percent of the time, a breach row at 100 percent, while the refund is not processed
-- =====================================================================================================================
create function returns.sweep_refund_sla() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; v_n int := 0; v_hours int := returns.cfg_int('returns.refund_sla_hours', 1, 720, null);
begin
  if not pg_try_advisory_xact_lock(hashtext('returns.sweep_refund_sla')) then return 0; end if;
  for r in
    select q.id, q.refund_due_at, q.refund_alerted_at, q.seller_id, q.order_id
      from returns.return_request q join payments.refund f on f.id = q.refund_id
     where q.refund_due_at is not null and f.status <> 'processed'
       and not exists (select 1 from returns.refund_breach b where b.return_id = q.id)
     order by q.refund_due_at limit 200
  loop
    if now() >= r.refund_due_at then
      insert into returns.refund_breach (return_id, due_at) values (r.id, r.refund_due_at) on conflict do nothing;
      insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
      values (null, 'system', 'returns.refund.overdue', 'returns.return_request', r.id::text, nullif(current_setting('app.request_id', true), ''),
              jsonb_build_object('due_at', r.refund_due_at));
      perform platform.emit_outbox_event('return', r.id::text, 'return.refund_overdue',
        jsonb_build_object('return_id', r.id, 'order_id', r.order_id, 'due_at', r.refund_due_at), null);
      v_n := v_n + 1;
    elsif r.refund_alerted_at is null and v_hours is not null and now() >= r.refund_due_at - make_interval(secs => (v_hours * 3600) / 4) then
      update returns.return_request set refund_alerted_at = now() where id = r.id;
      perform platform.emit_outbox_event('return', r.id::text, 'return.refund_alert',
        jsonb_build_object('return_id', r.id, 'order_id', r.order_id, 'due_at', r.refund_due_at), null);
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;
select cron.schedule('returns-refund-sla-sweep', '*/5 * * * *', $$select returns.sweep_refund_sla()$$);

-- the three read functions of R1, each with the same text plus the keys of R2
create or replace function api.get_my_return(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r returns.return_request%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from returns.return_request x where x.id = p_id and x.customer_id = v_uid;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'return_id', r.id, 'short_code', returns.short_code(r.id), 'status', r.status, 'created_at', r.created_at,
    'order_id', r.order_id, 'order_no', (select o.order_no from oms."order" o where o.id = r.order_id),
    'seller_name', (select sl.display_name from parties.seller sl where sl.id = r.seller_id),
    'customer_choice', r.customer_choice, 'pickup_by', r.pickup_by, 'customer_note', r.customer_note,
    'window_ends_at', r.window_ends_at,
    'decision_reason', case when r.status = 'pickup_rejected' then r.decision_reason end,
    'can_cancel', r.status in ('return_requested', 'pickup_scheduled', 'dropoff_pending'),
    'pickup_code', returns.code_json(r.id, true), 'refund', returns.refund_json(r.id, true),
    'lines', returns.lines_json(r.id), 'events', returns.events_json(r.id, false),
    'photos', (select coalesce(jsonb_agg(e.storage_path order by e.created_at, e.id), '[]'::jsonb) from returns.return_evidence e where e.return_id = r.id));
end $$;

create or replace function api.seller_return_detail(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r returns.return_request%rowtype; o oms."order"%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from returns.return_request x
   where x.id = p_id and x.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]));
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into o from oms."order" where id = r.order_id;
  return jsonb_build_object(
    'return_id', r.id, 'short_code', returns.short_code(r.id), 'status', r.status, 'group', returns.status_group(r.status), 'created_at', r.created_at,
    'order_no', o.order_no, 'shipment_id', r.shipment_id, 'customer_choice', r.customer_choice, 'pickup_by', r.pickup_by,
    'customer_note', r.customer_note, 'window_ends_at', r.window_ends_at, 'decision_reason', r.decision_reason,
    'can_answer', r.status = 'return_requested',
    -- the customer's address is shown only once the seller has agreed to collect from it (no phone in R1)
    'pickup_address', case when r.status in ('pickup_scheduled', 'return_picked_up')
        then jsonb_strip_nulls(jsonb_build_object('name', o.ship_to ->> 'name', 'line1', o.ship_to ->> 'line1', 'line2', o.ship_to ->> 'line2',
               'landmark', o.ship_to ->> 'landmark', 'city', o.ship_to ->> 'city', 'pincode', o.ship_to ->> 'pincode')) end,
    'can_confirm_pickup', r.status in ('pickup_scheduled', 'dropoff_pending'), 'code', returns.code_json(r.id, false),
    'can_record_qc', r.status in ('return_picked_up', 'refunded') and r.picked_up_at is not null and not exists (select 1 from returns.qc_result q where q.return_id = r.id),
    'qc', returns.qc_json(r.id), 'refund', returns.refund_json(r.id, false),
    'lines', returns.lines_json(r.id), 'events', returns.events_json(r.id, false),
    'photos', (select coalesce(jsonb_agg(e.storage_path order by e.created_at, e.id), '[]'::jsonb) from returns.return_evidence e where e.return_id = r.id));
end $$;

create or replace function api.admin_return_detail(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r returns.return_request%rowtype; o oms."order"%rowtype; s oms.shipment%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('returns.view')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from returns.return_request x where x.id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into o from oms."order" where id = r.order_id;
  select * into s from oms.shipment where id = r.shipment_id;
  return jsonb_build_object(
    'return_id', r.id, 'short_code', returns.short_code(r.id), 'status', r.status, 'group', returns.status_group(r.status), 'created_at', r.created_at,
    'order_no', o.order_no, 'payment_method', o.payment_method, 'shipment_status', s.status, 'delivery_mode', s.delivery_mode,
    'delivered_at', returns.delivered_at(s),
    'seller_name', (select sl.display_name from parties.seller sl where sl.id = r.seller_id),
    'customer_name', o.ship_to ->> 'name',
    'customer_phone_masked', parties.mask_phone((select u.phone from auth.users u where u.id = r.customer_id)),
    'customer_choice', r.customer_choice, 'pickup_by', r.pickup_by, 'customer_note', r.customer_note, 'window_ends_at', r.window_ends_at,
    'decision_reason', r.decision_reason,
    'can_decide', r.status in ('return_requested', 'pickup_rejected') and (select api.has_permission('returns.manage')),
    'can_mark_picked_up', r.status in ('pickup_scheduled', 'dropoff_pending') and (select api.has_permission('returns.manage')),
    'can_retry_refund', r.refund_id is null and (r.status = 'qc_passed' or (r.status = 'return_picked_up' and returns.refund_trigger() = 'pickup'))
                        and (select api.has_permission('returns.manage')),
    'pickup', (select jsonb_build_object('at', p.captured_at, 'kind', p.confirm_kind, 'gps', p.gps_lat is not null) from returns.pickup_proof p where p.return_id = r.id),
    'qc', returns.qc_json(r.id), 'refund', returns.refund_json(r.id, true),
    'lines', returns.lines_json(r.id), 'events', returns.events_json(r.id, true),
    'photos', (select coalesce(jsonb_agg(e.storage_path order by e.created_at, e.id), '[]'::jsonb) from returns.return_evidence e where e.return_id = r.id));
end $$;

-- =====================================================================================================================
-- Owners and grants
-- =====================================================================================================================
revoke all on function returns.freeze(), returns.refund_trigger(), returns.code_json(uuid, boolean), returns.refund_json(uuid, boolean), returns.qc_json(uuid),
  returns.check_seller_photos(uuid, text[]), returns.issue_refund(uuid, text, text), returns.sweep_refund_sla() from public, anon, authenticated, service_role;
revoke all on function api.seller_confirm_return_pickup(uuid, text, jsonb, text, text[]), api.seller_record_return_qc(uuid, text, text, jsonb, text[]),
  api.admin_return_mark_picked_up(uuid, text), api.admin_return_retry_refund(uuid) from public, anon, service_role;
grant execute on function api.seller_confirm_return_pickup(uuid, text, jsonb, text, text[]), api.seller_record_return_qc(uuid, text, text, jsonb, text[]),
  api.admin_return_mark_picked_up(uuid, text), api.admin_return_retry_refund(uuid) to authenticated;
