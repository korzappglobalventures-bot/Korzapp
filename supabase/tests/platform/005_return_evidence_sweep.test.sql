-- pgTAP: storage orphan sweep rule for the return-evidence bucket (migration 0133, C-137).
-- Fixture names carry the hex tag 5b330000 so the checks ignore whatever else the bucket holds. Fake values only. Everything is rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

select ok('return-evidence' = any (platform.storage_sweep_buckets()), 'A. return-evidence is on the allowlist');
select is(array_length(platform.storage_sweep_buckets(), 1), 7, 'A. seven buckets (0226 added ticket-attachments)');
select lives_ok($$select count(*) from platform.storage_sweep_objects('return-evidence', 7)$$, 'A. the bucket has a rule');
select is(has_function_privilege('authenticated', 'platform.storage_sweep_objects(text,int,text[])', 'EXECUTE'), false, 'A. clients still cannot execute the function');
select throws_ok($$select count(*) from platform.storage_sweep_objects('maker-evidence', 7)$$, 'P0001', 'bucket_not_allowed', 'A. other buckets are still refused');

-- a return (no foreign keys across modules) with evidence rows: e1 recorded, e5 recorded but erased
insert into returns.return_request (id, order_id, shipment_id, customer_id, seller_id, customer_choice, request_key)
values ('5b330000-0000-7000-8000-000000000001', '5b330000-0000-7000-8000-000000000002', '5b330000-0000-7000-8000-000000000003',
        '5b330000-0000-7000-8000-000000000004', '5b330000-0000-7000-8000-000000000005', 'pickup', 'pgt-sweep-key-1');
insert into returns.return_evidence (id, return_id, kind, storage_path, uploaded_by) values
  ('5b330000-0000-7000-8000-0000000000e1', '5b330000-0000-7000-8000-000000000001', 'customer_photo',
   'customers/5b330000-0000-7000-8000-000000000004/returns/5b330000-0000-7000-8000-0000000000a1.webp', '5b330000-0000-7000-8000-000000000004'),
  ('5b330000-0000-7000-8000-0000000000e5', '5b330000-0000-7000-8000-000000000001', 'customer_photo',
   'erased/5b330000-0000-7000-8000-0000000000e5', '5b330000-0000-7000-8000-000000000004');

-- a1 recorded and old, a2 old alone, a3 young alone, a5 the file of the erased row (old), plus a folder placeholder
insert into storage.objects (bucket_id, name, created_at, updated_at)
select 'return-evidence', v.n, now() - v.age, now() - v.age from (values
  ('customers/5b330000-0000-7000-8000-000000000004/returns/5b330000-0000-7000-8000-0000000000a1.webp', interval '10 days'),
  ('customers/5b330000-0000-7000-8000-000000000004/returns/5b330000-0000-7000-8000-0000000000a2.webp', interval '10 days'),
  ('customers/5b330000-0000-7000-8000-000000000004/returns/5b330000-0000-7000-8000-0000000000a3.webp', interval '1 day'),
  ('customers/5b330000-0000-7000-8000-000000000004/returns/5b330000-0000-7000-8000-0000000000a5.webp', interval '10 days'),
  ('customers/5b330000-0000-7000-8000-000000000004/returns/.emptyFolderPlaceholder', interval '10 days')) v(n, age);

create function pg_temp.st(p_suffix text) returns text language sql as $$
  select case when not o.referenced then 'orphan' else 'ref' end || '/' || case when o.old_enough then 'old' else 'young' end
    from platform.storage_sweep_objects('return-evidence', 7) o where o.name like '%' || p_suffix
$$;
select is(pg_temp.st('0000000000a1.webp'), 'ref/old', 'B. a file with an evidence row is referenced');
select is(pg_temp.st('0000000000a2.webp'), 'orphan/old', 'B. an old unreferenced file is a candidate');
select is(pg_temp.st('0000000000a3.webp'), 'orphan/young', 'B. a young unreferenced file is not old enough');
select is(pg_temp.st('0000000000a5.webp'), 'orphan/old', 'B. an erased/ evidence row protects no file');
select is((select count(*)::int from platform.storage_sweep_objects('return-evidence', 7) where name like '%emptyFolderPlaceholder'), 0, 'B. folder placeholders are skipped');
select is((select array_agg(right(name, 41) order by name) from platform.storage_sweep_candidates('return-evidence', 7, 5000) where name like '%5b330000%'),
          array['5b330000-0000-7000-8000-0000000000a2.webp', '5b330000-0000-7000-8000-0000000000a5.webp']::text[],
          'C. the candidates are the old orphans only (a1 recorded, a3 young)');
select is((select count(*)::int from platform.storage_sweep_objects('return-evidence', 7, array['nope'])), 0, 'C. p_names narrows the result');

select * from finish();
rollback;
