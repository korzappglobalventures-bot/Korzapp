-- 0099_grievance_sla_assign
-- Source: docs/03-PRD.md section 8.1 (grievance officer: 48 h acknowledge, one month resolve), 455 ("grievance timers" are a scheduled job),
-- docs/05-system-design.md section 3 (support module), docs/DBSCHEMA.md 19 (support.grievance, sla_timer), 4.6 (oms.transition), 29.1 (C-102).
-- Depends on 0066 (support.grievance), 0076 (support schema, support.sla_timer), 0086 (the assignee-picker pattern), 0087 (the workbench RPCs this
-- file replaces: support.grievance_transition, api.grievance_queue, api.grievance_detail), 0002 (audit.audit_log), 0010 (platform.emit_outbox_event).
--
-- WHAT THIS ADDS
--   support.sla_breach            insert-only evidence that a statutory clock ran out. One row per (subject, kind), written once, never edited
--                                 or deleted (a trigger refuses both, and no role has a grant). subject_type allows 'grievance' and 'ticket' so
--                                 tickets can plug in later; NO ticket code is written here (their timers need approved SLA-hours config rows).
--   support.record_grievance_breaches(id | null, source)
--                                 the one recorder. Judges both clocks of a grievance by TIMESTAMPS, not by the status the row happens to have at
--                                 sweep time, inserts a breach row with `on conflict do nothing`, and only for a row it really inserted writes one
--                                 audit row (actor null, role 'system') and one outbox event (grievance.ack_overdue | grievance.resolve_overdue).
--   support.sweep_sla()           pg_cron every 5 minutes, guarded by an advisory lock; today it only calls the grievance recorder.
--   support.grievance_transition  REPLACED (text copied from 0087 on origin/main): after the audit row it calls the recorder for this one grievance,
--                                 in the same transaction, so a late acknowledge or a late close is recorded at the moment it happens and there is
--                                 no gap between sweeps.
--   support.grievance.assigned_to a nullable column, SEPARATE from handled_by (handled_by stays "the last person who acted" and is overwritten by
--                                 every transition; assigned_to is only ever written by api.grievance_assign).
--   api.grievance_assign(id, version, assignee)   null assignee unassigns; version check; same-value call is a no-op (a retry is harmless).
--   api.grievance_staff()         [{id, name}] active platform staff holding grievance.manage, for the picker (names only).
--   api.grievance_queue / api.grievance_detail    REPLACED (text copied from 0087): scopes mine, unassigned, breached; assigned_to, ack_breached,
--                                 resolve_breached per item, breached_count; the detail also lists the breach rows.
--
-- THE RULES THIS CODE APPLIES (PRD 8.1 states only "48 h acknowledge, 1 month resolve"; everything below is [VERIFY, counsel]; see C-102)
--   Acknowledge clock, due acknowledge_due_at. It runs while status = 'received' and stops when the grievance LEAVES 'received' by any edge
--   (acknowledge, reject or escalate: a direct reject or escalate is a response, not silence). The stop time is the first transition out of
--   'received' in audit.audit_log (action support.grievance.status, before.status = 'received'); acknowledged_at is NOT reinterpreted and is only a
--   fallback when no audit row exists. The stop time and the status it moved to are stored on the breach row.
--   Resolve clock, due resolve_due_at. It runs while the grievance is open and stops at resolved_at when status is resolved or rejected. An
--   ESCALATED grievance is still open: escalation is an internal hand-off, not an answer to the complainant, so the clock keeps running.
--   A clock is breached when it stopped strictly after its due time, or is still running and now() is past it. The due dates are read as stored and
--   never moved; no threshold, warning window or config row is added.
--   A grievance with no usable stop time (not 'received', no audit row, no acknowledged_at) is not judged: no row is better than a guessed row.
--
-- NOT built: any notification outside the admin queue (no push channel until DLT and MSG91 exist), a breach record for grievances that were already
-- closed late BEFORE this migration (the recorder judges running clocks and the grievance being moved, not history), the ticket sweeper.
set lock_timeout = '5s';

-- ===== support.sla_breach: write once, never edited =====
create table support.sla_breach (
  id                  bigint generated always as identity primary key,
  subject_type        text not null check (subject_type in ('grievance', 'ticket')),
  subject_id          text not null,
  kind                text not null,
  due_at              timestamptz not null,
  stopped_at          timestamptz,                     -- when the clock stopped; null = it was still running when the breach was recorded
  stopped_by_status   text,                            -- the status the grievance moved to when it stopped the clock; null while running
  status_at_detection text not null,                   -- the grievance status at the moment the recorder decided
  detected_at         timestamptz not null default now(),
  detected_by         text not null check (detected_by in ('sweeper', 'transition')),
  unique (subject_type, subject_id, kind),
  check ((subject_type = 'grievance' and kind in ('acknowledge', 'resolve'))
      or (subject_type = 'ticket' and kind in ('first_response', 'resolve'))),
  check ((stopped_at is null) = (stopped_by_status is null))
);
alter table support.sla_breach enable row level security;       -- no policy and no grant: read through api.* only
alter table support.sla_breach owner to r_support;
alter sequence support.sla_breach_id_seq owner to r_support;
revoke all on support.sla_breach from public, anon, authenticated, service_role;

create function support.tg_sla_breach_frozen() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'sla_breach_is_immutable' using errcode = 'P0001';
end $$;
revoke all on function support.tg_sla_breach_frozen() from public, anon, authenticated, service_role;
create trigger sla_breach_frozen_row before update or delete on support.sla_breach
  for each row execute function support.tg_sla_breach_frozen();
create trigger sla_breach_frozen_truncate before truncate on support.sla_breach
  for each statement execute function support.tg_sla_breach_frozen();

-- ===== assigned_to: separate from handled_by =====
alter table support.grievance add column assigned_to uuid references identity.user_profile(user_id);
create index on support.grievance (assigned_to) where assigned_to is not null and status not in ('resolved', 'rejected');

-- ===== the recorder =====
-- p_id null  = sweep mode: open grievances whose either due time has passed; rows another transaction holds are skipped (skip locked), so a
--              grievance being acknowledged right now is judged on its committed state next run, never on a half-seen one.
-- p_id given = judge this one grievance (the caller already holds its row lock): both clocks, running or stopped.
create function support.record_grievance_breaches(p_id uuid, p_source text) returns int
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  v_n int := 0;
begin
  if p_source not in ('sweeper', 'transition') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  for r in
    with g as (
      select x.* from support.grievance x
       where (p_id is not null and x.id = p_id)
          or (p_id is null and x.status not in ('resolved', 'rejected') and (x.acknowledge_due_at < now() or x.resolve_due_at < now()))
         for update skip locked
    ), ack as (
      select g.id, 'acknowledge'::text as kind, g.acknowledge_due_at as due_at,
             case when g.status = 'received' then null else coalesce(s.at, g.acknowledged_at) end as stopped_at,
             case when g.status = 'received' then null else coalesce(s.to_status, 'acknowledged') end as stopped_by,
             g.status
        from g
        left join lateral (
          select a.at, a.after ->> 'status' as to_status from audit.audit_log a
           where a.action = 'support.grievance.status' and a.target_type = 'support.grievance' and a.target_id = g.id::text
             and a.before ->> 'status' = 'received'
           order by a.at, a.id limit 1) s on true
       where case when g.status = 'received' then now() > g.acknowledge_due_at
                  else coalesce(s.at, g.acknowledged_at) > g.acknowledge_due_at end
    ), res as (
      select g.id, 'resolve'::text as kind, g.resolve_due_at as due_at,
             case when g.status in ('resolved', 'rejected') then g.resolved_at end as stopped_at,
             case when g.status in ('resolved', 'rejected') then g.status end as stopped_by,
             g.status
        from g
       where case when g.status in ('resolved', 'rejected') then g.resolved_at > g.resolve_due_at
                  else now() > g.resolve_due_at end
    ), due as (
      select * from ack union all select * from res
    )
    insert into support.sla_breach (subject_type, subject_id, kind, due_at, stopped_at, stopped_by_status, status_at_detection, detected_by)
    select 'grievance', d.id::text, d.kind, d.due_at, d.stopped_at, d.stopped_by, d.status, p_source from due d
    on conflict (subject_type, subject_id, kind) do nothing
    returning subject_id, kind, due_at, stopped_at, stopped_by_status, status_at_detection
  loop
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
    values (null, 'system', 'support.grievance.sla_breach', 'support.grievance', r.subject_id,
            nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('kind', r.kind, 'due_at', r.due_at, 'stopped_at', r.stopped_at,
                               'stopped_by_status', r.stopped_by_status, 'status_at_detection', r.status_at_detection));
    perform platform.emit_outbox_event('grievance', r.subject_id,
      case r.kind when 'acknowledge' then 'grievance.ack_overdue' else 'grievance.resolve_overdue' end,
      jsonb_build_object('grievance_id', r.subject_id, 'kind', r.kind, 'due_at', r.due_at), null);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function support.record_grievance_breaches(uuid, text) from public, anon, authenticated, service_role;

-- ===== the sweeper: advisory lock, then the recorder =====
create function support.sweep_sla() returns int
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not pg_try_advisory_xact_lock(hashtext('support.sweep_sla')) then return 0; end if;     -- another run is in progress
  return support.record_grievance_breaches(null, 'sweeper');
end $$;
revoke all on function support.sweep_sla() from public, anon, authenticated, service_role;
select cron.schedule('support-sla-sweep', '*/5 * * * *', $$select support.sweep_sla()$$);

-- ===== support.grievance_transition: REPLACED. Text of 0087 on origin/main, plus the recorder call after the audit row =====
create or replace function support.grievance_transition(p_id uuid, p_version int, p_to text, p_text text)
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
  perform support.record_grievance_breaches(g.id, 'transition');   -- 0099: a late stop is recorded in this same transaction
  perform platform.emit_outbox_event('grievance', g.id::text, 'grievance.status_changed',
    jsonb_build_object('grievance_id', g.id, 'from', g.status, 'to', p_to), v_uid);
  return jsonb_build_object('id', g.id, 'status', p_to, 'version', g.version + 1);
end $$;
revoke all on function support.grievance_transition(uuid, int, text, text) from public, anon, authenticated, service_role;

-- ===== who can be assigned: active profile, and an unrevoked role or an active PLATFORM membership holding grievance.manage =====
create function support.user_can_manage_grievances(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from identity.user_profile up where up.user_id = p_user and up.status = 'active')
     and (exists (select 1 from identity.user_role ur join identity.permission p on p.role_id = ur.role_id
                   where ur.user_id = p_user and ur.revoked_at is null and p.code = 'grievance.manage')
       or exists (select 1 from identity.staff_membership sm join identity.permission p on p.role_id = sm.role_id
                   where sm.user_id = p_user and sm.status = 'active' and sm.org_scope = 'platform' and p.code = 'grievance.manage'))
$$;
revoke all on function support.user_can_manage_grievances(uuid) from public, anon, authenticated, service_role;

create function api.grievance_staff() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_out jsonb;
begin
  if (select auth.uid()) is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if not (select api.has_permission('grievance.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  with staff as (
    select ur.user_id from identity.user_role ur join identity.permission p on p.role_id = ur.role_id
     where ur.revoked_at is null and p.code = 'grievance.manage'
    union
    select sm.user_id from identity.staff_membership sm join identity.permission p on p.role_id = sm.role_id
     where sm.status = 'active' and sm.org_scope = 'platform' and p.code = 'grievance.manage'
  ), listed as (
    select s.user_id, nullif(btrim(coalesce(up.display_name, '')), '') as name
      from staff s join identity.user_profile up on up.user_id = s.user_id
     where up.status = 'active'
     order by 2 nulls last, 1 limit 200
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', l.user_id, 'name', l.name) order by l.name nulls last, l.user_id), '[]'::jsonb)
    into v_out from listed l;
  return v_out;
end $$;

-- ===== api.grievance_assign(id, version, assignee) -> {id, assigned_to, version} =====
create function api.grievance_assign(p_id uuid, p_version int, p_assignee uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  g support.grievance%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('grievance.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_id is null or p_version is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into g from support.grievance where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  -- same assignee already in place: nothing to do, whatever the version (so a retried request after success is harmless)
  if g.assigned_to is not distinct from p_assignee then
    return jsonb_build_object('id', g.id, 'assigned_to', g.assigned_to, 'version', g.version);
  end if;
  if g.status in ('resolved', 'rejected') then raise exception 'grievance_closed' using errcode = 'P0001'; end if;
  if g.version <> p_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if p_assignee is not null and not support.user_can_manage_grievances(p_assignee) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'assignee'; end if;
  update support.grievance set assigned_to = p_assignee, version = version + 1 where id = g.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'support.grievance.assign', 'support.grievance', g.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('assigned_to', g.assigned_to), jsonb_build_object('assigned_to', p_assignee));
  return jsonb_build_object('id', g.id, 'assigned_to', p_assignee, 'version', g.version + 1);
end $$;

-- ===== api.grievance_queue: REPLACED. Text of 0087 on origin/main, plus scopes, assigned_to, breach flags, breached_count =====
create or replace function api.grievance_queue(p_status text default null, p_scope text default 'all', p_limit int default 25, p_after jsonb default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_limit int; v_ts timestamptz; v_aid uuid; v_items jsonb; v_n int; v_next jsonb; v_more boolean; v_bc int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('grievance.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_status is not null and p_status not in ('received','acknowledged','investigating','escalated','resolved','rejected') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'status'; end if;
  if p_scope is null or p_scope not in ('all','overdue','mine','unassigned','breached') then raise exception 'invalid_input' using errcode = 'P0001', detail = 'scope'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin v_ts := (p_after ->> 'resolve_due_at')::timestamptz; v_aid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_ts is null or v_aid is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  select count(*) into v_bc from support.grievance g
   where g.status not in ('resolved','rejected')
     and exists (select 1 from support.sla_breach b where b.subject_type = 'grievance' and b.subject_id = g.id::text);
  with q as (
    select g.* from support.grievance g
     where ((p_status is null and g.status not in ('resolved','rejected')) or g.status = p_status)
       and (p_scope = 'all'
            or (p_scope = 'overdue' and g.status not in ('resolved','rejected')
                and ((g.acknowledged_at is null and g.acknowledge_due_at < now()) or g.resolve_due_at < now()))
            or (p_scope = 'mine' and g.assigned_to = v_uid)
            or (p_scope = 'unassigned' and g.assigned_to is null)
            or (p_scope = 'breached'
                and exists (select 1 from support.sla_breach b where b.subject_type = 'grievance' and b.subject_id = g.id::text)))
  ), page as (
    select * from q where p_after is null or (resolve_due_at, id) > (v_ts, v_aid)
     order by resolve_due_at, id limit v_limit + 1
  ), shown as (select * from page order by resolve_due_at, id limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'grievance_no', s.grievance_no, 'status', s.status, 'version', s.version,
           'against_type', s.against_type, 'source', s.source, 'assigned_to', s.assigned_to,
           'received_at', s.received_at, 'acknowledged_at', s.acknowledged_at, 'resolved_at', s.resolved_at,
           'acknowledge_due_at', s.acknowledge_due_at, 'resolve_due_at', s.resolve_due_at,
           'ack_overdue', s.acknowledged_at is null and s.status = 'received' and s.acknowledge_due_at < now(),
           'resolve_overdue', s.status not in ('resolved','rejected') and s.resolve_due_at < now(),
           'ack_breached', exists (select 1 from support.sla_breach b where b.subject_type = 'grievance' and b.subject_id = s.id::text and b.kind = 'acknowledge'),
           'resolve_breached', exists (select 1 from support.sla_breach b where b.subject_type = 'grievance' and b.subject_id = s.id::text and b.kind = 'resolve'))
           order by s.resolve_due_at, s.id), '[]'::jsonb),
         count(*), (select count(*) from page) > v_limit
    into v_items, v_n, v_more from shown s;
  if v_more then
    v_next := jsonb_build_object('resolve_due_at', v_items -> (v_n - 1) ->> 'resolve_due_at', 'id', v_items -> (v_n - 1) ->> 'id');
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next, 'breached_count', v_bc);
end $$;

-- ===== api.grievance_detail: REPLACED. Text of 0087 on origin/main, plus assigned_to and the breach rows =====
create or replace function api.grievance_detail(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  g support.grievance%rowtype; v_order text; v_seller text; v_next jsonb; v_trail jsonb; v_breaches jsonb;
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
  select coalesce(jsonb_agg(jsonb_build_object('kind', b.kind, 'due_at', b.due_at, 'stopped_at', b.stopped_at,
           'stopped_by_status', b.stopped_by_status, 'status_at_detection', b.status_at_detection,
           'detected_at', b.detected_at, 'detected_by', b.detected_by) order by b.detected_at, b.id), '[]'::jsonb)
    into v_breaches from support.sla_breach b where b.subject_type = 'grievance' and b.subject_id = g.id::text;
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
    'copy_sent_at', g.copy_sent_at, 'resolution', g.resolution, 'handled_by', g.handled_by, 'assigned_to', g.assigned_to,
    'breaches', v_breaches, 'next', v_next, 'trail', v_trail);
end $$;

-- ===== privileges: signed-in only; the permission check inside decides the rest =====
revoke all on function api.grievance_assign(uuid, int, uuid)       from public, anon, service_role;
revoke all on function api.grievance_staff()                       from public, anon, service_role;
revoke all on function api.grievance_queue(text, text, int, jsonb) from public, anon, service_role;
revoke all on function api.grievance_detail(uuid)                  from public, anon, service_role;
grant execute on function api.grievance_assign(uuid, int, uuid)       to authenticated;
grant execute on function api.grievance_staff()                       to authenticated;
grant execute on function api.grievance_queue(text, text, int, jsonb) to authenticated;
grant execute on function api.grievance_detail(uuid)                  to authenticated;
