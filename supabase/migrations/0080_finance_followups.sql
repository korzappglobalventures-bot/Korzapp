-- 0080_finance_followups
-- Source: docs/03-PRD.md 11 (seller payments, bank account), docs/DBSCHEMA.md 13.4, 21 (audit), 29.1 (C-83). Depends on 0073, 0074.
--
-- 1. Bank change after approval. api.seller_change_bank_account(holder, ifsc, account ciphertext, last4, key id, key, seller): the shop OWNER submits new
--    details (the number is encrypted by the encrypt-kyc-field Edge Function first, as in onboarding; only ciphertext and the last four digits reach SQL).
--    It becomes a PENDING row and the verified primary account stays in force: a finance maker must verify it (api.admin_verify_bank_account, 0073, which
--    retires the old verified account). An edit never trusts itself. A newer pending change replaces an older one. No change while a settlement request
--    is open. DEFAULT [VERIFY]: while a change is pending the seller cannot request a payout and a checker cannot approve one (bank_change_pending);
--    the admin queue shows a warning. Rationale: a stolen session must not be able to redirect money. Say if the client wants it looser.
-- 2. Payout proof: a delete policy lets finance staff remove an UNRECORDED upload only (parties.payout_proof_in_use); admin_settlement_queue also returns the proof path (staff only, storage policy payout_proof_select) and a bank_change_pending flag.
-- 3. Financial audit history (read only): api.admin_finance_audit(seller, from, to, action, limit, after) for staff (audit.view, settlement.prepare,
--    settlement.approve or deposits.manage) and api.seller_finance_activity(limit, after) for the shop owner and staff who may see money. Both read the
--    existing audit.audit_log rows whose action starts with 'finance.' and show only a whitelist of the 'after' keys (amount, status, method, UTR,
--    reference, seller). The seller view hides who acted (only a role label). The window defaults to the last 30 days and is at most 366 days.
--    Rows are mapped to a seller through their target (settlement request, payout, COD remittance, deposit, bank account, seller).
-- parties.finance_json is replaced (bank_pending is shown even when a verified account exists); seller_request_settlement, admin_settlement_decide and
-- admin_settlement_queue are replaced with the small changes above. Signatures, owners and grants are unchanged.
set lock_timeout = '5s';

create or replace function parties.finance_json(p_seller_id uuid, p_exclude_request uuid default null) returns jsonb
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
    'in_progress_prepaid_net_paise', v_prog, 'bank', v_bank, 'bank_pending', v_pending_bank,
    'open_request', v_open);
end $$;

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

create or replace function api.admin_settlement_queue(p_status text default null, p_limit int default 25, p_after jsonb default null) returns jsonb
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
           'bank_change_pending', exists (select 1 from parties.seller_bank_account b where b.seller_id = x.seller_id and b.status = 'pending'),
           'payout', (select jsonb_build_object('method', p.method, 'utr', p.utr, 'transfer_date', p.transfer_date, 'has_proof', p.proof_path is not null, 'proof_path', p.proof_path)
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

-- ---------------------------------------------------------------------------------------------------------------------
-- Bank change
-- ---------------------------------------------------------------------------------------------------------------------
create function api.seller_change_bank_account(p_holder text, p_ifsc text, p_account_enc text, p_account_last4 text, p_key_id text,
                                               p_idempotency_key text, p_seller_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_id uuid; v_scope text; v_hash bytea; v_replay jsonb; v_old text; v_new uuid := gen_random_uuid(); v_body jsonb;
begin
  v_id := parties.finance_seller(p_seller_id, true);                        -- the shop owner only
  if char_length(btrim(coalesce(p_holder, ''))) not between 2 and 120 or upper(coalesce(p_ifsc, '')) !~ '^[A-Z]{4}0[A-Z0-9]{6}$'
     or coalesce(p_account_enc, '') !~ '^[A-Za-z0-9+/]+=*$' or char_length(p_account_enc) > 4096 or coalesce(p_account_last4, '') !~ '^[0-9]{4}$'
     or coalesce(p_key_id, '') !~ '^[A-Za-z0-9._-]{1,64}$' or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'seller_change_bank_account:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', v_id, 'h', btrim(p_holder), 'i', upper(p_ifsc), 'l', p_account_last4, 'e', left(p_account_enc, 64))::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.settlement:' || v_id::text, 0));
  perform catalog.guard_seller(v_id);                                       -- an approved, live or warned seller
  if exists (select 1 from ledger.settlement_request q where q.seller_id = v_id and q.status in ('pending', 'approved', 'processing')) then
    raise exception 'request_open' using errcode = 'P0001';
  end if;
  select b.account_last4 into v_old from parties.seller_bank_account b where b.seller_id = v_id and b.status = 'verified' and b.is_primary limit 1;
  update parties.seller_bank_account set status = 'retired', is_primary = false where seller_id = v_id and status in ('pending', 'failed');
  insert into parties.seller_bank_account (id, seller_id, account_holder, ifsc, account_no_enc, account_last4, account_key_id, status, is_primary)
  values (v_new, v_id, btrim(p_holder), upper(p_ifsc), decode(p_account_enc, 'base64'), p_account_last4, p_key_id, 'pending', false);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'finance.bank_account.change_requested', 'parties.seller_bank_account', v_new::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('last4', v_old), jsonb_build_object('last4', p_account_last4, 'status', 'pending', 'seller_id', v_id));
  v_body := jsonb_build_object('id', v_new, 'status', 'pending', 'last4', p_account_last4);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- The Edge Function encrypt-kyc-field asks this before it encrypts a new account number for an APPROVED seller (the application is no longer editable).
create function api.can_change_bank_account(p_seller_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid := parties.finance_seller(p_seller_id, true);
begin
  return exists (select 1 from parties.seller s where s.id = v_id and s.status in ('approved', 'live', 'warned'));
end $$;
revoke all on function api.can_change_bank_account(uuid) from public, anon, service_role;
grant execute on function api.can_change_bank_account(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- Financial audit history
-- ---------------------------------------------------------------------------------------------------------------------
create function parties.finance_audit_rows(p_seller_id uuid, p_from date, p_to date, p_action text, p_limit int, p_after jsonb, p_staff boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 25), 1), 50); v_to date := coalesce(p_to, (now() at time zone 'Asia/Kolkata')::date); v_from date := coalesce(p_from, coalesce(p_to, (now() at time zone 'Asia/Kolkata')::date) - 30);
  v_at timestamptz; v_id bigint; v_items jsonb; v_next jsonb; v_n int;
begin
  if v_from > v_to or v_to - v_from > 366 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_action is not null and p_action !~ '^finance\.[a-z_.]{1,60}$' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_after is not null and p_after <> 'null'::jsonb then
    begin v_at := (p_after ->> 'at')::timestamptz; v_id := (p_after ->> 'id')::bigint;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
  end if;
  with src as (
    select a.id, a.at, a.action, a.actor_id, a.actor_role, a.target_type, a.target_id, a.reason, a.after,
           coalesce(sr.seller_id, po.seller_id, cr.seller_id, sd.seller_id, dr.seller_id, dd.seller_id, ba.seller_id,
                    case when a.target_type = 'parties.seller' and a.target_id ~ '^[0-9a-f-]{36}$' then a.target_id::uuid end) as seller_id
      from audit.audit_log a
      left join ledger.settlement_request sr on a.target_type = 'ledger.settlement_request' and sr.id::text = a.target_id
      left join ledger.payout po on a.target_type = 'ledger.payout' and po.id::text = a.target_id
      left join ledger.cod_remittance cr on a.target_type = 'ledger.cod_remittance' and cr.id::text = a.target_id
      left join ledger.security_deposit sd on a.target_type = 'ledger.security_deposit' and sd.id::text = a.target_id
      left join ledger.deposit_request dr on a.target_type = 'ledger.deposit_request' and dr.id::text = a.target_id
      left join ledger.deposit_movement dm on a.target_type = 'ledger.deposit_movement' and dm.id::text = a.target_id
      left join ledger.security_deposit dd on dd.id = dm.deposit_id
      left join parties.seller_bank_account ba on a.target_type = 'parties.seller_bank_account' and ba.id::text = a.target_id
     where a.at >= v_from::timestamp at time zone 'Asia/Kolkata' and a.at < (v_to + 1)::timestamp at time zone 'Asia/Kolkata'
       and a.action like 'finance.%' and (p_action is null or a.action = p_action)
       and (v_at is null or (a.at, a.id) < (v_at, v_id))),
  page as (
    select r.* from src r where p_seller_id is null or r.seller_id = p_seller_id order by r.at desc, r.id desc limit v_limit + 1)
  select count(*), coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'at', x.at, 'action', x.action, 'actor_role', x.actor_role,
           'actor', case when p_staff and x.actor_id is not null then right(x.actor_id::text, 6) end,
           'seller_id', x.seller_id, 'seller_name', (select s.display_name from parties.seller s where s.id = x.seller_id),
           'reason', case when p_staff then x.reason end,
           'detail', (select coalesce(jsonb_object_agg(k.key, k.value), '{}'::jsonb) from jsonb_each(coalesce(x.after, '{}'::jsonb)) k
                       where k.key in ('amount_paise', 'status', 'method', 'utr', 'reference', 'confirmed_paise', 'last4', 'netted_paise')))
           order by x.at desc, x.id desc) filter (where x.rn <= v_limit), '[]'::jsonb)
    into v_n, v_items from (select p.*, row_number() over (order by p.at desc, p.id desc) as rn from page p) x;
  if v_n > v_limit then
    -- the cursor is the last row shown
    select jsonb_build_object('at', e ->> 'at', 'id', (e ->> 'id')::bigint) into v_next from jsonb_array_elements(v_items) with ordinality as z(e, ord) where ord = v_limit;
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next, 'from', v_from, 'to', v_to);
end $$;

create function api.admin_finance_audit(p_seller_id uuid default null, p_from date default null, p_to date default null, p_action text default null,
                                        p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('audit.view')) or (select api.has_permission('settlement.prepare')) or (select api.has_permission('settlement.approve'))
          or (select api.has_permission('deposits.manage'))) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  return parties.finance_audit_rows(p_seller_id, p_from, p_to, p_action, p_limit, p_after, true);
end $$;

create function api.seller_finance_activity(p_limit int default 25, p_after jsonb default null, p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid := parties.finance_seller(p_seller_id);
begin
  return parties.finance_audit_rows(v_id, null, null, null, p_limit, p_after, false);
end $$;

-- A proof file that was uploaded but not recorded (the payout failed) may be deleted by finance staff; one a payout points at never.
create function parties.payout_proof_in_use(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from ledger.payout p where p.proof_path = p_name)
$$;
revoke all on function parties.payout_proof_in_use(text) from public, anon, service_role;
grant execute on function parties.payout_proof_in_use(text) to authenticated;
create policy payout_proof_delete on storage.objects for delete to authenticated
  using (bucket_id = 'payout-proof' and (select api.has_permission('settlement.prepare')) and not (select parties.payout_proof_in_use(name)));

revoke all on function parties.finance_audit_rows(uuid, date, date, text, int, jsonb, boolean) from public, anon, authenticated, service_role;
revoke all on function api.seller_change_bank_account(text, text, text, text, text, text, uuid), api.admin_finance_audit(uuid, date, date, text, int, jsonb),
  api.seller_finance_activity(int, jsonb, uuid) from public, anon, service_role;
grant execute on function api.seller_change_bank_account(text, text, text, text, text, text, uuid), api.admin_finance_audit(uuid, date, date, text, int, jsonb),
  api.seller_finance_activity(int, jsonb, uuid) to authenticated;
