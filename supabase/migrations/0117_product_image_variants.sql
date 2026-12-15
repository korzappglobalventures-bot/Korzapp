-- 0117_product_image_variants
-- Source: docs/DBSCHEMA.md 7 (catalog.media), 29.1 (C-121), docs/STOREFRONT-BACKLOG.md 13 ("Resized image variants"). Depends on 0060 (bucket, add RPC), 0095 (live guard), 0097 (orphan sweep), 0098 (agent policies).
--
-- A seller photo is now up to three files made in the seller's browser (no server step): the original (longest side 1600 px) and a 640 px and a 1280 px copy,
-- so a phone fetches a small file for a card. The file names carry everything the storefront needs, so no read function changes:
--   original, no variants (every photo before this migration)   sellers/{seller}/products/{uuid}.webp
--   original with variants                                      sellers/{seller}/products/{uuid}_640-1280-1450.webp   (variant widths, then the ORIGINAL's width; 2 or 3 numbers)
--   a variant file                                              sellers/{seller}/products/{uuid}-640.webp
-- catalog.media.storage_path holds the original's name, so the storefront reads the widths from the path it already receives. A path without the '_640-...' part has no variants.
-- This migration makes the server rules understand the three shapes:
--   catalog.product_media_base(name)   'sellers/{seller}/products/{uuid}' for any of the three shapes, null for anything else
--   api.seller_add_product_image       accepts the flagged name and checks that every variant it lists exists in storage and is narrower than the original,
--                                      so the flag never lies (a seller who lies could only break their own photo)
--   product_media_insert / select / delete   one regex for the three shapes, own folder only, agents still refused (0098 text with only the regex changed)
--   catalog.media_in_live_use          a variant file of a PUBLISHED product's photo is in live use too (the 0095 guard covers variants)
--   platform.storage_sweep_objects     a product-media file is referenced when its base matches the base of a catalog.media or listing_card path
--                                      (a variant of a referenced photo is referenced; a variant of a removed photo is not). The sweep stays a dry run.
-- Remove, replace and reorder RPCs are unchanged: they never touch storage files; the client deletes the original and its variants after the row is gone
-- (a missed variant is an orphan the sweep lists). Hard delete (0081) returns the original paths; the client derives the variant names.
-- The flag character is '_' because Supabase Storage rejects '~' in object names ("Invalid key", found by uploading on hosted dev); '_' is safe and cannot be part of a uuid.
-- The widths 640 and 1280 and the one-year cache time are technical values in the seller app (apps/seller/src/features/products/product-image.ts), not business rules.
set lock_timeout = '5s';

create or replace function catalog.product_media_base(p_name text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select (regexp_match(p_name, '^(sellers/[0-9a-f-]{36}/products/[0-9a-f-]{36})(?:_[0-9]{3,4}(?:-[0-9]{3,4}){1,2}|-[0-9]{3,4})?\.webp$'))[1]
$$;
revoke all on function catalog.product_media_base(text) from public, anon, authenticated, service_role;

-- ===== storage policies (text from 0098, only the name regex changed) =====
drop policy product_media_insert on storage.objects;
create policy product_media_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-media'
    and case when name ~ '^sellers/[0-9a-f-]{36}/products/[0-9a-f-]{36}(_[0-9]{3,4}(-[0-9]{3,4}){1,2}|-[0-9]{3,4})?\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]))
             else false end);

drop policy product_media_select on storage.objects;
create policy product_media_select on storage.objects for select to authenticated
  using (
    bucket_id = 'product-media'
    and case when name ~ '^sellers/[0-9a-f-]{36}/products/[0-9a-f-]{36}(_[0-9]{3,4}(-[0-9]{3,4}){1,2}|-[0-9]{3,4})?\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]))
             else false end);

drop policy product_media_delete on storage.objects;
create policy product_media_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-media'
    and case when name ~ '^sellers/[0-9a-f-]{36}/products/[0-9a-f-]{36}(_[0-9]{3,4}(-[0-9]{3,4}){1,2}|-[0-9]{3,4})?\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]))
                  and not catalog.media_in_live_use(name)
             else false end);

-- ===== live guard (text from 0095; the comparison is by base, so variants of a published photo are protected too) =====
create or replace function catalog.media_in_live_use(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from catalog.media m join catalog.product p on p.id = m.owner_id
     where m.owner_type = 'product' and p.status = 'published' and m.storage_path like 'product-media/%'
       and coalesce(catalog.product_media_base(substr(m.storage_path, 15)), substr(m.storage_path, 15))
         = coalesce(catalog.product_media_base(p_name), p_name))
$$;

-- ===== add RPC (text from 0060; new name shape and the variant check) =====
create or replace function api.seller_add_product_image(p_product_id uuid, p_storage_path text, p_alt_text text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype;
  v_alt text := nullif(btrim(coalesce(p_alt_text, '')), ''); v_pos int; v_body jsonb; v_id uuid := gen_random_uuid();
  v_flag text; v_w int[]; v_base text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  -- the original's name only: a variant file ('{uuid}-640.webp') is never recorded on its own
  if p_product_id is null or p_storage_path is null
     or p_storage_path !~ '^sellers/[0-9a-f-]{36}/products/[0-9a-f-]{36}(_[0-9]{3,4}(-[0-9]{3,4}){1,2})?\.webp$'
     or (v_alt is not null and char_length(v_alt) > 200) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'seller_add_product_image:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'f', p_storage_path, 'a', v_alt)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  p := catalog.lock_product(p_product_id);
  if p.status not in ('draft', 'rejected', 'paused') then raise exception 'not_editable' using errcode = 'P0001'; end if;
  if split_part(p_storage_path, '/', 2) <> p.seller_id::text
     or not exists (select 1 from storage.objects o where o.bucket_id = 'product-media' and o.name = p_storage_path) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  -- the flag lists the variant widths, then the original's width: each listed variant must exist and be narrower than the original
  v_flag := substring(p_storage_path from '_([0-9-]+)\.webp$');
  if v_flag is not null then
    v_w := string_to_array(v_flag, '-')::int[];
    v_base := catalog.product_media_base(p_storage_path);
    if exists (select 1 from unnest(v_w[1:array_length(v_w, 1) - 1]) as w
                where w >= v_w[array_length(v_w, 1)]
                   or not exists (select 1 from storage.objects o where o.bucket_id = 'product-media' and o.name = v_base || '-' || w || '.webp')) then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
  end if;
  if (select count(*) from catalog.media m where m.owner_type = 'product' and m.owner_id = p.id and m.kind = 'image') >= 8 then
    raise exception 'too_many_images' using errcode = 'P0001';
  end if;
  if exists (select 1 from catalog.media m where m.storage_path = 'product-media/' || p_storage_path) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select coalesce(max(m.position) + 1, 0) into v_pos from catalog.media m where m.owner_type = 'product' and m.owner_id = p.id;
  insert into catalog.media (id, owner_type, owner_id, kind, storage_path, alt_text, position, status)
  values (v_id, 'product', p.id, 'image', 'product-media/' || p_storage_path, v_alt, v_pos, 'ready');
  update catalog.product set updated_at = now() where id = p.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.media.add', 'catalog.media', v_id::text, nullif(current_setting('app.request_id', true), ''), null,
          jsonb_build_object('product_id', p.id));
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- ===== orphan sweep (text from 0097; only the product-media branch changed, as one set of referenced bases instead of one probe per file) =====
create or replace function platform.storage_sweep_objects(p_bucket text, p_grace_days int, p_names text[] default null)
returns table (name text, referenced boolean, old_enough boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_bucket is null or not (p_bucket = any (platform.storage_sweep_buckets())) then
    raise exception 'bucket_not_allowed' using errcode = 'P0001';
  end if;
  if p_grace_days is null or p_grace_days < 1 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'grace period must be at least 1 day';
  end if;

  if p_bucket = 'product-media' then
    return query
      with refs as (
        select coalesce(catalog.product_media_base(substr(m.storage_path, 15)), substr(m.storage_path, 15)) as base
          from catalog.media m where m.storage_path like 'product-media/%'
        union
        select coalesce(catalog.product_media_base(q.p), q.p)
          from (select regexp_replace(c.image_path, '^product-media/', '') as p from catalog.listing_card c where c.image_path is not null) q
      )
      select o.name, coalesce(catalog.product_media_base(o.name), o.name) in (select r.base from refs r),
             greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  elsif p_bucket = 'pack-proof' then
    return query
      select o.name, exists (select 1 from catalog.media m where m.storage_path = 'pack-proof/' || o.name),
             greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  elsif p_bucket = 'delivery-proof' then
    return query
      select o.name, exists (select 1 from catalog.media m where m.storage_path = 'delivery-proof/' || o.name),
             greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  elsif p_bucket = 'store-logos' then
    return query
      select o.name, exists (select 1 from parties.seller_profile p where p.logo_path = o.name),
             greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  elsif p_bucket = 'data-exports' then
    return query
      select o.name, exists (select 1 from compliance.data_export_request e
                              where e.status in ('requested', 'building', 'ready')
                                and o.name = 'users/' || e.user_id::text || '/exports/' || e.id::text || '.json'),
             greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  else
    -- on the allowlist but without a rule: refuse rather than guess (guards a half-finished edit of the list)
    raise exception 'bucket_not_allowed' using errcode = 'P0001', detail = 'no reference rule';
  end if;
end $$;
