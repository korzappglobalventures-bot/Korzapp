-- 0134_returns_claims
-- Source: docs/RETURNS-PLAN.md section 3.2 (qc_failed_claim edges), 3.5 A.4 (cost allocation), 6.2 slice R3; DBSCHEMA C-138 (this entry), C-136 (R2).
-- Depends on 0132 (returns.issue_refund, qc_failed_claim), 0014 (promise_payout_expense account), 0010 (ledger.post_entry).
--
-- SLICE R3 (the part that has an answer today): a failed quality check is no longer a dead end.
--   * A staff member with the new key claims.decide (super_admin, ops_admin; AAL2 through api.has_permission) decides a return in qc_failed_claim:
--       refund  the customer is paid first (the same returns.issue_refund as R2, so the same line amounts, reversal posting, refund and credit note),
--               and the staff member names who bears the loss: 'seller' (the reversal stands: the seller keeps the loss) or 'platform' (Korza gives it
--               back: D promise_payout_expense / C seller_payable for what the seller lost, refund minus the commission already reversed).
--       deny    refund_denied, terminal, with a reason the customer is shown (the customer can use the grievance form, which exists).
--     The decision is one insert-only row per return (returns.claim). Both reason fields are 3 to 300 characters. A repeat of the same decision replays.
--   * Cost allocation beyond these two choices is [TBD, client] (the PRD's cost-bearer table is missing, PHASES section 15 #65); a third value is refused.
--   * The approver rule is [TBD, client] (PHASES section 15 #67): one person with claims.decide decides; the amount is bounded by the line values
--     (never discretionary), every decision writes an event row and an outbox event. A band or a second approver is a later row, not a code change.
--   * Seller: sees the decision, who bears the loss and the reason on their return page; a seller notification (return_update) is written.
-- NOT built: a customer dispute object and a staff dispute desk (the grievance system covers a customer who disagrees), a seller-side claim form for
-- damage that happens after the check, staff-started goodwill refunds with two approvers, the failed-delivery return, abuse flags.
-- Error codes (SQLSTATE P0001): not_authenticated, forbidden, invalid_input, reason_required, not_found, invalid_state.
set lock_timeout = '5s';

insert into identity.permission (role_id, code)
select r.id, k.code
  from identity.role r
  join (values ('super_admin', 'claims.decide'), ('ops_admin', 'claims.decide')) k(role_code, code) on k.role_code = r.code
on conflict do nothing;

create table returns.claim (
  return_id    uuid        primary key references returns.return_request(id),
  decision     text        not null check (decision in ('refund', 'deny')),
  cost_bearer  text        check (cost_bearer in ('seller', 'platform')),
  reason       text        not null check (char_length(reason) between 3 and 300),
  decided_by   uuid        not null,
  created_at   timestamptz not null default now(),
  check ((decision = 'refund') = (cost_bearer is not null))
);
create trigger claim_append_only before update or delete on returns.claim for each row execute function returns.freeze();
alter table returns.claim enable row level security;
alter table returns.claim owner to r_returns;
revoke all on returns.claim from public, anon, authenticated, service_role;

insert into oms.transition (machine, from_state, to_state, delivery_mode, required_permission, requires_reason, guard) values
  ('return', 'qc_failed_claim', 'refunded',      '*', 'claims.decide', true, null),
  ('return', 'qc_failed_claim', 'refund_denied', '*', 'claims.decide', true, null)
on conflict do nothing;

create function returns.claim_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select (select jsonb_build_object('decision', c.decision, 'cost_bearer', c.cost_bearer, 'reason', c.reason, 'at', c.created_at)
            from returns.claim c where c.return_id = p_id)
$$;

create function api.admin_return_decide_claim(p_id uuid, p_decision text, p_cost_bearer text default null, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  r returns.return_request%rowtype; c returns.claim%rowtype; v_uid uuid := (select auth.uid()); v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_res jsonb; v_loss bigint; v_system constant uuid := '00000000-0000-7000-8000-000000000002';
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('claims.decide')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_decision is null or p_decision not in ('refund', 'deny')
     or (p_decision = 'refund' and (p_cost_bearer is null or p_cost_bearer not in ('seller', 'platform')))
     or (p_decision = 'deny' and p_cost_bearer is not null) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if v_reason is null or char_length(v_reason) < 3 then raise exception 'reason_required' using errcode = 'P0001'; end if;
  if char_length(v_reason) > 300 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from returns.return_request where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into c from returns.claim where return_id = r.id;
  if found then
    if c.decision = p_decision and c.cost_bearer is not distinct from p_cost_bearer then
      return jsonb_build_object('return_id', r.id, 'status', r.status, 'decision', c.decision, 'duplicate', true);
    end if;
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'already decided';
  end if;
  if r.status <> 'qc_failed_claim' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'return is ' || r.status; end if;

  insert into returns.claim (return_id, decision, cost_bearer, reason, decided_by) values (r.id, p_decision, p_cost_bearer, v_reason, v_uid);
  if p_decision = 'refund' then
    v_res := returns.issue_refund(r.id, 'staff', v_reason);
    if coalesce((v_res ->> 'manual_required')::boolean, false) then
      raise exception 'invalid_state' using errcode = 'P0001', detail = 'cash order: refund by hand is not built';   -- rolls the claim row back
    end if;
    if p_cost_bearer = 'platform' then
      select coalesce(sum(l.line_refund_paise - l.commission_reversed_paise), 0)::bigint into v_loss from returns.return_line l where l.return_id = r.id;
      if v_loss > 0 then
        perform ledger.post_entry('return_claim_absorb:' || r.id::text, 'adjustment', 'posted', now(), 'return', r.id::text,
          jsonb_build_array(jsonb_build_object('account', 'promise_payout_expense', 'd', v_loss),
                            jsonb_build_object('account', 'seller_payable', 'owner_id', r.seller_id, 'c', v_loss)), v_system);
      end if;
    end if;
  else
    perform returns.step(r.id, 'refund_denied', 'staff', v_reason);
    update returns.return_request set decision_reason = v_reason, decided_by = v_uid, decided_at = now() where id = r.id;
  end if;
  perform returns.notify_seller(r.seller_id, 'return_update', r.id, 'claim:' || r.id::text);
  return jsonb_build_object('return_id', r.id, 'status', (select status from returns.return_request where id = r.id), 'decision', p_decision, 'duplicate', false);
end $$;

-- the three read functions of R2, each with the same text plus the keys of R3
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
    'decision_reason', case when r.status in ('pickup_rejected', 'refund_denied') then r.decision_reason end,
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
    'claim', returns.claim_json(r.id),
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
    'can_decide_claim', r.status = 'qc_failed_claim' and (select api.has_permission('claims.decide')),
    'claim', returns.claim_json(r.id),
    'qc', returns.qc_json(r.id), 'refund', returns.refund_json(r.id, true),
    'lines', returns.lines_json(r.id), 'events', returns.events_json(r.id, true),
    'photos', (select coalesce(jsonb_agg(e.storage_path order by e.created_at, e.id), '[]'::jsonb) from returns.return_evidence e where e.return_id = r.id));
end $$;


revoke all on function returns.claim_json(uuid) from public, anon, authenticated, service_role;
revoke all on function api.admin_return_decide_claim(uuid, text, text, text) from public, anon, service_role;
grant execute on function api.admin_return_decide_claim(uuid, text, text, text) to authenticated;
