-- 0057_guest_cart_purge_batches.sql
-- Source: docs/DBSCHEMA.md 10 and C-54 (amended). Optimisation of 0054 after it was applied to shared dev.
--
-- The hourly purge of 0054 deleted every expired guest cart in one statement: after a traffic spike (or a long gap) that
-- is one long transaction holding row locks. Now each call deletes at most 1000 carts, oldest first, skipping rows that
-- are locked by a live request (FOR UPDATE SKIP LOCKED: the purge never waits for, or blocks, a shopper). The job runs
-- every 10 minutes (6000 carts per hour of capacity; a backlog drains over the next runs). Lines go by cascade.
set lock_timeout = '5s';

create or replace function cart.purge_guest_carts() returns int
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_n     int;
  v_batch constant int := 1000;
begin
  delete from cart.cart c
   where c.id in (
     select g.id from cart.cart g
      where g.user_id is null
        and g.updated_at < now() - make_interval(days => cart.config_int('cart.guest_retention_days', 7, 1, 365))
      order by g.updated_at
      limit v_batch
        for update skip locked);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

select cron.alter_job(j.jobid, schedule => '*/10 * * * *') from cron.job j where j.jobname = 'purge-guest-carts';
