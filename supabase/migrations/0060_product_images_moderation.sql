-- 0060_product_images_moderation
-- Source: docs/03-PRD.md section 11 (Catalog and listings: images, statuses draft / in review / live / rejected; Admin: approve listings,
-- listings.moderate), docs/DBSCHEMA.md 7 (catalog.media), 29.1 (C-67, renumbered from C-59 -- see that row's note). Depends on 0007, 0043 (storage policy pattern), 0057.
--
-- 1. Product photos: public bucket 'product-media' (webp, 1 MiB), seller RPCs api.seller_add_product_image / seller_remove_product_image.
--    The browser shrinks the photo to WebP, uploads to sellers/{seller_id}/products/{uuid}.webp, then records it. media.storage_path is
--    'product-media/<object path>' so the storefront's public URL builder works unchanged. A photo is 'ready' at once: there is no server-side
--    processing, quality check or AI step yet (PRD: quality checks, AI-enhanced labelling are [TBD]); the moderator looks at the photos.
--    At least one photo is now required to send a product for review (PRD: raw photo required). Max 8 photos per product (technical cap).
-- 2. Moderation: api.moderation_queue (products in review, oldest first, keyset) and api.moderation_product (one product for the reviewer),
--    both need listings.moderate at AAL2. The decision is api.review_product from 0057.
set lock_timeout = '5s';

-- =====================================================================================================================
-- Bucket and policies
-- =====================================================================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-media', 'product-media', true, 1048576, array['image/webp'])
on conflict (id) do nothing;

create policy product_media_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-media'
    and case when name ~ '^sellers/[0-9a-f-]{36}/products/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))
             else false end);
create policy product_media_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-media'
    and case when name ~ '^sellers/[0-9a-f-]{36}/products/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))
             else false end);

-- =====================================================================================================================
-- What blocks submit: now also "no photo"
-- =====================================================================================================================
create or replace function catalog.product_gaps(p_product_id uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare v_gaps text[] := '{}'; r record;
begin
  if not exists (select 1 from catalog.sku k where k.product_id = p_product_id and k.active) then
    v_gaps := array_append(v_gaps, 'sku'::text);
  end if;
  for r in select k.seller_sku from catalog.sku k
            where k.product_id = p_product_id and k.active
              and not exists (select 1 from pricing.price pr where pr.sku_id = k.id and pr.valid @> now())
            order by k.seller_sku loop
    v_gaps := array_append(v_gaps, 'price:' || r.seller_sku);
  end loop;
  if not exists (select 1 from catalog.media m where m.owner_type = 'product' and m.owner_id = p_product_id
                  and m.kind = 'image' and m.status = 'ready') then
    v_gaps := array_append(v_gaps, 'image'::text);
  end if;
  if exists (select 1 from catalog.product p join catalog.category c on c.id = p.category_id
              where p.id = p_product_id and (c.restricted or cardinality(c.required_licences) > 0)) then
    v_gaps := array_append(v_gaps, 'category_licence'::text);
  end if;
  return v_gaps;
end $$;

-- The seller's product shape (0057) plus the photos.
create or replace function catalog.seller_product_json(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p catalog.product%rowtype; v_gaps text[];
begin
  select * into p from catalog.product where id = p_product_id;
  if not found then return null; end if;
  v_gaps := catalog.product_gaps(p.id);
  return jsonb_build_object(
    'product_id', p.id, 'seller_id', p.seller_id, 'title', p.title, 'description', p.description,
    'category', (select jsonb_build_object('id', c.id, 'name', c.name) from catalog.category c where c.id = p.category_id),
    'hsn_code', p.hsn_code, 'origin_country', p.origin_country, 'is_maker_made', p.is_maker_made, 'attributes', p.attributes,
    'status', p.status, 'version', p.version, 'review_reason', p.review_reason,
    'listing_status', (select l.status from catalog.listing l where l.product_id = p.id order by l.created_at desc, l.id desc limit 1),
    'skus', coalesce((
      select jsonb_agg(jsonb_build_object(
               'sku_id', k.id, 'seller_sku', k.seller_sku, 'variant', k.variant, 'stock_type', k.stock_type,
               'lead_time_days', k.lead_time_days, 'handling_flags', to_jsonb(k.handling_flags), 'weight_g', k.weight_g,
               'dims_mm', to_jsonb(k.dims_mm), 'mrp_paise', k.mrp_paise, 'active', k.active, 'version', k.version,
               'selling_paise', pr.selling_paise,
               'stock', case when st.sku_id is null then null
                             else jsonb_build_object('on_hand', st.on_hand, 'reserved', st.reserved, 'available', st.on_hand - st.reserved,
                                                     'low_stock_threshold', st.low_stock_threshold) end)
             order by k.seller_sku)
        from catalog.sku k
        left join lateral (select x.selling_paise from pricing.price x where x.sku_id = k.id and x.valid @> now() limit 1) pr on true
        left join lateral (select s.sku_id, sum(s.on_hand)::int as on_hand, sum(s.reserved)::int as reserved,
                                  min(s.low_stock_threshold) as low_stock_threshold
                             from inventory.stock s where s.sku_id = k.id group by s.sku_id) st on true
       where k.product_id = p.id), '[]'::jsonb),
    'images', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'path', m.storage_path, 'alt', m.alt_text, 'position', m.position)
                       order by m.position, m.id)
        from catalog.media m
       where m.owner_type = 'product' and m.owner_id = p.id and m.kind = 'image' and m.status = 'ready'), '[]'::jsonb),
    'can_edit', p.status in ('draft', 'rejected', 'paused'),
    'can_submit', p.status in ('draft', 'rejected') and cardinality(v_gaps) = 0,
    'missing', to_jsonb(v_gaps));
end $$;

-- =====================================================================================================================
-- api.seller_add_product_image / seller_remove_product_image (draft, rejected or paused products)
-- =====================================================================================================================
create function api.seller_add_product_image(p_product_id uuid, p_storage_path text, p_alt_text text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype;
  v_alt text := nullif(btrim(coalesce(p_alt_text, '')), ''); v_pos int; v_body jsonb; v_id uuid := gen_random_uuid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_product_id is null or p_storage_path is null or p_storage_path !~ '^sellers/[0-9a-f-]{36}/products/[0-9a-f-]{36}\.webp$'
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

create function api.seller_remove_product_image(p_media_id uuid, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; m catalog.media%rowtype; p catalog.product%rowtype; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_media_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_scope := 'seller_remove_product_image:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('m', p_media_id)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  select * into m from catalog.media where id = p_media_id and owner_type = 'product';
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  p := catalog.lock_product(m.owner_id);
  if p.status not in ('draft', 'rejected', 'paused') then raise exception 'not_editable' using errcode = 'P0001'; end if;
  delete from catalog.media where id = m.id;
  update catalog.product set updated_at = now() where id = p.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.media.remove', 'catalog.media', m.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('product_id', p.id), null);
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- =====================================================================================================================
-- api.moderation_queue: products waiting for a decision, oldest first. Keyset on (updated_at, id).
-- =====================================================================================================================
create function api.moderation_queue(p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_limit int; v_ts timestamptz; v_id uuid; v_items jsonb; v_next jsonb; v_n int; v_total int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin
      v_ts := (p_after ->> 'updated_at')::timestamptz; v_id := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001';
    end;
    if v_ts is null or v_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  select count(*)::int into v_total from catalog.product where status = 'in_review';

  with page as (
    select p.id, p.title, p.seller_id, p.category_id, p.updated_at, p.reviewed_at
      from catalog.product p
     where p.status = 'in_review' and (p_after is null or (p.updated_at, p.id) > (v_ts, v_id))
     order by p.updated_at asc, p.id asc
     limit v_limit + 1
  ), shown as (select * from page order by updated_at asc, id asc limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object(
           'product_id', s.id, 'title', s.title,
           'seller', jsonb_build_object('id', sel.id, 'display_name', sel.display_name),
           'category', c.name,
           'image', img.storage_path,
           'sku_count', agg.sku_count, 'price_min_paise', agg.price_min, 'price_max_paise', agg.price_max,
           'resubmission', s.reviewed_at is not null, 'submitted_at', s.updated_at) order by s.updated_at asc, s.id asc), '[]'::jsonb),
         (select count(*) from page)
    into v_items, v_n
    from shown s
    join catalog.category c on c.id = s.category_id
    join parties.seller sel on sel.id = s.seller_id
    left join lateral (select m.storage_path from catalog.media m
                        where m.owner_type = 'product' and m.owner_id = s.id and m.kind = 'image' and m.status = 'ready'
                        order by m.position, m.id limit 1) img on true
    cross join lateral (select count(*)::int as sku_count, min(pr.selling_paise) as price_min, max(pr.selling_paise) as price_max
                          from catalog.sku k left join pricing.price pr on pr.sku_id = k.id and pr.valid @> now()
                         where k.product_id = s.id and k.active) agg;

  if v_n > v_limit then
    v_next := jsonb_build_object('updated_at', v_items -> (v_limit - 1) ->> 'submitted_at', 'id', v_items -> (v_limit - 1) ->> 'product_id');
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next, 'total', v_total);
end $$;

-- =====================================================================================================================
-- api.moderation_product: one product for the reviewer (the seller's shape plus the seller's name and the maker-checker flag)
-- =====================================================================================================================
create function api.moderation_product(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p catalog.product%rowtype; s parties.seller%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_product_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into p from catalog.product where id = p_product_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into s from parties.seller where id = p.seller_id;
  return catalog.seller_product_json(p.id) || jsonb_build_object(
    'seller', jsonb_build_object('id', s.id, 'display_name', s.display_name),
    'own_product', v_uid in (s.owner_user_id, s.created_by));
end $$;

revoke all on function api.seller_add_product_image(uuid, text, text, text), api.seller_remove_product_image(uuid, text),
  api.moderation_queue(int, jsonb), api.moderation_product(uuid) from public, anon, service_role;
grant execute on function api.seller_add_product_image(uuid, text, text, text), api.seller_remove_product_image(uuid, text),
  api.moderation_queue(int, jsonb), api.moderation_product(uuid) to authenticated;
