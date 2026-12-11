-- pgTAP: plan-shape guard for the search retrievers (C-52). The load findings (30,000 products, 2-core dev instance) show a
-- search call is dominated by buffer traffic and CPU, so the cheap retrieval paths must stay index-driven. On a tiny test
-- table the planner prefers a sequential scan, so each check turns sequential scans off for the transaction and asks
-- whether the exact query shape the retrievers use CAN use its GIN index. It fails if someone changes the column type,
-- the operator class or the query shape so that the index no longer applies. It also pins the settings that decide CPU
-- cost: the search functions must not carry a function-level JIT override (the dev database already has jit = off; a fresh database defaults to on, so the global value is deliberately not asserted).
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

create function pg_temp.plan(p_sql text) returns text language plpgsql as $f$
declare r text; acc text := '';
begin
  for r in execute 'explain (costs off) ' || p_sql loop acc := acc || r || E'\n'; end loop;
  return acc;
end $f$;

set local enable_seqscan = off;

-- the FTS retriever (search.candidates): ranked top-N over a tsquery match
select ok(pg_temp.plan($$select d.product_id, ts_rank_cd(d.tsv, to_tsquery('simple', 'men:*'), 32) r
                           from search.product_doc d where d.tsv @@ to_tsquery('simple', 'men:*') order by r desc, d.product_id limit 1000$$)
          like '%Index Scan%product_doc_tsv%', 'FTS retriever can use the GIN index product_doc_tsv');
-- the typo retriever: word similarity operator over the trigram column
select ok(pg_temp.plan($$select d.product_id from search.product_doc d where 'sari' operator(extensions.<%) d.title_trgm$$)
          like '%Index Scan%product_doc_title_trgm%', 'typo retriever can use the trigram GIN index product_doc_title_trgm');
-- the live join reads prices through the btree on sku_id, never through the exclusion (GiST) index (C-50)
select ok(pg_temp.plan($$select x.sku_id from pricing.price x where x.sku_id = any (array['c5ea0000-0000-7000-8000-000000000001'::uuid])$$)
          like '%price_sku_id%', 'price reads use the btree price_sku_id (not the GiST exclusion index)');

-- JIT: the search functions carry no function-level JIT override
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname, p.proname) in (('search','search_products'), ('search','candidates'), ('search','live_rows'), ('api','search_products'), ('api','search_suggest'))
              and exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'jit%')), 0,
          'no search function overrides jit');

select * from finish();
rollback;
