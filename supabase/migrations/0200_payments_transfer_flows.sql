-- 0200_payments_transfer_flows
-- Source: docs/RAZORPAY-PLAN.md B3, B6 items 4, 7, 11, 13, C2, C3, D1, G2, J "S5", edge cases 13 to 18, 43 to 48; docs/DBSCHEMA.md 29.1 (C-199).
-- Depends on 0199 (payments.transfer, transfer_reversal, parties.transfer_set_state, parties.release_blockers), 0170 (provider_action), 0175 (payout mode,
-- eligibility), 0183 (refunds), 0192 (admin_payments_overview, LATEST text), 0132 / 0134 (return posting and claim absorb), 0073 (parties.require_finance).
--
-- NO RAZORPAY CALL EXISTS HERE. Every function below is called by the worker (r_worker) or by a signed-in finance staff member; the worker holds the only
-- code that talks to Razorpay (apps/worker/src/payments/transfers). Provider fields these functions read from an observation are [UNVERIFIED] until the
-- first test-mode day (transfer entity: id, status, settlement_status, on_hold, amount, amount_reversed, recipient, recipient_settlement_id, notes).
--
-- LOCK ORDER (one order for refunds, claims, disputes, release and reversal; 0183 locks intent then refund; 0192 uses an advisory lock per dispute and
-- reads, never locks, the transfer): payment_intent -> payments.refund -> payments.transfer -> payments.transfer_reversal. Every function here takes
-- the intent row first (parties.transfer_lock), then the transfer. A provider call is NEVER made inside a transaction that holds these locks: the worker
-- calls begin (commits, an action row 'intended' exists), then the provider, then result.
--
-- FLOWS
--  RELEASE   api.transfer_release_begin re-checks EVERYTHING under the locks (release switch and approved row, payout mode route, seller active, linked
--            account still the one snapshotted, no bank change pending, eligible, release_blockers, no open refund, no reversal in flight, PARITY: the net now
--            and the delivery credit in the ledger both equal the planned net), computes the EXCESS (what the transfer holds beyond what the seller is still
--            owed after returns and claims: reversed first), the platform top-up (a direct transfer first), then writes the action row rel_{id} and the
--            PENDING ledger entry rel:{id} (D seller_payable / C pa_escrow_clearing) in ONE transaction and moves to release_requested. The worker PATCHes
--            on_hold=false (a value set, repeating it is harmless); a crash leaves release_requested and the next pass resumes. The entry becomes posted when
--            the provider shows the recipient settlement settled.
--  REVERSAL  api.refund_reversal_prepare plans one reversal per transfer of the refund's scope (amount: the seller's share of a return, else the whole
--            remaining). The worker fetches the transfer (amount_reversed A0), api.transfer_reversal_send records A0 and moves to 'sent' (one 'sent' per
--            transfer; a 'sent' row is re-sent only after 120 seconds AND after a fresh fetch shows amount_reversed still A0), the worker POSTs, fetches again,
--            api.transfer_reversal_result confirms from the OBSERVED amount_reversed, never from the POST answer alone. After a RELEASE a confirmed reversal
--            posts trfrev:{reversal id} (D pa_escrow_clearing / C seller_payable); before a release it posts nothing (custody stays inside Razorpay).
--            Refused (balance too low at the linked account) = status impossible + an attention flag on the transfer + a critical event; the refund itself
--            goes on from Korza's balance (plan G2) and seller_payable stays negative (recovery by netting, reserve or deposit, existing finance paths).
--  OBSERVE   api.transfer_apply_observation(transfer, observation): forward-only, any order, idempotent. CONVERSE GUARD (C3): a transfer we think held that the
--            provider shows released, settled or reversed is NEVER reversed or cancelled silently: it moves to 'unknown' with attention converse_guard and a
--            critical event; the books follow only when the provider shows the money settled.
--  RESTORE   compensation (B6 item 13): a confirmed reversal whose refund ended 'failed' (voided) before any release gets a 'restore' transfer by a
--            direct transfer (X-Transfer-Idempotency) that is held again; after a release it is a finance item.
-- Config (nothing seeded): payments.hold_alert_days (developer default 20), payments.release.stuck_days (default 2), payments.release.batch is the worker's own
-- limit. Error codes (P0001): invalid_input, not_found, invalid_state, forbidden, not_authenticated.
set lock_timeout = '5s';

-- ===== helpers =====
create function parties.ledger_entry_status(p_key text) returns text
language sql stable security definer set search_path = '' as $$
  select e.status from ledger.journal_key k join ledger.journal_entry e on e.id = k.entry_id and e.created_at = k.entry_created_at where k.idempotency_key = p_key
$$;

-- locks intent, then transfer (the documented order); returns the locked transfer
create function parties.transfer_lock(p_transfer_id uuid) returns payments.transfer
language plpgsql volatile security definer set search_path = '' as $$
declare v_iid uuid; t payments.transfer%rowtype;
begin
  if p_transfer_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select x.intent_id into v_iid from payments.transfer x where x.id = p_transfer_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  perform 1 from payments.payment_intent i where i.id = v_iid for update;
  select * into t from payments.transfer x where x.id = p_transfer_id for update;
  return t;
end $$;

create function parties.transfer_attention(p_id uuid, p_code text, p_detail text default null, p_severity text default 'critical') returns void
language plpgsql volatile security definer set search_path = '' as $$
declare t payments.transfer%rowtype;
begin
  select * into t from payments.transfer where id = p_id;
  if not found then return; end if;
  if t.attention = p_code then return; end if;
  -- one flag at a time: the first stays until a person acknowledges it, EXCEPT the converse guard, which must never be hidden behind another flag
  if t.attention is not null and p_code <> 'converse_guard' then return; end if;
  update payments.transfer set attention = p_code, attention_detail = left(p_detail, 300), attention_at = now(), version = version + 1, updated_at = now() where id = p_id;
  perform parties.transfer_log(p_id, 'attention', t.state, t.state, jsonb_build_object('code', p_code));
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (null, 'system', 'payments.transfer.attention', 'payments.transfer', p_id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('code', p_code, 'state', t.state));
  perform platform.emit_outbox_event('payments', p_id::text, 'payments.transfer_attention',
    jsonb_build_object('transfer_id', p_id, 'shipment_id', t.shipment_id, 'code', p_code, 'state', t.state, 'amount_paise', t.amount_paise, 'severity', p_severity), null);
end $$;

-- what the seller is still owed for a shipment: the delivery credit less the seller's share of every issued return, plus the claim amounts the platform absorbed
create function parties.shipment_owed_paise(p_shipment_id uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select greatest(0,
    coalesce((select p.seller_net_paise from parties.shipment_net_parts(p_shipment_id) p), 0)
    - coalesce((select sum(greatest(rl.line_refund_paise - rl.commission_reversed_paise, 0))
                  from returns.return_request r join returns.return_line rl on rl.return_id = r.id
                 where r.shipment_id = p_shipment_id and r.refund_id is not null and rl.line_refund_paise is not null), 0)
    + coalesce((select sum(l.amount_paise)
                  from returns.return_request r
                  join ledger.journal_key k on k.idempotency_key = 'return_claim_absorb:' || r.id::text
                  join ledger.journal_line l on l.entry_id = k.entry_id and l.entry_created_at = k.entry_created_at
                  join ledger.account a on a.id = l.account_id
                 where r.shipment_id = p_shipment_id and a.code = 'seller_payable' and l.direction = 'C'), 0))::bigint
$$;

create function parties.shipment_delivery_credit_paise(p_shipment_id uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.amount_paise), 0)::bigint
    from ledger.journal_key k
    join ledger.journal_line l on l.entry_id = k.entry_id and l.entry_created_at = k.entry_created_at
    join ledger.account a on a.id = l.account_id
   where k.idempotency_key = 'delivered:' || p_shipment_id::text and a.code = 'seller_payable' and l.direction = 'C'
$$;

-- posts the release entry (pending) when it does not exist yet; true when it exists afterwards
create function parties.transfer_ensure_rel_entry(p_id uuid, p_status text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare t payments.transfer%rowtype; v_amt bigint; v_sys constant uuid := '00000000-0000-7000-8000-000000000002';
begin
  select * into t from payments.transfer where id = p_id;
  v_amt := t.amount_paise - t.reversed_paise;
  if v_amt <= 0 or parties.ledger_entry_status('rel:' || p_id::text) is not null then return; end if;
  perform ledger.ensure_seller_accounts(t.seller_id);
  perform ledger.post_entry('rel:' || p_id::text, 'payout', p_status, now(), 'transfer', p_id::text,
    jsonb_build_array(jsonb_build_object('account', 'seller_payable', 'owner_id', t.seller_id, 'd', v_amt),
                      jsonb_build_object('account', 'pa_escrow_clearing', 'c', v_amt)), v_sys);
end $$;

create function parties.transfer_post_rel(p_id uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_sys constant uuid := '00000000-0000-7000-8000-000000000002';
begin
  perform parties.transfer_ensure_rel_entry(p_id, 'pending');
  if parties.ledger_entry_status('rel:' || p_id::text) = 'pending' then
    perform ledger.resolve_entry_by_key('rel:' || p_id::text, 'posted', v_sys);
  end if;
end $$;

-- ===== RELEASE =====
create function api.transfer_release_candidates(p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_out jsonb;
begin
  if p_limit is null or p_limit not between 1 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not parties.payments_release_enabled() or platform.flag_on('payments.release.disabled') then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('transfer_id', x.id, 'pa_transfer_id', x.pa_transfer_id, 'state', x.state, 'action_status', x.action_status,
                                               'action_age_seconds', x.action_age) order by x.sort_at, x.id), '[]'::jsonb)
    into v_out
    from (select t.id, t.pa_transfer_id, t.state, s.settlement_eligible_at as sort_at, pa.status as action_status,
                 floor(extract(epoch from (now() - pa.created_at)))::int as action_age
            from payments.transfer t
            join oms.shipment s on s.id = t.shipment_id
            left join payments.provider_action pa on pa.key = 'rel_' || t.id::text
           where t.attention is null and t.pa_transfer_id is not null
             and ((t.state in ('created_on_hold', 'partially_reversed') and s.settlement_eligible_at is not null and s.settlement_eligible_at <= now())
                  or t.state = 'release_requested')
           order by s.settlement_eligible_at nulls last, t.id limit p_limit) x;
  return v_out;
end $$;

create function api.transfer_release_begin(p_transfer_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  t payments.transfer%rowtype; s oms.shipment%rowtype; v_acct text; v_blk text[]; v_net bigint; v_credit bigint; v_owed bigint; v_rem bigint; v_excess bigint;
  v_top_total bigint; v_rev uuid; v_act jsonb; v_amt bigint; v_bank uuid;
  v_skip constant text := 'skip';
begin
  t := parties.transfer_lock(p_transfer_id);
  if t.state not in ('created_on_hold', 'partially_reversed', 'release_requested') then
    return jsonb_build_object('action', v_skip, 'reason', 'invalid_state', 'state', t.state);
  end if;
  select * into s from oms.shipment x where x.id = t.shipment_id;

  -- the gate: all of it is read again here, under the locks (the candidate list is only a hint)
  if not parties.payments_release_enabled() then return jsonb_build_object('action', v_skip, 'reason', 'release_disabled'); end if;
  if platform.flag_on('payments.release.disabled') then return jsonb_build_object('action', v_skip, 'reason', 'kill_switch'); end if;
  if t.pa_transfer_id is null then return jsonb_build_object('action', v_skip, 'reason', 'not_observed'); end if;
  if parties.payout_mode_of(t.seller_id) <> 'route' then return jsonb_build_object('action', v_skip, 'reason', 'not_route'); end if;
  if not exists (select 1 from parties.seller sl where sl.id = t.seller_id and sl.status in ('approved', 'live', 'warned')) then
    return jsonb_build_object('action', v_skip, 'reason', 'seller_not_active');                    -- nothing is paid to a closed or suspended shop (edge 15)
  end if;
  v_acct := parties.seller_linked_account(t.seller_id);
  if v_acct is null then return jsonb_build_object('action', v_skip, 'reason', 'no_linked_account'); end if;
  if v_acct <> t.destination_account_id then
    perform parties.transfer_attention(t.id, 'destination_changed', 'the seller linked account is not the one snapshotted at order time');
    return jsonb_build_object('action', v_skip, 'reason', 'destination_changed');
  end if;
  if exists (select 1 from parties.seller_bank_account b where b.seller_id = t.seller_id and b.status = 'pending') then
    return jsonb_build_object('action', v_skip, 'reason', 'bank_change_pending');                  -- 0080: no release from the change request until a maker verified it
  end if;
  select b.id into v_bank from parties.seller_bank_account b where b.seller_id = t.seller_id and b.status = 'verified' and b.is_primary limit 1;
  if v_bank is null then return jsonb_build_object('action', v_skip, 'reason', 'bank_not_verified'); end if;
  if s.settlement_eligible_at is null or s.settlement_eligible_at > now() then return jsonb_build_object('action', v_skip, 'reason', 'not_eligible'); end if;
  v_blk := parties.release_blockers(t.shipment_id);
  if cardinality(v_blk) > 0 then return jsonb_build_object('action', v_skip, 'reason', 'blocked', 'blockers', to_jsonb(v_blk)); end if;
  if exists (select 1 from payments.refund f where f.intent_id = t.intent_id and f.shipment_id is null and f.reason <> 'duplicate' and f.status in ('initiated', 'pending', 'manual')) then
    return jsonb_build_object('action', v_skip, 'reason', 'open_refund');
  end if;
  if exists (select 1 from payments.transfer_reversal r where r.transfer_id = t.id and r.status in ('planned', 'sent')) then
    return jsonb_build_object('action', v_skip, 'reason', 'reversal_in_flight');
  end if;

  if t.state = 'release_requested' then                                                          -- resume after a crash or an unknown outcome
    return jsonb_build_object('action', 'patch', 'resume', true, 'pa_transfer_id', t.pa_transfer_id);
  end if;

  -- PARITY (plan B3): the net of the shared function now, the net planned at order time and the delivery credit in the ledger must be the same figure
  if t.kind = 'order' then
    select p.seller_net_paise into v_net from parties.shipment_net_parts(t.shipment_id) p;
    v_credit := parties.shipment_delivery_credit_paise(t.shipment_id);
    if v_net is distinct from t.plan_net_paise or v_credit <> t.plan_net_paise then
      perform parties.transfer_attention(t.id, 'parity_mismatch',
        'planned ' || t.plan_net_paise || ' now ' || coalesce(v_net, -1) || ' ledger ' || v_credit);
      return jsonb_build_object('action', v_skip, 'reason', 'parity_mismatch');
    end if;
  end if;

  -- EXCESS: what all of the shipment's transfers still hold beyond what the seller is owed (a return or a claim the reversal did not reach)
  select coalesce(sum(greatest(x.amount_paise - x.reversed_paise, 0)), 0)::bigint into v_rem
    from payments.transfer x where x.shipment_id = t.shipment_id and x.state in ('created_on_hold', 'partially_reversed', 'release_requested', 'released', 'settled');
  select coalesce(max(x.topup_paise), 0) into v_top_total from payments.transfer x where x.shipment_id = t.shipment_id and x.kind = 'order';
  v_owed := parties.shipment_owed_paise(t.shipment_id);
  v_excess := greatest(0, v_rem - greatest(v_owed - v_top_total, 0));
  if v_excess > 0 then
    select r.id into v_rev from payments.transfer_reversal r where r.transfer_id = t.id and r.purpose = 'release_excess' and r.status in ('planned', 'sent');
    if v_rev is null then
      insert into payments.transfer_reversal (transfer_id, purpose, amount_paise)
      values (t.id, 'release_excess', least(v_excess, t.amount_paise - t.reversed_paise)) returning id into v_rev;
    end if;
    return jsonb_build_object('action', 'reverse_first', 'reversal_id', v_rev, 'excess_paise', v_excess, 'pa_transfer_id', t.pa_transfer_id,
                              'amount_paise', (select r.amount_paise from payments.transfer_reversal r where r.id = v_rev));
  end if;

  -- the platform-funded part first, as a direct transfer (B6 item 1); the transfer is released only after it
  if t.topup_paise > 0 and t.topup_done_at is null then
    v_act := payments.provider_action_intend('trtopup_' || t.id::text, 'tr', 'razorpay');
    return jsonb_build_object('action', 'topup', 'amount_paise', t.topup_paise, 'account', t.destination_account_id,
                              'wire_key', v_act ->> 'wire_key', 'action_status', v_act ->> 'status');
  end if;

  v_amt := t.amount_paise - t.reversed_paise;
  if v_amt <= 0 then return jsonb_build_object('action', v_skip, 'reason', 'nothing_to_release'); end if;
  -- ONE transaction: the action row and the pending entry, then the state (plan C2 "Sequence")
  perform payments.provider_action_intend('rel_' || t.id::text, 'rs', 'razorpay');
  perform parties.transfer_ensure_rel_entry(t.id, 'pending');
  update payments.transfer set bank_account_id = v_bank where id = t.id;
  perform parties.transfer_set_state(t.id, 'release_requested', 'release_requested', jsonb_build_object('amount_paise', v_amt));
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (null, 'system', 'payments.transfer.release_requested', 'payments.transfer', t.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('amount_paise', v_amt, 'bank_account_id', v_bank, 'shipment_id', t.shipment_id));
  return jsonb_build_object('action', 'patch', 'resume', false, 'pa_transfer_id', t.pa_transfer_id);
end $$;

create function api.transfer_release_result(p_transfer_id uuid, p_outcome text, p_code text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare t payments.transfer%rowtype;
begin
  if p_outcome is null or p_outcome not in ('done', 'failed', 'unknown') or (p_code is not null and p_code !~ '^[A-Za-z0-9_:]{1,100}$') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  t := parties.transfer_lock(p_transfer_id);
  if t.state in ('released', 'settled', 'reversed') then return jsonb_build_object('state', t.state, 'changed', false); end if;
  if t.state <> 'release_requested' then return jsonb_build_object('state', t.state, 'changed', false); end if;
  if p_outcome = 'done' then
    update payments.transfer set released_at = coalesce(released_at, now()), pa_settlement_status = coalesce(pa_settlement_status, 'pending') where id = t.id;
    perform parties.transfer_set_state(t.id, 'released', 'released', '{}'::jsonb);
    perform payments.provider_action_resolve('rel_' || t.id::text, 'done', t.pa_transfer_id, p_code);
    return jsonb_build_object('state', 'released', 'changed', true);
  elsif p_outcome = 'failed' then
    update payments.transfer set release_attempts = release_attempts + 1, version = version + 1, updated_at = now() where id = t.id returning * into t;
    perform payments.provider_action_resolve('rel_' || t.id::text, 'unknown', null, p_code);         -- not final: a retry may call again (the PATCH sets a value)
    if t.release_attempts >= 3 then
      perform parties.transfer_attention(t.id, 'release_failed', coalesce(p_code, 'the release call failed 3 times'));
    end if;
    return jsonb_build_object('state', t.state, 'changed', false, 'attempts', t.release_attempts);
  end if;
  perform payments.provider_action_resolve('rel_' || t.id::text, 'unknown', null, p_code);
  return jsonb_build_object('state', t.state, 'changed', false);
end $$;

create function api.transfer_topup_result(p_transfer_id uuid, p_outcome text, p_pa_id text default null, p_code text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare t payments.transfer%rowtype; v_sys constant uuid := '00000000-0000-7000-8000-000000000002';
begin
  if p_outcome is null or p_outcome not in ('done', 'failed', 'unknown') or (p_code is not null and p_code !~ '^[A-Za-z0-9_:]{1,100}$')
     or (p_pa_id is not null and length(p_pa_id) > 64) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  t := parties.transfer_lock(p_transfer_id);
  if t.topup_done_at is not null then return jsonb_build_object('changed', false); end if;
  if p_outcome = 'done' then
    perform ledger.ensure_seller_accounts(t.seller_id);
    perform ledger.post_entry('reltop:' || t.id::text, 'payout', 'posted', now(), 'transfer', t.id::text,
      jsonb_build_array(jsonb_build_object('account', 'seller_payable', 'owner_id', t.seller_id, 'd', t.topup_paise),
                        jsonb_build_object('account', 'pa_escrow_clearing', 'c', t.topup_paise)), v_sys);
    update payments.transfer set topup_done_at = now(), version = version + 1, updated_at = now() where id = t.id;
    perform parties.transfer_log(t.id, 'topup_done', t.state, t.state, jsonb_build_object('amount_paise', t.topup_paise));
    perform payments.provider_action_resolve('trtopup_' || t.id::text, 'done', p_pa_id, p_code);
    return jsonb_build_object('changed', true);
  elsif p_outcome = 'failed' then
    update payments.transfer set release_attempts = release_attempts + 1, version = version + 1, updated_at = now() where id = t.id returning * into t;
    perform payments.provider_action_resolve('trtopup_' || t.id::text, 'unknown', null, p_code);
    if t.release_attempts >= 3 then perform parties.transfer_attention(t.id, 'release_failed', 'the top-up direct transfer failed: ' || coalesce(p_code, '')); end if;
    return jsonb_build_object('changed', false, 'attempts', t.release_attempts);
  end if;
  perform payments.provider_action_resolve('trtopup_' || t.id::text, 'unknown', null, p_code);
  return jsonb_build_object('changed', false);
end $$;

-- ===== OBSERVATION (poller and webhooks) =====
create function api.transfer_apply_observation(p_transfer_id uuid, p_obs jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  t payments.transfer%rowtype; v_status text; v_set text; v_hold boolean; v_amt bigint; v_rev bigint; v_rec text; v_pid text; v_sid text;
  v_moved boolean; v_result text := 'ok'; v_to text; v_reversal_open boolean;
begin
  if p_obs is null or jsonb_typeof(p_obs) <> 'object' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  t := parties.transfer_lock(p_transfer_id);
  if t.state = 'cancelled' then return jsonb_build_object('result', 'ignored', 'state', t.state); end if;
  v_status := p_obs ->> 'status';
  v_set := nullif(p_obs ->> 'settlement_status', '');
  v_hold := case when jsonb_typeof(p_obs -> 'on_hold') = 'boolean' then (p_obs ->> 'on_hold')::boolean end;
  v_amt := case when (p_obs ->> 'amount') ~ '^[0-9]{1,15}$' then (p_obs ->> 'amount')::bigint end;
  v_rev := case when (p_obs ->> 'amount_reversed') ~ '^[0-9]{1,15}$' then (p_obs ->> 'amount_reversed')::bigint else 0 end;
  v_rec := nullif(p_obs ->> 'recipient', '');
  v_pid := nullif(p_obs ->> 'pa_transfer_id', '');
  v_sid := nullif(p_obs ->> 'recipient_settlement_id', '');
  if v_pid is not null and v_pid !~ '^[A-Za-z0-9_]{3,64}$' then raise exception 'invalid_input' using errcode = 'P0001'; end if;

  -- what the provider holds must be what we planned
  if v_amt is not null and v_amt <> t.amount_paise then
    perform parties.transfer_attention(t.id, 'amount_mismatch', 'provider ' || v_amt || ' ours ' || t.amount_paise);
    return jsonb_build_object('result', 'amount_mismatch', 'state', t.state);
  end if;
  if v_rec is not null and v_rec <> t.destination_account_id then
    perform parties.transfer_attention(t.id, 'destination_mismatch', 'the provider transfer goes to another account');
    return jsonb_build_object('result', 'destination_mismatch', 'state', t.state);
  end if;
  if t.pa_transfer_id is null and v_pid is not null then
    update payments.transfer set pa_transfer_id = v_pid where id = t.id returning * into t;
  elsif v_pid is not null and v_pid <> t.pa_transfer_id then
    perform parties.transfer_attention(t.id, 'amount_mismatch', 'a different provider transfer id was observed');
    return jsonb_build_object('result', 'id_mismatch', 'state', t.state);
  end if;
  update payments.transfer set last_observed_at = now(), pa_settlement_status = coalesce(v_set, pa_settlement_status),
         pa_recipient_settlement_id = coalesce(v_sid, pa_recipient_settlement_id) where id = t.id returning * into t;

  -- a reversal nobody asked for (support action, unknown maximum): mirror the fact, flag it, never hide it
  v_reversal_open := exists (select 1 from payments.transfer_reversal r where r.transfer_id = t.id and r.status in ('planned', 'sent'));
  if v_rev > t.reversed_paise and not v_reversal_open then
    update payments.transfer set reversed_paise = least(v_rev, amount_paise), version = version + 1, updated_at = now() where id = t.id returning * into t;
    perform parties.transfer_attention(t.id, 'reversal_outside', 'reversed at the provider: ' || v_rev);
    perform parties.transfer_log(t.id, 'reversal_outside', t.state, t.state, jsonb_build_object('observed', v_rev));
    if t.reversed_paise >= t.amount_paise and t.state not in ('reversed') and payments.transfer_state_ok(t.state, 'reversed') then
      perform parties.transfer_set_state(t.id, 'reversed', 'observed', jsonb_build_object('outside', true));
    elsif t.state in ('created_on_hold') then
      perform parties.transfer_set_state(t.id, 'partially_reversed', 'observed', jsonb_build_object('outside', true));
    end if;
    t := parties.transfer_lock(t.id);
  end if;

  v_moved := v_hold is false or v_set in ('pending', 'settled');
  if v_status = 'failed' and t.state in ('planned', 'created_on_hold', 'release_requested', 'released', 'partially_reversed', 'reversal_requested', 'unknown') then
    perform parties.transfer_set_state(t.id, 'failed', 'observed', jsonb_build_object('status', v_status));
    perform parties.transfer_attention(t.id, 'transfer_failed', 'the provider reports the transfer failed');
    return jsonb_build_object('result', 'failed', 'state', 'failed');
  end if;

  if t.state = 'planned' then
    if v_hold is true or (v_hold is null and v_set = 'on_hold') then
      perform parties.transfer_set_state(t.id, 'created_on_hold', 'observed', '{}'::jsonb);
      v_result := 'held';
    elsif v_moved then
      perform parties.transfer_set_state(t.id, 'unknown', 'converse_guard', jsonb_build_object('settlement_status', v_set));
      perform parties.transfer_attention(t.id, 'converse_guard', 'the provider transfer was created without a hold or already moved');
      v_result := 'converse_guard';
    end if;
  elsif t.state in ('created_on_hold', 'partially_reversed', 'reversal_requested') then
    if v_moved then
      -- CONVERSE GUARD (C3): money moved without us. Never reversed or cancelled by code; a person decides.
      perform parties.transfer_set_state(t.id, 'unknown', 'converse_guard', jsonb_build_object('settlement_status', v_set, 'on_hold', v_hold));
      perform parties.transfer_attention(t.id, 'converse_guard', 'held transfer shows settlement status ' || coalesce(v_set, 'released'));
      v_result := 'converse_guard';
    end if;
  elsif t.state = 'release_requested' then
    if v_set = 'settled' then
      perform parties.transfer_mark_settled(t.id);
      v_result := 'settled';
    elsif v_hold is false or v_set = 'pending' then
      update payments.transfer set released_at = coalesce(released_at, now()) where id = t.id;
      perform parties.transfer_set_state(t.id, 'released', 'observed', '{}'::jsonb);
      v_result := 'released';
    end if;
  elsif t.state = 'released' then
    if v_set = 'settled' then
      perform parties.transfer_mark_settled(t.id);
      v_result := 'settled';
    elsif v_hold is true and coalesce(v_set, 'on_hold') = 'on_hold' then
      perform parties.transfer_attention(t.id, 'hold_reverted', 'released here, but the provider shows the transfer on hold');
      v_result := 'hold_reverted';
    end if;
  elsif t.state = 'unknown' then
    if v_set = 'settled' then
      perform parties.transfer_mark_settled(t.id);               -- the books follow the provider only once the money is settled
      v_result := 'settled';
    elsif v_hold is false or v_set = 'pending' then
      update payments.transfer set released_at = coalesce(released_at, now()) where id = t.id;
      perform parties.transfer_ensure_rel_entry(t.id, 'pending');
      perform parties.transfer_set_state(t.id, 'released', 'observed', jsonb_build_object('from', 'unknown'));
      v_result := 'released';
    elsif v_hold is true then
      perform parties.transfer_set_state(t.id, case when t.reversed_paise > 0 then 'partially_reversed' else 'created_on_hold' end, 'observed', '{}'::jsonb);
      v_result := 'held_again';
    end if;
  elsif t.state = 'settled' and v_rev >= t.amount_paise then
    perform parties.transfer_set_state(t.id, 'reversed', 'observed', '{}'::jsonb);
  end if;
  return jsonb_build_object('result', v_result, 'state', (select x.state from payments.transfer x where x.id = t.id));
end $$;

create function parties.transfer_mark_settled(p_id uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare t payments.transfer%rowtype;
begin
  select * into t from payments.transfer where id = p_id;
  perform parties.transfer_post_rel(p_id);                                                       -- pending (if none yet) then posted: the money left Korza's balance
  update payments.transfer set settled_at = coalesce(settled_at, now()), released_at = coalesce(released_at, now()) where id = p_id;
  perform parties.transfer_set_state(p_id, 'settled', 'settled', '{}'::jsonb);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (null, 'system', 'payments.transfer.settled', 'payments.transfer', p_id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('amount_paise', t.amount_paise - t.reversed_paise, 'shipment_id', t.shipment_id));
end $$;

-- webhooks: find the transfer by the provider id, else by notes.korza_transfer_id; an unknown one is ignored (the reconciliation flags it)
create function api.transfer_apply_event(p_provider text, p_pa_transfer_id text, p_korza_transfer_id text, p_obs jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_provider is null or p_provider <> 'razorpay' or p_pa_transfer_id is null or p_pa_transfer_id !~ '^[A-Za-z0-9_]{3,64}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select t.id into v_id from payments.transfer t where t.pa_transfer_id = p_pa_transfer_id;
  if v_id is null and p_korza_transfer_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select t.id into v_id from payments.transfer t where t.id = p_korza_transfer_id::uuid;
  end if;
  if v_id is null then return jsonb_build_object('result', 'ignored'); end if;
  return api.transfer_apply_observation(v_id, coalesce(p_obs, '{}'::jsonb) || jsonb_build_object('pa_transfer_id', p_pa_transfer_id));
end $$;

create function api.transfer_poll_list(p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_out jsonb;
begin
  if p_limit is null or p_limit not between 1 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('transfer_id', x.id, 'pa_transfer_id', x.pa_transfer_id, 'state', x.state, 'pa_payment_id', x.pa_payment_id,
                                               'destination', x.destination_account_id) order by x.created_at, x.id), '[]'::jsonb)
    into v_out
    from (select t.id, t.pa_transfer_id, t.state, t.created_at, t.destination_account_id,
                 (select a.pa_payment_id from payments.payment_attempt a where a.intent_id = t.intent_id and a.status = 'captured' limit 1) as pa_payment_id
            from payments.transfer t
           where (t.state = 'planned' and t.kind = 'order' and exists (select 1 from payments.payment_attempt a where a.intent_id = t.intent_id and a.status = 'captured'))
              or (t.state in ('release_requested', 'released', 'unknown', 'reversal_requested') and t.pa_transfer_id is not null)
              or (t.state in ('created_on_hold', 'partially_reversed') and t.pa_transfer_id is not null
                  and (t.last_observed_at is null or t.last_observed_at < now() - interval '6 hours'))   -- the converse guard looks at every held transfer several times a day
           order by t.created_at, t.id limit p_limit) x;
  return v_out;
end $$;

-- ===== REVERSAL =====
create function api.refund_reversal_prepare(p_refund_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  f payments.refund%rowtype; t record; v_share bigint; v_left bigint; v_avail bigint; v_take bigint; v_out jsonb; v_busy text;
begin
  if p_refund_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into f from payments.refund x where x.id = p_refund_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  perform 1 from payments.payment_intent i where i.id = f.intent_id for update;                  -- intent, then refund, then transfer
  select * into f from payments.refund x where x.id = p_refund_id for update;
  -- a goodwill or claim refund is the platform's cost, a duplicate payment has no transfers: nothing of the seller's is reversed (the release-time EXCESS
  -- check still catches a claim the seller bears)
  if f.reason in ('goodwill', 'claim', 'duplicate') or f.status not in ('initiated', 'pending') then
    return jsonb_build_object('reversals', '[]'::jsonb, 'note', 'not_seller_funded');
  end if;
  if not exists (select 1 from payments.transfer x where x.intent_id = f.intent_id and x.state <> 'cancelled') then
    return jsonb_build_object('reversals', '[]'::jsonb);
  end if;
  select string_agg(x.state, ',') into v_busy from payments.transfer x
   where x.intent_id = f.intent_id and (f.shipment_id is null or x.shipment_id = f.shipment_id) and x.state in ('planned', 'unknown', 'release_requested');
  if v_busy is not null then
    return jsonb_build_object('blocked', case when v_busy like '%planned%' then 'transfer_not_observed' else 'transfer_busy' end, 'reversals', '[]'::jsonb);
  end if;
  v_share := case when f.reason = 'return' and f.return_id is not null
                  then (select coalesce(sum(greatest(rl.line_refund_paise - rl.commission_reversed_paise, 0)), 0)::bigint from returns.return_line rl where rl.return_id = f.return_id)
             end;
  v_left := v_share;
  for t in
    select x.* from payments.transfer x
     where x.intent_id = f.intent_id and (f.shipment_id is null or x.shipment_id = f.shipment_id) and x.state in ('created_on_hold', 'partially_reversed', 'reversal_requested', 'released', 'settled')
     order by x.created_at, x.id
       for update
  loop
    exit when v_left is not null and v_left <= 0;
    if exists (select 1 from payments.transfer_reversal r where r.transfer_id = t.id and r.refund_id = f.id) then
      if v_left is not null then v_left := v_left - (select r.amount_paise from payments.transfer_reversal r where r.transfer_id = t.id and r.refund_id = f.id); end if;
      continue;
    end if;
    v_avail := t.amount_paise - t.reversed_paise
               - coalesce((select sum(r.amount_paise) from payments.transfer_reversal r where r.transfer_id = t.id and r.status in ('planned', 'sent')), 0);
    v_take := case when v_left is null then v_avail else least(v_avail, v_left) end;
    if v_take > 0 then
      insert into payments.transfer_reversal (transfer_id, refund_id, purpose, amount_paise) values (t.id, f.id, 'refund', v_take);
      if v_left is not null then v_left := v_left - v_take; end if;
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('reversal_id', r.id, 'transfer_id', r.transfer_id, 'pa_transfer_id', x.pa_transfer_id, 'amount_paise', r.amount_paise,
                                               'status', r.status, 'state', x.state, 'updated_age_seconds', floor(extract(epoch from (now() - r.updated_at)))::int)
                           order by r.created_at, r.id), '[]'::jsonb)
    into v_out
    from payments.transfer_reversal r join payments.transfer x on x.id = r.transfer_id where r.refund_id = f.id;
  return jsonb_build_object('reversals', v_out);
end $$;

create function api.transfer_reversal_list(p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_out jsonb;
begin
  if p_limit is null or p_limit not between 1 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('reversal_id', r.id, 'transfer_id', r.transfer_id, 'pa_transfer_id', x.pa_transfer_id, 'amount_paise', r.amount_paise,
                                               'status', r.status, 'state', x.state, 'updated_age_seconds', floor(extract(epoch from (now() - r.updated_at)))::int)
                           order by r.created_at, r.id), '[]'::jsonb)
    into v_out
    from (select * from payments.transfer_reversal where status in ('planned', 'sent') order by created_at, id limit p_limit) r
    join payments.transfer x on x.id = r.transfer_id;
  return v_out;
end $$;

create function api.transfer_reversal_send(p_reversal_id uuid, p_provider_reversed bigint) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare r payments.transfer_reversal%rowtype; t payments.transfer%rowtype; v_tid uuid; v_act jsonb;
begin
  if p_reversal_id is null or p_provider_reversed is null or p_provider_reversed < 0 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select x.transfer_id into v_tid from payments.transfer_reversal x where x.id = p_reversal_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  t := parties.transfer_lock(v_tid);
  select * into r from payments.transfer_reversal x where x.id = p_reversal_id for update;
  if r.status in ('confirmed', 'impossible', 'failed') then return jsonb_build_object('send', false, 'final', r.status); end if;
  if t.state in ('planned', 'unknown', 'release_requested', 'failed', 'cancelled') then
    return jsonb_build_object('send', false, 'wait', true, 'reason', 'transfer_' || t.state);
  end if;
  if t.state = 'reversed' or t.amount_paise - t.reversed_paise < r.amount_paise and r.status = 'planned' then
    update payments.transfer_reversal set status = 'impossible', failure_code = 'nothing_left_to_reverse', updated_at = now(), version = version + 1 where id = r.id;
    return jsonb_build_object('send', false, 'final', 'impossible');
  end if;
  if r.status = 'sent' then
    if p_provider_reversed >= coalesce(r.amount_before_paise, 0) + r.amount_paise then
      return jsonb_build_object('send', false, 'confirm', true, 'observed', p_provider_reversed);       -- the call landed and the confirmation was lost
    end if;
    if p_provider_reversed <> coalesce(r.amount_before_paise, -1) then
      perform parties.transfer_attention(t.id, 'reversal_drift', 'provider reversed ' || p_provider_reversed || ' expected ' || coalesce(r.amount_before_paise, 0));
      return jsonb_build_object('send', false, 'wait', true, 'reason', 'reversal_drift');
    end if;
    -- unchanged since our record: the first call is lost or never made. Re-send only when it cannot still be running (the client timeout is 10 s).
    if r.updated_at > now() - interval '120 seconds' then return jsonb_build_object('send', false, 'wait', true, 'reason', 'recent'); end if;
    update payments.transfer_reversal set updated_at = now() where id = r.id;
    return jsonb_build_object('send', true, 'amount_paise', r.amount_paise, 'pa_transfer_id', t.pa_transfer_id, 'resend', true);
  end if;
  -- planned: our record and the provider must agree before anything is sent
  if p_provider_reversed <> t.reversed_paise then
    perform parties.transfer_attention(t.id, 'reversal_drift', 'provider reversed ' || p_provider_reversed || ' ours ' || t.reversed_paise);
    return jsonb_build_object('send', false, 'wait', true, 'reason', 'reversal_drift');
  end if;
  if exists (select 1 from payments.transfer_reversal o where o.transfer_id = t.id and o.status = 'sent' and o.id <> r.id) then
    return jsonb_build_object('send', false, 'wait', true, 'reason', 'another_reversal_in_flight');
  end if;
  update payments.transfer_reversal set status = 'sent', amount_before_paise = p_provider_reversed, updated_at = now(), version = version + 1 where id = r.id;
  if t.state in ('created_on_hold', 'partially_reversed') then
    perform parties.transfer_set_state(t.id, 'reversal_requested', 'reversal_requested', jsonb_build_object('reversal_id', r.id, 'amount_paise', r.amount_paise));
  end if;
  v_act := payments.provider_action_intend('trfrev:' || r.id::text, 'rv', 'razorpay');
  return jsonb_build_object('send', true, 'amount_paise', r.amount_paise, 'pa_transfer_id', t.pa_transfer_id, 'resend', false, 'wire_key', v_act ->> 'wire_key');
end $$;

create function api.transfer_reversal_result(
  p_reversal_id uuid, p_outcome text, p_observed_reversed bigint default null, p_pa_reversal_id text default null, p_code text default null
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r payments.transfer_reversal%rowtype; t payments.transfer%rowtype; v_tid uuid; v_new bigint; v_delta bigint; v_sys constant uuid := '00000000-0000-7000-8000-000000000002';
  v_key text; v_back text;
begin
  if p_reversal_id is null or p_outcome is null or p_outcome not in ('applied', 'refused', 'unknown')
     or (p_code is not null and p_code !~ '^[A-Za-z0-9_:]{1,100}$') or (p_pa_reversal_id is not null and length(p_pa_reversal_id) > 64)
     or (p_observed_reversed is not null and p_observed_reversed < 0) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select x.transfer_id into v_tid from payments.transfer_reversal x where x.id = p_reversal_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  t := parties.transfer_lock(v_tid);
  select * into r from payments.transfer_reversal x where x.id = p_reversal_id for update;
  if r.status in ('confirmed', 'impossible', 'failed') then return jsonb_build_object('status', r.status, 'changed', false); end if;

  if p_outcome = 'unknown' then
    perform payments.provider_action_resolve('trfrev:' || r.id::text, 'unknown', null, p_code);
    return jsonb_build_object('status', r.status, 'changed', false);
  end if;

  if p_outcome = 'refused' then
    -- the provider said no (balance too low at the linked account, or any other refusal) AND the amount did not move
    update payments.transfer_reversal set status = 'impossible', failure_code = coalesce(p_code, 'refused'), updated_at = now(), version = version + 1 where id = r.id;
    perform payments.provider_action_resolve('trfrev:' || r.id::text, 'failed', null, p_code);
    if t.state = 'reversal_requested' then
      perform parties.transfer_set_state(t.id, case when t.reversed_paise > 0 then 'partially_reversed' else 'created_on_hold' end, 'reversal_refused', jsonb_build_object('code', p_code));
    end if;
    perform parties.transfer_attention(t.id, 'reversal_impossible', coalesce(p_code, 'the provider refused the reversal'));
    return jsonb_build_object('status', 'impossible', 'changed', true);
  end if;

  -- applied: confirmed from the OBSERVED amount_reversed (never from the answer to the call alone)
  v_new := least(t.amount_paise, greatest(t.reversed_paise, coalesce(p_observed_reversed, coalesce(r.amount_before_paise, t.reversed_paise) + r.amount_paise)));
  if p_observed_reversed is not null and p_observed_reversed < coalesce(r.amount_before_paise, 0) + r.amount_paise then
    return jsonb_build_object('status', r.status, 'changed', false, 'reason', 'not_yet_visible');          -- the fetch does not show it yet: stay 'sent', fetch again
  end if;
  v_delta := v_new - t.reversed_paise;
  update payments.transfer set reversed_paise = v_new, version = version + 1, updated_at = now() where id = t.id returning * into t;
  if t.released_at is not null and v_delta > 0 then
    -- after a release the money came back from the linked account: the release entry must be posted first, then the recovery (D escrow / C payable)
    perform parties.transfer_post_rel(t.id);
    v_key := 'trfrev:' || r.id::text;
    perform ledger.post_entry(v_key, 'adjustment', 'posted', now(), 'transfer_reversal', r.id::text,
      jsonb_build_array(jsonb_build_object('account', 'pa_escrow_clearing', 'd', v_delta),
                        jsonb_build_object('account', 'seller_payable', 'owner_id', t.seller_id, 'c', v_delta)), v_sys);
  end if;
  if t.state in ('reversal_requested', 'created_on_hold', 'partially_reversed') then
    v_back := case when t.reversed_paise >= t.amount_paise then 'reversed' else 'partially_reversed' end;
    perform parties.transfer_set_state(t.id, v_back, 'reversal_confirmed', jsonb_build_object('reversal_id', r.id, 'reversed_paise', v_new));
  elsif t.state in ('released', 'settled') and t.reversed_paise >= t.amount_paise then
    perform parties.transfer_set_state(t.id, 'reversed', 'reversal_confirmed', jsonb_build_object('reversal_id', r.id, 'reversed_paise', v_new));
  else
    perform parties.transfer_sync_hold(t.shipment_id);
  end if;
  update payments.transfer_reversal set status = 'confirmed', pa_reversal_id = coalesce(p_pa_reversal_id, pa_reversal_id), ledger_key = v_key,
         updated_at = now(), version = version + 1 where id = r.id;
  perform payments.provider_action_resolve('trfrev:' || r.id::text, 'done', p_pa_reversal_id, p_code);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (null, 'system', 'payments.transfer.reversal_confirmed', 'payments.transfer', t.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('reversal_id', r.id, 'amount_paise', v_delta, 'after_release', t.released_at is not null));
  return jsonb_build_object('status', 'confirmed', 'changed', true, 'reversed_paise', v_new);
end $$;

-- ===== RESTORE (compensation, B6 item 13) =====
create function api.transfer_restore_candidates(p_limit int default 20) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare r record; v_out jsonb := '[]'::jsonb;
begin
  if p_limit is null or p_limit not between 1 and 200 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  for r in
    select v.id, v.transfer_id, v.amount_paise, v.ledger_key, v.refund_id
      from payments.transfer_reversal v join payments.refund f on f.id = v.refund_id
     where v.purpose = 'refund' and v.status = 'confirmed' and f.status = 'failed'
       and (v.restored_at is null or exists (select 1 from payments.transfer n where n.restored_from_reversal = v.id and n.state = 'planned'))
     order by v.updated_at limit p_limit
  loop
    if r.ledger_key is not null then
      -- the money already came back to Korza after a release: restoring it is a finance decision, never automatic
      perform parties.transfer_attention(r.transfer_id, 'restore_needs_finance', 'a reversal after a release, refund failed');
    else
      v_out := v_out || jsonb_build_object('reversal_id', r.id, 'transfer_id', r.transfer_id, 'amount_paise', r.amount_paise);
    end if;
  end loop;
  return v_out;
end $$;

create function api.transfer_restore_begin(p_reversal_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_old uuid; o payments.transfer%rowtype; r payments.transfer_reversal%rowtype; n payments.transfer%rowtype; v_act jsonb;
begin
  if p_reversal_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select x.transfer_id into v_old from payments.transfer_reversal x where x.id = p_reversal_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  o := parties.transfer_lock(v_old);
  select * into r from payments.transfer_reversal x where x.id = p_reversal_id for update;
  if r.status <> 'confirmed' or r.purpose <> 'refund' or r.ledger_key is not null then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  select * into n from payments.transfer x where x.restored_from_reversal = r.id;
  if not found then
    insert into payments.transfer (intent_id, order_id, shipment_id, seller_id, destination_account_id, amount_paise, topup_paise, plan_net_paise, attempt_no, kind, restored_from_reversal)
    values (o.intent_id, o.order_id, o.shipment_id, o.seller_id, o.destination_account_id, r.amount_paise, 0, r.amount_paise, o.attempt_no, 'restore', r.id)
    returning * into n;
    perform parties.transfer_log(n.id, 'planned', null, 'planned', jsonb_build_object('restore_of', o.id, 'reversal_id', r.id));
    update payments.transfer_reversal set restored_at = now(), updated_at = now() where id = r.id;
  end if;
  v_act := payments.provider_action_intend('restore_' || r.id::text, 'tx', 'razorpay');
  return jsonb_build_object('transfer_id', n.id, 'account', n.destination_account_id, 'amount_paise', n.amount_paise, 'wire_key', v_act ->> 'wire_key',
                            'action_status', v_act ->> 'status', 'state', n.state, 'reversal_id', r.id);
end $$;

create function api.transfer_restore_result(p_transfer_id uuid, p_outcome text, p_pa_transfer_id text default null, p_code text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare t payments.transfer%rowtype;
begin
  if p_outcome is null or p_outcome not in ('done', 'failed', 'unknown') or (p_pa_transfer_id is not null and p_pa_transfer_id !~ '^[A-Za-z0-9_]{3,64}$')
     or (p_code is not null and p_code !~ '^[A-Za-z0-9_:]{1,100}$') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  t := parties.transfer_lock(p_transfer_id);
  if t.kind <> 'restore' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if p_outcome = 'done' and t.state = 'planned' then
    update payments.transfer set pa_transfer_id = p_pa_transfer_id where id = t.id and pa_transfer_id is null;
    perform parties.transfer_set_state(t.id, 'created_on_hold', 'restored', '{}'::jsonb);
    perform payments.provider_action_resolve('restore_' || t.restored_from_reversal::text, 'done', p_pa_transfer_id, p_code);
    return jsonb_build_object('state', 'created_on_hold', 'changed', true);
  elsif p_outcome = 'failed' then
    perform payments.provider_action_resolve('restore_' || t.restored_from_reversal::text, 'failed', null, p_code);
    perform parties.transfer_set_state(t.id, 'failed', 'restore_failed', jsonb_build_object('code', p_code));
    perform parties.transfer_attention(t.id, 'restore_needs_finance', coalesce(p_code, 'the restoring direct transfer failed'));
    return jsonb_build_object('state', 'failed', 'changed', true);
  end if;
  if p_outcome = 'unknown' then perform payments.provider_action_resolve('restore_' || t.restored_from_reversal::text, 'unknown', null, p_code); end if;
  return jsonb_build_object('state', t.state, 'changed', false);
end $$;

-- ===== ADMIN (finance desk; the existing keys, AAL2 through has_permission) =====
create function api.admin_transfer_retry_release(p_transfer_id uuid, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('settlement.prepare'); v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); t payments.transfer%rowtype;
begin
  if v_reason is null or char_length(v_reason) not between 3 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  t := parties.transfer_lock(p_transfer_id);
  if t.state not in ('created_on_hold', 'partially_reversed', 'release_requested') or t.attention in ('converse_guard', 'amount_mismatch', 'destination_mismatch') then
    raise exception 'invalid_state' using errcode = 'P0001';                  -- those flags are decided by a person on the provider's facts, not retried
  end if;
  update payments.transfer set attention = null, attention_detail = null, attention_at = null, release_attempts = 0, version = version + 1, updated_at = now() where id = t.id;
  perform parties.transfer_log(t.id, 'retry_release', t.state, t.state, jsonb_build_object('by', v_uid));
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_maker', 'payments.transfer.retry_release', 'payments.transfer', t.id::text, nullif(current_setting('app.request_id', true), ''),
          v_reason, jsonb_build_object('attention', t.attention, 'attempts', t.release_attempts), jsonb_build_object('attention', null, 'attempts', 0));
  return jsonb_build_object('transfer_id', t.id, 'state', t.state);
end $$;

create function api.admin_transfer_ack(p_transfer_id uuid, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('settlement.prepare'); v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); t payments.transfer%rowtype;
begin
  if v_reason is null or char_length(v_reason) not between 3 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  t := parties.transfer_lock(p_transfer_id);
  if t.attention is null then return jsonb_build_object('transfer_id', t.id, 'changed', false); end if;
  if t.state = 'unknown' then raise exception 'invalid_state' using errcode = 'P0001'; end if;      -- an unknown outcome is resolved by the provider's answer first
  update payments.transfer set attention = null, attention_detail = null, attention_at = null, version = version + 1, updated_at = now() where id = t.id;
  perform parties.transfer_log(t.id, 'attention_ack', t.state, t.state, jsonb_build_object('by', v_uid, 'code', t.attention));
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_maker', 'payments.transfer.attention_ack', 'payments.transfer', t.id::text, nullif(current_setting('app.request_id', true), ''),
          v_reason, jsonb_build_object('attention', t.attention), jsonb_build_object('attention', null));
  return jsonb_build_object('transfer_id', t.id, 'changed', true);
end $$;

-- cancel is legal only while the transfer was never created at the provider (state planned); a created one is reversed through the refund path
create function api.admin_transfer_cancel(p_transfer_id uuid, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := parties.require_finance('settlement.prepare'); v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); t payments.transfer%rowtype;
begin
  if v_reason is null or char_length(v_reason) not between 3 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  t := parties.transfer_lock(p_transfer_id);
  if t.state = 'cancelled' then return jsonb_build_object('transfer_id', t.id, 'state', 'cancelled', 'changed', false); end if;
  if t.state <> 'planned' or exists (select 1 from payments.payment_attempt a where a.intent_id = t.intent_id and a.status = 'captured') then
    raise exception 'invalid_state' using errcode = 'P0001';     -- the payment was captured: the provider may hold this transfer; it must be observed, then reversed
  end if;
  perform parties.transfer_set_state(t.id, 'cancelled', 'cancelled', jsonb_build_object('by', v_uid));
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_maker', 'payments.transfer.cancel', 'payments.transfer', t.id::text, nullif(current_setting('app.request_id', true), ''),
          v_reason, jsonb_build_object('state', 'planned'), jsonb_build_object('state', 'cancelled'));
  return jsonb_build_object('transfer_id', t.id, 'state', 'cancelled', 'changed', true);
end $$;

-- ===== api.admin_payments_overview: 0192 text; `transfers` is now real =====
create or replace function api.admin_payments_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_held jsonb; v_held_total bigint; v_held_n int; v_disputes jsonb; v_tr jsonb; v_tr_n int; v_att_n int;
        v_hold_days int := coalesce(payments.cfg_int('payments.hold_alert_days', 20, 1, 365), 20);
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

  -- transfers that are not finished: attention first, then the oldest
  select count(*)::int into v_tr_n from payments.transfer t where t.state not in ('settled', 'reversed', 'cancelled');
  select count(*)::int into v_att_n from payments.transfer t where t.attention is not null;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'shipment_id', x.shipment_id, 'order_no', x.order_no, 'seller_id', x.seller_id, 'seller_name', x.seller_name, 'kind', x.kind,
           'state', x.state, 'amount_paise', x.amount_paise, 'topup_paise', x.topup_paise, 'reversed_paise', x.reversed_paise,
           'attention', x.attention, 'attention_detail', x.attention_detail, 'release_attempts', x.release_attempts,
           'age_days', floor(extract(epoch from (now() - x.created_at)) / 86400)::int,
           'hold_alert', x.state in ('created_on_hold', 'partially_reversed') and x.created_at < now() - make_interval(days => v_hold_days),
           'eligible_at', x.settlement_eligible_at,
           'blockers', case when x.state in ('created_on_hold', 'partially_reversed') and x.settlement_eligible_at is not null
                            then to_jsonb(parties.release_blockers(x.shipment_id)) else '[]'::jsonb end,
           'can_cancel', x.state = 'planned', 'can_retry', x.state in ('created_on_hold', 'partially_reversed', 'release_requested')
                                                         and coalesce(x.attention, '') not in ('converse_guard', 'amount_mismatch', 'destination_mismatch'))
         order by (x.attention is null), x.created_at, x.id), '[]'::jsonb)
    into v_tr
    from (select t.*, o.order_no, sh.settlement_eligible_at, (select s.display_name from parties.seller s where s.id = t.seller_id) as seller_name
            from payments.transfer t
            left join oms.shipment sh on sh.id = t.shipment_id
            left join oms."order" o on o.id = t.order_id
           where t.state not in ('settled', 'reversed', 'cancelled')
           order by (t.attention is null), t.created_at, t.id limit 100) x;

  return jsonb_build_object(
    'held', jsonb_build_object('total_paise', v_held_total, 'count', v_held_n, 'items', v_held),
    'disputes', v_disputes,
    'transfers', jsonb_build_object('available', true, 'open_count', v_tr_n, 'attention_count', v_att_n, 'hold_alert_days', v_hold_days, 'items', v_tr),
    -- S6 (0193) has its own read functions (api.admin_recon_*); this key stays an extension point for the desk
    'recon', jsonb_build_object('available', false));
end $$;

-- ===== ownership, grants =====
alter function parties.ledger_entry_status(text)                                 owner to postgres;
alter function parties.transfer_lock(uuid)                                       owner to postgres;
alter function parties.transfer_attention(uuid, text, text, text)                owner to postgres;
alter function parties.shipment_owed_paise(uuid)                                 owner to postgres;
alter function parties.shipment_delivery_credit_paise(uuid)                      owner to postgres;
alter function parties.transfer_ensure_rel_entry(uuid, text)                     owner to postgres;
alter function parties.transfer_post_rel(uuid)                                   owner to postgres;
alter function parties.transfer_mark_settled(uuid)                               owner to postgres;
revoke all on function parties.ledger_entry_status(text), parties.transfer_lock(uuid), parties.transfer_attention(uuid, text, text, text),
  parties.shipment_owed_paise(uuid), parties.shipment_delivery_credit_paise(uuid), parties.transfer_ensure_rel_entry(uuid, text), parties.transfer_post_rel(uuid),
  parties.transfer_mark_settled(uuid) from public, anon, authenticated, service_role;

alter function api.transfer_release_candidates(int)                              owner to postgres;
alter function api.transfer_release_begin(uuid)                                  owner to postgres;
alter function api.transfer_release_result(uuid, text, text)                     owner to postgres;
alter function api.transfer_topup_result(uuid, text, text, text)                 owner to postgres;
alter function api.transfer_apply_observation(uuid, jsonb)                       owner to postgres;
alter function api.transfer_apply_event(text, text, text, jsonb)                 owner to postgres;
alter function api.transfer_poll_list(int)                                       owner to postgres;
alter function api.refund_reversal_prepare(uuid)                                 owner to postgres;
alter function api.transfer_reversal_list(int)                                   owner to postgres;
alter function api.transfer_reversal_send(uuid, bigint)                          owner to postgres;
alter function api.transfer_reversal_result(uuid, text, bigint, text, text)      owner to postgres;
alter function api.transfer_restore_candidates(int)                              owner to postgres;
alter function api.transfer_restore_begin(uuid)                                  owner to postgres;
alter function api.transfer_restore_result(uuid, text, text, text)               owner to postgres;
revoke all on function api.transfer_release_candidates(int), api.transfer_release_begin(uuid), api.transfer_release_result(uuid, text, text),
  api.transfer_topup_result(uuid, text, text, text), api.transfer_apply_observation(uuid, jsonb), api.transfer_apply_event(text, text, text, jsonb),
  api.transfer_poll_list(int), api.refund_reversal_prepare(uuid), api.transfer_reversal_list(int), api.transfer_reversal_send(uuid, bigint),
  api.transfer_reversal_result(uuid, text, bigint, text, text), api.transfer_restore_candidates(int), api.transfer_restore_begin(uuid),
  api.transfer_restore_result(uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function api.transfer_release_candidates(int), api.transfer_release_begin(uuid), api.transfer_release_result(uuid, text, text),
  api.transfer_topup_result(uuid, text, text, text), api.transfer_apply_observation(uuid, jsonb), api.transfer_apply_event(text, text, text, jsonb),
  api.transfer_poll_list(int), api.refund_reversal_prepare(uuid), api.transfer_reversal_list(int), api.transfer_reversal_send(uuid, bigint),
  api.transfer_reversal_result(uuid, text, bigint, text, text), api.transfer_restore_candidates(int), api.transfer_restore_begin(uuid),
  api.transfer_restore_result(uuid, text, text, text) to r_worker, postgres;

revoke all on function api.admin_transfer_retry_release(uuid, text), api.admin_transfer_ack(uuid, text), api.admin_transfer_cancel(uuid, text) from public, anon, service_role;
grant execute on function api.admin_transfer_retry_release(uuid, text), api.admin_transfer_ack(uuid, text), api.admin_transfer_cancel(uuid, text) to authenticated;
