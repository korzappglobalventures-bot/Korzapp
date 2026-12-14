-- pgTAP: staff grievance workbench (migration 0087, DBSCHEMA C-92): oms.transition edges for machine 'grievance',
-- api.grievance_queue / _detail / _acknowledge / _investigate / _resolve / _reject / _escalate.
-- Callers are real roles (`set local role authenticated` + request.jwt.claims; staff carry aal2). Ids use the 'f0840000' prefix.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures ----------
-- 01 registered complainant, 02 grievance officer, 03 support agent (no grievance.manage), 04 plain user
insert into auth.users (id, email)
select ('f0840000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'pgt-gw-' || n || '@korza.internal' from generate_series(1, 4) n;
insert into identity.user_profile (user_id, display_name)
select ('f0840000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Gw User ' || n from generate_series(1, 4) n;
insert into identity.user_role (user_id, role_id, granted_by)
select v.u, r.id, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('f0840000-0000-7000-8000-000000000002'::uuid, 'grievance_officer'),
               ('f0840000-0000-7000-8000-000000000003'::uuid, 'support_agent')) v(u, c)
  join identity.role r on r.code = v.c;

-- The intake rate guard looks back from each row's received_at, so backdated fixtures would count real dev rows: switch it off for
-- this rolled-back transaction only (the guard itself is tested in 001).
alter table support.grievance disable trigger grievance_rate_guard;
-- nine grievances; contacts differ so the intake dedupe never fires. Clocks are set by hand (the RPC under test never moves them).
insert into support.grievance (id, grievance_no, complainant_id, complainant_name, complainant_contact, against_type, description,
                               status, received_at, acknowledged_at, acknowledge_due_at, resolve_due_at)
values
 -- G1 fresh, received, not overdue
 ('f0840000-0000-7000-8000-000000000101', 'GW-1', 'f0840000-0000-7000-8000-000000000001', 'Asha Test', '+919999900101', 'seller', 'fresh',
  'received', now() - interval '1 hour', null, now() + interval '47 hours', now() + interval '29 days'),
 -- G2 received, 3 days old: acknowledge overdue
 ('f0840000-0000-7000-8000-000000000102', 'GW-2', null, 'Ravi Test', 'gw2@example.test', 'platform', 'late ack',
  'received', now() - interval '3 days', null, now() - interval '1 day', now() + interval '27 days'),
 -- G3 investigating, resolve overdue
 ('f0840000-0000-7000-8000-000000000103', 'GW-3', null, 'Meena Test', '+919999900103', 'delivery', 'late resolve',
  'investigating', now() - interval '40 days', now() - interval '39 days', now() - interval '38 days', now() - interval '10 days'),
 -- G4 acknowledged
 ('f0840000-0000-7000-8000-000000000104', 'GW-4', null, 'Sam Test', 'gw4@example.test', 'listing', 'acked',
  'acknowledged', now() - interval '5 hours', now() - interval '4 hours', now() + interval '43 hours', now() + interval '29 days'),
 -- G5 already resolved (closed, must not be in the default queue)
 ('f0840000-0000-7000-8000-000000000105', 'GW-5', null, 'Done Test', 'gw5@example.test', 'other', 'closed',
  'resolved', now() - interval '20 days', now() - interval '19 days', now() - interval '18 days', now() + interval '10 days'),
 -- G6..G9 for the transition walk
 ('f0840000-0000-7000-8000-000000000106', 'GW-6', null, 'Walk A', '+919999900106', 'seller', 'walk a',
  'received', now(), null, now() + interval '48 hours', now() + interval '30 days'),
 ('f0840000-0000-7000-8000-000000000107', 'GW-7', null, 'Walk B', '+919999900107', 'seller', 'walk b',
  'received', now(), null, now() + interval '48 hours', now() + interval '30 days'),
 ('f0840000-0000-7000-8000-000000000108', 'GW-8', null, 'Walk C', '+919999900108', 'seller', 'walk c',
  'investigating', now(), now(), now() + interval '48 hours', now() + interval '30 days'),
 ('f0840000-0000-7000-8000-000000000109', 'GW-9', null, 'Walk D', '+919999900109', 'seller', 'walk d',
  'rejected', now(), null, now() + interval '48 hours', now() + interval '30 days');
alter table support.grievance enable trigger grievance_rate_guard;

create function pg_temp.as_user(p_n int, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'f0840000-0000-7000-8000-0000000000' || lpad(p_n::text, 2, '0'),
                     'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_user(int, text) to public;

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_function('api'::name, f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('grievance_acknowledge', array['uuid','integer']), ('grievance_investigate', array['uuid','integer','text']),
               ('grievance_resolve', array['uuid','integer','text']), ('grievance_reject', array['uuid','integer','text']),
               ('grievance_escalate', array['uuid','integer','text']), ('grievance_queue', array['text','text','integer','jsonb']),
               ('grievance_detail', array['uuid'])) f(n, a);
select ok(exists (select 1 from pg_proc p where p.oid = f::regprocedure and p.prosecdef
                     and exists (select 1 from unnest(p.proconfig) c where c = 'search_path=""')),
          f || ' is SECURITY DEFINER with an empty search_path')
  from unnest(array['api.grievance_acknowledge(uuid,int)', 'api.grievance_investigate(uuid,int,text)', 'api.grievance_resolve(uuid,int,text)',
                    'api.grievance_reject(uuid,int,text)', 'api.grievance_escalate(uuid,int,text)', 'api.grievance_queue(text,text,int,jsonb)',
                    'api.grievance_detail(uuid)', 'support.grievance_transition(uuid,int,text,text)']) as f;
select is(has_function_privilege(r, f, 'EXECUTE'), r = 'authenticated', r || ' execute on ' || f)
  from unnest(array['anon', 'authenticated', 'service_role']) as r,
       unnest(array['api.grievance_acknowledge(uuid,int)', 'api.grievance_investigate(uuid,int,text)', 'api.grievance_resolve(uuid,int,text)',
                    'api.grievance_reject(uuid,int,text)', 'api.grievance_escalate(uuid,int,text)', 'api.grievance_queue(text,text,int,jsonb)',
                    'api.grievance_detail(uuid)']) as f;
select is(has_function_privilege(r, 'support.grievance_transition(uuid,int,text,text)', 'EXECUTE'), false, r || ' cannot execute the internal core')
  from unnest(array['anon', 'authenticated', 'service_role']) as r;
select is((select provolatile from pg_proc where oid = 'api.grievance_detail(uuid)'::regprocedure), 'v', 'grievance_detail is volatile (it writes an audit row)');

-- ============================================================================
-- B. The edges: seeded (0014) plus new (0087), exactly
-- ============================================================================
select results_eq($$select from_state || '>' || to_state from oms.transition where machine = 'grievance' order by (from_state || '>' || to_state) collate "C"$$,
  $$values ('acknowledged>escalated'), ('acknowledged>investigating'), ('acknowledged>rejected'), ('escalated>investigating'),
           ('escalated>rejected'), ('escalated>resolved'), ('investigating>escalated'), ('investigating>rejected'),
           ('investigating>resolved'), ('received>acknowledged'), ('received>escalated'), ('received>rejected')$$,
  'B. the grievance machine has exactly these twelve edges');
select is((select count(*)::int from oms.transition where machine = 'grievance' and required_permission is distinct from 'grievance.manage'),
          0, 'B. every edge needs grievance.manage');
select results_eq($$select from_state || '>' || to_state from oms.transition where machine = 'grievance' and not requires_reason order by (from_state || '>' || to_state) collate "C"$$,
  $$values ('acknowledged>investigating'), ('received>acknowledged')$$, 'B. only acknowledge and start-investigation need no reason');

-- ============================================================================
-- C. Access: anon, no permission, wrong AAL
-- ============================================================================
set local role anon;
select throws_ok($$select api.grievance_queue()$$, '42501', null, 'C. anon has no EXECUTE on the queue');
reset role;
select pg_temp.as_user(1);
select throws_ok($$select api.grievance_queue()$$, 'P0001', 'forbidden', 'C. the complainant cannot read the queue');
select throws_ok($$select api.grievance_detail('f0840000-0000-7000-8000-000000000101')$$, 'P0001', 'forbidden', 'C. the complainant cannot open the staff detail');
select throws_ok($$select api.grievance_acknowledge('f0840000-0000-7000-8000-000000000101', 0)$$, 'P0001', 'forbidden', 'C. the complainant cannot acknowledge');
reset role;
select pg_temp.as_user(3);
select throws_ok($$select api.grievance_queue()$$, 'P0001', 'forbidden', 'C. a support agent (tickets.manage only) cannot read the queue');
select throws_ok($$select api.grievance_resolve('f0840000-0000-7000-8000-000000000103', 0, 'x')$$, 'P0001', 'forbidden', 'C. a support agent cannot resolve');
reset role;
select pg_temp.as_user(4);
select throws_ok($$select api.grievance_reject('f0840000-0000-7000-8000-000000000101', 0, 'x')$$, 'P0001', 'forbidden', 'C. a plain user cannot reject');
reset role;
select pg_temp.as_user(2, 'aal1');
select throws_ok($$select api.grievance_queue()$$, 'P0001', 'forbidden', 'C. the officer on an aal1 token is refused (C-33)');
reset role;
select is((select status from support.grievance where id = 'f0840000-0000-7000-8000-000000000101'), 'received', 'C. nothing changed after the refusals');

-- ============================================================================
-- D. Queue: open only, ordered by resolve_due_at, overdue flags, no PII
-- ============================================================================
select pg_temp.as_user(2);
-- the dev database may hold other grievances: gather every page, then look only at the GW-* fixtures
create temp table q (page int, i jsonb);
grant all on q to public;
create function pg_temp.collect(p_status text, p_scope text, p_limit int) returns void language plpgsql as $f$
declare v jsonb; v_after jsonb := null; n int := 0;
begin
  delete from q;
  loop
    v := api.grievance_queue(p_status, p_scope, p_limit, v_after);
    insert into q select n, i from jsonb_array_elements(v -> 'items') i;
    n := n + 1; v_after := nullif(v -> 'next', 'null'::jsonb);
    exit when v_after is null or n > 200;
  end loop;
end $f$;
grant execute on function pg_temp.collect(text, text, int) to public;
select pg_temp.collect(null, 'all', 50);
select is((select count(*)::int from q where i ->> 'grievance_no' like 'GW-%'), 7, 'D. the default queue holds the 7 open fixtures (not the resolved or rejected ones)');
select is((select count(*)::int from q where i ->> 'status' in ('resolved','rejected')), 0, 'D. resolved and rejected are not in the default queue');
select ok((select min(ord) from (select row_number() over () ord, i from q) x where i ->> 'grievance_no' = 'GW-3')
          < (select min(ord) from (select row_number() over () ord, i from q) x where i ->> 'grievance_no' = 'GW-1'),
          'D. an item past its resolve date comes before one still inside it');
select ok((select bool_and((a.i ->> 'resolve_due_at')::timestamptz <= (b.i ->> 'resolve_due_at')::timestamptz)
             from (select row_number() over () n, i from q) a join (select row_number() over () n, i from q) b on b.n = a.n + 1), 'D. the whole queue is ordered by resolve_due_at');
select is((select (i ->> 'resolve_overdue')::boolean from q where i ->> 'grievance_no' = 'GW-3'), true, 'D. GW-3 is resolve-overdue');
select is((select (i ->> 'ack_overdue')::boolean from q where i ->> 'grievance_no' = 'GW-2'), true, 'D. GW-2 is acknowledge-overdue');
select is((select (i ->> 'ack_overdue')::boolean from q where i ->> 'grievance_no' = 'GW-1'), false, 'D. GW-1 (inside its 48 h) is not overdue');
select is((select (i ->> 'ack_overdue')::boolean from q where i ->> 'grievance_no' = 'GW-4'), false, 'D. an acknowledged grievance is never ack-overdue');
select ok(not exists (select 1 from q where i ? 'complainant_name' or i ? 'complainant_contact' or i ? 'description'), 'D. queue items carry no name, contact or description');
select pg_temp.collect(null, 'overdue', 50);
select is((select count(*)::int from q where i ->> 'grievance_no' in ('GW-2','GW-3')), 2, 'D. scope overdue includes GW-2 and GW-3');
select is((select count(*)::int from q where i ->> 'grievance_no' in ('GW-1','GW-4')), 0, 'D. and excludes the ones inside their clocks');
select pg_temp.collect('resolved', 'all', 50);
select is((select count(*)::int from q where i ->> 'grievance_no' = 'GW-5'), 1, 'D. an explicit status filter reaches resolved');
select throws_ok($$select api.grievance_queue('bogus')$$, 'P0001', 'invalid_input', 'D. bad status is invalid_input');
select throws_ok($$select api.grievance_queue(null, 'nonsense')$$, 'P0001', 'invalid_input', 'D. bad scope is invalid_input');
select throws_ok($$select api.grievance_queue(null, 'all', 0)$$, 'P0001', 'invalid_input', 'D. limit 0 is invalid_input');
-- keyset paging by 3 never repeats a row
select pg_temp.collect(null, 'all', 3);
select is((select count(*)::int from q), (select count(distinct i ->> 'id')::int from q), 'D. keyset paging by 3 never repeats a row');
select is((select count(*)::int from q where i ->> 'grievance_no' like 'GW-%'), 7, 'D. and still reaches all 7 open fixtures');
reset role;

-- ============================================================================
-- E. Detail: PII for the officer, one audit row per view, not_found
-- ============================================================================
select pg_temp.as_user(2);
select is(api.grievance_detail('f0840000-0000-7000-8000-000000000101') ->> 'complainant_contact', '+919999900101', 'E. the officer sees the raw contact');
select is(api.grievance_detail('f0840000-0000-7000-8000-000000000101') ->> 'complainant_name', 'Asha Test', 'E. and the name');
select is((api.grievance_detail('f0840000-0000-7000-8000-000000000101') ->> 'registered')::boolean, true, 'E. registered complainants are flagged');
select ok((api.grievance_detail('f0840000-0000-7000-8000-000000000101') -> 'next') @> '[{"to":"acknowledged","requires_reason":false}]'::jsonb,
          'E. the detail lists the legal next states with their reason rule');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'support.grievance.view' and target_id = 'f0840000-0000-7000-8000-000000000101'
            and actor_id = 'f0840000-0000-7000-8000-000000000002'), 4, 'E. every view wrote one audit row (4 views)');
select pg_temp.as_user(2);
select throws_ok($$select api.grievance_detail('f0840000-0000-7000-8000-0000000009ff')$$, 'P0001', 'not_found', 'E. unknown id is not_found');
reset role;
select is((select count(*)::int from audit.audit_log where action = 'support.grievance.view' and target_id = 'f0840000-0000-7000-8000-0000000009ff'), 0, 'E. a failed view writes no audit row');

-- ============================================================================
-- F. Transitions
-- ============================================================================
select pg_temp.as_user(2);
-- acknowledge G6: sets acknowledged_at, handled_by, version; clocks untouched
select is(api.grievance_acknowledge('f0840000-0000-7000-8000-000000000106', 0) ->> 'status', 'acknowledged', 'F. acknowledge moves received to acknowledged');
reset role;
select ok((select acknowledged_at is not null and handled_by = 'f0840000-0000-7000-8000-000000000002' and version = 1
                  and acknowledge_due_at = (select acknowledge_due_at from support.grievance where id = 'f0840000-0000-7000-8000-000000000107')
             from support.grievance where id = 'f0840000-0000-7000-8000-000000000106'),
          'F. acknowledged_at, handled_by and version are set; the due date is untouched');
select pg_temp.as_user(2);
select throws_ok($$select api.grievance_acknowledge('f0840000-0000-7000-8000-000000000106', 1)$$, 'P0001', 'illegal_transition', 'F. acknowledging twice is illegal_transition');
select throws_ok($$select api.grievance_acknowledge('f0840000-0000-7000-8000-000000000107', 5)$$, 'P0001', 'stale_version', 'F. a wrong version is stale_version');
select throws_ok($$select api.grievance_resolve('f0840000-0000-7000-8000-000000000107', 0, 'done')$$, 'P0001', 'illegal_transition', 'F. received cannot jump to resolved');
select throws_ok($$select api.grievance_investigate('f0840000-0000-7000-8000-000000000107', 0)$$, 'P0001', 'illegal_transition', 'F. received cannot jump to investigating');
select throws_ok($$select api.grievance_acknowledge('f0840000-0000-7000-8000-0000000009ff', 0)$$, 'P0001', 'not_found', 'F. unknown id is not_found');
-- investigate, then resolve needs text
select is(api.grievance_investigate('f0840000-0000-7000-8000-000000000106', 1) ->> 'status', 'investigating', 'F. acknowledged moves to investigating without a reason');
select throws_ok($$select api.grievance_resolve('f0840000-0000-7000-8000-000000000106', 2, null)$$, 'P0001', 'reason_required', 'F. resolve without text is reason_required');
select throws_ok($$select api.grievance_resolve('f0840000-0000-7000-8000-000000000106', 2, '   ')$$, 'P0001', 'reason_required', 'F. a blank resolution is reason_required');
select throws_ok($$select api.grievance_resolve('f0840000-0000-7000-8000-000000000106', 2, repeat('x', 4001))$$, 'P0001', 'invalid_input', 'F. a 4001-char resolution is invalid_input');
select is(api.grievance_resolve('f0840000-0000-7000-8000-000000000106', 2, 'Refund arranged') ->> 'status', 'resolved', 'F. resolve with text works');
reset role;
select ok((select resolved_at is not null and resolution = 'Refund arranged' and version = 3 from support.grievance where id = 'f0840000-0000-7000-8000-000000000106'),
          'F. resolved_at, resolution and version are stored');
select pg_temp.as_user(2);
select throws_ok($$select api.grievance_escalate('f0840000-0000-7000-8000-000000000106', 3, 'late')$$, 'P0001', 'illegal_transition', 'F. a resolved grievance is final');
-- reject needs a reason; allowed from received
select throws_ok($$select api.grievance_reject('f0840000-0000-7000-8000-000000000107', 0, '')$$, 'P0001', 'reason_required', 'F. reject without a reason is reason_required');
select is(api.grievance_reject('f0840000-0000-7000-8000-000000000107', 0, 'Duplicate of GW-6') ->> 'status', 'rejected', 'F. reject with a reason works from received');
reset role;
select ok((select resolved_at is not null and resolution = 'Duplicate of GW-6' from support.grievance where id = 'f0840000-0000-7000-8000-000000000107'), 'F. a rejection stores its reason and closing time');
select pg_temp.as_user(2);
select throws_ok($$select api.grievance_reject('f0840000-0000-7000-8000-000000000109', 0, 'again')$$, 'P0001', 'illegal_transition', 'F. a rejected grievance is final');
-- escalate G8 and come back
select throws_ok($$select api.grievance_escalate('f0840000-0000-7000-8000-000000000108', 0, null)$$, 'P0001', 'reason_required', 'F. escalate without a reason is reason_required');
select is(api.grievance_escalate('f0840000-0000-7000-8000-000000000108', 0, 'Needs the NCH liaison') ->> 'status', 'escalated', 'F. escalate with a reason works');
select throws_ok($$select api.grievance_acknowledge('f0840000-0000-7000-8000-000000000108', 1)$$, 'P0001', 'illegal_transition', 'F. escalated cannot be acknowledged');
select throws_ok($$select api.grievance_investigate('f0840000-0000-7000-8000-000000000108', 1)$$, 'P0001', 'reason_required', 'F. returning from escalated needs a reason');
select is(api.grievance_investigate('f0840000-0000-7000-8000-000000000108', 1, 'NCH answered, back to us') ->> 'status', 'investigating', 'F. escalated returns to investigating with a reason');
select is(api.grievance_escalate('f0840000-0000-7000-8000-000000000108', 2, 'Second hand-off') ->> 'status', 'escalated', 'F. it can be escalated again');
select is(api.grievance_resolve('f0840000-0000-7000-8000-000000000108', 3, 'Settled by the senior') ->> 'status', 'resolved', 'F. escalated can resolve directly');
reset role;

-- ============================================================================
-- G. Audit trail and outbox; the clock fields never move; the complainant policy is unchanged
-- ============================================================================
select is((select count(*)::int from audit.audit_log where action = 'support.grievance.status' and target_id = 'f0840000-0000-7000-8000-000000000108'), 4,
          'G. each of the four GW-8 transitions wrote one audit row');
select ok((select reason = 'Needs the NCH liaison' and before ->> 'status' = 'investigating' and after ->> 'status' = 'escalated'
             from audit.audit_log where action = 'support.grievance.status' and target_id = 'f0840000-0000-7000-8000-000000000108' order by id limit 1),
          'G. the audit row carries the reason and the from / to status');
select is((select count(*)::int from platform.outbox_event where aggregate_type = 'grievance' and aggregate_id = 'f0840000-0000-7000-8000-000000000108'
            and event_type = 'grievance.status_changed'), 4, 'G. one outbox event per transition');
select pg_temp.as_user(2);
select is(jsonb_array_length(api.grievance_detail('f0840000-0000-7000-8000-000000000108') -> 'trail'), 4, 'G. the detail trail lists the four transitions');
select is((api.grievance_detail('f0840000-0000-7000-8000-000000000108') -> 'trail' -> 0) ->> 'reason', 'Needs the NCH liaison', 'G. oldest first, with the reason');
reset role;
select ok((select count(*) = 0 from support.grievance where id between 'f0840000-0000-7000-8000-000000000101' and 'f0840000-0000-7000-8000-000000000109'
             and (copy_sent_at is not null)), 'G. nothing sets copy_sent_at (no real send path exists)');

select * from finish();
rollback;
