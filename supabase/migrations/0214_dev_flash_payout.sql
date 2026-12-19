-- 0214_dev_flash_payout.sql
-- DEV ONLY "flash" settlement payout, so the seller and admin money flow can be tested end to end by one person with no real transfer.
-- DBSCHEMA C-214. Same idea as api.dev_simulate_payment (0041): refuses with 'dev_only' on any database without the dev marker row
-- platform.config_value env.name = "dev". Nothing here changes the real flow: api.seller_request_settlement, admin_settlement_decide and
-- admin_record_payout keep their text and their rules (two different people, 2FA, a real UTR).
--
--   api.dev_flash_enabled()                                  -> boolean; the screens show the test buttons only when it is true
--   api.dev_flash_payout(amount, idempotency_key, seller)    -> the shop owner asks for a payout and it is completed at once
--   api.dev_flash_settle_request(request)                    -> finance staff (settlement.prepare, 2FA through api.has_permission) complete an open request at once
--
-- What is real: the checks of the request (api.seller_request_settlement is CALLED, so verified bank, bank change, available balance, route
-- managed and one open request all still apply), the same balance test as admin_record_payout, the same journal entry (key payout:{request}),
-- the payout row, an audit row, and the outbox event settlement.completed.
-- What is simulated: the transfer. The reference is FLASH + 10 characters, method imps, and the approver is the fixed id
-- 00000000-0000-0000-0000-00000000f1a5 (or the real checker when one already approved the request and is a different person).
-- The audit row's actor_role is 'dev_flash', so a real payout and a flash payout can never be confused in the history.

create function parties.dev_marker_present() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from platform.config_value c
                  where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now())
$$;

create function parties.dev_flash_settle(p_request_id uuid, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  q ledger.settlement_request%rowtype; v_fin jsonb; v_key text; v_pid uuid := gen_random_uuid(); v_utr text;
  v_approver uuid := '00000000-0000-0000-0000-00000000f1a5'; v_prev text;
begin
  if not parties.dev_marker_present() then raise exception 'dev_only' using errcode = 'P0001'; end if;
  select * into q from ledger.settlement_request x where x.id = p_request_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if exists (select 1 from ledger.payout x where x.request_id = q.id) then
    return jsonb_build_object('id', q.id, 'status', q.status, 'replayed', true);
  end if;
  if q.status not in ('pending', 'approved', 'processing') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.settlement:' || q.seller_id::text, 0));
  if parties.payout_mode_of(q.seller_id) = 'route' then raise exception 'route_managed' using errcode = 'P0001'; end if;
  v_fin := parties.finance_json(q.seller_id, q.id);
  if q.amount_paise > (v_fin ->> 'available_paise')::bigint then
    raise exception using errcode = 'P0001', message = parties.finance_exceeds_error(v_fin, q.amount_paise);
  end if;
  if q.amount_paise > ledger.seller_balance(q.seller_id, 'seller_payable') then
    raise exception 'exceeds_available' using errcode = 'P0001';
  end if;
  -- the approver is the real checker when there is one and is not the person pressing the button, else the fixed test id
  if q.reviewed_by is not null and q.reviewed_by <> p_actor then v_approver := q.reviewed_by; end if;
  v_utr := 'FLASH' || upper(substr(md5(gen_random_uuid()::text), 1, 10));
  v_key := 'payout:' || q.id::text;
  perform ledger.post_entry(v_key, 'payout', 'posted', now(), 'settlement_request', q.id::text,
    jsonb_build_array(jsonb_build_object('account', 'seller_payable', 'owner_id', q.seller_id, 'd', q.amount_paise),
                      jsonb_build_object('account', 'pa_escrow_clearing', 'c', q.amount_paise)), p_actor);
  insert into ledger.payout (id, request_id, seller_id, amount_paise, method, utr, transfer_date, proof_path, bank_account_id, recorded_by, approved_by, journal_key)
  values (v_pid, q.id, q.seller_id, q.amount_paise, 'imps', v_utr, current_date, null, q.bank_account_id, p_actor, v_approver, v_key);
  v_prev := q.status;
  update ledger.settlement_request
     set status = 'completed', reviewed_by = coalesce(reviewed_by, case when p_actor <> requested_by then v_approver else '00000000-0000-0000-0000-00000000f1a5'::uuid end),
         reviewed_at = coalesce(reviewed_at, now()), decision_reason = coalesce(decision_reason, 'dev flash payout'),
         version = version + 1, updated_at = now()
   where id = q.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (p_actor, 'dev_flash', 'finance.payout.dev_flash', 'ledger.payout', v_pid::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', v_prev), jsonb_build_object('status', 'completed', 'amount_paise', q.amount_paise, 'utr', v_utr));
  perform platform.emit_outbox_event('settlement', q.id::text, 'settlement.completed',
    jsonb_build_object('request_id', q.id, 'seller_id', q.seller_id, 'amount_paise', q.amount_paise, 'payout_id', v_pid), p_actor);
  return jsonb_build_object('id', q.id, 'status', 'completed', 'payout_id', v_pid, 'utr', v_utr, 'replayed', false);
end $$;

create function api.dev_flash_enabled() returns boolean
language sql stable security definer set search_path = '' as $$
  select parties.dev_marker_present()
$$;

create function api.dev_flash_payout(p_amount_paise bigint, p_idempotency_key text, p_seller_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_req jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not parties.dev_marker_present() then raise exception 'dev_only' using errcode = 'P0001'; end if;
  v_req := api.seller_request_settlement(p_amount_paise, p_idempotency_key, p_seller_id);          -- every real check of the request still applies
  return parties.dev_flash_settle((v_req ->> 'id')::uuid, v_uid);
end $$;

create function api.dev_flash_settle_request(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('settlement.prepare');
begin
  if not parties.dev_marker_present() then raise exception 'dev_only' using errcode = 'P0001'; end if;
  if p_request_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return parties.dev_flash_settle(p_request_id, v_uid);
end $$;

-- Privileges: the helpers are internal; the three api functions are for signed-in users (each refuses without the dev marker).
alter function parties.dev_marker_present()                 owner to postgres;
alter function parties.dev_flash_settle(uuid, uuid)         owner to postgres;
revoke all on function parties.dev_marker_present(), parties.dev_flash_settle(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function api.dev_flash_enabled(), api.dev_flash_payout(bigint, text, uuid), api.dev_flash_settle_request(uuid) from public, anon, service_role;
grant execute on function api.dev_flash_enabled(), api.dev_flash_payout(bigint, text, uuid), api.dev_flash_settle_request(uuid) to authenticated;
