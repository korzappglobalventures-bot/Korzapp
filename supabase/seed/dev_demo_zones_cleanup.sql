-- ============================================================================================================
-- DEV ONLY. Puts the dev demo back after dev_demo_zones.sql and tests/e2e/checkout-zones.spec.ts.
-- It never touches demo sellers 1 and 2 (the seed does not either). What it does:
--   * the "Zone Test Studio" product (and its listing) is archived, so it leaves search and the shop page. The shop, its
--     zone and settings stay (an e2e run places a real COD order against them, so the rows cannot be deleted);
--   * the two saved addresses the spec adds to the demo customer ("Zone Test Home", "Zone Test Far") are soft-deleted.
-- The COD order the spec placed stays as history (orders are never deleted); it is listed in the run report.
-- Same dev guard. Safe to run twice.
-- ============================================================================================================
do $cleanup$
begin
perform set_config('lock_timeout', '5s', true);
if not exists (
  select 1 from platform.config_value c
   where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
) then
  raise exception 'dev_demo_zones_cleanup.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
    using errcode = 'P0001';
end if;
update catalog.product set status = 'archived'
 where id = 'dede0006-0000-7000-8000-000000000021' and status <> 'archived';
update parties.customer_address set deleted_at = now()
 where name in ('Zone Test Home', 'Zone Test Far') and deleted_at is null
   and user_id in (select u.id from auth.users u where u.phone in ('919999900002', '9999900002'));
end
$cleanup$;
