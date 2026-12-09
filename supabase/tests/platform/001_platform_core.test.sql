-- pgTAP: platform + audit core (migration 0002).
-- Invariants from docs/DBSCHEMA.md section 21 and docs/RULES.md (D11 effective-dated rules, D14 audit).
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- schemas and tables ----------
select has_schema('platform', 'schema platform exists');
select has_schema('audit', 'schema audit exists');

select has_table('platform', t, 'platform.' || t || ' exists')
  from unnest(array['config_value','feature_flag','aggregate_counter','outbox_event','inbox','idempotency_key']) as t;
select has_table('audit', t, 'audit.' || t || ' exists')
  from unnest(array['audit_log','masked_key']) as t;

-- ---------- RLS is on everywhere (deny-all: no policies, access only through RPCs) ----------
select ok(c.relrowsecurity, c.oid::regclass::text || ' has row level security enabled')
  from pg_class c
 where c.oid in ('platform.config_value'::regclass, 'platform.feature_flag'::regclass,
                 'platform.aggregate_counter'::regclass, 'platform.outbox_event'::regclass,
                 'platform.inbox'::regclass, 'platform.idempotency_key'::regclass,
                 'audit.audit_log'::regclass, 'audit.masked_key'::regclass);

select is((select count(*)::int from pg_policies where schemaname in ('platform', 'audit')), 0,
          'no RLS policies on platform/audit tables (deny-all by design)');

select is(has_table_privilege(r, 'platform.' || t, 'SELECT'), false, r || ' cannot read platform.' || t)
  from unnest(array['anon', 'authenticated']) as r,
       unnest(array['config_value','feature_flag','outbox_event','inbox','idempotency_key']) as t;

-- ---------- partitioning (D16): event/log tables are partitioned and managed by pg_partman ----------
select is_partitioned('platform', 'outbox_event', 'platform.outbox_event is partitioned');
select is_partitioned('platform', 'inbox', 'platform.inbox is partitioned');
select is_partitioned('audit', 'audit_log', 'audit.audit_log is partitioned');

select cmp_ok((select count(*)::int from pg_inherits where inhparent = 'platform.outbox_event'::regclass), '>', 0,
              'outbox_event has at least one partition');
select cmp_ok((select count(*)::int from pg_inherits where inhparent = 'audit.audit_log'::regclass), '>', 0,
              'audit_log has at least one partition');

select is((select count(*)::int from partman.part_config
            where parent_table in ('platform.outbox_event', 'platform.inbox', 'audit.audit_log')), 3,
          'pg_partman manages all three partitioned tables');

-- ---------- idempotency ----------
select col_is_pk('platform', 'idempotency_key', array['scope', 'key']::name[],
                 'idempotency_key is keyed by (scope, key)');

-- ---------- effective-dated config (D11): no overlap, maker != checker ----------
insert into platform.config_value (key, value, value_type, valid, created_by, reason)
values ('test.rate', '5', 'int', tstzrange(now(), now() + interval '10 days', '[)'),
        '00000000-0000-7000-8000-000000000001', 'pgTAP');

select throws_ok(
  $$insert into platform.config_value (key, value, value_type, valid, created_by, reason)
    values ('test.rate', '6', 'int', tstzrange(now() + interval '5 days', now() + interval '20 days', '[)'),
            '00000000-0000-7000-8000-000000000001', 'pgTAP')$$,
  '23P01', null, 'overlapping valid ranges for the same key and scope are rejected');

select lives_ok(
  $$insert into platform.config_value (key, value, value_type, valid, created_by, reason)
    values ('test.rate', '6', 'int', tstzrange(now() + interval '10 days', now() + interval '20 days', '[)'),
            '00000000-0000-7000-8000-000000000001', 'pgTAP')$$,
  'adjacent (non-overlapping) ranges are accepted');

select lives_ok(
  $$insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
    values ('test.rate', 'seller:abc', '7', 'int', tstzrange(now(), now() + interval '10 days', '[)'),
            '00000000-0000-7000-8000-000000000001', 'pgTAP')$$,
  'the same key may overlap in time under a different scope');

select throws_ok(
  $$insert into platform.config_value (key, value, value_type, valid, created_by, approved_by, reason)
    values ('test.other', '1', 'int', tstzrange(now(), null), '00000000-0000-7000-8000-000000000001',
            '00000000-0000-7000-8000-000000000001', 'pgTAP')$$,
  '23514', null, 'a maker cannot approve their own config row');

select throws_ok(
  $$insert into platform.config_value (key, value, value_type, valid, created_by, reason)
    values ('test.bad_type', '1', 'float', tstzrange(now(), null), '00000000-0000-7000-8000-000000000001', 'pgTAP')$$,
  '23514', null, 'value_type is restricted to int/paise/bps/bool/text/json (no floats, D1)');

-- ---------- feature flags ----------
select throws_ok(
  $$insert into platform.feature_flag (key, description, rollout_pct, updated_by)
    values ('test.flag', 'x', 150, '00000000-0000-7000-8000-000000000001')$$,
  '23514', null, 'rollout_pct must be between 0 and 100');

-- ---------- audit log is append-only (D14) ----------
select is(has_table_privilege(r, 'audit.audit_log', p), false, r || ' cannot ' || p || ' audit.audit_log')
  from unnest(array['anon', 'authenticated', 'service_role']) as r,
       unnest(array['UPDATE', 'DELETE', 'TRUNCATE']) as p;

-- ---------- PII masking ----------
select is(audit.mask_pii('{"phone":"+911234567890","city":"Jaipur","email":"a@b.c"}'::jsonb),
          '{"phone":"***","city":"Jaipur","email":"***"}'::jsonb,
          'mask_pii redacts configured PII keys and keeps the rest');
select ok((select prosecdef from pg_proc where oid = 'audit.mask_pii(jsonb)'::regprocedure),
          'mask_pii is SECURITY DEFINER, so it cannot fail open when RLS hides masked_key from the caller');
select is(has_function_privilege(r, 'audit.mask_pii(jsonb)', 'EXECUTE'), false, r || ' cannot call mask_pii directly')
  from unnest(array['anon', 'authenticated']) as r;

-- ---------- the safety-net audit trigger writes a masked row ----------
create temp table t_audit_probe (id int primary key, phone text);
create trigger t_audit_probe_audit after insert or update or delete on t_audit_probe
  for each row execute function audit.trg_row_change();
insert into t_audit_probe values (1, '+911234567890');

select is((select count(*)::int from audit.audit_log where target_id = '1' and action like '%t_audit_probe.insert'), 1,
          'the audit trigger wrote one row for the insert');
select is((select after ->> 'phone' from audit.audit_log where target_id = '1' and action like '%t_audit_probe.insert'), '***',
          'the audit row stores the phone masked, never raw');

select * from finish();
rollback;
