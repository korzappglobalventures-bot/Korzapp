-- 0087_grievance_workbench
-- Source: docs/03-PRD.md section 8 (grievance register, 48 h acknowledge / one month resolve); docs/DBSCHEMA.md section 19
-- (support.grievance), 4.6 (oms.transition, machine 'grievance'), 29.1 (C-92, which corrects C-66). Depends on 0005
-- (grievance.manage), 0014 (grievance edges), 0066 (support.grievance), 0040 (api.has_permission needs AAL2), 0002
-- (audit.audit_log), 0010 (platform.emit_outbox_event).
--
-- WHAT THIS ADDS (staff side of the grievance register; the customer side is 0066)
--   oms.transition   six new edges for machine 'grievance' (0014 had only received>acknowledged>investigating>resolved):
--                    reject and escalate from every open state, and escalated back to investigating / resolved.
--                    Every edge needs grievance.manage; reject, escalate, resolve and escalated>investigating need a reason.
--   api.grievance_queue(status, scope, limit, after)   open grievances ordered by resolve_due_at, with overdue flags. No name or contact.
--   api.grievance_detail(id)                           the full row incl. complainant name and contact (P2) + the status trail.
--                                                      VOLATILE on purpose: it writes an audit row on every view (a read of personal data).
--   api.grievance_acknowledge / _investigate / _resolve / _reject / _escalate (id, version, ...)
--                                                      one internal core (support.grievance_transition) follows DBSCHEMA 4.6: lock, stale_version,
--                                                      edge in oms.transition (illegal_transition), permission, reason, update + version, audit, outbox.
-- The clocks (acknowledge_due_at, resolve_due_at) are never touched: they were fixed at intake.
-- NOT built: the complainant's copy (copy_sent_at stays null: no real email / SMS path until DLT and MSG91), attachments,
-- assignment to a named colleague, an SLA breach sweeper.
set lock_timeout = '5s';

-- ===== edges =====
insert into oms.transition (machine, from_state, to_state, delivery_mode, required_permission, requires_reason, guard) values
  ('grievance','received',     'rejected',     '*','grievance.manage', true,  null),
  ('grievance','acknowledged', 'rejected',     '*','grievance.manage', true,  null),
  ('grievance','investigating','rejected',     '*','grievance.manage', true,  null),
  ('grievance','escalated',    'rejected',     '*','grievance.manage', true,  null),
  ('grievance','received',     'escalated',    '*','grievance.manage', true,  null),
  ('grievance','acknowledged', 'escalated',    '*','grievance.manage', true,  null),
  ('grievance','investigating','escalated',    '*','grievance.manage', true,  null),
  ('grievance','escalated',    'investigating','*','grievance.manage', true,  null),
  ('grievance','escalated',    'resolved',     '*','grievance.manage', true,  null)
on conflict (machine, from_state, to_state, delivery_mode) do nothing;

-- ===== internal core (never exposed) =====
create function support.grievance_transition(p_id uuid, p_version int, p_to text, p_text text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  g support.grievance%rowtype;
  e oms.transition%rowtype;
  v_text text := nullif(btrim(coalesce(p_text, '')), '');
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('grievance.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_id is null or p_version is null or p_to is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if v_text is not null and char_length(v_text) > 4000 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'text'; end if;
  select * into g from support.grievance where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if g.version <> p_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  select * into e from oms.transition
   where machine = 'grievance' and from_state = g.status and to_state = p_to and delivery_mode = '*';
  if not found then raise exception 'illegal_transition' using errcode = 'P0001', detail = g.status || '>' || p_to; end if;
  if e.required_permission is not null and not (select api.has_permission(e.required_permission)) then
    raise exception 'forbidden' using errcode = 'P0001'; end if;
  if e.requires_reason and v_text is null then raise exception 'reason_required' using errcode = 'P0001'; end if;

  update support.grievance
     set status = p_to, version = version + 1, handled_by = v_uid,
         acknowledged_at = case when p_to = 'acknowledged' then now() else acknowledged_at end,
         resolved_at = case when p_to in ('resolved','rejected') then now() else resolved_at end,
         resolution = case when p_to in ('resolved','rejected') then v_text else resolution end
   where id = g.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'staff', 'support.grievance.status', 'support.grievance', g.id::text, v_text,
          nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', g.status, 'version', g.version), jsonb_build_object('status', p_to, 'version', g.version + 1));
  perform platform.emit_outbox_event('grievance', g.id::text, 'grievance.status_changed',
    jsonb_build_object('grievance_id', g.id, 'from', g.status, 'to', p_to), v_uid);
  return jsonb_build_object('id', g.id, 'status', p_to, 'version', g.version + 1);
end $$;
revoke all on function support.grievance_transition(uuid, int, text, text) from public, anon, authenticated, service_role;

-- ===== the five actions =====
create function api.grievance_acknowledge(p_id uuid, p_version int) returns jsonb
language sql security definer set search_path = '' as $$ select support.grievance_transition(p_id, p_version, 'acknowledged', null) $$;
-- p_reason is required only when coming back from 'escalated' (the edge says so)
create function api.grievance_investigate(p_id uuid, p_version int, p_reason text default null) returns jsonb
language sql security definer set search_path = '' as $$ select support.grievance_transition(p_id, p_version, 'investigating', p_reason) $$;
create function api.grievance_resolve(p_id uuid, p_version int, p_resolution text) returns jsonb
language sql security definer set search_path = '' as $$ select support.grievance_transition(p_id, p_version, 'resolved', p_resolution) $$;
create function api.grievance_reject(p_id uuid, p_version int, p_reason text) returns jsonb
language sql security definer set search_path = '' as $$ select support.grievance_transition(p_id, p_version, 'rejected', p_reason) $$;
create function api.grievance_escalate(p_id uuid, p_version int, p_reason text) returns jsonb
language sql security definer set search_path = '' as $$ select support.grievance_transition(p_id, p_version, 'escalated', p_reason) $$;

-- ===== queue: {items, next}; no name, contact or description (P2 stays on the detail view, which is audited) =====
-- p_status null = every open state (received, acknowledged, investigating, escalated); p_scope all | overdue.
create function api.grievance_queue(p_status text default null, p_scope text default 'all', p_limit int default 25, p_after jsonb default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_limit int; v_ts timestamptz; v_aid uuid; v_items jsonb; v_n int; v_next jsonb; v_more boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('grievance.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_status is not null and p_status not in ('received','acknowledged','investigating','escalated','resolved','rejected') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'status'; end if;
  if p_scope is null or p_scope not in ('all','overdue') then raise exception 'invalid_input' using errcode = 'P0001', detail = 'scope'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin v_ts := (p_after ->> 'resolve_due_at')::timestamptz; v_aid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_ts is null or v_aid is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  with q as (
    select g.* from support.grievance g
     where ((p_status is null and g.status not in ('resolved','rejected')) or g.status = p_status)
       and (p_scope = 'all'
            or (g.status not in ('resolved','rejected')
                and ((g.acknowledged_at is null and g.acknowledge_due_at < now()) or g.resolve_due_at < now())))
  ), page as (
    select * from q where p_after is null or (resolve_due_at, id) > (v_ts, v_aid)
     order by resolve_due_at, id limit v_limit + 1
  ), shown as (select * from page order by resolve_due_at, id limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'grievance_no', s.grievance_no, 'status', s.status, 'version', s.version,
           'against_type', s.against_type, 'source', s.source,
           'received_at', s.received_at, 'acknowledged_at', s.acknowledged_at, 'resolved_at', s.resolved_at,
           'acknowledge_due_at', s.acknowledge_due_at, 'resolve_due_at', s.resolve_due_at,
           'ack_overdue', s.acknowledged_at is null and s.status = 'received' and s.acknowledge_due_at < now(),
           'resolve_overdue', s.status not in ('resolved','rejected') and s.resolve_due_at < now())
           order by s.resolve_due_at, s.id), '[]'::jsonb),
         count(*), (select count(*) from page) > v_limit
    into v_items, v_n, v_more from shown s;
  if v_more then
    v_next := jsonb_build_object('resolve_due_at', v_items -> (v_n - 1) ->> 'resolve_due_at', 'id', v_items -> (v_n - 1) ->> 'id');
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next);
end $$;

-- ===== detail: volatile, one audit row per view =====
create function api.grievance_detail(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  g support.grievance%rowtype; v_order text; v_seller text; v_next jsonb; v_trail jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('grievance.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select * into g from support.grievance where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id)
  values (v_uid, 'staff', 'support.grievance.view', 'support.grievance', g.id::text, nullif(current_setting('app.request_id', true), ''));
  select o.order_no into v_order from oms."order" o where o.id = g.order_id;
  select s.display_name into v_seller from parties.seller s where s.id = g.seller_id;
  select coalesce(jsonb_agg(jsonb_build_object('to', t.to_state, 'requires_reason', t.requires_reason) order by t.to_state), '[]'::jsonb)
    into v_next from oms.transition t
   where t.machine = 'grievance' and t.from_state = g.status and t.delivery_mode = '*';
  select coalesce(jsonb_agg(jsonb_build_object('at', a.at, 'actor_id', a.actor_id, 'from', a.before ->> 'status',
           'to', a.after ->> 'status', 'reason', a.reason) order by a.at, a.id), '[]'::jsonb)
    into v_trail from audit.audit_log a
   where a.action = 'support.grievance.status' and a.target_type = 'support.grievance' and a.target_id = g.id::text;
  return jsonb_build_object(
    'id', g.id, 'grievance_no', g.grievance_no, 'status', g.status, 'version', g.version,
    'complainant_name', g.complainant_name, 'complainant_contact', g.complainant_contact,
    'registered', g.complainant_id is not null,
    'against_type', g.against_type, 'source', g.source, 'nch_reference', g.nch_reference,
    'seller_name', v_seller, 'order_no', v_order, 'description', g.description,
    'received_at', g.received_at, 'acknowledged_at', g.acknowledged_at, 'resolved_at', g.resolved_at,
    'acknowledge_due_at', g.acknowledge_due_at, 'resolve_due_at', g.resolve_due_at,
    'ack_overdue', g.acknowledged_at is null and g.status = 'received' and g.acknowledge_due_at < now(),
    'resolve_overdue', g.status not in ('resolved','rejected') and g.resolve_due_at < now(),
    'copy_sent_at', g.copy_sent_at, 'resolution', g.resolution, 'handled_by', g.handled_by,
    'next', v_next, 'trail', v_trail);
end $$;

-- ===== privileges: signed-in only; the permission check inside decides the rest =====
revoke all on function api.grievance_acknowledge(uuid, int)        from public, anon, service_role;
revoke all on function api.grievance_investigate(uuid, int, text)  from public, anon, service_role;
revoke all on function api.grievance_resolve(uuid, int, text)      from public, anon, service_role;
revoke all on function api.grievance_reject(uuid, int, text)       from public, anon, service_role;
revoke all on function api.grievance_escalate(uuid, int, text)     from public, anon, service_role;
revoke all on function api.grievance_queue(text, text, int, jsonb) from public, anon, service_role;
revoke all on function api.grievance_detail(uuid)                  from public, anon, service_role;
grant execute on function api.grievance_acknowledge(uuid, int)        to authenticated;
grant execute on function api.grievance_investigate(uuid, int, text)  to authenticated;
grant execute on function api.grievance_resolve(uuid, int, text)      to authenticated;
grant execute on function api.grievance_reject(uuid, int, text)       to authenticated;
grant execute on function api.grievance_escalate(uuid, int, text)     to authenticated;
grant execute on function api.grievance_queue(text, text, int, jsonb) to authenticated;
grant execute on function api.grievance_detail(uuid)                  to authenticated;
