-- 0218_home_banner_variants (renumbered from 0215 on 2026-12-21: hosted dev already recorded 0215 as cms_banner_profile_fk, which was applied
-- there first; this file had not been applied anywhere. DBSCHEMA C-215 still describes it.)
-- Source: docs/DBSCHEMA.md 29.1 (C-215), docs/runbooks/home-cms-live-check.md, migration 0117 (the same idea for product photos). Depends on 0092 (growth.home_banner, bucket cms-banners).
--
-- A home banner is now up to three files made in the staff member's browser: the original (longest side 1600 px) and a 640 px and a 1280 px copy, so a phone does
-- not download the large picture. The file names carry everything the storefront needs, so no read function changes (the same rule as product photos, 0117):
--   original, no variants (every banner before this migration)   banners/{uuid}.webp
--   original with variants                                       banners/{uuid}_640-1280-1600.webp   (variant widths, then the ORIGINAL's width; 2 or 3 numbers)
--   a variant file                                               banners/{uuid}-640.webp
-- growth.home_banner.image_path holds the original's name. This migration only widens two server rules: the CHECK on image_path and the two storage policies
-- (insert and delete) for bucket cms-banners. Nothing else changes: only a staff member with cms.edit (AAL2) may write, the bucket stays public for reads.
-- A path without the '_640-...' part has no variants. The orphan sweep still does not cover this bucket (a banner picture removed from the list stays in storage).

alter table growth.home_banner drop constraint home_banner_image_path_check;
alter table growth.home_banner add constraint home_banner_image_path_check
  check (image_path ~ '^banners/[0-9a-f-]{36}(_[0-9]{3,4}(-[0-9]{3,4}){1,2})?\.webp$');

drop policy cms_banners_insert on storage.objects;
drop policy cms_banners_delete on storage.objects;
create policy cms_banners_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'cms-banners'
              and (name ~ '^banners/[0-9a-f-]{36}(_[0-9]{3,4}(-[0-9]{3,4}){1,2})?\.webp$' or name ~ '^banners/[0-9a-f-]{36}-[0-9]{3,4}\.webp$')
              and (select api.has_permission('cms.edit')));
create policy cms_banners_delete on storage.objects for delete to authenticated
  using (bucket_id = 'cms-banners'
         and (name ~ '^banners/[0-9a-f-]{36}(_[0-9]{3,4}(-[0-9]{3,4}){1,2})?\.webp$' or name ~ '^banners/[0-9a-f-]{36}-[0-9]{3,4}\.webp$')
         and (select api.has_permission('cms.edit')));
