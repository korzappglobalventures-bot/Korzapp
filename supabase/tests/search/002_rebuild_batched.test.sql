-- pgTAP: search.rebuild_all_batched (migration 0055, C-52, C-56): batch boundaries, idempotency, orphans, privileges.
-- It runs inside this test's transaction with p_commit => false (a COMMIT is not allowed in a transaction block), so it
-- tests the loop, the keyset over product ids and the orphan sweep; the COMMITs themselves are covered by the load run
-- (pg_cron and a plain connection). The test empties search.product_doc inside the transaction (rolled back), so it does
-- not depend on which published products exist; it compares counts with catalog.product.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- Fixtures: this file must pass on a fresh database (CI) where no demo product exists. Seven published products in one
-- category of one seller (the indexer needs only the product row; listings, prices and stock do not matter here).
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, pan_enc, pan_last4, home_state_code, status, approved_at, approved_by) values
  ('5ea10000-0000-7000-8000-000000000001', '0aa10000-0000-7000-8000-000000000001', 'Search Shop A', 'Search A Pvt Ltd', 'sea-shop-a', 'A', '29ABCDE1234F1Z5', convert_to('ABCDE1234F', 'UTF8'), '234F', '29', 'approved', now(), '0aa10000-0000-7000-8000-0000000000ff');
insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('ca5ea000-0000-7000-8000-000000000011', null, 'rb-home', 'Rb Home', 1, true);
insert into catalog.product (id, seller_id, category_id, title, description, attributes, hsn_code, origin_country, status)
  select ('d5ea2000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, '5ea10000-0000-7000-8000-000000000001',
         'ca5ea000-0000-7000-8000-000000000011', 'Rbtest item ' || n, case when n % 2 = 0 then 'handmade brass' end, '{"k":"v"}', '6109', 'IN', 'published'
    from generate_series(1, 7) n;

create temp table _res (label text, r jsonb);
create temp table _n as select count(*)::int as n from catalog.product where status = 'published';
create function pg_temp.run(p_label text, p_batch int) returns void language plpgsql as $f$
declare v jsonb;
begin
  call search.rebuild_all_batched(p_batch, false, v);
  insert into _res values (p_label, v);
end $f$;

select ok((select n from _n) >= 7, 'at least the 7 fixture products are published');
select has_function('search'::name, 'rebuild_all_batched'::name, array['integer', 'boolean', 'jsonb'], 'the batched rebuild exists');
select is(has_function_privilege('anon', 'search.rebuild_all_batched(int, boolean, jsonb)', 'EXECUTE'), false, 'anon cannot run it');
select is(has_function_privilege('authenticated', 'search.rebuild_all_batched(int, boolean, jsonb)', 'EXECUTE'), false, 'authenticated cannot run it');
select is(has_function_privilege('service_role', 'search.rebuild_all_batched(int, boolean, jsonb)', 'EXECUTE'), false, 'service_role cannot run it');
select is((select command from cron.job where jobname = 'search-rebuild-nightly'), 'call search.rebuild_all_batched()', 'the nightly job calls the batched procedure');
select throws_ok($$call search.rebuild_all_batched(0, false)$$, 'P0001', 'invalid_input', 'a batch of 0 is refused');
select throws_ok($$call search.rebuild_all_batched(100001, false)$$, 'P0001', 'invalid_input', 'a batch over 100000 is refused');
select throws_ok($$call search.rebuild_all_batched(null, false)$$, 'P0001', 'invalid_input', 'a null batch is refused');

-- reference: one full single-transaction rebuild
delete from search.product_doc;
select search.rebuild_all();
create temp table _ref as
  select count(*)::int as n, md5(string_agg(product_id::text || '|' || tsv::text || '|' || title_trgm || '|' || category_ids::text, ',' order by product_id)) as h
    from search.product_doc;
select is((select n from _ref), (select n from _n), 'the reference rebuild has one document per published product');

-- batch boundaries: 1, 2, N-1, N, N+1 and the default 5000; every size must give the same documents as the reference
create temp table _sizes (b int);
insert into _sizes select distinct greatest(1, x) from unnest(array[1, 2, (select n from _n) - 1, (select n from _n), (select n from _n) + 1, 5000]) x;
do $d$
declare s record; v jsonb;
begin
  for s in select b from _sizes order by b loop
    delete from search.product_doc;
    call search.rebuild_all_batched(s.b, false, v);
    insert into _res values ('first b=' || s.b, v || jsonb_build_object('docs', (select count(*) from search.product_doc),
      'h', (select md5(string_agg(product_id::text || '|' || tsv::text || '|' || title_trgm || '|' || category_ids::text, ',' order by product_id)) from search.product_doc)));
    call search.rebuild_all_batched(s.b, false, v);
    insert into _res values ('again b=' || s.b, v);
  end loop;
end $d$;

select is((select count(*)::int from _res where label like 'first b=%'), (select count(*)::int from _sizes), 'every batch size ran');
select is((select count(*)::int from _res where label like 'first b=%' and (r ->> 'upserted')::int = (select n from _n)),
          (select count(*)::int from _sizes), 'every batch size upserted exactly one document per published product (no row skipped or doubled at a boundary)');
select is((select count(*)::int from _res where label like 'first b=%' and (r ->> 'docs')::int = (select n from _n)),
          (select count(*)::int from _sizes), 'every batch size left exactly N documents');
select is((select count(*)::int from _res where label like 'first b=%' and r ->> 'h' = (select h from _ref)),
          (select count(*)::int from _sizes), 'every batch size produced the same documents as the single-transaction rebuild');
select is((select count(*)::int from _res where label like 'first b=%' and (r ->> 'batches')::int = ceil((select n from _n)::numeric / substring(label from 9)::int)),
          (select count(*)::int from _sizes), 'the number of batches is ceil(N / batch size)');
select is((select count(*)::int from _res where label like 'again b=%' and (r ->> 'upserted')::int = 0 and (r ->> 'deleted')::int = 0),
          (select count(*)::int from _sizes), 'a second run changes nothing (idempotent)');
select is((select count(*)::int from _res where r ->> 'skipped' <> 'false'), 0, 'no run was skipped');

-- orphans: a document whose product is gone or unpublished is swept at the end
insert into search.product_doc (product_id, seller_id, category_id, category_ids, title_en, country_of_origin, tsv, title_trgm, source_version, src_updated_at)
select '5ea20000-0000-7000-8000-000000000001', d.seller_id, d.category_id, d.category_ids, 'orphan', 'IN', to_tsvector('simple', 'orphan'), 'orphan', 1, now()
  from search.product_doc d limit 1;
select is((select count(*)::int from search.product_doc where product_id = '5ea20000-0000-7000-8000-000000000001'), 1, 'orphan fixture inserted');
select pg_temp.run('orphan', 3);
select is((select (r ->> 'deleted')::int from _res where label = 'orphan'), 1, 'the sweep reports the orphan');
select is((select count(*)::int from search.product_doc where product_id = '5ea20000-0000-7000-8000-000000000001'), 0, 'the orphan document is gone');
select is((select count(*)::int from search.product_doc), (select n from _n), 'real documents are untouched by the sweep');

-- a stale document is refreshed by the batched run, an unchanged one is left alone
update search.product_doc set title_en = 'stale title', title_trgm = 'stale'
 where product_id = (select product_id from search.product_doc order by product_id limit 1);
select pg_temp.run('stale', 2);
select is((select (r ->> 'upserted')::int from _res where label = 'stale'), 1, 'only the changed document is rewritten');

select * from finish();
rollback;
