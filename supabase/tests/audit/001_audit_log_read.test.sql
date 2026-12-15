-- pgTAP: api.get_audit_log and api.audit_log_filters (migration 0104). Rows are inserted directly into
-- audit.audit_log (as the migrating role, like a real trigger or RPC would), then read back as real callers.
-- Results are stored in a temp table (tag -> jsonb) so assertions run as the migrating role. Fixtures rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_function('api'::name, f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('get_audit_log', array['text','text','text','integer','integer']),
               ('audit_log_filters', array[]::text[])) f(n, a);
select is(pg_get_userbyid(p.proowner)::text, 'postgres', 'api.' || p.proname || ' is owned by the migrating role')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('get_audit_log', 'audit_log_filters');
select ok(p.prosecdef and p.provolatile = 's' and coalesce(p.proconfig @> array['search_path=""'], false),
          'api.' || p.proname || ' is STABLE SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('get_audit_log', 'audit_log_filters');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join (values ('api.get_audit_log(text, text, text, int, int)'), ('api.audit_log_filters()')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0
              and p.proname in ('get_audit_log', 'audit_log_filters')),
          0, 'neither RPC is executable by PUBLIC');

-- ============================================================================
-- B. Fixtures (as the migrating role)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

-- identity fixtures: platform staff WITH audit.view (e1), a platform role WITHOUT it (e2), a user with no roles (e3)
insert into identity.role (id, code, scope) values
  ('ae040000-0000-7000-8000-000000000001', 'pgt_aud_viewer',  'platform'),
  ('ae040000-0000-7000-8000-000000000002', 'pgt_aud_nothing', 'platform');
insert into identity.permission (role_id, code) values
  ('ae040000-0000-7000-8000-000000000001', 'audit.view');
insert into identity.user_role (user_id, role_id, granted_by) values
  ('c1040000-0000-7000-8000-0000000000e1', 'ae040000-0000-7000-8000-000000000001', '0a040000-0000-7000-8000-0000000000a2'),
  ('c1040000-0000-7000-8000-0000000000e2', 'ae040000-0000-7000-8000-000000000002', '0a040000-0000-7000-8000-0000000000a2');

-- three rows, the newest in the table at insert time (clock_timestamp, 1 ms apart: the read RPC pages newest-first, so the test must not depend on how many
-- rows other work already wrote). Every role, action and target_type is fixture-only (pgt_*), so filter counts stay exact on a database with real audit rows. Distinct actor_role/action/target_type; row 1 carries a masked-key field in `after`
-- UNMASKED (as if a future call site forgot audit.mask_pii), to prove the RPC's defensive re-mask actually fires.
insert into audit.audit_log (at, actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after) values
  (clock_timestamp(), 'c1040000-0000-7000-8000-000000000001', 'pgt_moderator', 'pgt.listing.moderate', 'pgt.listing', 'lst-0001',
   'looks fine', 'req-0001', null, jsonb_build_object('status', 'published', 'phone', '+919876500099')),
  (clock_timestamp() + interval '1 millisecond', 'c1040000-0000-7000-8000-000000000002', 'pgt_ops_admin', 'pgt.seller.suspend', 'pgt.seller', 'slr-0001',
   'policy violation', 'req-0002', jsonb_build_object('status', 'approved'), jsonb_build_object('status', 'suspended')),
  (clock_timestamp() + interval '2 milliseconds', null, 'system', 'pgt.cron.sweep', 'pgt.job', 'job-0001',
   null, 'req-0003', null, jsonb_build_object('deleted', 3));
create temp table rows_ (tag text primary key, id bigint);
insert into rows_ select 'r1', a.id from audit.audit_log a where a.request_id = 'req-0001';
insert into rows_ select 'r2', a.id from audit.audit_log a where a.request_id = 'req-0002';
insert into rows_ select 'r3', a.id from audit.audit_log a where a.request_id = 'req-0003';
grant all on rows_ to authenticated;

-- ============================================================================
-- C. Authentication, input and permission
-- ============================================================================
set local role anon;
select throws_ok($$select api.get_audit_log()$$, '42501', null, 'C. anon cannot call get_audit_log');
select throws_ok($$select api.audit_log_filters()$$, '42501', null, 'C. anon cannot call audit_log_filters');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.get_audit_log()$$, 'P0001', 'not_authenticated', 'C. get_audit_log without a subject: not_authenticated');
select throws_ok($$select api.audit_log_filters()$$, 'P0001', 'not_authenticated', 'C. audit_log_filters without a subject: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"c1040000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.get_audit_log(null, null, null, 0)$$, 'P0001', 'invalid_input', 'C. limit 0 is invalid_input');
select throws_ok($$select api.get_audit_log(null, null, null, 10, -1)$$, 'P0001', 'invalid_input', 'C. negative offset is invalid_input');
select throws_ok($$select api.get_audit_log(null, '')$$, 'P0001', 'invalid_input', 'C. empty action is invalid_input');
select set_config('request.jwt.claims', '{"sub":"c1040000-0000-7000-8000-0000000000e2","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.get_audit_log()$$, 'P0001', 'forbidden', 'C. platform staff without audit.view: forbidden');
select throws_ok($$select api.audit_log_filters()$$, 'P0001', 'forbidden', 'C. audit_log_filters without audit.view: forbidden');
select set_config('request.jwt.claims', '{"sub":"c1040000-0000-7000-8000-0000000000e3","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.get_audit_log()$$, 'P0001', 'forbidden', 'C. a user with no roles: forbidden');
reset role;

-- ============================================================================
-- D. api.get_audit_log, as platform staff with audit.view
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1040000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
insert into res select 'all', api.get_audit_log(null, null, null, 50, 0);
insert into res select 'by_role', api.get_audit_log('pgt_ops_admin');
insert into res select 'by_action', api.get_audit_log(null, 'pgt.cron.sweep');
insert into res select 'by_target', api.get_audit_log(null, null, 'pgt.listing');
insert into res select 'p1', api.get_audit_log(null, null, null, 1, 0);
insert into res select 'filters', api.audit_log_filters();
reset role;

select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'all')) k),
          array['items', 'limit', 'offset', 'total'], 'D. get_audit_log top-level keys are exactly the contract keys');
select is((select array_agg(k order by k) from jsonb_object_keys((select r -> 'items' -> 0 from res where tag = 'all')) k),
          array['action', 'actor_id', 'actor_role', 'after', 'at', 'before', 'id', 'reason', 'request_id', 'row_hash', 'target_id', 'target_type'],
          'D. item keys are exactly the contract keys');
select is((select count(*)::int from res, jsonb_array_elements(r -> 'items') e
             where tag = 'all' and (e ->> 'id')::bigint in (select id from rows_)),
          3, 'D. all three fixture rows come back');
select is((select array_agg((e ->> 'id')::bigint order by n_) from res, jsonb_array_elements(r -> 'items') with ordinality t(e, n_)
             where tag = 'all' and (e ->> 'id')::bigint in (select id from rows_)),
          array[(select id from rows_ where tag = 'r3'), (select id from rows_ where tag = 'r2'), (select id from rows_ where tag = 'r1')],
          'D. newest first');
select is((select e ->> 'actor_role' || '|' || (e ->> 'action') || '|' || (e ->> 'target_type') || '|' || (e ->> 'reason')
             from res, jsonb_array_elements(r -> 'items') e where tag = 'all' and (e ->> 'id')::bigint = (select id from rows_ where tag = 'r2')),
          'pgt_ops_admin|pgt.seller.suspend|pgt.seller|policy violation', 'D. row 2: actor_role, action, target_type, reason');
select is((select e -> 'before' ->> 'status' || '|' || (e -> 'after' ->> 'status')
             from res, jsonb_array_elements(r -> 'items') e where tag = 'all' and (e ->> 'id')::bigint = (select id from rows_ where tag = 'r2')),
          'approved|suspended', 'D. row 2: before/after status survive untouched (not a masked key)');
select is((select e -> 'after' ->> 'phone' from res, jsonb_array_elements(r -> 'items') e where tag = 'all' and (e ->> 'id')::bigint = (select id from rows_ where tag = 'r1')),
          '***', 'D. row 1: an unmasked phone left in `after` by a hypothetical bad call site IS masked on read (defensive re-mask)');
select is((select e -> 'after' ->> 'status' from res, jsonb_array_elements(r -> 'items') e where tag = 'all' and (e ->> 'id')::bigint = (select id from rows_ where tag = 'r1')),
          'published', 'D. row 1: a non-masked-key field in the same object is untouched');
select is((select e ->> 'actor_id' from res, jsonb_array_elements(r -> 'items') e where tag = 'all' and (e ->> 'id')::bigint = (select id from rows_ where tag = 'r3')),
          null, 'D. row 3 (a system actor): actor_id is null, not an error');
select is((select concat_ws('|', r ->> 'total', jsonb_array_length(r -> 'items')) from res where tag = 'by_role'), '1|1', 'D. actor_role filter: pgt_ops_admin returns exactly row 2');
select is((select concat_ws('|', r ->> 'total', jsonb_array_length(r -> 'items')) from res where tag = 'by_action'), '1|1', 'D. action filter: pgt.cron.sweep returns exactly row 3');
select is((select concat_ws('|', r ->> 'total', jsonb_array_length(r -> 'items')) from res where tag = 'by_target'), '1|1', 'D. target_type filter: pgt.listing returns exactly row 1');
select is((select r ->> 'limit' from res where tag = 'p1'), '1', 'D. limit is echoed');
select is((select jsonb_array_length(r -> 'items') from res where tag = 'p1'), 1, 'D. limit 1 returns one row');

-- ============================================================================
-- E. api.audit_log_filters
-- ============================================================================
select is((select array_agg(k order by k) from jsonb_object_keys((select r from res where tag = 'filters')) k),
          array['actions', 'actor_roles', 'target_types'], 'E. audit_log_filters top-level keys are exactly actor_roles, actions and target_types');
select ok((select r -> 'actions' ? 'pgt.listing.moderate' from res where tag = 'filters'), 'E. actions includes a fixture action');
select ok((select r -> 'actions' ? 'pgt.seller.suspend' from res where tag = 'filters'), 'E. actions includes another fixture action');
select ok((select r -> 'target_types' ? 'pgt.seller' from res where tag = 'filters'), 'E. target_types includes a fixture target type');
select ok((select r -> 'actor_roles' ? 'pgt_ops_admin' from res where tag = 'filters'), 'E. actor_roles includes a fixture actor_role');
select ok((select r -> 'actor_roles' ? 'system' from res where tag = 'filters'), 'E. actor_roles includes the system actor fixture');
select is((select jsonb_typeof(r -> 'actions') from res where tag = 'filters'), 'array', 'E. actions is a JSON array');

select * from finish();
rollback;
