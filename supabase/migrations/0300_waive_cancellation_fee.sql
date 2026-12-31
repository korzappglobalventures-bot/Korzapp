-- 0300_waive_cancellation_fee (DBSCHEMA C-300; repeat-cancellation fee, forgive path; plan docs/CANCELLATION-FEE-PLAN.md)
-- api.admin_waive_cancellation_fee(fee, reason, key): staff forgive ONE owed fee. Only status 'owed' can be waived: an applied fee sits in the cash of a live order and a
-- collected fee is money already taken (both answer invalid_state). The customer then owes nothing for it (my_cancel_fee_debt and the next-order trigger read 'owed' only).
-- Gate: orders.override (draft: ops_admin and super_admin; AAL2 through has_permission). ONE person plus a required reason (3 to 500 characters), the same shape as the
-- order overrides (0240); no second approver. Writes oms.cancellation_fee.waived_by / waived_at / waive_reason, one audit row (cancellation_fee.waive), one outbox event
-- (cancellation_fee.waived). Idempotent per key. Replaces api.admin_cancellation_fees (0299 text) to return waived_at, waive_reason and can_waive.
-- A waived fee is NOT posted anywhere (no ledger entry existed for a COD fee). Needs 0297 and 0299. Error codes reused: not_authenticated, forbidden, invalid_input,
-- not_found, invalid_state. NOT BUILT: undo of a waiver, a second approver or a size limit (owner decision), a note to the customer.
set lock_timeout = '5s';

alter table oms.cancellation_fee add column waived_by uuid;
alter table oms.cancellation_fee add column waived_at timestamptz;
alter table oms.cancellation_fee add column waive_reason text;
alter table oms.cancellation_fee add constraint cancellation_fee_waived_check
  check ((status = 'waived') = (waived_at is not null)) not valid;     -- not valid: no row is waived before this migration, and the check still binds new writes

create function api.admin_waive_cancellation_fee(p_fee_id uuid, p_reason text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_replay jsonb; f oms.cancellation_fee%rowtype; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('orders.override')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_fee_id is null or p_idempotency_key is null or char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'admin_waive_cancellation_fee:' || v_uid::text;
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, sha256(convert_to(jsonb_build_object('f', p_fee_id, 'r', p_reason)::text, 'UTF8')));
  if v_replay is not null then return v_replay; end if;

  select * into f from oms.cancellation_fee where id = p_fee_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if f.status <> 'owed' then raise exception 'invalid_state' using errcode = 'P0001'; end if;

  update oms.cancellation_fee set status = 'waived', waived_by = v_uid, waived_at = now(), waive_reason = btrim(p_reason) where id = f.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'cancellation_fee.waive', 'oms.cancellation_fee', f.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', 'owed', 'amount_paise', f.amount_paise), jsonb_build_object('status', 'waived', 'reason', btrim(p_reason)));
  perform platform.emit_outbox_event('order', f.order_id::text, 'cancellation_fee.waived',
    jsonb_build_object('fee_id', f.id, 'order_id', f.order_id, 'amount_paise', f.amount_paise), v_uid);
  v_body := jsonb_build_object('fee_id', f.id, 'status', 'waived', 'amount_paise', f.amount_paise);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.admin_waive_cancellation_fee(uuid, text, text) from public, anon, service_role;
grant execute on function api.admin_waive_cancellation_fee(uuid, text, text) to authenticated;

create or replace function api.admin_cancellation_fees(p_status text default null, p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit    int := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_at       timestamptz;
  v_rid      uuid;
  v_items    jsonb;
  v_has_more boolean;
  v_sum      jsonb;
begin
  if not (select api.has_permission('orders.view')) then
    if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_status is not null and p_status not in ('owed', 'applied', 'collected', 'waived') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_after is not null and p_after <> 'null'::jsonb then
    begin v_at := (p_after ->> 'created_at')::timestamptz; v_rid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
  end if;

  select jsonb_build_object(
           'owed',      jsonb_build_object('count', count(*) filter (where status = 'owed'),      'paise', coalesce(sum(amount_paise) filter (where status = 'owed'), 0)::bigint),
           'applied',   jsonb_build_object('count', count(*) filter (where status = 'applied'),   'paise', coalesce(sum(amount_paise) filter (where status = 'applied'), 0)::bigint),
           'collected', jsonb_build_object('count', count(*) filter (where status = 'collected'), 'paise', coalesce(sum(amount_paise) filter (where status = 'collected'), 0)::bigint),
           'waived',    jsonb_build_object('count', count(*) filter (where status = 'waived'),    'paise', coalesce(sum(amount_paise) filter (where status = 'waived'), 0)::bigint),
           'oldest_owed_at', min(created_at) filter (where status = 'owed'))
    into v_sum from oms.cancellation_fee;

  with page as (
    select f.id, f.order_id, o.order_no, s.display_name as seller_name, f.amount_paise, f.status, f.created_at, f.applied_at, f.waived_at, f.waive_reason,
           co.id as carried_by_order_id, co.order_no as carried_by_order_no,
           row_number() over (order by f.created_at desc, f.id desc) as rn
      from oms.cancellation_fee f
      join oms."order" o on o.id = f.order_id
      join oms.shipment sh on sh.id = f.shipment_id
      left join parties.seller s on s.id = sh.seller_id
      left join oms.shipment ash on ash.id = f.applied_shipment_id
      left join oms."order" co on co.id = ash.order_id
     where (p_status is null or f.status = p_status)
       and (v_rid is null or (f.created_at, f.id) < (v_at, v_rid))
  )
  select
    (select coalesce(jsonb_agg(jsonb_build_object(
         'id', g.id, 'order_id', g.order_id, 'order_no', g.order_no, 'seller_name', g.seller_name, 'amount_paise', g.amount_paise,
         'status', g.status, 'created_at', g.created_at, 'applied_at', g.applied_at, 'waived_at', g.waived_at, 'waive_reason', g.waive_reason,
         'carried_by_order_id', g.carried_by_order_id, 'carried_by_order_no', g.carried_by_order_no) order by g.rn), '[]'::jsonb)
       from page g where g.rn <= v_limit),
    (select count(*) > v_limit from page where rn <= v_limit + 1)
    into v_items, v_has_more;

  return jsonb_build_object('summary', v_sum, 'items', v_items, 'has_more', coalesce(v_has_more, false),
                            'can_waive', (select api.has_permission('orders.override')));
end $$;
