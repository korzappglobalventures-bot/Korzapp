-- 0095_product_media_live_guard
-- Source: docs/03-PRD.md section 11 (listings and images), docs/DBSCHEMA.md 7 (catalog.media), 29.1 (C-97). Depends on 0007, 0060 (bucket and policies).
--
-- A seller could delete the photo file of a LIVE product straight through the storage API (the delete policy only asked "is this your folder"),
-- leaving a published product with a broken image and no review. The app's own flow never does this: api.seller_remove_product_image refuses a
-- product that is not draft, rejected or paused (not_editable), and the file is deleted only after that row is gone.
-- Now the storage policy says the same: a file that a PUBLISHED product's photo row points to cannot be deleted by the client at all.
--   catalog.media_in_live_use(object name)   true when a catalog.media row of a published product has storage_path 'product-media/' || name
--   product_media_delete                      folder rule (unchanged) AND NOT catalog.media_in_live_use(name)
-- FOUND WHILE TESTING (checked on hosted dev): the folder policy never worked for deletes at all. A DELETE with a WHERE clause only sees rows its caller may
-- SELECT, and product-media had no select policy (public URLs bypass row security, so none was needed for reads), so deleting even your own file removed
-- 0 rows. The app's best-effort file cleanup (removeStoredImage) therefore left orphans. A select policy for the seller's own folder is added here; it
-- does not change public reads.
-- The helper is security definer because the caller cannot read catalog.media; it answers yes or no for one object name, nothing else.
-- NOT here: private storage for draft and rejected photos (needs a move step at approval, held for a decision), agent rules (0096).
set lock_timeout = '5s';

create function catalog.media_in_live_use(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from catalog.media m join catalog.product p on p.id = m.owner_id
     where m.owner_type = 'product' and m.storage_path = 'product-media/' || p_name and p.status = 'published')
$$;
revoke all on function catalog.media_in_live_use(text) from public, anon, service_role;
grant execute on function catalog.media_in_live_use(text) to authenticated;

create policy product_media_select on storage.objects for select to authenticated
  using (
    bucket_id = 'product-media'
    and case when name ~ '^sellers/[0-9a-f-]{36}/products/[0-9a-f-]{36}\.webp on storage.objects;
create policy product_media_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-media'
    and case when name ~ '^sellers/[0-9a-f-]{36}/products/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))
                  and not catalog.media_in_live_use(name)
             else false end);

             then split_part(name, '/', 2)::uuid = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))
             else false end);

drop policy product_media_delete on storage.objects;
create policy product_media_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-media'
    and case when name ~ '^sellers/[0-9a-f-]{36}/products/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))
                  and not catalog.media_in_live_use(name)
             else false end);
