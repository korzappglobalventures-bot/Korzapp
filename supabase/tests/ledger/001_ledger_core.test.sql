-- pgTAP: ledger core (migration 0010): accounts, balances, partitioned journal, balanced-at-commit,
-- append-only, two-phase pending entries, post_entry idempotency, privileges.
-- Spec: docs/DBSCHEMA.md 13.1-13.3, 13.7 (worked examples), 13.8 (invariants), 05 section 16.
-- Fixtures: the few accounts the examples need are inserted here, inside the test transaction (never seeded by 0010;
-- the chart of accounts is migration 0014). Everything is rolled back at the end.
--
-- Not covered here because pgTAP runs in one session: two CONCURRENT sessions posting the same key (13.8).
-- That belongs in the Testcontainers property tests (docs/DBSCHEMA.md 27, P1-P4).
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure, partitioning, ownership, RLS, privileges
-- ============================================================================
select has_schema('ledger', 'schema ledger exists');
select has_table('ledger', t, 'ledger.' || t || ' exists')
  from unnest(array['account','account_balance','journal_key','journal_entry','journal_line']) as t;

select is_partitioned('ledger', 'journal_entry', 'journal_entry is partitioned');
select is_partitioned('ledger', 'journal_line', 'journal_line is partitioned');
select cmp_ok((select count(*)::int from pg_inherits where inhparent = 'ledger.journal_entry'::regclass), '>=', 2,
              'journal_entry has a default plus at least one dated partition');
select cmp_ok((select count(*)::int from pg_inherits where inhparent = 'ledger.journal_line'::regclass), '>=', 2,
              'journal_line has a default plus at least one dated partition');
select is((select count(*)::int from partman.part_config where parent_table in ('ledger.journal_entry', 'ledger.journal_line')), 2,
          'pg_partman manages both journal tables');
select is((select count(*)::int from partman.part_config
            where parent_table in ('ledger.journal_entry', 'ledger.journal_line')
              and retention_keep_table and retention is null and premake = 3 and partition_interval::interval = interval '1 month'), 2,
          'journal partitions are monthly, premake 3, retained permanently (never dropped)');

-- the partition that contains the current month exists (the default partition does not count)
select ok(exists (
  select 1 from pg_inherits i join pg_class c on c.oid = i.inhrelid
   where i.inhparent = 'ledger.journal_entry'::regclass
     and pg_get_expr(c.relpartbound, c.oid) <> 'DEFAULT'
     and pg_get_expr(c.relpartbound, c.oid) ~ 'FOR VALUES FROM'
     and now() >= (regexp_match(pg_get_expr(c.relpartbound, c.oid), 'FROM \(''([^'']+)''\)'))[1]::timestamptz
     and now() <  (regexp_match(pg_get_expr(c.relpartbound, c.oid), 'TO \(''([^'']+)''\)'))[1]::timestamptz),
  'a journal_entry partition covers the current month');
select ok(exists (
  select 1 from pg_inherits i join pg_class c on c.oid = i.inhrelid
   where i.inhparent = 'ledger.journal_line'::regclass
     and pg_get_expr(c.relpartbound, c.oid) ~ 'FOR VALUES FROM'
     and now() >= (regexp_match(pg_get_expr(c.relpartbound, c.oid), 'FROM \(''([^'']+)''\)'))[1]::timestamptz
     and now() <  (regexp_match(pg_get_expr(c.relpartbound, c.oid), 'TO \(''([^'']+)''\)'))[1]::timestamptz),
  'a journal_line partition covers the current month');

-- RLS on every table, deny-all (no policies); partitioned parents included
select ok(c.relrowsecurity, c.oid::regclass::text || ' has row level security enabled')
  from pg_class c
 where c.oid in ('ledger.account'::regclass, 'ledger.account_balance'::regclass, 'ledger.journal_key'::regclass,
                 'ledger.journal_entry'::regclass, 'ledger.journal_line'::regclass);
select is((select count(*)::int from pg_policies where schemaname = 'ledger'), 0,
          'no RLS policies on ledger tables (deny-all; clients never read the ledger directly)');

-- ownership
select is(pg_get_userbyid(nspowner), 'r_ledger'::name, 'schema ledger is owned by r_ledger')
  from pg_namespace where nspname = 'ledger';
select is(pg_get_userbyid(c.relowner), 'r_ledger'::name, c.oid::regclass::text || ' is owned by r_ledger')
  from pg_class c
 where c.oid in ('ledger.account'::regclass, 'ledger.account_balance'::regclass, 'ledger.journal_key'::regclass,
                 'ledger.journal_entry'::regclass, 'ledger.journal_line'::regclass);
select is(pg_get_userbyid(p.proowner), 'r_ledger'::name, p.oid::regprocedure::text || ' is owned by r_ledger')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'ledger' and p.prokind = 'f';
select is(pg_get_userbyid(proowner), 'r_platform'::name, 'platform.emit_outbox_event is owned by r_platform')
  from pg_proc where oid = 'platform.emit_outbox_event(text,text,text,jsonb,uuid)'::regprocedure;

-- every ledger function is SECURITY DEFINER where it must be, and every one pins search_path
select ok(exists (select 1 from unnest(p.proconfig) cfg where cfg like 'search_path=%'),
          p.oid::regprocedure::text || ' pins search_path')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'ledger' and p.prokind = 'f';
select ok(p.prosecdef, p.oid::regprocedure::text || ' is SECURITY DEFINER')
  from pg_proc p
 where p.oid in ('ledger.post_entry(text,text,text,timestamptz,text,text,jsonb,uuid,bigint,timestamptz)'::regprocedure,
                 'ledger.resolve_entry(bigint,timestamptz,text,uuid)'::regprocedure,
                 'ledger.resolve_entry_by_key(text,text,uuid)'::regprocedure,
                 'platform.emit_outbox_event(text,text,text,jsonb,uuid)'::regprocedure);

-- clients: no schema usage, no table privileges (parents and every partition), no function execute
select is(has_schema_privilege(r, 'ledger', 'USAGE'), false, r || ' has no USAGE on schema ledger')
  from unnest(array['anon', 'authenticated', 'service_role']) as r;
select is(has_table_privilege(r, t, p), false, r || ' cannot ' || p || ' ' || t)
  from unnest(array['anon', 'authenticated', 'service_role']) as r,
       unnest(array['ledger.account','ledger.account_balance','ledger.journal_key','ledger.journal_entry','ledger.journal_line']) as t,
       unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) as p;
select is((select count(*)::int
             from pg_inherits i
            where i.inhparent in ('ledger.journal_entry'::regclass, 'ledger.journal_line'::regclass)
              and (has_table_privilege('anon', i.inhrelid, 'SELECT') or has_table_privilege('authenticated', i.inhrelid, 'SELECT')
                   or has_table_privilege('anon', i.inhrelid, 'INSERT') or has_table_privilege('authenticated', i.inhrelid, 'INSERT'))),
          0, 'no client privilege on any journal partition');
select is(has_function_privilege(r, f, 'EXECUTE'), false, r || ' cannot execute ' || f)
  from unnest(array['anon', 'authenticated', 'service_role']) as r,
       unnest(array['ledger.post_entry(text,text,text,timestamptz,text,text,jsonb,uuid,bigint,timestamptz)',
                    'ledger.resolve_entry(bigint,timestamptz,text,uuid)',
                    'ledger.resolve_entry_by_key(text,text,uuid)',
                    'platform.emit_outbox_event(text,text,text,jsonb,uuid)']) as f;
select ok(p.proacl is not null and not exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0),
          p.oid::regprocedure::text || ' is not executable by PUBLIC')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'ledger' and p.prokind = 'f';
select is(has_function_privilege('r_worker', f, 'EXECUTE'), true, 'r_worker can execute ' || f)
  from unnest(array['ledger.post_entry(text,text,text,timestamptz,text,text,jsonb,uuid,bigint,timestamptz)',
                    'ledger.resolve_entry(bigint,timestamptz,text,uuid)',
                    'ledger.resolve_entry_by_key(text,text,uuid)']) as f;

-- the balance and append-only triggers exist on the parents AND on every partition (PG17 propagation, C-7)
select is((select count(*)::int from pg_inherits i
            where i.inhparent = 'ledger.journal_entry'::regclass
              and not exists (select 1 from pg_trigger t where t.tgrelid = i.inhrelid and t.tgname = 'journal_entry_balanced')),
          0, 'deferred balance trigger is present on every journal_entry partition');
select is((select count(*)::int from pg_inherits i
            where i.inhparent = 'ledger.journal_line'::regclass
              and not exists (select 1 from pg_trigger t where t.tgrelid = i.inhrelid and t.tgname = 'journal_line_balanced')),
          0, 'deferred balance trigger is present on every journal_line partition');
select is((select count(*)::int from pg_inherits i
            where i.inhparent = 'ledger.journal_entry'::regclass
              and not exists (select 1 from pg_trigger t where t.tgrelid = i.inhrelid and t.tgname = 'journal_entry_immutable')),
          0, 'immutability trigger is present on every journal_entry partition');
select is((select count(*)::int from pg_inherits i
            where i.inhparent = 'ledger.journal_line'::regclass
              and not exists (select 1 from pg_trigger t where t.tgrelid = i.inhrelid and t.tgname = 'journal_line_append_only')),
          0, 'append-only trigger is present on every journal_line partition');
select ok(t.tgdeferrable and t.tginitdeferred, t.tgname || ' is deferrable initially deferred')
  from pg_trigger t
 where t.tgrelid in ('ledger.journal_entry'::regclass, 'ledger.journal_line'::regclass)
   and t.tgname in ('journal_entry_balanced', 'journal_line_balanced');

-- ============================================================================
-- B. Fixtures and account constraints
-- ============================================================================
insert into ledger.account (code, owner_type, owner_id, normal_side) values
  ('pa_escrow_clearing',       'platform', null, 'debit'),
  ('commission_revenue',       'platform', null, 'credit'),
  ('gst_output_on_fees',       'platform', null, 'credit'),
  ('tcs_payable',              'platform', null, 'credit'),
  ('tds_payable',              'platform', null, 'credit'),
  ('customer_order_liability', 'customer', '00000000-0000-7000-a000-000000000c01', 'credit'),
  ('seller_payable',           'seller',   '00000000-0000-7000-a000-000000000501', 'credit'),
  ('seller_receivable',        'seller',   '00000000-0000-7000-a000-000000000501', 'debit')
on conflict do nothing;      -- platform accounts may already exist once migration 0014 is applied

select throws_ok($$insert into ledger.account (code, owner_type, owner_id, normal_side)
                   values ('pa_escrow_clearing', 'platform', null, 'debit')$$,
                 '23505', null, 'a second platform account with the same code is rejected (nulls not distinct)');
select throws_ok($$insert into ledger.account (code, owner_type, owner_id, normal_side)
                   values ('not_a_real_code', 'platform', null, 'debit')$$,
                 '23514', null, 'account code is restricted to the chart-of-accounts list');
select throws_ok($$insert into ledger.account (code, owner_type, owner_id, normal_side)
                   values ('seller_payable', 'seller', null, 'credit')$$,
                 '23514', null, 'a seller account needs an owner_id');
select throws_ok($$insert into ledger.account (code, owner_type, owner_id, normal_side)
                   values ('tcs_payable', 'platform', '00000000-0000-7000-a000-000000000501', 'credit')$$,
                 '23514', null, 'a platform account cannot have an owner_id');
select throws_ok($$insert into ledger.account (code, owner_type, owner_id, normal_side)
                   values ('tcs_payable', 'platform', null, 'left')$$,
                 '23514', null, 'normal_side is debit or credit');
select throws_like($$update ledger.account set normal_side = 'debit' where code = 'seller_payable'$$,
                   'append_only%', 'accounts cannot be updated');
select throws_like($$delete from ledger.account where code = 'seller_payable'$$,
                   'append_only%', 'accounts cannot be deleted');

-- baseline: balances of the fixture accounts before this test posts anything
create temp table t_base as
select a.id as account_id,
       coalesce(sum(b.posted_paise), 0)::bigint  as posted,
       coalesce(sum(b.pending_paise), 0)::bigint as pending
  from ledger.account a left join ledger.account_balance b on b.account_id = a.id
 where (a.owner_type = 'platform' and a.code in ('pa_escrow_clearing','commission_revenue','gst_output_on_fees','tcs_payable','tds_payable'))
    or a.owner_id in ('00000000-0000-7000-a000-000000000c01', '00000000-0000-7000-a000-000000000501')
 group by a.id;

create function pg_temp.dposted(p_code text, p_owner uuid default null) returns bigint language sql as $$
  select coalesce(sum(b.posted_paise), 0)::bigint
         - (select t.posted from t_base t join ledger.account a2 on a2.id = t.account_id
             where a2.code = p_code and a2.owner_id is not distinct from p_owner)
    from ledger.account_balance b join ledger.account a on a.id = b.account_id
   where a.code = p_code and a.owner_id is not distinct from p_owner
$$;
create function pg_temp.dpending(p_code text, p_owner uuid default null) returns bigint language sql as $$
  select coalesce(sum(b.pending_paise), 0)::bigint
         - (select t.pending from t_base t join ledger.account a2 on a2.id = t.account_id
             where a2.code = p_code and a2.owner_id is not distinct from p_owner)
    from ledger.account_balance b join ledger.account a on a.id = b.account_id
   where a.code = p_code and a.owner_id is not distinct from p_owner
$$;
-- post with a fixed system actor (post_entry has no auth.uid(); the caller supplies created_by)
create function pg_temp.post(p_key text, p_kind text, p_status text, p_lines jsonb) returns ledger.entry_ref language sql as $$
  select ledger.post_entry(p_key, p_kind, p_status, now(), 'pgtap', p_key, p_lines, '00000000-0000-7000-8000-000000000001')
$$;
create temp table t_e (name text primary key, id bigint not null, at timestamptz not null);

-- ============================================================================
-- C. Worked example A: prepaid INR 1,050, 8% commission (DBSCHEMA 13.7 A)
-- ============================================================================
select lives_ok($$insert into t_e select 'capture', entry_id, entry_created_at from pg_temp.post(
  'pgtap:capture:1', 'capture', 'posted',
  '[{"account":"pa_escrow_clearing","d":105000},
    {"account":"customer_order_liability","owner_id":"00000000-0000-7000-a000-000000000c01","c":105000}]')$$,
  'A. capture posts a balanced entry');
select is(pg_temp.dposted('pa_escrow_clearing'), 105000::bigint, 'A. escrow clearing (debit-normal) is +105000 after capture');
select is(pg_temp.dposted('customer_order_liability', '00000000-0000-7000-a000-000000000c01'), 105000::bigint,
          'A. customer order liability (credit-normal) is +105000 after capture');
select is((select status from ledger.journal_entry where id = (select id from t_e where name = 'capture')), 'posted',
          'A. capture entry is posted');
select is((select count(*)::int from ledger.journal_line
            where entry_id = (select id from t_e where name = 'capture') and entry_created_at = (select at from t_e where name = 'capture')),
          2, 'A. capture has two lines');
select ok((select pg_get_expr(c.relpartbound, c.oid) <> 'DEFAULT' from pg_class c
            where c.oid = (select tableoid from ledger.journal_entry where id = (select id from t_e where name = 'capture'))),
          'A. the entry landed in a dated partition, not the default one');
select ok((select pg_get_expr(c.relpartbound, c.oid) <> 'DEFAULT' from pg_class c
            where c.oid = (select tableoid from ledger.journal_line where entry_id = (select id from t_e where name = 'capture') limit 1)),
          'A. its lines landed in a dated partition, not the default one');

select lives_ok($$insert into t_e select 'delivered', entry_id, entry_created_at from pg_temp.post(
  'pgtap:order_item:1:delivered', 'sale', 'posted',
  '[{"account":"customer_order_liability","owner_id":"00000000-0000-7000-a000-000000000c01","d":105000},
    {"account":"seller_payable","owner_id":"00000000-0000-7000-a000-000000000501","c":94960},
    {"account":"commission_revenue","c":8000},{"account":"gst_output_on_fees","c":1440},
    {"account":"tcs_payable","c":500},{"account":"tds_payable","c":100}]')$$,
  'A. delivery posts the 6-line sale entry');
select is(pg_temp.dposted('customer_order_liability', '00000000-0000-7000-a000-000000000c01'), 0::bigint,
          'A. customer order liability is cleared by delivery');
select is(pg_temp.dposted('seller_payable', '00000000-0000-7000-a000-000000000501'), 94960::bigint, 'A. seller payable +94,960');
select is(pg_temp.dposted('commission_revenue'), 8000::bigint, 'A. commission revenue +8,000');
select is(pg_temp.dposted('gst_output_on_fees'),  1440::bigint, 'A. GST on fees +1,440');
select is(pg_temp.dposted('tcs_payable'),          500::bigint, 'A. TCS payable +500');
select is(pg_temp.dposted('tds_payable'),          100::bigint, 'A. TDS payable +100');
select is(pg_temp.dposted('pa_escrow_clearing'), 105000::bigint, 'A. escrow clearing is not debited a second time at delivery (conflict C-2)');
select is((select sum(amount_paise) filter (where direction = 'D') - sum(amount_paise) filter (where direction = 'C')
             from ledger.journal_line where entry_id = (select id from t_e where name = 'delivered')),
          0::numeric, 'A. the delivery entry nets to zero');   -- sum(bigint) is numeric; is(numeric, bigint) has no overload

-- ============================================================================
-- D. Idempotency (13.8): same key twice -> one entry; same key, different lines -> idempotency_conflict
-- ============================================================================
select lives_ok($$create temp table t_replay as select * from pg_temp.post(
  'pgtap:capture:1', 'capture', 'posted',
  '[{"account":"customer_order_liability","owner_id":"00000000-0000-7000-a000-000000000c01","c":105000},
    {"account":"pa_escrow_clearing","d":105000}]')$$,
  'D. replaying the capture key with the same lines (any line order) succeeds');
select is((select entry_id from t_replay), (select id from t_e where name = 'capture'), 'D. replay returns the original entry id');
select is((select replayed from t_replay), true, 'D. replay is flagged replayed');
select is((select count(*)::int from ledger.journal_entry where idempotency_key = 'pgtap:capture:1'), 1,
          'D. still exactly one journal entry for the key');
select is((select count(*)::int from ledger.journal_key where idempotency_key = 'pgtap:capture:1'), 1,
          'D. exactly one journal_key row for the key');
select is(pg_temp.dposted('pa_escrow_clearing'), 105000::bigint, 'D. replay did not move any balance');
select is((select count(*)::int from platform.outbox_event
            where aggregate_type = 'ledger_entry' and aggregate_id = (select id::text from t_e where name = 'capture')
              and event_type = 'ledger.entry_posted'),
          1, 'D. replay wrote no second outbox event; the first post wrote one');
select throws_like($$select pg_temp.post('pgtap:capture:1', 'capture', 'posted',
  '[{"account":"pa_escrow_clearing","d":105001},
    {"account":"customer_order_liability","owner_id":"00000000-0000-7000-a000-000000000c01","c":105001}]')$$,
  'idempotency_conflict%', 'D. same key with different amounts is idempotency_conflict');
select throws_like($$select pg_temp.post('pgtap:capture:1', 'adjustment', 'posted',
  '[{"account":"pa_escrow_clearing","d":105000},
    {"account":"customer_order_liability","owner_id":"00000000-0000-7000-a000-000000000c01","c":105000}]')$$,
  'idempotency_conflict%', 'D. same key with a different kind is idempotency_conflict');

-- ============================================================================
-- E. Worked example B: self-delivered COD INR 1,050, receivable INR 100.40, then netting (13.7 B)
-- ============================================================================
select lives_ok($$select pg_temp.post(
  'pgtap:cod:1:delivered', 'sale', 'posted',
  '[{"account":"seller_receivable","owner_id":"00000000-0000-7000-a000-000000000501","d":10040},
    {"account":"commission_revenue","c":8000},{"account":"gst_output_on_fees","c":1440},
    {"account":"tcs_payable","c":500},{"account":"tds_payable","c":100}]')$$,
  'B. COD delivery posts the receivable entry');
select is(pg_temp.dposted('seller_receivable', '00000000-0000-7000-a000-000000000501'), 10040::bigint, 'B. seller receivable (debit-normal) +10,040');
select is(pg_temp.dposted('commission_revenue'), 16000::bigint, 'B. commission revenue now 16,000 (prepaid 8,000 + COD 8,000)');
select lives_ok($$select pg_temp.post(
  'pgtap:settle:1:net', 'netting', 'posted',
  '[{"account":"seller_payable","owner_id":"00000000-0000-7000-a000-000000000501","d":10040},
    {"account":"seller_receivable","owner_id":"00000000-0000-7000-a000-000000000501","c":10040}]')$$,
  'B. netting posts one entry that reduces payable and receivable together');
select is(pg_temp.dposted('seller_receivable', '00000000-0000-7000-a000-000000000501'), 0::bigint, 'B. receivable is back to zero after netting');
select is(pg_temp.dposted('seller_payable', '00000000-0000-7000-a000-000000000501'), 84920::bigint, 'B. payable is 94,960 - 10,040 = 84,920');

-- accounts can also be addressed by id; amounts may be integer strings
select lives_ok(format($f$select pg_temp.post('pgtap:byid:1', 'adjustment', 'posted',
  '[{"account_id":%s,"d":"300"},{"account_id":%s,"c":300}]')$f$,
  (select id from ledger.account where code = 'pa_escrow_clearing' and owner_id is null),
  (select id from ledger.account where code = 'commission_revenue' and owner_id is null)),
  'account_id addressing and string amounts are accepted');

-- ============================================================================
-- F. Rejections: unbalanced, one-sided, zero/negative/float, malformed
-- ============================================================================
select throws_like($$select pg_temp.post('pgtap:bad:unbal', 'adjustment', 'posted',
  '[{"account":"pa_escrow_clearing","d":100},{"account":"commission_revenue","c":90}]')$$,
  'unbalanced_entry%', 'F. debits 100 vs credits 90 is rejected inside post_entry');
select throws_like($$select pg_temp.post('pgtap:bad:one', 'adjustment', 'posted',
  '[{"account":"pa_escrow_clearing","d":100}]')$$,
  'unbalanced_entry%', 'F. a one-line (one-sided) entry is rejected');
select throws_like($$select pg_temp.post('pgtap:bad:empty', 'adjustment', 'posted', '[]')$$,
  'unbalanced_entry%', 'F. an entry with no lines is rejected');
select throws_like($$select pg_temp.post('pgtap:bad:zero', 'adjustment', 'posted',
  '[{"account":"pa_escrow_clearing","d":0},{"account":"commission_revenue","c":0}]')$$,
  'invalid_input%', 'F. zero-amount lines are rejected');
select throws_like($$select pg_temp.post('pgtap:bad:neg', 'adjustment', 'posted',
  '[{"account":"pa_escrow_clearing","d":-100},{"account":"commission_revenue","c":-100}]')$$,
  'invalid_input%', 'F. negative amounts are rejected');
select throws_like($$select pg_temp.post('pgtap:bad:float', 'adjustment', 'posted',
  '[{"account":"pa_escrow_clearing","d":10.5},{"account":"commission_revenue","c":10.5}]')$$,
  'invalid_input%', 'F. fractional paise are rejected (money is integer paise)');
select throws_like($$select pg_temp.post('pgtap:bad:both', 'adjustment', 'posted',
  '[{"account":"pa_escrow_clearing","d":100,"c":100},{"account":"commission_revenue","c":100}]')$$,
  'invalid_input%', 'F. a line with both d and c is rejected');
select throws_like($$select pg_temp.post('pgtap:bad:neither', 'adjustment', 'posted',
  '[{"account":"pa_escrow_clearing"},{"account":"commission_revenue","c":100}]')$$,
  'invalid_input%', 'F. a line with neither d nor c is rejected');
select throws_like($$select pg_temp.post('pgtap:bad:obj', 'adjustment', 'posted', '{"account":"pa_escrow_clearing","d":1}')$$,
  'invalid_input%', 'F. lines must be a json array');
select throws_like($$select pg_temp.post('pgtap:bad:acct', 'adjustment', 'posted',
  '[{"account":"no_such_account","d":100},{"account":"commission_revenue","c":100}]')$$,
  'not_found%', 'F. an unknown account is rejected');
select throws_like($$select pg_temp.post('pgtap:bad:owner', 'adjustment', 'posted',
  '[{"account":"seller_payable","owner_id":"00000000-0000-7000-a000-0000000009ff","d":100},{"account":"commission_revenue","c":100}]')$$,
  'not_found%', 'F. a seller account for an owner that has none is rejected');
select throws_like($$select pg_temp.post('pgtap:bad:status', 'adjustment', 'voided',
  '[{"account":"pa_escrow_clearing","d":100},{"account":"commission_revenue","c":100}]')$$,
  'invalid_input%', 'F. an entry cannot be born voided');
select throws_like($$select pg_temp.post('pgtap:bad:kind', 'gift', 'posted',
  '[{"account":"pa_escrow_clearing","d":100},{"account":"commission_revenue","c":100}]')$$,
  'invalid_input%', 'F. unknown kind is rejected');
select throws_like($$select ledger.post_entry('pgtap:bad:actor', 'adjustment', 'posted', now(), null, null,
  '[{"account":"pa_escrow_clearing","d":100},{"account":"commission_revenue","c":100}]', null)$$,
  'invalid_input%', 'F. created_by is required');
select throws_like($$select ledger.post_entry('pgtap:bad:null', 'adjustment', 'posted', now(), null, null, null,
  '00000000-0000-7000-8000-000000000001')$$,
  'invalid_input%', 'F. null lines are rejected');
select is((select count(*)::int from ledger.journal_key where idempotency_key like 'pgtap:bad:%'), 0,
          'F. rejected calls consume no idempotency key');
select is((select count(*)::int from ledger.journal_entry where idempotency_key like 'pgtap:bad:%'), 0,
          'F. rejected calls leave no entry');

-- table-level guards, independent of post_entry (a direct insert as the table owner)
select throws_ok($$with e as (
    insert into ledger.journal_entry (idempotency_key, kind, status, effective_at, created_by)
    values ('pgtap:direct:zero', 'adjustment', 'posted', now(), '00000000-0000-7000-8000-000000000001')
    returning id, created_at)
  insert into ledger.journal_line (entry_id, entry_created_at, account_id, direction, amount_paise)
  select e.id, e.created_at, (select id from ledger.account where code = 'pa_escrow_clearing' and owner_id is null), 'D', 0 from e$$,
  '23514', null, 'F. table CHECK rejects a zero-amount line');
select throws_ok($$with e as (
    insert into ledger.journal_entry (idempotency_key, kind, status, effective_at, created_by)
    values ('pgtap:direct:dir', 'adjustment', 'posted', now(), '00000000-0000-7000-8000-000000000001')
    returning id, created_at)
  insert into ledger.journal_line (entry_id, entry_created_at, account_id, direction, amount_paise)
  select e.id, e.created_at, (select id from ledger.account where code = 'pa_escrow_clearing' and owner_id is null), 'X', 10 from e$$,
  '23514', null, 'F. table CHECK rejects a direction other than D or C');
select throws_ok($$insert into ledger.journal_entry (idempotency_key, kind, status, effective_at, created_by)
  values ('pgtap:direct:kind', 'reversal', 'posted', now(), '00000000-0000-7000-8000-000000000001')$$,
  '23514', null, 'F. table CHECK: kind reversal requires reverses_id');

-- ============================================================================
-- G. Balanced at commit (deferred constraint trigger) - proven with SET CONSTRAINTS ALL IMMEDIATE.
-- If the PG17 partition propagation (C-7) ever fails, THESE tests fail while post_entry's own check still holds.
-- ============================================================================
select throws_like($q$do $x$
  declare v_id bigint; v_at timestamptz;
  begin
    insert into ledger.journal_entry (idempotency_key, kind, status, effective_at, created_by)
    values ('pgtap:direct:unbal', 'adjustment', 'posted', now(), '00000000-0000-7000-8000-000000000001')
    returning id, created_at into v_id, v_at;
    insert into ledger.journal_line (entry_id, entry_created_at, account_id, direction, amount_paise) values
      (v_id, v_at, (select id from ledger.account where code = 'pa_escrow_clearing' and owner_id is null), 'D', 100),
      (v_id, v_at, (select id from ledger.account where code = 'commission_revenue' and owner_id is null), 'C', 50);
    set constraints all immediate;
  end $x$$q$,
  'unbalanced_entry%', 'G. a directly inserted unbalanced entry fails the deferred check');
select throws_like($q$do $x$
  begin
    insert into ledger.journal_entry (idempotency_key, kind, status, effective_at, created_by)
    values ('pgtap:direct:nolines', 'adjustment', 'posted', now(), '00000000-0000-7000-8000-000000000001');
    set constraints all immediate;
  end $x$$q$,
  'unbalanced_entry%', 'G. a directly inserted entry with no lines fails the deferred check');
select throws_like($q$do $x$
  declare v_id bigint; v_at timestamptz;
  begin
    insert into ledger.journal_entry (idempotency_key, kind, status, effective_at, created_by)
    values ('pgtap:direct:oneside', 'adjustment', 'posted', now(), '00000000-0000-7000-8000-000000000001')
    returning id, created_at into v_id, v_at;
    insert into ledger.journal_line (entry_id, entry_created_at, account_id, direction, amount_paise) values
      (v_id, v_at, (select id from ledger.account where code = 'pa_escrow_clearing' and owner_id is null), 'D', 100);
    set constraints all immediate;
  end $x$$q$,
  'unbalanced_entry%', 'G. a directly inserted one-line entry fails the deferred check');
select lives_ok($q$do $x$
  declare v_id bigint; v_at timestamptz;
  begin
    insert into ledger.journal_entry (idempotency_key, kind, status, effective_at, created_by)
    values ('pgtap:direct:ok', 'adjustment', 'pending', now(), '00000000-0000-7000-8000-000000000001')
    returning id, created_at into v_id, v_at;
    insert into ledger.journal_line (entry_id, entry_created_at, account_id, direction, amount_paise) values
      (v_id, v_at, (select id from ledger.account where code = 'pa_escrow_clearing' and owner_id is null), 'D', 100),
      (v_id, v_at, (select id from ledger.account where code = 'commission_revenue' and owner_id is null), 'C', 100);
    set constraints all immediate;
  end $x$$q$,
  'G. a directly inserted balanced entry passes the deferred check');
-- (that direct entry has no account_balance effect and is pending; the consistency test in K excludes it by key)
-- `set constraints all immediate` inside the lives_ok subtransactions above persists once they commit; restore the
-- default so later posts (which insert the entry before its lines) are checked at COMMIT again, not row by row.
set constraints all deferred;

-- ============================================================================
-- H. Two-phase pending entries (13.7 C): pending -> posted | voided, exactly once
-- ============================================================================
select lives_ok($$insert into t_e select 'settle1', entry_id, entry_created_at from pg_temp.post(
  'pgtap:settle:1', 'payout', 'pending',
  '[{"account":"seller_payable","owner_id":"00000000-0000-7000-a000-000000000501","d":5000},
    {"account":"pa_escrow_clearing","c":5000}]')$$,
  'H. a pending release entry is created');
select is((select status from ledger.journal_entry where id = (select id from t_e where name = 'settle1')), 'pending', 'H. status is pending');
select is(pg_temp.dpending('seller_payable', '00000000-0000-7000-a000-000000000501'), -5000::bigint,
          'H. pending_paise on seller payable moves by -5,000 (debit on a credit-normal account)');
select is(pg_temp.dposted('seller_payable', '00000000-0000-7000-a000-000000000501'), 84920::bigint,
          'H. posted_paise on seller payable is untouched while pending');
select is(pg_temp.dpending('pa_escrow_clearing'), -5000::bigint, 'H. pending_paise on escrow moves by -5,000');
select throws_like($$update ledger.journal_entry set kind = 'fee'
  where id = (select id from t_e where name = 'settle1') and created_at = (select at from t_e where name = 'settle1')$$,
  'append_only%', 'H. even a pending entry cannot change anything but status/resolved_at');

select lives_ok($$select ledger.resolve_entry((select id from t_e where name = 'settle1'), (select at from t_e where name = 'settle1'), 'posted')$$,
                'H. resolve_entry(posted) succeeds');
select is((select status from ledger.journal_entry where id = (select id from t_e where name = 'settle1')), 'posted', 'H. entry is now posted');
select ok((select resolved_at is not null from ledger.journal_entry where id = (select id from t_e where name = 'settle1')), 'H. resolved_at is set');
select is(pg_temp.dpending('seller_payable', '00000000-0000-7000-a000-000000000501'), 0::bigint, 'H. pending_paise drained after posting');
select is(pg_temp.dposted('seller_payable', '00000000-0000-7000-a000-000000000501'), 79920::bigint,
          'H. posted_paise moved: 84,920 - 5,000 = 79,920');
select is(pg_temp.dposted('pa_escrow_clearing'), 100300::bigint, 'H. escrow posted: 105,000 + 300 (byid adjustment) - 5,000');
select is((select replayed from ledger.resolve_entry((select id from t_e where name = 'settle1'), (select at from t_e where name = 'settle1'), 'posted')),
          true, 'H. resolving to the same outcome again is a no-op replay');
select is(pg_temp.dposted('seller_payable', '00000000-0000-7000-a000-000000000501'), 79920::bigint, 'H. the replay moved nothing');
select throws_like($$select ledger.resolve_entry((select id from t_e where name = 'settle1'), (select at from t_e where name = 'settle1'), 'voided')$$,
  'illegal_transition%', 'H. a posted entry cannot be voided: resolves at most once');
select throws_like($$update ledger.journal_entry set status = 'voided'
  where id = (select id from t_e where name = 'settle1') and created_at = (select at from t_e where name = 'settle1')$$,
  'append_only%', 'H. a resolved entry cannot be updated directly');
select is((select array_agg(aggregate_seq order by aggregate_seq) from platform.outbox_event
            where aggregate_type = 'ledger_entry' and aggregate_id = (select id::text from t_e where name = 'settle1')),
          array[1, 2]::bigint[], 'H. pending then posted wrote outbox events with seq 1 and 2');

-- void path
select lives_ok($$insert into t_e select 'settle2', entry_id, entry_created_at from pg_temp.post(
  'pgtap:settle:2', 'payout', 'pending',
  '[{"account":"seller_payable","owner_id":"00000000-0000-7000-a000-000000000501","d":3000},
    {"account":"pa_escrow_clearing","c":3000}]')$$,
  'H. a second pending entry is created');
select lives_ok($$select ledger.resolve_entry_by_key('pgtap:settle:2', 'voided')$$, 'H. resolve_entry_by_key(voided) succeeds');
select is((select status from ledger.journal_entry where id = (select id from t_e where name = 'settle2')), 'voided', 'H. entry is voided');
select is(pg_temp.dpending('seller_payable', '00000000-0000-7000-a000-000000000501'), 0::bigint, 'H. voiding discards the pending amount');
select is(pg_temp.dposted('seller_payable', '00000000-0000-7000-a000-000000000501'), 79920::bigint, 'H. voiding never touches posted_paise');
select throws_like($$select ledger.resolve_entry_by_key('pgtap:settle:2', 'posted')$$,
  'illegal_transition%', 'H. a voided entry cannot be posted afterwards');
select throws_like($$select ledger.resolve_entry((select id from t_e where name = 'capture'), (select at from t_e where name = 'capture'), 'posted')$$,
  'illegal_transition%', 'H. an entry born posted cannot be resolved');
select throws_like($$select ledger.resolve_entry(0, now(), 'posted')$$, 'not_found%', 'H. resolving a missing entry is not_found');
select throws_like($$select ledger.resolve_entry_by_key('pgtap:no:such:key', 'posted')$$, 'not_found%', 'H. resolving a missing key is not_found');
select throws_like($$select ledger.resolve_entry((select id from t_e where name = 'settle1'), (select at from t_e where name = 'settle1'), 'maybe')$$,
  'invalid_input%', 'H. outcome must be posted or voided');

-- ============================================================================
-- I. Reversal entries (corrections are new entries, never edits)
-- ============================================================================
select lives_ok($$insert into t_e select 'adj', entry_id, entry_created_at from pg_temp.post(
  'pgtap:adj:1', 'adjustment', 'posted',
  '[{"account":"seller_receivable","owner_id":"00000000-0000-7000-a000-000000000501","d":700},
    {"account":"seller_payable","owner_id":"00000000-0000-7000-a000-000000000501","c":700}]')$$,
  'I. an adjustment is posted');
select lives_ok(format($f$select ledger.post_entry('pgtap:adj:1:reversal', 'reversal', 'posted', now(), 'pgtap', 'pgtap:adj:1',
  '[{"account":"seller_payable","owner_id":"00000000-0000-7000-a000-000000000501","d":700},
    {"account":"seller_receivable","owner_id":"00000000-0000-7000-a000-000000000501","c":700}]',
  '00000000-0000-7000-8000-000000000001', %s, %L)$f$,
  (select id from t_e where name = 'adj'), (select at from t_e where name = 'adj')),
  'I. the swapped-direction reversal is posted with reverses_id set');
select is(pg_temp.dposted('seller_receivable', '00000000-0000-7000-a000-000000000501'), 0::bigint, 'I. receivable is back to zero after reversal');
select is(pg_temp.dposted('seller_payable', '00000000-0000-7000-a000-000000000501'), 79920::bigint, 'I. payable is back to 79,920 after reversal');
select is((select reverses_id from ledger.journal_entry where idempotency_key = 'pgtap:adj:1:reversal'),
          (select id from t_e where name = 'adj'), 'I. reversal points at the original entry');
select throws_like(format($f$select ledger.post_entry('pgtap:bad:rev1', 'reversal', 'posted', now(), null, null,
  '[{"account":"pa_escrow_clearing","d":1},{"account":"commission_revenue","c":1}]', '00000000-0000-7000-8000-000000000001')$f$),
  'invalid_input%', 'I. kind reversal without reverses_id is rejected');
select throws_like(format($f$select ledger.post_entry('pgtap:bad:rev2', 'adjustment', 'posted', now(), null, null,
  '[{"account":"pa_escrow_clearing","d":1},{"account":"commission_revenue","c":1}]', '00000000-0000-7000-8000-000000000001', %s, %L)$f$,
  (select id from t_e where name = 'adj'), (select at from t_e where name = 'adj')),
  'invalid_input%', 'I. reverses_id on a non-reversal kind is rejected');
select throws_like($$select ledger.post_entry('pgtap:bad:rev3', 'reversal', 'posted', now(), null, null,
  '[{"account":"pa_escrow_clearing","d":1},{"account":"commission_revenue","c":1}]', '00000000-0000-7000-8000-000000000001', 0, now())$$,
  'not_found%', 'I. reversing an entry that does not exist is rejected');
select lives_ok($$insert into t_e select 'pend3', entry_id, entry_created_at from pg_temp.post(
  'pgtap:pend:3', 'payout', 'pending',
  '[{"account":"seller_payable","owner_id":"00000000-0000-7000-a000-000000000501","d":10},{"account":"pa_escrow_clearing","c":10}]')$$,
  'I. a third pending entry is created');
select throws_like(format($f$select ledger.post_entry('pgtap:bad:rev4', 'reversal', 'posted', now(), null, null,
  '[{"account":"pa_escrow_clearing","d":10},{"account":"seller_payable","owner_id":"00000000-0000-7000-a000-000000000501","c":10}]',
  '00000000-0000-7000-8000-000000000001', %s, %L)$f$,
  (select id from t_e where name = 'pend3'), (select at from t_e where name = 'pend3')),
  'illegal_transition%', 'I. a pending entry cannot be reversed');
select lives_ok($$select ledger.resolve_entry_by_key('pgtap:pend:3', 'voided')$$, 'I. the third pending entry is voided (keeps balances unchanged)');

-- ============================================================================
-- J. Append-only (13.8): lines, posted/voided entries, keys, truncate
-- ============================================================================
select throws_like($$update ledger.journal_line set amount_paise = amount_paise + 1
  where entry_id = (select id from t_e where name = 'capture')$$, 'append_only%', 'J. UPDATE on journal_line is rejected');
select throws_like($$delete from ledger.journal_line where entry_id = (select id from t_e where name = 'capture')$$,
  'append_only%', 'J. DELETE on journal_line is rejected');
select throws_like($$update ledger.journal_entry set kind = 'fee' where id = (select id from t_e where name = 'capture')$$,
  'append_only%', 'J. UPDATE on a posted entry is rejected');
select throws_like($$update ledger.journal_entry set status = 'voided' where id = (select id from t_e where name = 'capture')$$,
  'append_only%', 'J. a posted entry cannot be voided by UPDATE');
select throws_like($$delete from ledger.journal_entry where id = (select id from t_e where name = 'capture')$$,
  'append_only%', 'J. DELETE on journal_entry is rejected');
select throws_like($$update ledger.journal_entry set status = 'posted' where id = (select id from t_e where name = 'settle2')$$,
  'append_only%', 'J. a voided entry cannot be revived');
select throws_like($$update ledger.journal_key set entry_id = 1 where idempotency_key = 'pgtap:capture:1'$$,
  'append_only%', 'J. UPDATE on journal_key is rejected');
select throws_like($$delete from ledger.journal_key where idempotency_key = 'pgtap:capture:1'$$,
  'append_only%', 'J. DELETE on journal_key is rejected');
-- TRUNCATE is refused by Postgres itself while the table has pending (deferred) trigger events, before our BEFORE TRUNCATE
-- trigger can run: fire the deferred balance checks now, then test the trigger.
set constraints all immediate;
select throws_like($$truncate ledger.journal_line$$, 'append_only%', 'J. TRUNCATE journal_line is rejected');
select throws_like($$truncate ledger.journal_entry cascade$$, 'append_only%', 'J. TRUNCATE journal_entry is rejected');
set constraints all deferred;

-- ============================================================================
-- K. Balances stay consistent with the lines; sharding; outbox
-- ============================================================================
-- For every fixture account: change in posted balance == signed sum of its lines in 'posted' pgtap entries;
-- change in pending balance == signed sum of its lines in 'pending' pgtap entries (none remain).
select is((
  select count(*)::int
    from t_base t
    join ledger.account a on a.id = t.account_id
    cross join lateral (
      select coalesce(sum(case when l.direction = case a.normal_side when 'debit' then 'D' else 'C' end
                               then l.amount_paise else -l.amount_paise end) filter (where e.status = 'posted'), 0)::bigint  as exp_posted,
             coalesce(sum(case when l.direction = case a.normal_side when 'debit' then 'D' else 'C' end
                               then l.amount_paise else -l.amount_paise end) filter (where e.status = 'pending'), 0)::bigint as exp_pending
        from ledger.journal_line l
        join ledger.journal_entry e on e.id = l.entry_id and e.created_at = l.entry_created_at
       where l.account_id = a.id and e.idempotency_key like 'pgtap:%' and e.idempotency_key not like 'pgtap:direct:%'
    ) x
    cross join lateral (
      select coalesce(sum(b.posted_paise), 0)::bigint - t.posted as act_posted,
             coalesce(sum(b.pending_paise), 0)::bigint - t.pending as act_pending
        from ledger.account_balance b where b.account_id = a.id
    ) y
   where x.exp_posted <> y.act_posted or x.exp_pending <> y.act_pending),
  0, 'K. account_balance (sum of shards) equals the signed sum of journal lines for every fixture account');

select is((select count(*)::int from ledger.journal_entry
            where idempotency_key like 'pgtap:%' and idempotency_key not like 'pgtap:direct:%'
              and (select coalesce(sum(amount_paise) filter (where direction = 'D'), 0)
                        - coalesce(sum(amount_paise) filter (where direction = 'C'), 0)
                     from ledger.journal_line l where l.entry_id = journal_entry.id and l.entry_created_at = journal_entry.created_at) <> 0),
          0, 'K. every entry written by this test nets to zero (property check over all fixtures)');

select ok((select coalesce(max(b.shard), 0) between 0 and 7 from ledger.account_balance b
            join ledger.account a on a.id = b.account_id where a.owner_type = 'platform' and a.code = 'pa_escrow_clearing'),
          'K. hot platform account shards stay within 0..7');
select is((select count(*)::int from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.owner_type <> 'platform' and b.shard <> 0), 0, 'K. seller and customer accounts use shard 0 only');
select is((select count(*)::int from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code not in ('pa_escrow_clearing', 'commission_revenue') and b.shard <> 0), 0,
          'K. only pa_escrow_clearing and commission_revenue are sharded');
select ok(ledger.balance_shard('pa_escrow_clearing', 'platform', 42) between 0 and 7
         and ledger.balance_shard('pa_escrow_clearing', 'platform', 42) = ledger.balance_shard('pa_escrow_clearing', 'platform', 42),
          'K. shard choice is within 0..7 and deterministic per entry (resolve hits the same shard as post)');
select is(ledger.balance_shard('seller_payable', 'seller', 42), 0::smallint, 'K. non-hot accounts always map to shard 0');

select is((select count(*)::int from platform.outbox_event
            where aggregate_type = 'ledger_entry' and aggregate_id = (select id::text from t_e where name = 'delivered')
              and event_type = 'ledger.entry_posted' and payload ->> 'idempotency_key' = 'pgtap:order_item:1:delivered'
              and (payload ->> 'total_paise')::bigint = 105000),
          1, 'K. posting wrote one outbox event with the key and the total');
select is((select count(*)::int from ledger.journal_entry e
             join pg_class c on c.oid = e.tableoid
            where pg_get_expr(c.relpartbound, c.oid) = 'DEFAULT' and e.idempotency_key like 'pgtap:%'), 0,
          'K. nothing this test wrote landed in a default partition');

-- ============================================================================
-- L. (runs last on purpose) posting as r_worker, reversals, status conflicts, partition ownership.
-- These post to pa_escrow_clearing / commission_revenue, the same accounts whose absolute deltas sections H and K assert,
-- so they must not run before them. Their own balance effect is checked by the property test in K's style below.
-- ============================================================================
-- G2. The deferred balance trigger must work for the role that actually posts (r_worker has no SELECT on journal_line):
-- tg_check_entry_balanced is SECURITY DEFINER. A bad function owner/privilege would raise here or read zero lines.
-- r_worker has no USAGE on schema `extensions` (where pgTAP lives), so pgTAP functions cannot be called while
-- acting as r_worker: run the steps in a plain block, record the outcome in a GUC, and assert as the normal role.
set local role r_worker;
do $x$
begin
  perform ledger.post_entry('pgtap:worker:1', 'adjustment', 'posted', now(), 'pgtap', 'pgtap:worker:1',
    '[{"account":"pa_escrow_clearing","d":500},{"account":"commission_revenue","c":500}]'::jsonb,
    '00000000-0000-7000-8000-000000000001');
  set constraints all immediate;   -- fires the deferred balance trigger now, as r_worker
  set constraints all deferred;
  perform set_config('pgtap.worker_result', 'ok', true);
exception when others then
  perform set_config('pgtap.worker_result', sqlstate || ' ' || sqlerrm, true);
end $x$;
reset role;
select is(current_setting('pgtap.worker_result'), 'ok',
          'G2. r_worker can post a balanced entry and the deferred balance check passes when fired as r_worker');

-- G3. Reversals: exactly once, and an exact mirror (13.3 / 13.8).
create temp table t_rev as
  select entry_id, entry_created_at from ledger.post_entry('pgtap:rev:orig', 'adjustment', 'posted', now(), 'pgtap', 'pgtap:rev:orig',
    '[{"account":"pa_escrow_clearing","d":700},{"account":"commission_revenue","c":700}]'::jsonb,
    '00000000-0000-7000-8000-000000000001');
select lives_ok(
  $q$select ledger.post_entry('pgtap:rev:r1', 'reversal', 'posted', now(), 'pgtap', 'pgtap:rev:r1',
       '[{"account":"pa_escrow_clearing","c":700},{"account":"commission_revenue","d":700}]'::jsonb,
       '00000000-0000-7000-8000-000000000001', (select entry_id from t_rev), (select entry_created_at from t_rev))$q$,
  'G3. a mirror reversal of a posted entry is accepted');
select is((select replayed from ledger.post_entry('pgtap:rev:r1', 'reversal', 'posted', now(), 'pgtap', 'pgtap:rev:r1',
       '[{"account":"pa_escrow_clearing","c":700},{"account":"commission_revenue","d":700}]'::jsonb,
       '00000000-0000-7000-8000-000000000001', (select entry_id from t_rev), (select entry_created_at from t_rev))), true,
  'G3. replaying the same reversal key is a replay, not a second reversal');
select throws_like(
  $q$select ledger.post_entry('pgtap:rev:r2', 'reversal', 'posted', now(), 'pgtap', 'pgtap:rev:r2',
       '[{"account":"pa_escrow_clearing","c":700},{"account":"commission_revenue","d":700}]'::jsonb,
       '00000000-0000-7000-8000-000000000001', (select entry_id from t_rev), (select entry_created_at from t_rev))$q$,
  'illegal_transition%', 'G3. a posted entry cannot be reversed twice under a different key');
create temp table t_rev2 as
  select entry_id, entry_created_at from ledger.post_entry('pgtap:rev:orig2', 'adjustment', 'posted', now(), 'pgtap', 'pgtap:rev:orig2',
    '[{"account":"pa_escrow_clearing","d":300},{"account":"commission_revenue","c":300}]'::jsonb,
    '00000000-0000-7000-8000-000000000001');
select throws_like(
  $q$select ledger.post_entry('pgtap:rev:bad', 'reversal', 'posted', now(), 'pgtap', 'pgtap:rev:bad',
       '[{"account":"pa_escrow_clearing","c":299},{"account":"commission_revenue","d":299}]'::jsonb,
       '00000000-0000-7000-8000-000000000001', (select entry_id from t_rev2), (select entry_created_at from t_rev2))$q$,
  'invalid_input%', 'G3. a reversal that is not an exact mirror of the original is rejected');
select lives_ok(
  $q$select ledger.post_entry('pgtap:status:1', 'adjustment', 'pending', now(), 'pgtap', 'pgtap:status:1',
       '[{"account":"pa_escrow_clearing","d":200},{"account":"commission_revenue","c":200}]'::jsonb,
       '00000000-0000-7000-8000-000000000001')$q$,
  'G3. a pending entry is accepted');
select throws_like(
  $q$select ledger.post_entry('pgtap:status:1', 'adjustment', 'posted', now(), 'pgtap', 'pgtap:status:1',
       '[{"account":"pa_escrow_clearing","d":200},{"account":"commission_revenue","c":200}]'::jsonb,
       '00000000-0000-7000-8000-000000000001')$q$,
  'idempotency_conflict%', 'G3. same key and lines but asking for posted while the stored entry is pending is a conflict, not a replay');

-- every journal partition (not just the parents) is owned by r_ledger
select is((select count(*)::int from pg_inherits i join pg_class c on c.oid = i.inhrelid
            where i.inhparent in ('ledger.journal_entry'::regclass, 'ledger.journal_line'::regclass)
              and pg_get_userbyid(c.relowner) <> 'r_ledger'), 0, 'every journal partition is owned by r_ledger');


select * from finish();
rollback;
