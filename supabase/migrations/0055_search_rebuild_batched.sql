-- 0055_search_rebuild_batched.sql
-- Source: docs/DBSCHEMA.md 22.2, C-52 (measurements) and C-56 (this design).
-- (0053 is reserved for the seller-onboarding write RPCs and 0054 for the guest cart.)
--
-- search.rebuild_all() is one statement in one transaction: 23 s at 30,000 products, so it holds a snapshot and row
-- locks for its whole run and grows linearly. The nightly job now calls search.rebuild_all_batched(), which walks the
-- published products in id order, p_batch (default 5000) at a time, through search.refresh_product_docs(ids) and
-- COMMITs between batches, so no transaction lasts longer than one batch.
--
--  * Idempotent: each batch is the same changed-only upsert; running it twice changes nothing the second time, and a
--    run killed half-way is simply repeated (batches already done are no-ops).
--  * Lock: one session-level advisory lock (the SAME key search.refresh_product_docs uses) is held for the whole run,
--    across the commits. The minute cron refresh therefore returns skipped, as it did during the single-transaction
--    rebuild. Inside this session the per-batch xact lock is re-entrant. A second rebuild returns skipped as well.
--  * Orphans (documents of products that are no longer published) are deleted at the end, in their own transaction.
--  * It is a PROCEDURE and NOT security definer: PostgreSQL refuses COMMIT inside a SECURITY DEFINER or SET-clause
--    routine ("invalid transaction termination"). Only postgres (pg_cron) can execute it. Names are schema-qualified.
--  * p_commit => false skips the COMMITs so it can run inside a transaction (pgTAP, or a rolled-back load test);
--    it then behaves like rebuild_all() cut into batches.
--  * The session lock is released with pg_advisory_unlock at the end. A procedure that raises mid-run cannot release it
--    inside an exception block (no COMMIT is allowed there), so it is released when the connection ends; pg_cron starts
--    a fresh connection for every run. Do not call this from a long-lived pooled connection that survives an error.
--
-- A limit cannot be told apart from a failure by the caller: result.skipped = true means "another refresh holds the lock".

create procedure search.rebuild_all_batched(p_batch int default 5000, p_commit boolean default true,
                                            inout p_result jsonb default null)
language plpgsql as $$
declare
  v_last    uuid := null;
  v_ids     uuid[];
  v_up      int := 0;
  v_del     int := 0;
  v_batches int := 0;
  v_r       jsonb;
begin
  if p_batch is null or p_batch < 1 or p_batch > 100000 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'p_batch must be between 1 and 100000';
  end if;
  if not pg_catalog.pg_try_advisory_lock(pg_catalog.hashtext('search.refresh_product_docs')) then
    p_result := pg_catalog.jsonb_build_object('upserted', 0, 'deleted', 0, 'batches', 0, 'skipped', true);
    return;
  end if;

  loop
    select pg_catalog.array_agg(x.id order by x.id) into v_ids
      from (select p.id from catalog.product p
             where p.status = 'published' and (v_last is null or p.id > v_last)
             order by p.id limit p_batch) x;
    exit when v_ids is null;
    v_r := search.refresh_product_docs(v_ids, false);
    v_up := v_up + (v_r ->> 'upserted')::int;
    v_batches := v_batches + 1;
    v_last := v_ids[pg_catalog.cardinality(v_ids)];
    if p_commit then commit; end if;
  end loop;

  delete from search.product_doc d
   where not exists (select 1 from catalog.product p where p.id = d.product_id and p.status = 'published');
  get diagnostics v_del = row_count;
  if p_commit then commit; end if;

  perform pg_catalog.pg_advisory_unlock(pg_catalog.hashtext('search.refresh_product_docs'));
  p_result := pg_catalog.jsonb_build_object('upserted', v_up, 'deleted', v_del, 'batches', v_batches, 'skipped', false);
end $$;

revoke all on procedure search.rebuild_all_batched(int, boolean, jsonb) from public, anon, authenticated, service_role;
alter procedure search.rebuild_all_batched(int, boolean, jsonb) owner to postgres;

-- The nightly job (03:00 IST) uses the batched procedure.
select cron.unschedule('search-rebuild-nightly');
select cron.schedule('search-rebuild-nightly', '30 21 * * *', $$call search.rebuild_all_batched()$$);
