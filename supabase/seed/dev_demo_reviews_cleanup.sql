-- ============================================================================================================
-- DEV ONLY. Removes what dev_demo_reviews.sql and its e2e spec created: the seed review, the reports on it and the seller
-- notifications about it. The review is set to `removed` first so the product's rating summary is recounted by the usual
-- trigger, then the rows go. Same dev guard. The delivered state of the demo order is left as it is (harmless).
-- ============================================================================================================
do $cleanup$
begin
perform set_config('lock_timeout', '5s', true);
if not exists (
  select 1 from platform.config_value c
   where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
) then
  raise exception 'dev_demo_reviews_cleanup.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
    using errcode = 'P0001';
end if;
update reviews.review set status = 'removed' where id = 'dede0011-0000-7000-8000-000000000001' and status <> 'removed';
delete from reviews.review_report where review_id = 'dede0011-0000-7000-8000-000000000001';
delete from notify.seller_notification where dedupe_key = 'review:dede0011-0000-7000-8000-000000000001';
delete from reviews.review where id = 'dede0011-0000-7000-8000-000000000001';
end
$cleanup$;
