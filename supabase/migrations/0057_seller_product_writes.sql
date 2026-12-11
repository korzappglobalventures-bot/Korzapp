-- 0057_seller_product_writes
-- Source: docs/03-PRD.md section 11 (Catalog and listings: statuses draft, in review, live, rejected; stock types; 21-day made-to-order cap;
-- Inventory and capacity), docs/05-system-design.md (catalog, pricing, inventory modules), docs/DBSCHEMA.md 4.1 (idempotency), 4.4 (audit), 29.1 (C-58).
-- Depends on 0007, 0008, 0009 (tables and inventory.receive_stock / adjust_stock), 0046 and 0053 (parties.idem_claim / idem_done), 0056.
--
-- The seller's listing tools. All RPCs: schema api, SECURITY DEFINER, empty search_path, EXECUTE authenticated only, idempotent
-- (platform.idempotency_key), audited, optimistic version where a row is edited. The caller must belong to the seller
-- (api.current_seller_ids, else not_found) and the seller must be approved, live or warned (else seller_not_active).
--   api.seller_get_product(product_id)                                  one product with SKUs, current price and stock, and what blocks submit
--   api.seller_create_product(seller_id, title, category_id, description, hsn_code, is_maker_made, origin_country, attributes, key)
--   api.seller_update_product(product_id, expected_version, patch, key)   draft, rejected or paused products only
--   api.seller_save_sku(product_id, sku_id, expected_version, sku, key)   create (sku_id null) or edit a SKU; draft, rejected or paused only
--   api.seller_set_price(sku_id, selling_paise, mrp_paise, key)           ends the current price row, starts a new one, writes price_history
--   api.seller_set_stock(sku_id, on_hand, low_stock_threshold, key)       sets the quantity at the seller's pickup warehouse via the inventory ledger
--   api.seller_submit_product(product_id, expected_version, key)          draft or rejected -> in_review (creates the listing row)
--   api.seller_change_product_status(product_id, action, expected_version, key)   pause | resume | archive
--   api.review_product(product_id, decision, reason, expected_version, key)       moderator: approve (live) or reject (reason), needs listings.moderate
-- NOT here (not decided or not built): images, bulk upload, customisation fields, made-to-order capacity slots, the moderation queue screen,
-- commission display (no seller-facing rate value is read or invented), price-increase notice periods (rule [TBD]), GST rate display.
set lock_timeout = '5s';

alter table catalog.product add column review_reason text check (review_reason is null or char_length(review_reason) <= 2000);
alter table catalog.product add column reviewed_by uuid;
alter table catalog.product add column reviewed_at timestamptz;

-- =====================================================================================================================
-- Helpers (not callable by clients)
-- =====================================================================================================================
-- The caller's seller for an operation: the seller must be one of the caller's and in an active state.
create function catalog.guard_seller(p_seller_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare v_status text;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_seller_id is null or not (p_seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select status into v_status from parties.seller where id = p_seller_id;
  if v_status is null or v_status not in ('approved', 'live', 'warned') then
    raise exception 'seller_not_active' using errcode = 'P0001';
  end if;
end $$;

-- What blocks submit_product: no active SKU, an active SKU without a current price, a gated category.
create function catalog.product_gaps(p_product_id uuid) returns text[]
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
  if exists (select 1 from catalog.product p join catalog.category c on c.id = p.category_id
              where p.id = p_product_id and (c.restricted or cardinality(c.required_licences) > 0)) then
    v_gaps := array_append(v_gaps, 'category_licence'::text);
  end if;
  return v_gaps;
end $$;

create function catalog.seller_product_json(p_product_id uuid) returns jsonb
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
    'can_edit', p.status in ('draft', 'rejected', 'paused'),
    'can_submit', p.status in ('draft', 'rejected') and cardinality(v_gaps) = 0,
    'missing', to_jsonb(v_gaps));
end $$;

create function catalog.make_listing_slug(p_title text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_base text := regexp_replace(regexp_replace(lower(btrim(p_title)), '[^a-z0-9]+', '-', 'g'), '(^-+|-+$)', '', 'g');
  v_slug text;
begin
  if char_length(v_base) < 3 then v_base := 'product'; end if;
  v_base := regexp_replace(left(v_base, 60), '-+$', '');
  v_slug := v_base;
  while exists (select 1 from catalog.listing where slug = v_slug) loop
    v_slug := v_base || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 5);
  end loop;
  return v_slug;
end $$;

-- The seller's pickup location: the first active warehouse (is_pickup first).
create function catalog.pickup_location(p_seller_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select w.id from parties.seller_warehouse w where w.seller_id = p_seller_id and w.active order by w.is_pickup desc, w.id limit 1
$$;

revoke all on function catalog.guard_seller(uuid), catalog.product_gaps(uuid), catalog.seller_product_json(uuid),
  catalog.make_listing_slug(text), catalog.pickup_location(uuid) from public, anon, authenticated;

-- The product a caller may touch: seller guard + row lock. Raises not_found for any product that is not theirs.
create function catalog.lock_product(p_product_id uuid) returns catalog.product
language plpgsql security definer set search_path = '' as $$
declare p catalog.product%rowtype;
begin
  select * into p from catalog.product where id = p_product_id;
  if not found then
    if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform catalog.guard_seller(p.seller_id);
  select * into p from catalog.product where id = p_product_id for update;
  return p;
end $$;
revoke all on function catalog.lock_product(uuid) from public, anon, authenticated;

-- =====================================================================================================================
-- api.seller_get_product
-- =====================================================================================================================
create function api.seller_get_product(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_seller uuid;
begin
  select seller_id into v_seller from catalog.product where id = p_product_id;
  if v_seller is null then
    if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (v_seller = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return catalog.seller_product_json(p_product_id);
end $$;

-- =====================================================================================================================
-- api.seller_create_product
-- =====================================================================================================================
create function api.seller_create_product(
  p_seller_id uuid, p_title text, p_category_id uuid, p_description text, p_hsn_code text, p_is_maker_made boolean,
  p_origin_country text, p_attributes jsonb, p_idempotency_key text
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
                     'm', coalesce(p_is_maker_made, false), 'o', p_origin_country, 'a', p_attributes)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  if not exists (select 1 from catalog.category c where c.id = p_category_id and c.active) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  insert into catalog.product (id, seller_id, category_id, title, description, attributes, hsn_code, origin_country, is_maker_made, status)
  values (v_id, p_seller_id, p_category_id, v_title, v_desc, coalesce(p_attributes, '{}'::jsonb), p_hsn_code,
          coalesce(p_origin_country, 'IN'), coalesce(p_is_maker_made, false), 'draft');
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.product.create', 'catalog.product', v_id::text, nullif(current_setting('app.request_id', true), ''), null,
          jsonb_build_object('seller_id', p_seller_id, 'category_id', p_category_id));
  v_body := catalog.seller_product_json(v_id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- =====================================================================================================================
-- api.seller_update_product
-- patch keys: title, description, category_id, hsn_code, is_maker_made, origin_country, attributes
-- =====================================================================================================================
create function api.seller_update_product(p_product_id uuid, p_expected_version int, p_patch jsonb, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype;
  v_allowed constant text[] := array['title','description','category_id','hsn_code','is_maker_made','origin_country','attributes'];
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

-- =====================================================================================================================
-- api.seller_save_sku
-- p_sku keys: seller_sku, variant (object), stock_type, lead_time_days, handling_flags (array), weight_g, dims_mm ([l,w,h]), active,
--             mrp_paise (create only: later changes go through seller_set_price)
-- =====================================================================================================================
create function api.seller_save_sku(p_product_id uuid, p_sku_id uuid, p_expected_version int, p_sku jsonb, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; k catalog.sku%rowtype;
  v_allowed constant text[] := array['seller_sku','variant','stock_type','lead_time_days','handling_flags','weight_g','dims_mm','active','mrp_paise'];
  v_key text; v_new uuid := gen_random_uuid(); v_body jsonb; v_dims int[]; v_flags text[];
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_product_id is null or p_sku is null or jsonb_typeof(p_sku) <> 'object' or p_sku = '{}'::jsonb
     or (p_sku_id is null) <> (p_expected_version is null) or (p_expected_version is not null and p_expected_version < 1) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  for v_key in select jsonb_object_keys(p_sku) loop
    if not (v_key = any (v_allowed)) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end loop;
  v_scope := 'seller_save_sku:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'k', p_sku_id, 'v', p_expected_version, 'x', p_sku)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  p := catalog.lock_product(p_product_id);
  if p.status not in ('draft', 'rejected', 'paused') then raise exception 'not_editable' using errcode = 'P0001'; end if;

  begin
    if p_sku_id is null then
      if p_sku ->> 'seller_sku' is null or p_sku ->> 'stock_type' is null or p_sku ->> 'mrp_paise' is null
         or coalesce(p_sku ->> 'seller_sku', '') !~ '^[A-Za-z0-9._ -]{1,40}$'
         or coalesce(p_sku ->> 'mrp_paise', '') !~ '^[0-9]{1,12}$' then
        raise exception 'invalid_input' using errcode = 'P0001';
      end if;
      if p_sku ? 'variant' and jsonb_typeof(p_sku -> 'variant') <> 'object' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
      v_flags := case when p_sku ? 'handling_flags' and jsonb_typeof(p_sku -> 'handling_flags') = 'array'
                      then array(select jsonb_array_elements_text(p_sku -> 'handling_flags')) else '{}'::text[] end;
      v_dims := case when p_sku ? 'dims_mm' and jsonb_typeof(p_sku -> 'dims_mm') = 'array'
                     then array(select jsonb_array_elements_text(p_sku -> 'dims_mm')::int) else null end;
      insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, handling_flags, weight_g, dims_mm, mrp_paise, active)
      values (v_new, p.id, btrim(p_sku ->> 'seller_sku'), coalesce(p_sku -> 'variant', '{}'::jsonb), p_sku ->> 'stock_type',
              nullif(p_sku ->> 'lead_time_days', '')::int, v_flags, nullif(p_sku ->> 'weight_g', '')::int, v_dims,
              (p_sku ->> 'mrp_paise')::bigint, coalesce((p_sku ->> 'active')::boolean, true));
      insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
      values (v_uid, 'seller', 'catalog.sku.create', 'catalog.sku', v_new::text, nullif(current_setting('app.request_id', true), ''), null,
              jsonb_build_object('product_id', p.id));
    else
      if p_sku ? 'mrp_paise' or p_sku ? 'stock_type' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
      select * into k from catalog.sku where id = p_sku_id and product_id = p.id for update;
      if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
      if k.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
      if p_sku ? 'seller_sku' then
        if coalesce(p_sku ->> 'seller_sku', '') !~ '^[A-Za-z0-9._ -]{1,40}$' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
        update catalog.sku set seller_sku = btrim(p_sku ->> 'seller_sku') where id = k.id;
      end if;
      if p_sku ? 'variant' then
        if jsonb_typeof(p_sku -> 'variant') <> 'object' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
        update catalog.sku set variant = p_sku -> 'variant' where id = k.id;
      end if;
      if p_sku ? 'lead_time_days' then
        update catalog.sku set lead_time_days = nullif(p_sku ->> 'lead_time_days', '')::int where id = k.id;
      end if;
      if p_sku ? 'handling_flags' then
        if jsonb_typeof(p_sku -> 'handling_flags') <> 'array' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
        update catalog.sku set handling_flags = array(select jsonb_array_elements_text(p_sku -> 'handling_flags')) where id = k.id;
      end if;
      if p_sku ? 'weight_g' then update catalog.sku set weight_g = nullif(p_sku ->> 'weight_g', '')::int where id = k.id; end if;
      if p_sku ? 'dims_mm' then
        update catalog.sku set dims_mm = case when jsonb_typeof(p_sku -> 'dims_mm') = 'array'
                                              then array(select jsonb_array_elements_text(p_sku -> 'dims_mm')::int) else null end where id = k.id;
      end if;
      if p_sku ? 'active' then
        if jsonb_typeof(p_sku -> 'active') <> 'boolean' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
        update catalog.sku set active = (p_sku ->> 'active')::boolean where id = k.id;
      end if;
      update catalog.sku set version = version + 1 where id = k.id;
      insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
      values (v_uid, 'seller', 'catalog.sku.update', 'catalog.sku', k.id::text, nullif(current_setting('app.request_id', true), ''), null,
              jsonb_build_object('keys', (select jsonb_agg(x) from jsonb_object_keys(p_sku) x)));
    end if;
  exception
    when check_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'invalid_input' using errcode = 'P0001';
    when unique_violation then raise exception 'duplicate_sku' using errcode = 'P0001';
  end;
  update catalog.product set updated_at = now() where id = p.id;
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- =====================================================================================================================
-- api.seller_set_price: the seller's selling price and MRP. The current row ends now; a new one starts now. No commission is read or shown.
-- Notice rules for price increases on live listings are [TBD] and NOT enforced here.
-- =====================================================================================================================
create function api.seller_set_price(p_sku_id uuid, p_selling_paise bigint, p_mrp_paise bigint, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; v_product uuid; v_body jsonb;
  v_cur record;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_sku_id is null or p_selling_paise is null or p_mrp_paise is null or p_selling_paise < 1 or p_mrp_paise < p_selling_paise
     or p_mrp_paise > 100000000000 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'seller_set_price:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('k', p_sku_id, 's', p_selling_paise, 'm', p_mrp_paise)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  select product_id into v_product from catalog.sku where id = p_sku_id;
  if v_product is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  p := catalog.lock_product(v_product);
  if p.status = 'archived' then raise exception 'not_editable' using errcode = 'P0001'; end if;

  select id, lower(valid) as from_ts, selling_paise, mrp_paise into v_cur
    from pricing.price where sku_id = p_sku_id and upper_inf(valid) for update;
  if found and v_cur.selling_paise = p_selling_paise and v_cur.mrp_paise = p_mrp_paise then
    null;  -- nothing changed
  else
    if found then
      if v_cur.from_ts >= now() then
        update pricing.price set selling_paise = p_selling_paise, mrp_paise = p_mrp_paise where id = v_cur.id;   -- changed twice in one transaction
      else
        update pricing.price set valid = tstzrange(v_cur.from_ts, now(), '[)') where id = v_cur.id;
        insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
        values (p_sku_id, p_selling_paise, p_mrp_paise, tstzrange(now(), null, '[)'), v_uid);
      end if;
    else
      insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
      values (p_sku_id, p_selling_paise, p_mrp_paise, tstzrange(now(), null, '[)'), v_uid);
    end if;
    update catalog.sku set mrp_paise = p_mrp_paise, version = version + 1 where id = p_sku_id;
    insert into pricing.price_history (sku_id, selling_paise, changed_by) values (p_sku_id, p_selling_paise, v_uid);
    update catalog.product set updated_at = now() where id = p.id;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'seller', 'pricing.price.set', 'catalog.sku', p_sku_id::text, nullif(current_setting('app.request_id', true), ''),
            case when v_cur.id is null then null else jsonb_build_object('selling_paise', v_cur.selling_paise, 'mrp_paise', v_cur.mrp_paise) end,
            jsonb_build_object('selling_paise', p_selling_paise, 'mrp_paise', p_mrp_paise));
  end if;
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- =====================================================================================================================
-- api.seller_set_stock: the quantity on hand at the seller's pickup warehouse, through the inventory ledger.
-- ready SKUs: any quantity >= reserved; one_of_a_kind: 0 or 1; made_to_order: no stock (capacity slots are [TBD]).
-- =====================================================================================================================
create function api.seller_set_stock(p_sku_id uuid, p_on_hand int, p_low_stock_threshold int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; k catalog.sku%rowtype;
  v_loc uuid; v_cur int; v_body jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_sku_id is null or p_on_hand is null or p_on_hand < 0 or p_on_hand > 1000000
     or (p_low_stock_threshold is not null and (p_low_stock_threshold < 0 or p_low_stock_threshold > 1000000)) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'seller_set_stock:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('k', p_sku_id, 'q', p_on_hand, 't', p_low_stock_threshold)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  select * into k from catalog.sku where id = p_sku_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  p := catalog.lock_product(k.product_id);
  if p.status = 'archived' then raise exception 'not_editable' using errcode = 'P0001'; end if;
  if k.stock_type = 'made_to_order' then raise exception 'no_stock_for_made_to_order' using errcode = 'P0001'; end if;
  if k.stock_type = 'one_of_a_kind' and p_on_hand > 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_loc := catalog.pickup_location(p.seller_id);
  if v_loc is null then raise exception 'no_warehouse' using errcode = 'P0001'; end if;

  select on_hand into v_cur from inventory.stock where sku_id = p_sku_id and location_id = v_loc for update;
  v_cur := coalesce(v_cur, 0);
  if p_on_hand > v_cur then
    perform inventory.receive_stock(p_sku_id, v_loc, p.seller_id, p_on_hand - v_cur, v_uid, 'seller_set_stock', null);
  elsif p_on_hand < v_cur then
    perform inventory.adjust_stock(p_sku_id, v_loc, p_on_hand - v_cur, 'correction', v_uid, 'seller_set_stock', null);
  elsif not exists (select 1 from inventory.stock where sku_id = p_sku_id and location_id = v_loc) then
    perform 1;   -- zero to zero with no row: nothing to record
  end if;
  if p_low_stock_threshold is not null and exists (select 1 from inventory.stock where sku_id = p_sku_id and location_id = v_loc) then
    update inventory.stock set low_stock_threshold = p_low_stock_threshold, updated_at = now() where sku_id = p_sku_id and location_id = v_loc;
  end if;
  update catalog.product set updated_at = now() where id = p.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'inventory.stock.set', 'catalog.sku', p_sku_id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('on_hand', v_cur), jsonb_build_object('on_hand', p_on_hand, 'low_stock_threshold', p_low_stock_threshold));
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- =====================================================================================================================
-- api.seller_submit_product: draft or rejected -> in_review. Creates the listing row (status in_review). A moderator publishes it.
-- =====================================================================================================================
create function api.seller_submit_product(p_product_id uuid, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; v_gaps text[]; v_body jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_product_id is null or p_expected_version is null or p_expected_version < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_scope := 'seller_submit_product:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  p := catalog.lock_product(p_product_id);
  if p.status not in ('draft', 'rejected') then raise exception 'not_editable' using errcode = 'P0001'; end if;
  if p.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  v_gaps := catalog.product_gaps(p.id);
  if cardinality(v_gaps) > 0 then
    raise exception 'incomplete' using errcode = 'P0001', detail = array_to_string(v_gaps, ',');
  end if;

  update catalog.product set status = 'in_review', review_reason = null, version = version + 1, updated_at = now() where id = p.id;
  update catalog.listing set status = 'in_review', updated_at = now(), version = version + 1
   where product_id = p.id and status in ('draft', 'rejected');
  if not found then
    insert into catalog.listing (id, product_id, seller_id, slug, status)
    values (gen_random_uuid(), p.id, p.seller_id, catalog.make_listing_slug(p.title), 'in_review');
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.product.submit', 'catalog.product', p.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', p.status), jsonb_build_object('status', 'in_review'));
  perform platform.emit_outbox_event('product', p.id::text, 'product.submitted', jsonb_build_object('product_id', p.id, 'seller_id', p.seller_id), v_uid);
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- =====================================================================================================================
-- api.seller_change_product_status: pause (published -> paused), resume (paused -> published), archive (draft, rejected or paused -> archived)
-- =====================================================================================================================
create function api.seller_change_product_status(p_product_id uuid, p_action text, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; v_to text; v_body jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_product_id is null or p_expected_version is null or p_expected_version < 1 or p_action is null
     or p_action not in ('pause', 'resume', 'archive') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'seller_change_product_status:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'a', p_action, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  p := catalog.lock_product(p_product_id);
  if p.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if p_action = 'pause' and p.status = 'published' then v_to := 'paused';
  elsif p_action = 'resume' and p.status = 'paused' then v_to := 'published';
  elsif p_action = 'archive' and p.status in ('draft', 'rejected', 'paused') then v_to := 'archived';
  else raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  -- a product the moderator paused for compliance cannot be resumed by the seller
  if p_action = 'resume' and exists (select 1 from catalog.listing l where l.product_id = p.id and l.status = 'paused'
                                      and l.paused_reason is distinct from 'seller') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;

  update catalog.product set status = v_to, version = version + 1, updated_at = now() where id = p.id;
  if p_action = 'pause' then
    update catalog.listing set status = 'paused', paused_reason = 'seller', updated_at = now(), version = version + 1
     where product_id = p.id and status = 'live';
  elsif p_action = 'resume' then
    update catalog.listing set status = 'live', paused_reason = null, updated_at = now(), version = version + 1
     where product_id = p.id and status = 'paused';
  else
    update catalog.listing set status = 'delisted', updated_at = now(), version = version + 1
     where product_id = p.id and status in ('draft', 'rejected', 'paused', 'in_review');
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.product.' || p_action, 'catalog.product', p.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', p.status), jsonb_build_object('status', v_to));
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- =====================================================================================================================
-- api.review_product: the moderator's decision on a product in review. Needs listings.moderate (AAL2).
-- approve: product published, listing live. reject: product rejected, listing rejected, a reason the seller sees.
-- =====================================================================================================================
create function api.review_product(p_product_id uuid, p_decision text, p_reason text, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; v_owner uuid; v_creator uuid;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_product_id is null or p_expected_version is null or p_expected_version < 1 or p_decision is null
     or p_decision not in ('approve', 'reject') or (v_reason is not null and char_length(v_reason) > 2000) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_decision = 'reject' and v_reason is null then raise exception 'reason_required' using errcode = 'P0001'; end if;
  v_scope := 'review_product:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'd', p_decision, 'r', v_reason, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  select * into p from catalog.product where id = p_product_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select owner_user_id, created_by into v_owner, v_creator from parties.seller where id = p.seller_id;
  if v_uid in (v_owner, v_creator) then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  if p.status <> 'in_review' then raise exception 'not_reviewable' using errcode = 'P0001'; end if;
  if p.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if p_decision = 'approve' and (cardinality(catalog.product_gaps(p.id)) > 0) then
    raise exception 'incomplete' using errcode = 'P0001', detail = array_to_string(catalog.product_gaps(p.id), ',');
  end if;

  if p_decision = 'approve' then
    update catalog.product set status = 'published', review_reason = null, reviewed_by = v_uid, reviewed_at = now(), version = version + 1, updated_at = now() where id = p.id;
    update catalog.listing set status = 'live', published_at = now(), updated_at = now(), version = version + 1 where product_id = p.id and status = 'in_review';
    perform platform.emit_outbox_event('product', p.id::text, 'product.published', jsonb_build_object('product_id', p.id, 'seller_id', p.seller_id), v_uid);
  else
    update catalog.product set status = 'rejected', review_reason = v_reason, reviewed_by = v_uid, reviewed_at = now(), version = version + 1, updated_at = now() where id = p.id;
    update catalog.listing set status = 'rejected', updated_at = now(), version = version + 1 where product_id = p.id and status = 'in_review';
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'moderator', 'catalog.product.review', 'catalog.product', p.id::text, nullif(current_setting('app.request_id', true), ''), v_reason,
          jsonb_build_object('status', 'in_review'), jsonb_build_object('status', case p_decision when 'approve' then 'published' else 'rejected' end));
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- =====================================================================================================================
-- Privileges: authenticated only.
-- =====================================================================================================================
revoke all on function api.seller_get_product(uuid), api.seller_create_product(uuid, text, uuid, text, text, boolean, text, jsonb, text),
  api.seller_update_product(uuid, int, jsonb, text), api.seller_save_sku(uuid, uuid, int, jsonb, text),
  api.seller_set_price(uuid, bigint, bigint, text), api.seller_set_stock(uuid, int, int, text),
  api.seller_submit_product(uuid, int, text), api.seller_change_product_status(uuid, text, int, text),
  api.review_product(uuid, text, text, int, text) from public, anon, service_role;
grant execute on function api.seller_get_product(uuid), api.seller_create_product(uuid, text, uuid, text, text, boolean, text, jsonb, text),
  api.seller_update_product(uuid, int, jsonb, text), api.seller_save_sku(uuid, uuid, int, jsonb, text),
  api.seller_set_price(uuid, bigint, bigint, text), api.seller_set_stock(uuid, int, int, text),
  api.seller_submit_product(uuid, int, text), api.seller_change_product_status(uuid, text, int, text),
  api.review_product(uuid, text, text, int, text) to authenticated;
