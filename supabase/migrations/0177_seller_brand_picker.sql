-- 0156 made the brand a search filter, but no seller screen could set a product's brand (catalog.brand was empty). This adds the seller side (C-173).
--   * catalog.brand_selectable(brand, seller): a seller may use a brand that is platform-owned (seller_id null), verified, or their own.
--   * api.seller_brands(seller): the brands that seller may pick (own first, then the rest by name, at most 300).
--   * api.seller_create_brand(seller, name, key): a seller adds ONE OF THEIR OWN brands: unverified, owned by them, not offered to any other seller.
--     A name is unique ignoring case and spacing (a new unique index); a name another party holds answers brand_name_taken. A seller holds at most
--     catalog.brand_max_per_seller brands (config, technical default 10, no row seeded).
--   * api.seller_create_product gets a trailing optional p_brand_id (the old 9-argument call still works through the default);
--     api.seller_update_product accepts the patch key brand_id (null clears it). Both refuse a brand the seller may not use with invalid_input.
--   * catalog.seller_product_json carries 'brand' {id, name, verified} (also what the moderator reads, through api.moderation_product).
-- A brand is text on a product page and a search filter: nothing here claims the seller owns the trademark. Whether a staff member must approve a
-- new brand before it shows, and brand authorisation for gated brands, stay open (PHASES section 15). Not built: rename or delete of a brand,
-- a staff screen to verify a brand, a brand column in the bulk upload sheet.
set lock_timeout = '5s';

create unique index if not exists brand_name_norm_key on catalog.brand (lower(btrim(name)));

create function catalog.brand_selectable(p_brand_id uuid, p_seller_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from catalog.brand b
                  where b.id = p_brand_id and (b.seller_id is null or b.verified or b.seller_id = p_seller_id));
$$;
revoke all on function catalog.brand_selectable(uuid, uuid) from public, anon, authenticated, service_role;

create function api.seller_brands(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform catalog.guard_seller(p_seller_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'verified', x.verified, 'own', x.own) order by x.own desc, lower(x.name), x.id)
      from (select b.id, b.name, b.verified, coalesce(b.seller_id = p_seller_id, false) as own
              from catalog.brand b
             where b.seller_id is null or b.verified or b.seller_id = p_seller_id
             order by coalesce(b.seller_id = p_seller_id, false) desc, lower(b.name), b.id limit 300) x), '[]'::jsonb);
end $$;

create function api.seller_create_brand(p_seller_id uuid, p_name text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb;
  v_name text; b catalog.brand%rowtype; v_max int; v_body jsonb;
begin
  perform catalog.guard_seller(p_seller_id);
  v_name := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  if char_length(v_name) not between 2 and 60 or v_name ~ '[[:cntrl:]]' or p_idempotency_key is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'seller_create_brand:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', p_seller_id, 'n', v_name)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  -- the same seller asking for a brand they already hold gets that brand back (a retry with a new key, a second tab)
  select * into b from catalog.brand x where lower(btrim(x.name)) = lower(v_name);
  if found then
    if b.seller_id is distinct from p_seller_id then raise exception 'brand_name_taken' using errcode = 'P0001'; end if;
  else
    select coalesce((select (c.value #>> '{}')::int from platform.config_value c
                      where c.key = 'catalog.brand_max_per_seller' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
                      order by lower(c.valid) desc limit 1), 10) into v_max;
    if (select count(*) from catalog.brand x where x.seller_id = p_seller_id) >= greatest(v_max, 1) then
      raise exception 'brand_limit' using errcode = 'P0001';
    end if;
    insert into catalog.brand (id, name, seller_id, verified) values (gen_random_uuid(), v_name, p_seller_id, false) returning * into b;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'seller', 'catalog.brand.create', 'catalog.brand', b.id::text, nullif(current_setting('app.request_id', true), ''), null,
            jsonb_build_object('seller_id', p_seller_id, 'name', b.name));
  end if;
  v_body := jsonb_build_object('id', b.id, 'name', b.name, 'verified', b.verified, 'own', true);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- ===== replaced from their LATEST text: seller_create_product, seller_update_product (0057), seller_product_json (0083) =====
drop function api.seller_create_product(uuid, text, uuid, text, text, boolean, text, jsonb, text);
create function api.seller_create_product(
  p_seller_id uuid, p_title text, p_category_id uuid, p_description text, p_hsn_code text, p_is_maker_made boolean,
  p_origin_country text, p_attributes jsonb, p_idempotency_key text, p_brand_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb;
  v_title text := btrim(coalesce(p_title, '')); v_desc text := nullif(btrim(coalesce(p_description, '')), '');
  v_id uuid := gen_random_uuid(); v_body jsonb;
begin
  perform catalog.guard_seller(p_seller_id);
  if char_length(v_title) not between 3 and 200 or p_category_id is null or p_hsn_code is null or p_hsn_code !~ '^[0-9]{4,8}$'
     or (v_desc is not null and char_length(v_desc) > 5000)
     or (p_origin_country is not null and p_origin_country !~ '^[A-Z]{2}$')
     or (p_attributes is not null and jsonb_typeof(p_attributes) <> 'object') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'seller_create_product:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', p_seller_id, 't', v_title, 'c', p_category_id, 'd', v_desc, 'h', p_hsn_code,
                     'm', coalesce(p_is_maker_made, false), 'o', p_origin_country, 'a', p_attributes, 'b', p_brand_id)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  if not exists (select 1 from catalog.category c where c.id = p_category_id and c.active) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_brand_id is not null and not catalog.brand_selectable(p_brand_id, p_seller_id) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  insert into catalog.product (id, seller_id, category_id, brand_id, title, description, attributes, hsn_code, origin_country, is_maker_made, status)
  values (v_id, p_seller_id, p_category_id, p_brand_id, v_title, v_desc, coalesce(p_attributes, '{}'::jsonb), p_hsn_code,
          coalesce(p_origin_country, 'IN'), coalesce(p_is_maker_made, false), 'draft');
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.product.create', 'catalog.product', v_id::text, nullif(current_setting('app.request_id', true), ''), null,
          jsonb_build_object('seller_id', p_seller_id, 'category_id', p_category_id));
  v_body := catalog.seller_product_json(v_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

create or replace function api.seller_update_product(p_product_id uuid, p_expected_version int, p_patch jsonb, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype;
  v_allowed constant text[] := array['title','description','category_id','hsn_code','is_maker_made','origin_country','attributes','brand_id'];
  v_key text; v_val jsonb; v_str text; v_keys text[] := '{}'; v_body jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_product_id is null or p_expected_version is null or p_expected_version < 1 or p_patch is null
     or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  for v_key in select jsonb_object_keys(p_patch) loop
    if not (v_key = any (v_allowed)) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end loop;
  v_scope := 'seller_update_product:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'v', p_expected_version, 'x', p_patch)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  p := catalog.lock_product(p_product_id);
  if p.status not in ('draft', 'rejected', 'paused') then raise exception 'not_editable' using errcode = 'P0001'; end if;
  if p.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;

  begin
    for v_key, v_val in select * from jsonb_each(p_patch) loop
      if v_key = 'attributes' then
        if jsonb_typeof(v_val) <> 'object' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
        update catalog.product set attributes = v_val where id = p.id;
      elsif v_key = 'is_maker_made' then
        if jsonb_typeof(v_val) <> 'boolean' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
        update catalog.product set is_maker_made = (v_val #>> '{}')::boolean where id = p.id;
      else
        if jsonb_typeof(v_val) not in ('string', 'null') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
        v_str := nullif(btrim(coalesce(v_val #>> '{}', '')), '');
        if v_key = 'title' then
          if v_str is null or char_length(v_str) not between 3 and 200 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
          update catalog.product set title = v_str where id = p.id;
        elsif v_key = 'description' then
          if v_str is not null and char_length(v_str) > 5000 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
          update catalog.product set description = v_str where id = p.id;
        elsif v_key = 'hsn_code' then
          if v_str is null or v_str !~ '^[0-9]{4,8}$' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
          update catalog.product set hsn_code = v_str where id = p.id;
        elsif v_key = 'origin_country' then
          if v_str is null or v_str !~ '^[A-Z]{2}$' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
          update catalog.product set origin_country = v_str where id = p.id;
        elsif v_key = 'brand_id' then
          if v_str is null then
            update catalog.product set brand_id = null where id = p.id;
          else
            if v_str !~ '^[0-9a-f-]{36}$' or not catalog.brand_selectable(v_str::uuid, p.seller_id) then
              raise exception 'invalid_input' using errcode = 'P0001';
            end if;
            update catalog.product set brand_id = v_str::uuid where id = p.id;
          end if;
        else  -- category_id
          if v_str is null or v_str !~ '^[0-9a-f-]{36}$'
             or not exists (select 1 from catalog.category c where c.id = v_str::uuid and c.active) then
            raise exception 'invalid_input' using errcode = 'P0001';
          end if;
          update catalog.product set category_id = v_str::uuid where id = p.id;
        end if;
      end if;
      v_keys := array_append(v_keys, v_key);
    end loop;
  exception when check_violation then raise exception 'invalid_input' using errcode = 'P0001';
  end;
  update catalog.product set version = version + 1, updated_at = now() where id = p.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.product.update', 'catalog.product', p.id::text, nullif(current_setting('app.request_id', true), ''),
          null, jsonb_build_object('keys', to_jsonb(v_keys)));
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

create or replace function catalog.seller_product_json(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p catalog.product%rowtype; v_gaps text[];
begin
  select * into p from catalog.product where id = p_product_id;
  if not found then return null; end if;
  v_gaps := catalog.product_gaps(p.id);
  return jsonb_build_object(
    'product_id', p.id, 'seller_id', p.seller_id, 'title', p.title, 'description', p.description,
    'brand', (select jsonb_build_object('id', b.id, 'name', b.name, 'verified', b.verified) from catalog.brand b where b.id = p.brand_id),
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
    'customisation_fields', catalog.customisation_fields_json(p.id),
    'can_edit', p.status in ('draft', 'rejected', 'paused'),
    'can_submit', p.status in ('draft', 'rejected') and cardinality(v_gaps) = 0,
    'missing', to_jsonb(v_gaps));
end $$;

revoke all on function api.seller_brands(uuid), api.seller_create_brand(uuid, text, text),
  api.seller_create_product(uuid, text, uuid, text, text, boolean, text, jsonb, text, uuid) from public, anon, service_role;
grant execute on function api.seller_brands(uuid), api.seller_create_brand(uuid, text, text),
  api.seller_create_product(uuid, text, uuid, text, text, boolean, text, jsonb, text, uuid) to authenticated;
