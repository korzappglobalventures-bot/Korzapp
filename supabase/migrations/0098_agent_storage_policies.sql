-- 0098_agent_storage_policies
-- Source: supabase/migrations/0005_seed_rbac.sql (seller_delivery_agent: "Delivery module only"), docs/DBSCHEMA.md 29.1 (C-101). Depends on 0089 (parties.seller_ids_full).
--
-- A delivery-agent-only user could still upload and delete product photos straight through the storage API (the policies asked "is this one of my sellers",
-- and an agent counts as one). The policies for the seller-side buckets now ask parties.seller_ids_full(), so only the owner and non-agent staff pass:
--   product_media_insert  (text from 0060_product_images_moderation.sql)
--   product_media_select  (text from 0095_product_media_live_guard.sql)
--   product_media_delete  (text from 0095_product_media_live_guard.sql)
--   pack_proof_insert  (text from 0062_seller_fulfilment.sql)
-- Kept for agents on purpose: delivery-proof (the photo at the door) and the read of pack-proof (what was packed). Public reads of product-media are unaffected.
-- parties.seller_ids_full needs EXECUTE for authenticated because a policy runs as the caller; it returns the caller's own sellers only, and schema
-- parties is not exposed through the API.
set lock_timeout = '5s';

grant execute on function parties.seller_ids_full() to authenticated;

drop policy product_media_insert on storage.objects;
create policy product_media_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-media'
    and case when name ~ '^sellers/[0-9a-f-]{36}/products/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]))
             else false end);

drop policy product_media_select on storage.objects;
create policy product_media_select on storage.objects for select to authenticated
  using (
    bucket_id = 'product-media'
    and case when name ~ '^sellers/[0-9a-f-]{36}/products/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]))
             else false end);

drop policy product_media_delete on storage.objects;
create policy product_media_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-media'
    and case when name ~ '^sellers/[0-9a-f-]{36}/products/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]))
                  and not catalog.media_in_live_use(name)
             else false end);

drop policy pack_proof_insert on storage.objects;
create policy pack_proof_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'pack-proof'
    and case when name ~ '^sellers/[0-9a-f-]{36}/shipments/[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]))
             else false end);

