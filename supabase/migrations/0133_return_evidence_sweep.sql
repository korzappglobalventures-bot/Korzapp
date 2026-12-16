-- 0133: the storage orphan sweep learns the sixth bucket, return-evidence (DBSCHEMA C-137; text of 0097 / 0117 otherwise unchanged).
--   * platform.storage_sweep_buckets() gains 'return-evidence'.
--   * platform.storage_sweep_objects: ONE new branch. A return-evidence file is referenced when a returns.return_evidence row has storage_path = name.
--     Same grace and folder-placeholder rules as the other branches.
--   * The sweep stays a dry run until the owner approves deletion (config row, worker switch, a recent dry run listing files): nothing is deleted by this file.
--   Owner, grants and revokes are those of 0097 (create or replace keeps them).

create or replace function platform.storage_sweep_buckets() returns text[]
language sql immutable set search_path = '' as $$
  select array['product-media', 'store-logos', 'pack-proof', 'delivery-proof', 'data-exports', 'return-evidence']::text[]
$$;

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
  elsif p_bucket = 'return-evidence' then
    -- returns.return_evidence.storage_path holds the object name inside the bucket (no bucket prefix). Erasure rewrites it to 'erased/{id}',
    -- which matches no object, so an erased row protects nothing and its file becomes an orphan after the grace period.
    return query
      select o.name, exists (select 1 from returns.return_evidence ev where ev.storage_path = o.name),
             greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  else
    -- on the allowlist but without a rule: refuse rather than guess (guards a half-finished edit of the list)
    raise exception 'bucket_not_allowed' using errcode = 'P0001', detail = 'no reference rule';
  end if;
end $$;
