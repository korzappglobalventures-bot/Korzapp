-- pgTAP: generic RLS invariant. docs/RULES.md section 6: "RLS is enabled in the same migration that creates the table",
-- including tables in non-exposed schemas (defence in depth). This catches a forgotten `enable row level security`
-- in ANY module schema, now and in every future migration, without a per-table list to maintain.
begin;
set local search_path to extensions, public;
select no_plan();

select is(
  (select coalesce(array_agg(n.nspname || '.' || c.relname order by n.nspname, c.relname), '{}'::text[])
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p')            -- ordinary and partitioned tables
      and not c.relispartition               -- partitions are reached only through their parent
      and not c.relrowsecurity
      and n.nspname = any (array['identity','parties','catalog','pricing','inventory','cart','oms','payments',
                                 'ledger','tax','logistics','returns','trust','reviews','support','compliance',
                                 'notify','search','growth','platform','audit'])),
  '{}'::text[],
  'every table in a module schema has row level security enabled');

select * from finish();
rollback;
