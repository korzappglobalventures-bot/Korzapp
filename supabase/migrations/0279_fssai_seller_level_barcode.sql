-- 0279_fssai_seller_level_barcode: the FSSAI number belongs to the SHOP (entered once), and a variant can carry a barcode.
-- docs/DBSCHEMA.md C-279. Depends on 0254 (parties.seller_licence, catalog.licence_codes), 0057 (api.seller_save_sku), 0072 (catalog.product_gaps),
-- 0177 (catalog.seller_product_json), 0278 (api.get_product_attributes). Every replaced function starts from its LATEST text.
--
-- A. FSSAI at shop level
--   * api.seller_save_fssai(p_seller_id, p_number, p_expires_on): the shop's OWNER records the shop's FSSAI licence or registration number. 14 digits
--     (spaces ignored) `[VERIFY - counsel]`; an expiry, when given, must not be in the past. Writes the row that staff already manage in 0254
--     (parties.seller_licence, code 'fssai'); a changed number or expiry clears an earlier verification; staff verify it through the existing
--     api.admin_seller_licence_verify (maker-checker: the owner and the creator can not verify their own). One audit row. p_seller_id null = the owner's only shop.
--   * catalog.product_gaps (replaced from 0072): a category that requires the licence 'fssai' (catalog.category.required_licences) no longer blocks "send for
--     review" with the all-purpose 'category_licence'; it gives the gap 'licence_fssai' ONLY while the shop has no FSSAI number on file that is not
--     expired. Every other required licence and the restricted flag still give 'category_licence' exactly as before. A number that is entered but not yet
--     verified does not block (as 0254 already says: nothing waits for the checklist).
--   * api.get_product_attributes (replaced from 0278): for a product whose category requires 'fssai', the page gets one first row 'fssai_number' ("FSSAI
--     licence number") with the shop's number, ONLY when staff VERIFIED it and it is not expired: a self-entered number is not shown to customers until a
--     person has checked it. A product-level attribute with the same code is not returned then (no double row).
-- B. Barcode per variant
--   * catalog.sku.barcode (nullable): 8 digits (EAN-8), or 12 to 14 digits (UPC-A, EAN-13, GTIN-14). One barcode once per product (partial unique index).
--     Not a catalogue-wide unique key: two shops may sell the same packaged product and both carry its barcode.
--   * api.seller_save_sku (replaced from 0057) takes 'barcode' (create and update; empty string or null clears it), duplicate in the product = duplicate_barcode.
--   * catalog.seller_product_json (replaced from 0177) carries 'barcode' on each sku.
-- Nothing else changes. No category or attribute is seeded here: the dev seed supabase/seed/dev_catalog_categories.sql sets required_licences on the packaged
-- food categories (the client decides this list, PHASES section 15 #60).
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- B. barcode column
-- ---------------------------------------------------------------------------------------------------------------------
alter table catalog.sku
  add column barcode text,
  add constraint sku_barcode_shape check (barcode is null or barcode ~ '^([0-9]{8}|[0-9]{12,14})$');
create unique index sku_product_barcode on catalog.sku (product_id, barcode) where barcode is not null;

-- ---------------------------------------------------------------------------------------------------------------------
-- A. the shop records its own FSSAI number
-- ---------------------------------------------------------------------------------------------------------------------
create function api.seller_save_fssai(p_seller_id uuid, p_number text, p_expires_on date) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_ids     uuid[];
  v_id      uuid;
  v_number  text := regexp_replace(btrim(coalesce(p_number, '')), '\s', '', 'g');
  v_old     parties.seller_licence%rowtype;
  v_changed boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  -- the shops this user OWNS (owner_user_id), approved ones only
  select coalesce(array_agg(s.id), '{}'::uuid[]) into v_ids
    from parties.seller s where s.owner_user_id = v_uid and s.status = 'approved';
  if cardinality(v_ids) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_seller_id is null then
    if cardinality(v_ids) > 1 then raise exception 'seller_selection_required' using errcode = 'P0001'; end if;
    v_id := v_ids[1];
  elsif p_seller_id = any (v_ids) then
    v_id := p_seller_id;
  else
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_number !~ '^[0-9]{14}$' or (p_expires_on is not null and p_expires_on < current_date) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select * into v_old from parties.seller_licence where seller_id = v_id and code = 'fssai' for update;
  v_changed := not found or v_old.number_text <> v_number or v_old.expires_on is distinct from p_expires_on;
  insert into parties.seller_licence (seller_id, code, number_text, expires_on, entered_by)
  values (v_id, 'fssai', v_number, p_expires_on, v_uid)
  on conflict (seller_id, code) do update
    set number_text = excluded.number_text, expires_on = excluded.expires_on,
        entered_by  = case when v_changed then v_uid else parties.seller_licence.entered_by end,
        entered_at  = case when v_changed then now() else parties.seller_licence.entered_at end,
        verified_by = case when v_changed then null else parties.seller_licence.verified_by end,
        verified_at = case when v_changed then null else parties.seller_licence.verified_at end;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'parties.seller_licence.self_save', 'parties.seller', v_id::text, nullif(current_setting('app.request_id', true), ''),
          case when v_old.seller_id is null then null else jsonb_build_object('code', 'fssai', 'expires_on', v_old.expires_on, 'verified', v_old.verified_at is not null) end,
          jsonb_build_object('code', 'fssai', 'expires_on', p_expires_on, 'verification_cleared', v_changed and v_old.verified_at is not null));
  return jsonb_build_object('code', 'fssai',
                            'status', case when not v_changed and v_old.verified_at is not null then 'verified' else 'unverified' end);
end $$;
revoke all on function api.seller_save_fssai(uuid, text, date) from public, anon, service_role;
grant execute on function api.seller_save_fssai(uuid, text, date) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- catalog.product_gaps: 0072 text; only the licence rule changes
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function catalog.product_gaps(p_product_id uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare v_gaps text[] := '{}'; r record; p catalog.product%rowtype;
begin
  select * into p from catalog.product where id = p_product_id;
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
  -- any licence other than FSSAI, and the restricted flag, still block as before
  if exists (select 1 from catalog.category c
              where c.id = p.category_id and (c.restricted or cardinality(array_remove(c.required_licences, 'fssai')) > 0)) then
    v_gaps := array_append(v_gaps, 'category_licence'::text);
  end if;
  -- FSSAI is the SHOP's: it blocks only while the shop has no number on file that is still valid
  if exists (select 1 from catalog.category c where c.id = p.category_id and 'fssai' = any (c.required_licences))
     and not exists (select 1 from parties.seller_licence l
                      where l.seller_id = p.seller_id and l.code = 'fssai' and (l.expires_on is null or l.expires_on >= current_date)) then
    v_gaps := array_append(v_gaps, 'licence_fssai'::text);
  end if;
  for r in select a.code from catalog.applicable_attributes(p.category_id) a
            where a.required
              and (p.attributes -> a.code is null or jsonb_typeof(p.attributes -> a.code) = 'null'
                   or (jsonb_typeof(p.attributes -> a.code) = 'string' and btrim(p.attributes ->> a.code) = ''))
            order by a.code loop
    v_gaps := array_append(v_gaps, 'attribute:' || r.code);
  end loop;
  return v_gaps;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- api.get_product_attributes: 0278 text plus the shop's verified FSSAI number as the first row
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function api.get_product_attributes(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_category uuid;
  v_seller   uuid;
  v_attrs    jsonb;
  v_bad      text[];
  v_needs    boolean;
  v_lic      text;
begin
  if p_product_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select p.category_id, p.seller_id, p.attributes, ('fssai' = any (c.required_licences))
    into v_category, v_seller, v_attrs, v_needs
    from catalog.product p
    join catalog.listing l   on l.product_id = p.id and l.status = 'live'
    join catalog.category c  on c.id = p.category_id and c.active
    join parties.seller sel  on sel.id = p.seller_id and sel.status = 'approved'
   where p.id = p_product_id and p.status = 'published';
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  -- shown to customers only when staff VERIFIED it and it has not expired
  if v_needs then
    select l.number_text into v_lic from parties.seller_licence l
     where l.seller_id = v_seller and l.code = 'fssai' and l.verified_at is not null
       and (l.expires_on is null or l.expires_on >= current_date);
  end if;

  v_bad := catalog.attribute_problems(v_category, v_attrs);

  return jsonb_build_object('attributes',
    case when v_lic is not null
         then jsonb_build_array(jsonb_build_object('code', 'fssai_number', 'label', 'FSSAI licence number', 'label_hi', 'FSSAI लाइसेंस नंबर',
                                                   'type', 'text', 'value', to_jsonb(v_lic), 'value_hi', null))
         else '[]'::jsonb end
    || coalesce((
      select jsonb_agg(jsonb_build_object(
               'code', a.code, 'label', a.label, 'label_hi', a.label_hi, 'type', a.type, 'value', v_attrs -> a.code,
               'value_hi', case when a.type = 'enum' and a.enum_values_hi is not null
                                then to_jsonb(a.enum_values_hi[array_position(a.enum_values, v_attrs ->> a.code)]) end)
               order by a.required desc, a.label, a.code)
        from catalog.applicable_attributes(v_category) a
       where jsonb_typeof(v_attrs -> a.code) in ('string', 'number', 'boolean')
         and not (jsonb_typeof(v_attrs -> a.code) = 'string' and btrim(v_attrs ->> a.code) = '')
         and not (a.code = any (v_bad))
         and not (v_lic is not null and a.code = 'fssai_number')), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- B. api.seller_save_sku: 0057 text plus barcode
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function api.seller_save_sku(p_product_id uuid, p_sku_id uuid, p_expected_version int, p_sku jsonb, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; k catalog.sku%rowtype;
  v_allowed constant text[] := array['seller_sku','variant','stock_type','lead_time_days','handling_flags','weight_g','dims_mm','active','mrp_paise','barcode'];
  v_key text; v_new uuid := gen_random_uuid(); v_body jsonb; v_dims int[]; v_flags text[]; v_barcode text;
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

  -- barcode: a string of digits, or empty / null for "none"; a number or anything else is invalid
  if p_sku ? 'barcode' then
    if jsonb_typeof(p_sku -> 'barcode') not in ('string', 'null') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_barcode := nullif(btrim(coalesce(p_sku ->> 'barcode', '')), '');
    if v_barcode is not null and v_barcode !~ '^([0-9]{8}|[0-9]{12,14})$' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    if v_barcode is not null and exists (select 1 from catalog.sku x where x.product_id = p.id and x.barcode = v_barcode and x.id is distinct from p_sku_id) then
      raise exception 'duplicate_barcode' using errcode = 'P0001';
    end if;
  end if;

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
      insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, handling_flags, weight_g, dims_mm, mrp_paise, barcode, active)
      values (v_new, p.id, btrim(p_sku ->> 'seller_sku'), coalesce(p_sku -> 'variant', '{}'::jsonb), p_sku ->> 'stock_type',
              nullif(p_sku ->> 'lead_time_days', '')::int, v_flags, nullif(p_sku ->> 'weight_g', '')::int, v_dims,
              (p_sku ->> 'mrp_paise')::bigint, v_barcode, coalesce((p_sku ->> 'active')::boolean, true));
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
      if p_sku ? 'barcode' then update catalog.sku set barcode = v_barcode where id = k.id; end if;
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

-- ---------------------------------------------------------------------------------------------------------------------
-- B. catalog.seller_product_json: 0177 text plus 'barcode' on each sku
-- ---------------------------------------------------------------------------------------------------------------------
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
               'dims_mm', to_jsonb(k.dims_mm), 'mrp_paise', k.mrp_paise, 'barcode', k.barcode, 'active', k.active, 'version', k.version,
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

-- Privileges re-asserted as before (create or replace keeps them).
revoke all on function api.get_product_attributes(uuid) from public, anon, authenticated, service_role;
grant execute on function api.get_product_attributes(uuid) to anon, authenticated;
