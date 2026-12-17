-- 0199_payments_transfers
-- Source: docs/RAZORPAY-PLAN.md B1, B3 (parity rule), B6 items 1, 2, 6, 10, 12, C1 to C3, G1, J "S5"; docs/DBSCHEMA.md 29.1 (C-195).
-- Depends on 0010 (ledger), 0012 / 0184 (payments, approved_cfg, model_approved), 0118 / 0162 / 0174 (parties.finance_on_delivered, LATEST text is 0174),
-- 0170 (provider_action), 0175 (shipment_hold, payout_held_paise, release_blockers), 0192 (release_blockers latest text, open_dispute), 0193 (recon_known_transfer).
--
-- NO RAZORPAY CALL EXISTS HERE and nothing in this file can make one. This is slice S5, part 1 of 2: the transfer table with its state machine, the plan
-- (one shared net function), the release policy and the hold marker. Part 2 (0200) holds the flows the worker drives (release, reversal, observation,
-- restore) and the admin reads.
--
-- 1. SHARED NET   parties.shipment_net_parts(shipment): sales (commission base), platform-funded part, commission, delivery fee, the part of the fee that is the
--                 seller's, and seller_net = sales + seller fee - commission. parties.finance_on_delivered (0174 text) now READS it, so the number the books credit
--                 to seller_payable at delivery and the number transfer_plan sends to Razorpay come from ONE function (plan B3 "parity rule"). Only the three
--                 inline sums changed; every posting line is the 0174 text.
-- 2. TABLES       payments.transfer (one row per shipment, kind order; kind restore for a compensation), payments.transfer_event (insert-only evidence),
--                 payments.transfer_reversal (one row per reversal ask: a refund, or the release excess). Guard trigger: the legal-transition table of C2, the
--                 fixed columns, reversed_paise only grows, pa_transfer_id is set once. No client grant, RLS on.
-- 3. PLAN         parties.transfer_plan(order): per prepaid shipment amount = seller_net - platform-funded part (what the customer actually paid toward it; the
--                 platform part is paid by a direct transfer at release, B6 item 1), none below payments.transfer.min_paise or at zero (dust stays in
--                 seller_payable), cap payments.max_transfers_per_order, sum never above the captured amount, every destination from
--                 parties.seller_linked_account (null when S4 has not built payments.linked_account yet). api.payment_order_transfers registers the rows
--                 (state planned) for one provider-order attempt and returns the transfers[] the Edge Function sends, ONLY when the approved row payments.model
--                 is 'route'; otherwise {model:none}. The snapshot goes into payment_intent.split_details.
-- 4. HOLD MARKER  payments.shipment_hold is kept in step (written once the shipment is delivered, state mapped from the transfer state), and
--                 parties.payout_held_paise (the single reader) also counts a delivered shipment's transfer that has no marker yet, so a lag or a failure of the
--                 marker can never open the manual rail to held money.
-- 5. RELEASE POLICY  one rule function parties.release_block_policy() decides the two debatable blockers: an OPEN GRIEVANCE blocks release only when the approved
--                 row payments.release.block_on_grievance is true (no row = does not block); a REJECTED but not closed return (pickup_rejected) blocks release
--                 until it closes, with an optional end date payments.release.rejected_return_max_days (no row = blocks until closed).
--                 parties.release_blockers is replaced from its LATEST text (0192) and used by the eligibility sweep AND the release.
-- 6. RECON        parties.recon_known_transfer (0193 placeholder) now looks the transfer up; the trffee: posting of 0193 starts working for our transfers.
--
-- Config (nothing seeded; developer defaults are technical values): payments.transfer.min_paise default 100 (Razorpay's published minimum is read as
-- 100 paise [UNVERIFIED], plan B6 item 10), payments.max_transfers_per_order none (no row = no cap), payments.transfer.planned_cancel_days default 5,
-- payments.release.block_on_grievance, payments.release.rejected_return_max_days. Kill switch payments.release.disabled (seeded OFF).
-- Error codes (P0001): invalid_input, not_found, invalid_state.
set lock_timeout = '5s';

-- ===== 0. kill switch (off) =====
insert into platform.feature_flag (key, description, kind, enabled, rollout_pct, updated_by, version) values
  ('payments.release.disabled', 'Stops the release of held seller money to linked accounts. Money keeps holding; nothing is paid early. Orders, refunds and reversals are not changed.',
   'kill_switch', false, 100, '00000000-0000-0000-0000-000000000000', 0)
on conflict (key) do nothing;

-- ===== 1. the one net function =====
create function parties.shipment_net_parts(p_shipment_id uuid)
returns table (sales_paise bigint, platform_paise bigint, commission_paise bigint, fee_paise bigint, fee_seller_paise bigint, seller_net_paise bigint)
language sql stable security definer set search_path = '' as $$
  select m.sales, m.plat, m.comm, s.delivery_fee_paise::bigint,
         (case when s.delivery_mode = 'HYPERLOCAL' then 0 else s.delivery_fee_paise end)::bigint,
         (m.sales + (case when s.delivery_mode = 'HYPERLOCAL' then 0 else s.delivery_fee_paise end) - m.comm)::bigint
    from oms.shipment s
   cross join lateral (
     select coalesce(sum(i.commission_base_paise), 0)::bigint as sales,
            coalesce(sum(i.discount_platform_paise), 0)::bigint as plat,
            coalesce(sum(pricing.commission_paise(i.commission_base_paise, i.commission_rate_bps, i.commission_rounding)), 0)::bigint as comm
       from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id where si.shipment_id = s.id) m
   where s.id = p_shipment_id
$$;

-- ===== 2. tables =====
create table payments.transfer (
  id                         uuid primary key default gen_random_uuid(),
  intent_id                  uuid not null references payments.payment_intent(id) on delete restrict,
  order_id                   uuid not null,                                       -- ref: oms.order(id) (no FK)
  shipment_id                uuid not null,                                       -- ref: oms.shipment(id) (no FK)
  seller_id                  uuid not null,                                       -- ref: parties.seller(id) (no FK)
  destination_account_id     text not null check (length(destination_account_id) between 3 and 64),   -- snapshot of the linked account id, no FK (S4 builds that table)
  amount_paise               bigint not null check (amount_paise > 0),            -- what goes to Razorpay on hold
  topup_paise                bigint not null default 0 check (topup_paise >= 0),  -- platform-funded part, a direct transfer at release (B6 item 1)
  plan_net_paise             bigint not null,                                     -- parties.shipment_net_parts.seller_net at planning = amount + topup (parity target)
  attempt_no                 int not null default 1,
  kind                       text not null default 'order' check (kind in ('order', 'restore')),
  restored_from_reversal     uuid,
  state                      text not null default 'planned' check (state in (
                               'planned', 'created_on_hold', 'release_requested', 'released', 'settled', 'reversal_requested',
                               'partially_reversed', 'reversed', 'failed', 'cancelled', 'unknown')),
  pa_transfer_id             text unique check (pa_transfer_id is null or length(pa_transfer_id) between 3 and 64),
  pa_settlement_status       text check (pa_settlement_status is null or length(pa_settlement_status) <= 20),
  pa_recipient_settlement_id text check (pa_recipient_settlement_id is null or length(pa_recipient_settlement_id) <= 64),
  reversed_paise             bigint not null default 0 check (reversed_paise >= 0 and reversed_paise <= amount_paise),
  released_at                timestamptz,
  settled_at                 timestamptz,
  bank_account_id            uuid,                                                -- the verified bank account in force when the release was requested (C2)
  release_attempts           int not null default 0,
  topup_done_at              timestamptz,
  attention                  text check (attention is null or attention in (
                               'converse_guard', 'parity_mismatch', 'release_failed', 'transfer_failed', 'amount_mismatch', 'destination_mismatch',
                               'destination_changed', 'hold_reverted', 'reversal_outside', 'reversal_impossible', 'reversal_drift',
                               'restore_needs_finance', 'unknown_outcome')),
  attention_detail           text check (attention_detail is null or length(attention_detail) <= 300),
  attention_at               timestamptz,
  alert_hold_at              timestamptz,
  alert_stuck_at             timestamptz,
  last_observed_at           timestamptz,
  version                    int not null default 0,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  check (plan_net_paise = amount_paise + topup_paise or kind = 'restore'),
  check ((attention is null) = (attention_at is null))
);
create unique index transfer_one_order_row_uq on payments.transfer (shipment_id) where kind = 'order' and state <> 'cancelled';
create unique index transfer_restore_uq on payments.transfer (restored_from_reversal) where restored_from_reversal is not null;
create index transfer_intent_idx on payments.transfer (intent_id);
create index transfer_seller_idx on payments.transfer (seller_id);
create index transfer_live_idx on payments.transfer (state, created_at) where state not in ('settled', 'reversed', 'cancelled');
create index transfer_attention_idx on payments.transfer (attention_at) where attention is not null;

create table payments.transfer_event (
  id          bigint generated always as identity primary key,
  transfer_id uuid not null references payments.transfer(id) on delete restrict,
  kind        text not null check (kind ~ '^[a-z_]{1,40}$'),
  from_state  text,
  to_state    text,
  detail      jsonb not null default '{}'::jsonb,
  at          timestamptz not null default now()
);
create index transfer_event_idx on payments.transfer_event (transfer_id, id);

create table payments.transfer_reversal (
  id                   uuid primary key default gen_random_uuid(),       -- the "action id" of the plan (trfrev:{id})
  transfer_id          uuid not null references payments.transfer(id) on delete restrict,
  refund_id            uuid,                                              -- ref: payments.refund(id) (no FK); null for the release excess
  purpose              text not null check (purpose in ('refund', 'release_excess')),
  amount_paise         bigint not null check (amount_paise > 0),
  status               text not null default 'planned' check (status in ('planned', 'sent', 'confirmed', 'impossible', 'failed')),
  amount_before_paise  bigint,                                            -- amount_reversed at the provider seen right before the call (never reverse blind)
  pa_reversal_id       text check (pa_reversal_id is null or length(pa_reversal_id) <= 64),
  failure_code         text check (failure_code is null or length(failure_code) <= 100),
  ledger_key           text,
  restored_at          timestamptz,                                       -- the compensation (restore) was started
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  version              int not null default 0,
  check ((purpose = 'refund') = (refund_id is not null))
);
create unique index transfer_reversal_refund_uq on payments.transfer_reversal (transfer_id, refund_id) where refund_id is not null;
create unique index transfer_reversal_excess_open_uq on payments.transfer_reversal (transfer_id) where purpose = 'release_excess' and status in ('planned', 'sent');
create unique index transfer_reversal_one_sent_uq on payments.transfer_reversal (transfer_id) where status = 'sent';
create index transfer_reversal_open_idx on payments.transfer_reversal (created_at) where status in ('planned', 'sent');

-- the legal moves of plan C2 (a same-state write is a no-op and always allowed)
create function payments.transfer_state_ok(p_from text, p_to text) returns boolean
language sql immutable set search_path = '' as $$
  select p_from = p_to or (p_from, p_to) in (
    ('planned', 'created_on_hold'), ('planned', 'cancelled'), ('planned', 'unknown'), ('planned', 'failed'),
    ('created_on_hold', 'release_requested'), ('created_on_hold', 'reversal_requested'), ('created_on_hold', 'partially_reversed'),
    ('created_on_hold', 'reversed'), ('created_on_hold', 'unknown'), ('created_on_hold', 'failed'),
    ('release_requested', 'released'), ('release_requested', 'settled'), ('release_requested', 'unknown'), ('release_requested', 'failed'),
    ('released', 'settled'), ('released', 'reversed'), ('released', 'unknown'), ('released', 'failed'),
    ('settled', 'reversed'),
    ('reversal_requested', 'created_on_hold'), ('reversal_requested', 'partially_reversed'), ('reversal_requested', 'reversed'),
    ('reversal_requested', 'unknown'), ('reversal_requested', 'failed'),
    ('partially_reversed', 'release_requested'), ('partially_reversed', 'reversal_requested'), ('partially_reversed', 'reversed'),
    ('partially_reversed', 'unknown'), ('partially_reversed', 'failed'),
    ('unknown', 'created_on_hold'), ('unknown', 'partially_reversed'), ('unknown', 'released'), ('unknown', 'settled'),
    ('unknown', 'reversed'), ('unknown', 'failed'))
$$;

create function payments.tg_transfer_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'append_only: delete on payments.transfer' using errcode = 'P0001'; end if;
  if new.id <> old.id or new.intent_id <> old.intent_id or new.order_id <> old.order_id or new.shipment_id <> old.shipment_id
     or new.seller_id <> old.seller_id or new.kind <> old.kind or new.created_at <> old.created_at
     or new.restored_from_reversal is distinct from old.restored_from_reversal then
    raise exception 'append_only: identity columns of a transfer never change' using errcode = 'P0001';
  end if;
  if old.state <> 'planned' and (new.amount_paise <> old.amount_paise or new.topup_paise <> old.topup_paise or new.plan_net_paise <> old.plan_net_paise
                                  or new.destination_account_id <> old.destination_account_id) then
    raise exception 'append_only: amount and destination are fixed once the transfer left planned' using errcode = 'P0001';
  end if;
  if old.pa_transfer_id is not null and new.pa_transfer_id is distinct from old.pa_transfer_id then
    raise exception 'append_only: pa_transfer_id is set once' using errcode = 'P0001';
  end if;
  if new.reversed_paise < old.reversed_paise then raise exception 'append_only: reversed_paise only grows' using errcode = 'P0001'; end if;
  if not payments.transfer_state_ok(old.state, new.state) then
    raise exception 'invalid_state: transfer % to %', old.state, new.state using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger transfer_guard before update or delete on payments.transfer for each row execute function payments.tg_transfer_guard();

create function payments.tg_transfer_evidence_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'append_only: % on %.%', tg_op, tg_table_schema, tg_table_name using errcode = 'P0001';
end $$;
create trigger transfer_event_guard before update or delete on payments.transfer_event for each row execute function payments.tg_transfer_evidence_guard();
create trigger transfer_event_no_truncate before truncate on payments.transfer_event for each statement execute function payments.tg_transfer_evidence_guard();
create trigger transfer_reversal_no_delete before delete on payments.transfer_reversal for each row execute function payments.tg_transfer_evidence_guard();

alter table payments.transfer          enable row level security;
alter table payments.transfer_event    enable row level security;
alter table payments.transfer_reversal enable row level security;
alter table payments.transfer          owner to r_payments;
alter table payments.transfer_event    owner to r_payments;
alter table payments.transfer_reversal owner to r_payments;
alter function payments.transfer_state_ok(text, text)  owner to r_payments;
alter function payments.tg_transfer_guard()            owner to r_payments;
alter function payments.tg_transfer_evidence_guard()   owner to r_payments;
revoke all on payments.transfer, payments.transfer_event, payments.transfer_reversal from public, anon, authenticated, service_role;
revoke all on function payments.transfer_state_ok(text, text), payments.tg_transfer_guard(), payments.tg_transfer_evidence_guard() from public, anon, authenticated, service_role;
grant execute on function payments.transfer_state_ok(text, text) to postgres;

-- ===== 3. helpers =====
create function parties.seller_linked_account(p_seller_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v text;
begin
  -- payments.linked_account comes from S4 (0197); the guard keeps this function safe on a database that lacks it
  if p_seller_id is null or to_regclass('payments.linked_account') is null then return null; end if;
  execute 'select a.pa_account_id from payments.linked_account a where a.seller_id = $1 and a.state = ''activated'' limit 1' into v using p_seller_id;
  return v;
exception when undefined_column or undefined_table then
  return null;
end $$;

create function payments.model_is_route() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (v #>> '{}') = 'route' from (select payments.approved_cfg('payments.model') as v) x where jsonb_typeof(v) = 'string'), false)
$$;

-- an approved numeric config row, or null (no default): used for the two keys the plan leaves without a value
create function parties.payments_cfg_opt_int(p_key text, p_min int, p_max int) returns int
language sql stable security definer set search_path = '' as $$
  select (v #>> '{}')::int from (select payments.approved_cfg(p_key) as v) x
   where jsonb_typeof(v) = 'number' and (v #>> '{}') ~ '^[0-9]{1,9}$' and (v #>> '{}')::bigint between p_min and p_max
$$;

create function parties.transfer_log(p_id uuid, p_kind text, p_from text, p_to text, p_detail jsonb default '{}'::jsonb) returns void
language sql volatile security definer set search_path = '' as $$
  insert into payments.transfer_event (transfer_id, kind, from_state, to_state, detail) values (p_id, p_kind, p_from, p_to, coalesce(p_detail, '{}'::jsonb))
$$;

-- the marker of 0175 follows the transfers of one shipment: written once the shipment is delivered, so the seller's payable (credited at delivery) and the
-- held money move together; the invariant check never sees held money without a payable
create function parties.transfer_sync_hold(p_shipment_id uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_deliv boolean; v_hold bigint; v_any_settled boolean; v_state text; v_amt bigint; v_seller uuid; v_n int;
begin
  select count(*)::int, max(t.seller_id::text)::uuid into v_n, v_seller from payments.transfer t where t.shipment_id = p_shipment_id and t.state <> 'cancelled';
  if v_n = 0 then return; end if;                                           -- no transfer: a marker (if any) is not ours to touch
  v_deliv := exists (select 1 from oms.shipment s where s.id = p_shipment_id and s.status in ('delivered', 'picked_up_by_customer', 'settlement_eligible'));
  if not v_deliv then
    delete from payments.shipment_hold where shipment_id = p_shipment_id;
    return;
  end if;
  select coalesce(sum(greatest(t.amount_paise - t.reversed_paise, 0)), 0)::bigint,
         coalesce(bool_or(t.state = 'settled'), false),
         case when bool_or(t.state = 'unknown') then 'unknown' when bool_or(t.state = 'failed') then 'failed'
              when bool_or(t.state = 'reversal_requested') then 'reversing' when bool_or(t.state = 'release_requested') then 'release_intended'
              when bool_or(t.state = 'released') then 'released' when bool_or(t.state = 'partially_reversed') then 'partially_reversed'
              when bool_or(t.state = 'created_on_hold') then 'held' end
    into v_hold, v_any_settled, v_state
    from payments.transfer t
   where t.shipment_id = p_shipment_id and t.state in ('created_on_hold', 'release_requested', 'released', 'reversal_requested', 'partially_reversed', 'unknown', 'failed');
  if v_state is not null and v_hold > 0 then
    v_amt := v_hold;
  else
    v_state := case when exists (select 1 from payments.transfer t where t.shipment_id = p_shipment_id and t.state = 'settled') then 'settled'
                    when exists (select 1 from payments.transfer t where t.shipment_id = p_shipment_id and t.state = 'reversed') then 'reversed'
                    else null end;
    if v_state is null then delete from payments.shipment_hold where shipment_id = p_shipment_id; return; end if;
    select max(t.amount_paise)::bigint into v_amt from payments.transfer t where t.shipment_id = p_shipment_id and t.state in ('settled', 'reversed');
  end if;
  insert into payments.shipment_hold (shipment_id, seller_id, amount_paise, state)
  values (p_shipment_id, v_seller, v_amt, v_state)
  on conflict (shipment_id) do update set amount_paise = excluded.amount_paise, state = excluded.state, updated_at = now(), version = payments.shipment_hold.version + 1;
end $$;

-- the one writer of a transfer's state (the caller holds the row lock); an illegal move is refused by the guard trigger
create function parties.transfer_set_state(p_id uuid, p_to text, p_kind text, p_detail jsonb default '{}'::jsonb) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare t payments.transfer%rowtype;
begin
  select * into t from payments.transfer where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if t.state = p_to then return; end if;
  update payments.transfer set state = p_to, version = version + 1, updated_at = now() where id = p_id;
  perform parties.transfer_log(p_id, p_kind, t.state, p_to, p_detail);
  perform parties.transfer_sync_hold(t.shipment_id);
end $$;

-- ===== 4. parties.payout_held_paise: 0175 text + transfers of a delivered shipment that have no marker yet =====
create or replace function parties.payout_held_paise(p_seller_id uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select ((select coalesce(sum(h.amount_paise), 0) from payments.shipment_hold h where h.seller_id = p_seller_id and h.state not in ('settled', 'reversed'))
        + (select coalesce(sum(greatest(t.amount_paise - t.reversed_paise, 0)), 0)
             from payments.transfer t join oms.shipment s on s.id = t.shipment_id
            where t.seller_id = p_seller_id
              and t.state in ('created_on_hold', 'release_requested', 'released', 'reversal_requested', 'partially_reversed', 'unknown', 'failed')
              and s.status in ('delivered', 'picked_up_by_customer', 'settlement_eligible')
              and not exists (select 1 from payments.shipment_hold h where h.shipment_id = t.shipment_id)))::bigint
$$;

-- ===== 5. the release policy (one place) and release_blockers (0192 text with the policy) =====
create function parties.release_block_policy() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'block_on_grievance', coalesce((select (v #>> '{}') = 'true' from (select payments.approved_cfg('payments.release.block_on_grievance') as v) x
                                     where jsonb_typeof(v) = 'boolean'), false),
    'block_on_rejected_return', true,
    'rejected_return_max_days', parties.payments_cfg_opt_int('payments.release.rejected_return_max_days', 1, 3650))
$$;

create or replace function parties.release_blockers(p_shipment_id uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare s oms.shipment%rowtype; v_b text[] := '{}'; v_pol jsonb := parties.release_block_policy(); v_max int := (parties.release_block_policy() ->> 'rejected_return_max_days')::int;
begin
  select * into s from oms.shipment x where x.id = p_shipment_id;
  if not found then return array['no_shipment']; end if;
  if s.status not in ('delivered', 'picked_up_by_customer', 'settlement_eligible') then v_b := v_b || 'not_delivered'::text; end if;
  if exists (select 1 from returns.return_request r
              where r.shipment_id = s.id
                and r.status not in ('refunded', 'return_cancelled', 'not_returnable', 'refund_denied', 'pickup_rejected')) then
    v_b := v_b || 'open_return'::text;
  end if;
  -- 0199: a REJECTED return that staff can still overrule is not closed; it blocks until it closes (optional end date by config)
  if (v_pol ->> 'block_on_rejected_return')::boolean
     and exists (select 1 from returns.return_request r
                  where r.shipment_id = s.id and r.status = 'pickup_rejected'
                    and (v_max is null or coalesce(r.decided_at, r.created_at) > now() - make_interval(days => v_max))) then
    v_b := v_b || 'rejected_return'::text;
  end if;
  if exists (select 1 from payments.refund f
              where f.status in ('initiated', 'pending', 'manual')
                and (f.shipment_id = s.id or f.return_id in (select r.id from returns.return_request r where r.shipment_id = s.id))) then
    v_b := v_b || 'open_refund'::text;
  end if;
  -- 0199: an open grievance blocks only when the approved row says so (no row = it does not)
  if (v_pol ->> 'block_on_grievance')::boolean
     and exists (select 1 from support.grievance g where g.order_id = s.order_id and g.status not in ('resolved', 'rejected')) then
    v_b := v_b || 'open_grievance'::text;
  end if;
  if exists (select 1 from payments.dispute d where d.order_id = s.order_id and d.status in ('open', 'under_review')) then
    v_b := v_b || 'open_dispute'::text;
  end if;
  return v_b;
end $$;

-- ===== 6. parties.finance_on_delivered: 0174 text; the three sums and the seller's fee part come from parties.shipment_net_parts (the one net function) =====
CREATE OR REPLACE FUNCTION parties.finance_on_delivered()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s oms.shipment%rowtype; o oms."order"%rowtype; v_sales bigint; v_plat bigint; v_comm bigint; v_actor uuid; v_fee bigint; v_fee_seller bigint;
  v_key text; v_status text;
begin
  if new.to_status not in ('delivered', 'picked_up_by_customer') then return null; end if;
  select * into s from oms.shipment where id = new.shipment_id;
  if not found then return null; end if;
  select * into o from oms."order" where id = s.order_id;
  v_actor := coalesce(new.actor_id, '00000000-0000-7000-8000-000000000001'::uuid);
  -- 0199: ONE net function (the transfer plan reads the same one). v_sales is the commission BASE (net paid + the platform-funded part of a coupon),
  -- v_plat that platform-funded part, v_comm the commission, v_fee the delivery fee, v_fee_seller the part of the fee that is the seller's.
  select p.sales_paise, p.platform_paise, p.commission_paise, p.fee_seller_paise
    into v_sales, v_plat, v_comm, v_fee_seller
    from parties.shipment_net_parts(s.id) p;
  v_sales := coalesce(v_sales, 0); v_plat := coalesce(v_plat, 0); v_comm := coalesce(v_comm, 0);
  v_fee := s.delivery_fee_paise;   -- 0118: a prepaid fee was captured with the order, so it leaves the customer liability and reaches the seller (no commission on it)
  -- 0174: the delivery fee of a HYPERLOCAL shipment is the PLATFORM's (the seller does not deliver; Korza pays the rider partner). It is credited to
  -- delivery_fee_revenue instead of seller_payable. SELF keeps the 0118 rule: the fee reaches the seller.
  v_fee_seller := coalesce(v_fee_seller, case when s.delivery_mode = 'HYPERLOCAL' then 0 else v_fee end);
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
    -- 0162: the seller took the customer's cash for the NET price; the platform owes the seller the part of the discount it funded
    if v_plat > 0 then
      perform ledger.post_entry('cod_promo:' || s.id::text, 'adjustment', 'posted', now(), 'shipment', s.id::text,
        jsonb_build_array(jsonb_build_object('account', 'promo_expense', 'd', v_plat),
                          jsonb_build_object('account', 'seller_payable', 'owner_id', s.seller_id, 'c', v_plat)), v_actor);
    end if;
  else
    if v_sales + v_fee > 0 then
      perform ledger.ensure_customer_account(o.customer_id);
      perform ledger.post_entry('delivered:' || s.id::text, 'sale', 'posted', now(), 'shipment', s.id::text,
        (select jsonb_agg(l) from (
           select jsonb_build_object('account', 'customer_order_liability', 'owner_id', o.customer_id, 'd', v_sales + v_fee - v_plat) as l where v_sales + v_fee - v_plat > 0
           union all select jsonb_build_object('account', 'promo_expense', 'd', v_plat) where v_plat > 0
           union all select jsonb_build_object('account', 'seller_payable', 'owner_id', s.seller_id, 'c', v_sales + v_fee_seller - v_comm) where v_sales + v_fee_seller - v_comm > 0
           union all select jsonb_build_object('account', 'commission_revenue', 'c', v_comm) where v_comm > 0
           union all select jsonb_build_object('account', 'delivery_fee_revenue', 'c', v_fee - v_fee_seller) where v_fee - v_fee_seller > 0) q), v_actor);
    end if;
    -- 0199: the hold marker follows the delivery (best effort: payout_held_paise also counts a transfer that has no marker)
    begin
      perform parties.transfer_sync_hold(s.id);
    exception when others then
      null;
    end;
  end if;
  return null;
end $function$;

-- ===== 7. the plan =====
create function parties.transfer_plan(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r record; v_items jsonb := '[]'::jsonb; v_skipped jsonb := '[]'::jsonb; v_captured bigint; v_total bigint := 0; v_acct text;
  v_amt bigint; v_top bigint; v_n int := 0;
  v_min bigint := coalesce(parties.payments_cfg_opt_int('payments.transfer.min_paise', 1, 100000000), 100);
  v_max int := parties.payments_cfg_opt_int('payments.max_transfers_per_order', 1, 1000);
begin
  select i.amount_paise into v_captured from payments.payment_intent i where i.order_id = p_order_id and i.method = 'prepaid' order by i.created_at desc limit 1;
  if v_captured is null then return jsonb_build_object('ok', false, 'reason', 'no_intent'); end if;
  for r in
    select s.id as shipment_id, s.seller_id, p.platform_paise, p.seller_net_paise
      from oms.shipment s cross join lateral parties.shipment_net_parts(s.id) p
     where s.order_id = p_order_id and s.payment_method = 'prepaid' and s.status not in ('cancelled', 'capacity_rejected', 'payment_failed')
     order by s.id
  loop
    -- what the customer paid toward this shipment: the seller's net less the platform-funded part, which is paid by a direct transfer at release (B6 item 1)
    v_top := least(r.platform_paise, greatest(r.seller_net_paise, 0));
    v_amt := r.seller_net_paise - v_top;
    if v_amt <= 0 or v_amt < v_min then
      v_skipped := v_skipped || jsonb_build_object('shipment_id', r.shipment_id, 'reason', 'dust', 'net_paise', r.seller_net_paise);   -- stays in seller_payable (B6 item 10)
      continue;
    end if;
    v_acct := parties.seller_linked_account(r.seller_id);
    if v_acct is null then
      return jsonb_build_object('ok', false, 'reason', 'seller_not_linked', 'seller_id', r.seller_id, 'shipment_id', r.shipment_id);
    end if;
    v_items := v_items || jsonb_build_object('shipment_id', r.shipment_id, 'seller_id', r.seller_id, 'account', v_acct,
                                             'amount_paise', v_amt, 'topup_paise', v_top, 'plan_net_paise', r.seller_net_paise);
    v_total := v_total + v_amt;
    v_n := v_n + 1;
  end loop;
  if v_max is not null and v_n > v_max then
    return jsonb_build_object('ok', false, 'reason', 'max_transfers', 'count', v_n, 'max', v_max);
  end if;
  if v_total > v_captured then
    return jsonb_build_object('ok', false, 'reason', 'sum_exceeds_captured', 'total_paise', v_total, 'captured_paise', v_captured);
  end if;
  return jsonb_build_object('ok', true, 'items', v_items, 'skipped', v_skipped, 'total_paise', v_total, 'captured_paise', v_captured);
end $$;

-- the Edge Function create-payment-order asks here before it creates a provider order (service role only)
create function api.payment_order_transfers(p_intent_id uuid, p_attempt_no int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_pi payments.payment_intent%rowtype; v_plan jsonb; v_it jsonb; v_t payments.transfer%rowtype; v_out jsonb := '[]'::jsonb; v_keep uuid[] := '{}';
  v_attached text;
begin
  if p_intent_id is null or p_attempt_no is null or p_attempt_no < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into v_pi from payments.payment_intent i where i.id = p_intent_id for update;                 -- lock order: intent first
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_pi.pa_provider <> 'razorpay' or not payments.model_is_route() then return jsonb_build_object('model', 'none'); end if;
  if v_pi.status not in ('created', 'pending') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  v_plan := parties.transfer_plan(v_pi.order_id);
  if not (v_plan ->> 'ok')::boolean then return jsonb_build_object('model', 'route', 'ok', false, 'reason', v_plan ->> 'reason'); end if;
  for v_it in select * from jsonb_array_elements(v_plan -> 'items') loop
    select * into v_t from payments.transfer t where t.shipment_id = (v_it ->> 'shipment_id')::uuid and t.kind = 'order' and t.state <> 'cancelled';
    if found then
      if v_t.state <> 'planned' then
        return jsonb_build_object('model', 'route', 'ok', false, 'reason', 'transfer_exists');           -- money is already moving for this shipment
      end if;
      update payments.transfer set destination_account_id = v_it ->> 'account', amount_paise = (v_it ->> 'amount_paise')::bigint,
             topup_paise = (v_it ->> 'topup_paise')::bigint, plan_net_paise = (v_it ->> 'plan_net_paise')::bigint, attempt_no = p_attempt_no,
             intent_id = v_pi.id, updated_at = now(), version = version + 1
       where id = v_t.id returning * into v_t;
    else
      insert into payments.transfer (intent_id, order_id, shipment_id, seller_id, destination_account_id, amount_paise, topup_paise, plan_net_paise, attempt_no)
      values (v_pi.id, v_pi.order_id, (v_it ->> 'shipment_id')::uuid, (v_it ->> 'seller_id')::uuid, v_it ->> 'account', (v_it ->> 'amount_paise')::bigint,
              (v_it ->> 'topup_paise')::bigint, (v_it ->> 'plan_net_paise')::bigint, p_attempt_no)
      returning * into v_t;
      perform parties.transfer_log(v_t.id, 'planned', null, 'planned', jsonb_build_object('attempt_no', p_attempt_no));
    end if;
    v_keep := v_keep || v_t.id;
    v_out := v_out || jsonb_build_object('transfer_id', v_t.id, 'shipment_id', v_t.shipment_id, 'account', v_t.destination_account_id, 'amount_paise', v_t.amount_paise);
  end loop;
  -- a planned row that the plan no longer contains (a shipment cancelled meanwhile, or now below the minimum) is cancelled
  update payments.transfer set state = 'cancelled', version = version + 1, updated_at = now()
   where order_id = v_pi.order_id and kind = 'order' and state = 'planned' and not (id = any (v_keep));
  v_attached := case when (v_pi.split_details ->> 'attempt_no')::int is not distinct from p_attempt_no then v_pi.split_details ->> 'attached_order' end;
  -- the provider order was built from the previous plan: if the plan changed since (a shipment cancelled, an amount moved), that order's transfers are
  -- wrong, so it is no longer 'attached' and the Edge Function creates a new attempt instead of reusing it
  if v_attached is not null and (v_pi.split_details -> 'transfers') is distinct from v_out then v_attached := null; end if;
  update payments.payment_intent set split_details = jsonb_build_object('model', 'route', 'attempt_no', p_attempt_no, 'transfers', v_out,
                                                                          'attached_order', v_attached)
   where id = v_pi.id;
  return jsonb_build_object('model', 'route', 'ok', true, 'attached_order', v_attached, 'transfers', v_out);
end $$;

create function api.payment_order_transfers_attached(p_intent_id uuid, p_provider_order_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_intent_id is null or p_provider_order_id is null or p_provider_order_id !~ '^[A-Za-z0-9_]{1,64}$' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  update payments.payment_intent set split_details = coalesce(split_details, '{}'::jsonb) || jsonb_build_object('attached_order', p_provider_order_id)
   where id = p_intent_id and split_details ->> 'model' = 'route';
end $$;

-- ===== 8. recon: a transfer row is known when it is ours =====
create or replace function parties.recon_known_transfer(p_entity_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from payments.transfer t where t.pa_transfer_id = p_entity_id)
$$;

-- ===== 9. sweeps: cancel a plan whose payment never came; one alert per aged or stuck transfer =====
create function parties.sweep_planned_transfers() returns int
language plpgsql volatile security definer set search_path = '' as $$
declare r record; v_n int := 0; v_days int := coalesce(parties.payments_cfg_opt_int('payments.transfer.planned_cancel_days', 4, 60), 5);
begin
  if not pg_try_advisory_xact_lock(hashtext('parties.sweep_planned_transfers')) then return 0; end if;
  for r in
    select t.id from payments.transfer t join payments.payment_intent i on i.id = t.intent_id
     where t.state = 'planned' and i.status in ('expired', 'failed') and i.created_at < now() - make_interval(days => v_days)
       and not exists (select 1 from payments.payment_attempt a where a.intent_id = i.id and a.status = 'captured')
     order by t.created_at limit 200
       for update of t skip locked
  loop
    perform parties.transfer_set_state(r.id, 'cancelled', 'cancelled', jsonb_build_object('why', 'payment_never_captured'));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create function parties.sweep_transfer_alerts() returns int
language plpgsql volatile security definer set search_path = '' as $$
declare r record; v_n int := 0;
  v_hold int := coalesce(payments.cfg_int('payments.hold_alert_days', 20, 1, 365), 20);
  v_stuck int := coalesce(payments.cfg_int('payments.release.stuck_days', 2, 1, 60), 2);
begin
  if not pg_try_advisory_xact_lock(hashtext('parties.sweep_transfer_alerts')) then return 0; end if;
  for r in
    select t.id, t.shipment_id, t.amount_paise, t.created_at from payments.transfer t
     where t.state in ('created_on_hold', 'partially_reversed') and t.alert_hold_at is null and t.created_at < now() - make_interval(days => v_hold)
     order by t.created_at limit 200 for update of t skip locked
  loop
    update payments.transfer set alert_hold_at = now() where id = r.id;
    perform platform.emit_outbox_event('payments', r.id::text, 'payments.transfer_hold_aged',
      jsonb_build_object('transfer_id', r.id, 'shipment_id', r.shipment_id, 'amount_paise', r.amount_paise, 'alert_days', v_hold, 'severity', 'high'), null);
    v_n := v_n + 1;
  end loop;
  for r in
    select t.id, t.shipment_id, t.amount_paise from payments.transfer t join oms.shipment s on s.id = t.shipment_id
     where t.state = 'created_on_hold' and t.alert_stuck_at is null and s.settlement_eligible_at is not null
       and s.settlement_eligible_at < now() - make_interval(days => v_stuck)
     order by s.settlement_eligible_at limit 200 for update of t skip locked
  loop
    update payments.transfer set alert_stuck_at = now() where id = r.id;
    perform platform.emit_outbox_event('payments', r.id::text, 'payments.transfer_release_stuck',
      jsonb_build_object('transfer_id', r.id, 'shipment_id', r.shipment_id, 'amount_paise', r.amount_paise, 'stuck_days', v_stuck, 'severity', 'high'), null);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ===== ownership, grants, schedule =====
alter function parties.shipment_net_parts(uuid)                          owner to postgres;
alter function parties.seller_linked_account(uuid)                       owner to postgres;
alter function payments.model_is_route()                                 owner to postgres;
alter function parties.payments_cfg_opt_int(text, int, int)              owner to postgres;
alter function parties.transfer_log(uuid, text, text, text, jsonb)       owner to postgres;
alter function parties.transfer_sync_hold(uuid)                          owner to postgres;
alter function parties.transfer_set_state(uuid, text, text, jsonb)       owner to postgres;
alter function parties.release_block_policy()                            owner to postgres;
alter function parties.transfer_plan(uuid)                               owner to postgres;
alter function parties.sweep_planned_transfers()                         owner to postgres;
alter function parties.sweep_transfer_alerts()                           owner to postgres;
revoke all on function parties.shipment_net_parts(uuid), parties.seller_linked_account(uuid), payments.model_is_route(), parties.payments_cfg_opt_int(text, int, int),
  parties.transfer_log(uuid, text, text, text, jsonb), parties.transfer_sync_hold(uuid), parties.transfer_set_state(uuid, text, text, jsonb),
  parties.release_block_policy(), parties.transfer_plan(uuid), parties.sweep_planned_transfers(), parties.sweep_transfer_alerts()
  from public, anon, authenticated, service_role;

alter function api.payment_order_transfers(uuid, int)                    owner to postgres;
alter function api.payment_order_transfers_attached(uuid, text)         owner to postgres;
revoke all on function api.payment_order_transfers(uuid, int), api.payment_order_transfers_attached(uuid, text) from public, anon, authenticated;
grant execute on function api.payment_order_transfers(uuid, int), api.payment_order_transfers_attached(uuid, text) to service_role, postgres;

select cron.schedule('payments-planned-transfers', '23 * * * *', $$select parties.sweep_planned_transfers()$$);
select cron.schedule('payments-transfer-alerts', '29 * * * *', $$select parties.sweep_transfer_alerts()$$);
