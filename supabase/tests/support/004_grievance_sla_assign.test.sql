-- pgTAP: grievance SLA breach recording and assignment (migration 0098, DBSCHEMA C-101).
-- support.sla_breach (insert-only), support.record_grievance_breaches, support.sweep_sla, the recorder call inside
-- support.grievance_transition, api.grievance_assign / api.grievance_staff, and the new queue scopes and detail fields.
-- Callers are real roles (`set local role authenticated` + request.jwt.claims; staff carry aal2). Ids use the 'f0850000' prefix.
-- Audit rows that are back-dated stay inside the current month (minutes, not days) so they always fall in an existing partition.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- users ----------
-- 01 grievance officer (user_role), 02 grievance officer via active platform membership, 03 support agent (no grievance.manage),
-- 04 plain user, 05 officer whose profile is suspended, 06 officer whose role is revoked, 07 officer membership suspended,
-- 08 officer via user_role with no display name
insert into auth.users (id, email)
select ('f0850000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-gs-' || n || '@korza.internal' from generate_series(1, 8) n;
insert into identity.user_profile (user_id, display_name, status)
select ('f0850000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, case when n = 8 then null else 'Gs User ' || n end,
       case when n = 5 then 'suspended' else 'active' end
  from generate_series(1, 8) n;
insert into identity.user_role (user_id, role_id, granted_by, revoked_at)
select ('f0850000-0000-7000-8000-0000000000' || lpad(v.n::text, 2, '0'))::uuid, r.id, '00000000-0000-7000-8000-000000000001'::uuid,
       case when v.n = 6 then now() end
  from (values (1, 'grievance_officer'), (3, 'support_agent'), (5, 'grievance_officer'), (6, 'grievance_officer'), (8, 'grievance_officer')) v(n, c)
  join identity.role r on r.code = v.c;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('f0850000-0000-7000-8000-0000000000' || lpad(v.n::text, 2, '0'))::uuid, 'platform', r.id, v.st,
       '00000000-0000-7000-8000-000000000001'::uuid
  from (values (2, 'active'), (7, 'suspended')) v(n, st) join identity.role r on r.code = 'grievance_officer';

create function pg_temp.as_user(p_n int, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'f0850000-0000-7000-8000-0000000000' || lpad(p_n::text, 2, '0'),
                     'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_user(int, text) to public;
create function pg_temp.gid(n int) returns uuid language sql as $$ select ('f0850000-0000-7000-8000-000000000' || lpad(n::text, 3, '0'))::uuid $$;
grant execute on function pg_temp.gid(int) to public;
create function pg_temp.breaches(n int, k text default null) returns int language sql as $$
  select count(*)::int from support.sla_breach b where b.subject_type = 'grievance' and b.subject_id = pg_temp.gid(n)::text and (k is null or b.kind = k) $$;
grant execute on function pg_temp.breaches(int, text) to public;

-- ---------- grievances (rate guard off for this rolled-back transaction only; clocks set by hand) ----------
alter table support.grievance disable trigger grievance_rate_guard;
create function pg_temp.mk(n int, p_status text, p_ack_due interval, p_res_due interval, p_acked interval default null, p_closed interval default null)
returns void language sql as $$
  insert into support.grievance (id, grievance_no, complainant_name, complainant_contact, against_type, description, status,
                                 received_at, acknowledged_at, resolved_at, acknowledge_due_at, resolve_due_at)
  values (pg_temp.gid(n), 'GS-' || n, 'Gs Person ' || n, 'gs' || n || '@example.test', 'seller', 'sla fixture ' || n, p_status,
          now() - interval '60 days', case when p_acked is not null then now() + p_acked end, case when p_closed is not null then now() + p_closed end,
          now() + p_ack_due, now() + p_res_due)
$$;
-- sweeper fixtures (status, ack due, resolve due, acknowledged_at offset, resolved_at offset)
select pg_temp.mk(1, 'received',      '-1 day',    '+29 days');                                   -- S1 ack overdue, running
select pg_temp.mk(2, 'received',      '+40 hours', '+29 days');                                   -- S2 nothing due yet
select pg_temp.mk(3, 'acknowledged',  '-1 day',    '+29 days', '-2 days');                        -- S3 acknowledged on time (before the due time)
select pg_temp.mk(4, 'acknowledged',  '-3 days',   '+29 days', '-1 day');                         -- S4 acknowledged LATE (no audit row: acknowledged_at is the fallback)
select pg_temp.mk(5, 'investigating', '-40 days',  '-1 day',   '-41 days');                       -- S5 resolve overdue, running
select pg_temp.mk(6, 'escalated',     '-40 days',  '-1 day',   '-41 days');                       -- S6 escalated, resolve overdue: the clock keeps running
select pg_temp.mk(7, 'escalated',     '-10 minutes', '+29 days');                                 -- S7 left 'received' on time (audit row below), never acknowledged_at
select pg_temp.mk(8, 'escalated',     '-10 minutes', '+29 days');                                 -- S8 left 'received' LATE (audit row below), never acknowledged_at
select pg_temp.mk(9, 'resolved',      '-40 days',  '-1 day',   '-41 days', '+1 day');             -- S9 closed late: the sweeper does not look at closed rows
select pg_temp.mk(10, 'resolved',     '-40 days',  '+10 days', '-41 days', '-2 days');            -- S10 closed on time
-- the audit rows for S7 and S8: the first transition out of 'received'
insert into audit.audit_log (at, actor_id, actor_role, action, target_type, target_id, reason, before, after) values
  (now() - interval '20 minutes', 'f0850000-0000-7000-8000-000000000001', 'staff', 'support.grievance.status', 'support.grievance',
   pg_temp.gid(7)::text, 'handed up', '{"status":"received","version":0}', '{"status":"escalated","version":1}'),
  (now() - interval '5 minutes',  'f0850000-0000-7000-8000-000000000001', 'staff', 'support.grievance.status', 'support.grievance',
   pg_temp.gid(8)::text, 'handed up', '{"status":"received","version":0}', '{"status":"escalated","version":1}');
alter table support.grievance enable trigger grievance_rate_guard;

-- ============================================================================
-- A. Structure, privileges, immutability
-- ============================================================================
select has_table('support'::name, 'sla_breach'::name, 'A. support.sla_breach exists');
select has_column('support'::name, 'grievance'::name, 'assigned_to'::name, 'A. support.grievance.assigned_to exists');
select has_function('api'::name, f.n::name, f.a::name[], 'A. api.' || f.n || ' exists')
  from (values ('grievance_assign', array['uuid','integer','uuid']), ('grievance_staff', array[]::text[])) f(n, a);
select is(has_function_privilege(r, f, 'EXECUTE'), r = 'authenticated', 'A. ' || r || ' execute on ' || f)
  from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['api.grievance_assign(uuid,int,uuid)', 'api.grievance_staff()']) f;
select is(has_function_privilege(r, f, 'EXECUTE'), false, 'A. ' || r || ' cannot execute ' || f)
  from unnest(array['anon', 'authenticated', 'service_role']) r,
       unnest(array['support.sweep_sla()', 'support.record_grievance_breaches(uuid,text)', 'support.user_can_manage_grievances(uuid)',
                    'support.grievance_transition(uuid,int,text,text)']) f;
select is(has_table_privilege(r, 'support.sla_breach', p), false, 'A. ' || r || ' has no ' || p || ' on support.sla_breach')
  from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['select', 'insert', 'update', 'delete']) p;
select ok(c.relrowsecurity, 'A. support.sla_breach has RLS enabled') from pg_class c where c.oid = 'support.sla_breach'::regclass;
select ok(exists (select 1 from cron.job j where j.jobname = 'support-sla-sweep' and j.schedule = '*/5 * * * *'), 'A. the sweep is scheduled every 5 minutes');
select throws_ok($$select support.record_grievance_breaches(null, 'bogus')$$, 'P0001', 'invalid_input', 'A. an unknown source is refused');
select throws_ok($$insert into support.sla_breach (subject_type, subject_id, kind, due_at, status_at_detection, detected_by)
                    values ('grievance', 'x', 'first_response', now(), 'received', 'sweeper')$$, '23514', null, 'A. a grievance cannot carry a ticket kind');
select throws_ok($$insert into support.sla_breach (subject_type, subject_id, kind, due_at, status_at_detection, detected_by)
                    values ('claim', 'x', 'resolve', now(), 'received', 'sweeper')$$, '23514', null, 'A. subject_type is limited to grievance and ticket');
select throws_ok($$insert into support.sla_breach (subject_type, subject_id, kind, due_at, stopped_at, status_at_detection, detected_by)
                    values ('grievance', 'x', 'resolve', now(), now(), 'resolved', 'sweeper')$$, '23514', null, 'A. stopped_at without stopped_by_status is refused');

-- ============================================================================
-- B. The sweeper
-- ============================================================================
-- the sweep looks at every open grievance on this database, so the counts below are taken over the fixtures only
select ok(support.sweep_sla() >= 5, 'B. the first sweep records at least the five fixture breaches (S1, S4, S5, S6, S8)');
select is((select count(*)::int from support.sla_breach where subject_id in (select pg_temp.gid(n)::text from generate_series(1, 10) n)), 5,
          'B. exactly five breach rows exist for the ten sweeper fixtures');
select is(pg_temp.breaches(1, 'acknowledge'), 1, 'B. S1 received past 48 h: one acknowledge breach');
select is(pg_temp.breaches(1, 'resolve'), 0, 'B. S1 resolve clock is not due: no resolve breach');
select is((select (stopped_at is null and stopped_by_status is null and status_at_detection = 'received' and detected_by = 'sweeper')
             from support.sla_breach where subject_id = pg_temp.gid(1)::text and kind = 'acknowledge'), true,
          'B. S1 row says: clock still running, status received, found by the sweeper');
select is(pg_temp.breaches(2), 0, 'B. S2 not yet due: nothing recorded');
select is(pg_temp.breaches(3), 0, 'B. S3 acknowledged before the due time: nothing recorded');
select is(pg_temp.breaches(4, 'acknowledge'), 1, 'B. S4 acknowledged after the due time: an acknowledge breach');
select is((select stopped_at = g.acknowledged_at and stopped_by_status = 'acknowledged' and status_at_detection = 'acknowledged'
             from support.sla_breach b join support.grievance g on g.id = pg_temp.gid(4) where b.subject_id = g.id::text and b.kind = 'acknowledge'), true,
          'B. S4 row: stopped at acknowledged_at (the fallback when no audit row exists)');
select is(pg_temp.breaches(5, 'resolve'), 1, 'B. S5 investigating past one month: a resolve breach');
select is(pg_temp.breaches(5, 'acknowledge'), 0, 'B. S5 was acknowledged long ago: no acknowledge breach');
select is(pg_temp.breaches(6, 'resolve'), 1, 'B. S6 ESCALATED past one month: the resolve clock kept running, a resolve breach');
select is(pg_temp.breaches(7), 0, 'B. S7 left received on time (audit row, acknowledged_at null): nothing recorded');
select is(pg_temp.breaches(8, 'acknowledge'), 1, 'B. S8 left received late (audit row, acknowledged_at null): an acknowledge breach');
select is((select (stopped_at = a.at and stopped_by_status = 'escalated' and status_at_detection = 'escalated')
             from support.sla_breach b join audit.audit_log a on a.target_id = b.subject_id and a.action = 'support.grievance.status'
            where b.subject_id = pg_temp.gid(8)::text and b.kind = 'acknowledge'), true,
          'B. S8 row takes the stop time and status from the audit history, not from acknowledged_at');
select is((select acknowledged_at is null from support.grievance where id = pg_temp.gid(8)), true, 'B. S8 acknowledged_at was not touched');
select is(pg_temp.breaches(9), 0, 'B. S9 closed (even late) is not a running clock: the sweeper ignores it');
select is(pg_temp.breaches(10), 0, 'B. S10 closed on time: nothing');
-- one audit row and one outbox event per recorded breach, no personal data in either
select is((select count(*)::int from audit.audit_log where action = 'support.grievance.sla_breach' and target_id in (
             select pg_temp.gid(n)::text from generate_series(1, 10) n)), 5, 'B. five audit rows, one per breach');
select is((select count(*)::int from audit.audit_log where action = 'support.grievance.sla_breach' and actor_id is null and actor_role = 'system'
              and target_id in (select pg_temp.gid(n)::text from generate_series(1, 10) n)), 5, 'B. the audit rows are written by the system actor');
select is((select count(*)::int from platform.outbox_event where event_type = 'grievance.ack_overdue' and aggregate_id in (
             select pg_temp.gid(n)::text from generate_series(1, 10) n)), 3, 'B. three grievance.ack_overdue events (S1, S4, S8)');
select is((select count(*)::int from platform.outbox_event where event_type = 'grievance.resolve_overdue' and aggregate_id in (
             select pg_temp.gid(n)::text from generate_series(1, 10) n)), 2, 'B. two grievance.resolve_overdue events (S5, S6)');
select is((select bool_and(payload ?& array['grievance_id', 'kind', 'due_at'] and not (payload ? 'complainant_name') and not (payload ? 'complainant_contact'))
             from platform.outbox_event where event_type in ('grievance.ack_overdue', 'grievance.resolve_overdue')
              and aggregate_id in (select pg_temp.gid(n)::text from generate_series(1, 10) n)), true, 'B. event payloads carry ids and the due date only');

-- running it again, and running the recorder directly, never adds a second row, audit row or event
create temp table counts0 (b int, a int, o int);
grant all on counts0 to public;
insert into counts0 select (select count(*) from support.sla_breach), (select count(*) from audit.audit_log where action = 'support.grievance.sla_breach'),
                           (select count(*) from platform.outbox_event where event_type in ('grievance.ack_overdue', 'grievance.resolve_overdue'));
select is(support.sweep_sla(), 0, 'B. a second sweep records nothing');
select is(support.record_grievance_breaches(pg_temp.gid(1), 'transition'), 0, 'B. the per-row recorder finds S1 already recorded');
select is(support.record_grievance_breaches(pg_temp.gid(4), 'sweeper'), 0, 'B. ... and S4');
select is(support.sweep_sla(), 0, 'B. a third sweep records nothing');
select is((select (select count(*) from support.sla_breach) = b and (select count(*) from audit.audit_log where action = 'support.grievance.sla_breach') = a
              and (select count(*) from platform.outbox_event where event_type in ('grievance.ack_overdue', 'grievance.resolve_overdue')) = o from counts0), true,
          'B. breach, audit and outbox counts are unchanged after the repeat runs');
select throws_ok($$insert into support.sla_breach (subject_type, subject_id, kind, due_at, status_at_detection, detected_by)
                    select subject_type, subject_id, kind, due_at, status_at_detection, 'sweeper' from support.sla_breach limit 1$$,
                 '23505', null, 'B. the unique key refuses a second row for the same subject and kind (the guard two concurrent runs rely on)');

-- ============================================================================
-- C. Immutability
-- ============================================================================
select throws_ok($$update support.sla_breach set due_at = now()$$, 'P0001', 'sla_breach_is_immutable', 'C. a breach row cannot be updated');
select throws_ok($$delete from support.sla_breach$$, 'P0001', 'sla_breach_is_immutable', 'C. a breach row cannot be deleted');
select throws_ok($$truncate support.sla_breach$$, 'P0001', 'sla_breach_is_immutable', 'C. the table cannot be truncated');
select pg_temp.as_user(1);
select throws_ok($$select count(*) from support.sla_breach$$, '42501', null, 'C. staff cannot read the table directly (only through the api functions)');
select throws_ok($$delete from support.sla_breach$$, '42501', null, 'C. staff cannot delete from it either');
reset role;

-- ============================================================================
-- D. The recorder inside grievance_transition
-- ============================================================================
-- these fixtures are created only now: the sweeps above would otherwise have recorded their running clocks first (a different, also valid, path)
alter table support.grievance disable trigger grievance_rate_guard;
-- transition fixtures
select pg_temp.mk(21, 'received',      '-1 hour',   '+29 days');                                  -- T1 late: acknowledge
select pg_temp.mk(22, 'received',      '-1 hour',   '+29 days');                                  -- T2 late: reject straight from received
select pg_temp.mk(23, 'received',      '+40 hours', '+29 days');                                  -- T3 on time: escalate
select pg_temp.mk(24, 'investigating', '-40 days',  '-1 hour',  '-41 days');                      -- T4 resolve late
select pg_temp.mk(25, 'investigating', '-40 days',  '+10 days', '-41 days');                      -- T5 resolve on time
select pg_temp.mk(26, 'escalated',     '-40 days',  '-1 hour',  '-41 days');                      -- T6 escalated, resolve late
select pg_temp.mk(27, 'received',      '+40 hours', '+29 days');                                  -- T7 on time: acknowledge
-- assignment fixtures
select pg_temp.mk(31, 'received',      '+40 hours', '+29 days');
select pg_temp.mk(32, 'acknowledged',  '+40 hours', '+29 days', '-1 hour');
select pg_temp.mk(33, 'resolved',      '-40 days',  '+10 days', '-41 days', '-2 days');
select pg_temp.mk(34, 'received',      '+40 hours', '+29 days');
alter table support.grievance enable trigger grievance_rate_guard;
select pg_temp.as_user(1);
select lives_ok($$select api.grievance_acknowledge(pg_temp.gid(21), 0)$$, 'D. T1: acknowledging a late grievance works');
select lives_ok($$select api.grievance_reject(pg_temp.gid(22), 0, 'duplicate of another complaint')$$, 'D. T2: rejecting straight from received works');
select lives_ok($$select api.grievance_escalate(pg_temp.gid(23), 0, 'needs the senior officer')$$, 'D. T3: escalating on time works');
select lives_ok($$select api.grievance_resolve(pg_temp.gid(24), 0, 'refund issued')$$, 'D. T4: resolving late works');
select lives_ok($$select api.grievance_resolve(pg_temp.gid(25), 0, 'refund issued')$$, 'D. T5: resolving on time works');
select lives_ok($$select api.grievance_resolve(pg_temp.gid(26), 0, 'closed after escalation')$$, 'D. T6: resolving an escalated grievance late works');
select lives_ok($$select api.grievance_acknowledge(pg_temp.gid(27), 0)$$, 'D. T7: acknowledging on time works');
reset role;
select is(pg_temp.breaches(21, 'acknowledge'), 1, 'D. T1: the late acknowledge was recorded at once');
select is((select stopped_by_status = 'acknowledged' and stopped_at is not null and detected_by = 'transition' and status_at_detection = 'acknowledged'
             from support.sla_breach where subject_id = pg_temp.gid(21)::text and kind = 'acknowledge'), true,
          'D. T1 row: stopped by acknowledged, found by the transition, no sweep needed');
select is(pg_temp.breaches(22, 'acknowledge'), 1, 'D. T2: a reject straight from received after 48 h is an acknowledge breach');
select is((select b.stopped_by_status = 'rejected' and b.stopped_at = a.at
             from support.sla_breach b join audit.audit_log a on a.target_id = b.subject_id and a.action = 'support.grievance.status'
            where b.subject_id = pg_temp.gid(22)::text and b.kind = 'acknowledge'), true, 'D. T2 row: stopped by rejected, at the audit time');
select is((select acknowledged_at is null from support.grievance where id = pg_temp.gid(22)), true, 'D. T2: acknowledged_at still means "acknowledged" and stays null');
select is(pg_temp.breaches(22, 'resolve'), 0, 'D. T2: the resolve clock was not due');
select is(pg_temp.breaches(23), 0, 'D. T3: an on-time escalate from received records nothing');
select is(pg_temp.breaches(24, 'resolve'), 1, 'D. T4: a late resolve is recorded');
select is((select stopped_by_status = 'resolved' and stopped_at = g.resolved_at from support.sla_breach b join support.grievance g on g.id = pg_temp.gid(24)
            where b.subject_id = g.id::text and b.kind = 'resolve'), true, 'D. T4 row: stopped at resolved_at, by resolved');
select is(pg_temp.breaches(25), 0, 'D. T5: an on-time resolve records nothing');
select is(pg_temp.breaches(26, 'resolve'), 1, 'D. T6: escalated then resolved late: a resolve breach');
select is(pg_temp.breaches(27), 0, 'D. T7: an on-time acknowledge records nothing');
select is(support.sweep_sla(), 0, 'D. a sweep after the transitions finds nothing new (no double count)');
select is((select count(*)::int from audit.audit_log where action = 'support.grievance.sla_breach' and target_id in (
             select pg_temp.gid(n)::text from generate_series(21, 27) n)), 4, 'D. four audit rows for T1, T2, T4, T6');
select is((select count(*)::int from audit.audit_log where action = 'support.grievance.status' and target_id in (
             select pg_temp.gid(n)::text from generate_series(21, 27) n)), 7, 'D. every transition still wrote its own status audit row');

-- the sweeper recorded S1 while its clock was still running; acknowledging it later must not add or change anything
select pg_temp.as_user(1);
select lives_ok($$select api.grievance_acknowledge(pg_temp.gid(1), 0)$$, 'D. S1 (already recorded by the sweeper) is acknowledged afterwards');
reset role;
select is(pg_temp.breaches(1), 1, 'D. S1 still has exactly one breach row');
select is((select stopped_at is null and detected_by = 'sweeper' from support.sla_breach where subject_id = pg_temp.gid(1)::text and kind = 'acknowledge'), true,
          'D. the row is as first written (it is evidence of the moment it was found; the later stop lives in the status audit trail)');
select is((select count(*)::int from audit.audit_log where action = 'support.grievance.sla_breach' and target_id = pg_temp.gid(1)::text), 1, 'D. and still one breach audit row');

-- ============================================================================
-- E. Assignment
-- ============================================================================
select pg_temp.as_user(4);
select throws_ok($$select api.grievance_staff()$$, 'P0001', 'forbidden', 'E. a plain user cannot list staff');
select throws_ok($$select api.grievance_assign(pg_temp.gid(31), 0, null)$$, 'P0001', 'forbidden', 'E. a plain user cannot assign');
select pg_temp.as_user(3);
select throws_ok($$select api.grievance_staff()$$, 'P0001', 'forbidden', 'E. a support agent (tickets.manage, not grievance.manage) cannot list grievance staff');
select pg_temp.as_user(1, 'aal1');
select throws_ok($$select api.grievance_assign(pg_temp.gid(31), 0, null)$$, 'P0001', 'forbidden', 'E. an officer on AAL1 is refused');
reset role;
select set_config('request.jwt.claims', '', true);
set local role authenticated;
select throws_ok($$select api.grievance_assign(pg_temp.gid(31), 0, null)$$, 'P0001', 'not_authenticated', 'E. no JWT subject is refused');
select pg_temp.as_user(1);
-- the picker: officer 01 (user_role), 02 (membership), 08 (no name); not 03, 04, 05 (suspended), 06 (revoked), 07 (suspended membership)
create temp table staff (r jsonb);
grant all on staff to public;
insert into staff select api.grievance_staff();
select is((select count(*)::int from jsonb_array_elements((select r from staff)) e
            where (e ->> 'id')::uuid in (select ('f0850000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid from generate_series(1, 8) n)), 3,
          'E. the picker lists exactly the three eligible test officers');
select is((select array_agg(e ->> 'name' order by e ->> 'name') from jsonb_array_elements((select r from staff)) e
            where (e ->> 'id')::uuid in ('f0850000-0000-7000-8000-000000000001', 'f0850000-0000-7000-8000-000000000002')), array['Gs User 1', 'Gs User 2'],
          'E. names only; no email or phone key');
select is((select bool_and(not (e ? 'email') and not (e ? 'phone') and (select count(*) from jsonb_object_keys(e)) = 2) from jsonb_array_elements((select r from staff)) e), true,
          'E. every entry has only id and name');
select is((select (e -> 'name') = 'null'::jsonb from jsonb_array_elements((select r from staff)) e where e ->> 'id' = 'f0850000-0000-7000-8000-000000000008'), true,
          'E. an officer with no display name is listed with a null name');

create temp table asg (tag text, r jsonb);
grant all on asg to public;
insert into asg select 'a1', api.grievance_assign(pg_temp.gid(31), 0, 'f0850000-0000-7000-8000-000000000002');
select is((select r ->> 'assigned_to' from asg where tag = 'a1'), 'f0850000-0000-7000-8000-000000000002', 'E. assign to a colleague works');
select is((select (r ->> 'version')::int from asg where tag = 'a1'), 1, 'E. the version moved to 1');
insert into asg select 'a2', api.grievance_assign(pg_temp.gid(31), 0, 'f0850000-0000-7000-8000-000000000002');
select is((select (r ->> 'version')::int from asg where tag = 'a2'), 1, 'E. the same request again is a no-op (stale version, same assignee: nothing happens)');
select throws_ok($$select api.grievance_assign(pg_temp.gid(31), 0, 'f0850000-0000-7000-8000-000000000001')$$, 'P0001', 'stale_version',
                 'E. a different assignee with an old version is stale');
select throws_ok($$select api.grievance_assign(pg_temp.gid(31), 1, 'f0850000-0000-7000-8000-000000000003')$$, 'P0001', 'invalid_input',
                 'E. a support agent cannot be assigned a grievance (no grievance.manage)');
select throws_ok($$select api.grievance_assign(pg_temp.gid(31), 1, 'f0850000-0000-7000-8000-000000000004')$$, 'P0001', 'invalid_input', 'E. nor a plain user');
select throws_ok($$select api.grievance_assign(pg_temp.gid(31), 1, 'f0850000-0000-7000-8000-000000000005')$$, 'P0001', 'invalid_input', 'E. nor an officer whose profile is suspended');
select throws_ok($$select api.grievance_assign(pg_temp.gid(31), 1, 'f0850000-0000-7000-8000-000000000006')$$, 'P0001', 'invalid_input', 'E. nor an officer whose role is revoked');
select throws_ok($$select api.grievance_assign(pg_temp.gid(31), 1, 'f0850000-0000-7000-8000-000000000007')$$, 'P0001', 'invalid_input', 'E. nor a suspended member');
select throws_ok($$select api.grievance_assign(pg_temp.gid(31), 1, 'f0850000-0000-7000-8000-0000000000ff')$$, 'P0001', 'invalid_input', 'E. nor an id that is no user at all');
select throws_ok($$select api.grievance_assign(pg_temp.gid(999), 0, null)$$, 'P0001', 'not_found', 'E. an unknown grievance is not_found');
select throws_ok($$select api.grievance_assign(pg_temp.gid(33), 0, 'f0850000-0000-7000-8000-000000000002')$$, 'P0001', 'grievance_closed',
                 'E. a resolved grievance cannot be assigned');
-- handled_by and assigned_to are two different things
select pg_temp.as_user(2);
select lives_ok($$select api.grievance_acknowledge(pg_temp.gid(31), 1)$$, 'E. the assignee (02) acknowledges it');
select pg_temp.as_user(1);
select lives_ok($$select api.grievance_assign(pg_temp.gid(32), 0, 'f0850000-0000-7000-8000-000000000001')$$, 'E. officer 01 assigns grievance 32 to themself');
select lives_ok($$select api.grievance_assign(pg_temp.gid(34), 0, 'f0850000-0000-7000-8000-000000000002')$$, 'E. grievance 34 goes to 02');
select lives_ok($$select api.grievance_assign(pg_temp.gid(34), 1, null)$$, 'E. ... and is unassigned again (null)');
reset role;
select is((select assigned_to from support.grievance where id = pg_temp.gid(34)), null, 'E. unassign clears assigned_to');
select is((select assigned_to::text || '/' || handled_by::text || '/' || status from support.grievance where id = pg_temp.gid(31)),
          'f0850000-0000-7000-8000-000000000002/f0850000-0000-7000-8000-000000000002/acknowledged', 'E. assignee 02 acknowledged: both columns happen to be 02');
update support.grievance set handled_by = 'f0850000-0000-7000-8000-000000000001' where id = pg_temp.gid(31);
select pg_temp.as_user(1);
select lives_ok($$select api.grievance_investigate(pg_temp.gid(31), 2)$$, 'E. 01 moves 31 to investigating');
reset role;
select is((select assigned_to::text || '/' || handled_by::text from support.grievance where id = pg_temp.gid(31)),
          'f0850000-0000-7000-8000-000000000002/f0850000-0000-7000-8000-000000000001', 'E. a transition by 01 leaves assigned_to (02) alone; handled_by is the last actor (01)');
select is((select count(*)::int from audit.audit_log where action = 'support.grievance.assign' and target_id = pg_temp.gid(31)::text), 1,
          'E. exactly one assign audit row for grievance 31 (the no-op wrote none)');
select is((select (before ->> 'assigned_to') is null and (after ->> 'assigned_to') = 'f0850000-0000-7000-8000-000000000002' and actor_id = 'f0850000-0000-7000-8000-000000000001'
             from audit.audit_log where action = 'support.grievance.assign' and target_id = pg_temp.gid(31)::text), true, 'E. the audit row has actor, before and after');

-- ============================================================================
-- F. Queue scopes and detail
-- ============================================================================
select pg_temp.as_user(1);
select throws_ok($$select api.grievance_queue(null, 'nonsense', 25, null)$$, 'P0001', 'invalid_input', 'F. an unknown scope is refused');
create temp table q (tag text, r jsonb);
grant all on q to public;
insert into q select 'mine', api.grievance_queue(null, 'mine', 50, null);
insert into q select 'unassigned', api.grievance_queue(null, 'unassigned', 50, null);
insert into q select 'breached', api.grievance_queue(null, 'breached', 50, null);
insert into q select 'all', api.grievance_queue(null, 'all', 50, null);
select is((select array_agg(i ->> 'grievance_no' order by i ->> 'grievance_no') from q, jsonb_array_elements(r -> 'items') i
            where tag = 'mine' and (i ->> 'grievance_no') like 'GS-%'), array['GS-32'], 'F. "mine" is assigned_to = me (GS-32), not handled_by');
select is((select count(*)::int from q, jsonb_array_elements(r -> 'items') i
            where tag = 'unassigned' and (i ->> 'grievance_no') like 'GS-%' and i ->> 'assigned_to' is not null), 0, 'F. "unassigned" has no assigned row');
select ok((select count(*) from q, jsonb_array_elements(r -> 'items') i where tag = 'unassigned' and (i ->> 'grievance_no') = 'GS-1') = 1,
          'F. "unassigned" includes an unassigned open grievance (GS-1)');
select is((select array_agg(i ->> 'grievance_no' order by i ->> 'grievance_no') from q, jsonb_array_elements(r -> 'items') i
            where tag = 'breached' and (i ->> 'grievance_no') like 'GS-%'),
          array['GS-1', 'GS-21', 'GS-4', 'GS-5', 'GS-6', 'GS-8']::text[], 'F. "breached" lists the OPEN grievances that have a breach row (T2, T4, T6 are closed and not in the default open list)');
select is((select (i ->> 'ack_breached')::boolean from q, jsonb_array_elements(r -> 'items') i where tag = 'all' and i ->> 'grievance_no' = 'GS-1'), true, 'F. item flag ack_breached');
select is((select (i ->> 'resolve_breached')::boolean from q, jsonb_array_elements(r -> 'items') i where tag = 'all' and i ->> 'grievance_no' = 'GS-1'), false, 'F. item flag resolve_breached');
select is((select (i ->> 'resolve_breached')::boolean from q, jsonb_array_elements(r -> 'items') i where tag = 'all' and i ->> 'grievance_no' = 'GS-5'), true, 'F. GS-5 resolve_breached');
select ok((select (r -> 'items' -> 0) ? 'assigned_to' from q where tag = 'all'), 'F. every item carries assigned_to');
select ok(not exists (select 1 from q, jsonb_array_elements(r -> 'items') i where i ? 'complainant_name' or i ? 'complainant_contact' or i ? 'description'),
          'F. the queue still carries no personal data');
create temp table d (r jsonb);
grant all on d to public;
insert into d select api.grievance_detail(pg_temp.gid(8));
select is((select jsonb_array_length(r -> 'breaches') from d), 1, 'F. detail lists the breach rows');
select is((select r -> 'breaches' -> 0 ->> 'stopped_by_status' from d), 'escalated', 'F. ... with the stop status the sweeper decided on');
select ok((select (r -> 'breaches' -> 0) ?& array['kind', 'due_at', 'stopped_at', 'status_at_detection', 'detected_at', 'detected_by'] from d), 'F. ... and every field a reviewer needs');
select ok((select r ? 'assigned_to' and r ? 'handled_by' from d), 'F. detail has both assigned_to and handled_by');
reset role;
select is((select (r ->> 'breached_count')::int from q where tag = 'all'),
          (select count(*)::int from support.grievance g where g.status not in ('resolved', 'rejected')
              and exists (select 1 from support.sla_breach b where b.subject_id = g.id::text)), 'F. breached_count = open grievances with a breach row');

select * from finish();
rollback;
