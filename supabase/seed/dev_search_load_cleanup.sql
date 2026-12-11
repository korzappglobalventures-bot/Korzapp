-- ============================================================================================================
-- DEV ONLY. Removes everything created by supabase/seed/dev_search_load.sql (only needed if that seed was COMMITTED;
-- inside begin ... rollback nothing persists). Same dev guard. Run as postgres on the dev database, as one statement.
-- Every row is matched by the load-seed id prefix '10ad<kind>-' (see the seed header), so demo and real data are untouched.
-- inventory.stock_movement is append-only (delete trigger), so the trigger is disabled for the delete and re-enabled in
-- the same transaction (DO block = atomic; if anything fails the trigger state rolls back too).
-- ============================================================================================================
do $cleanup$
begin
perform set_config('lock_timeout', '5s', true);
if not exists (
  select 1 from platform.config_value c
   where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
) then
  raise exception 'dev_search_load_cleanup.sql refused: this database has no env.name=dev marker (DEV ONLY)'
    using errcode = 'P0001';
end if;

alter table inventory.stock_movement disable trigger stock_movement_no_update_delete;
delete from inventory.stock_movement where ref_type = 'load_seed' and sku_id::text like '10ad0007-%';
alter table inventory.stock_movement enable trigger stock_movement_no_update_delete;

delete from inventory.stock        where sku_id::text like '10ad0007-%';
delete from pricing.price          where sku_id::text like '10ad0007-%';
delete from catalog.listing_card   where listing_id::text like '10ad0008-%';
delete from catalog.media          where id::text like '10ad0009-%';
delete from catalog.listing        where id::text like '10ad0008-%';
delete from catalog.sku            where id::text like '10ad0007-%';
delete from catalog.product        where id::text like '10ad0006-%';
delete from catalog.category       where id::text like '10ad0005-%' and parent_id is not null;   -- children first
delete from catalog.category       where id::text like '10ad0005-%';
delete from parties.seller_warehouse where id::text like '10ad0004-%';
delete from parties.seller         where id::text like '10ad0001-%';
end
$cleanup$;
