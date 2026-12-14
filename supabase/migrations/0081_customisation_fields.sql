-- 0081_customisation_fields
-- Source: docs/03-PRD.md 4.1 (product page: customisation fields; custom items non-returnable for change of mind) and 5.3 (made-to-order or
-- customised item: prepaid only), docs/04-local-maker-model-analysis.md 5.2, docs/DBSCHEMA.md 7 (catalog.customisation_field, 0007), 10 (cart_item.customisation),
-- 11 (order_item.customisation_values), 29.1 C-84. Depends on 0007, 0012, 0030, 0041, 0054, 0057, 0060, 0065, 0069.
--
-- OWNER DECISION (2026-12-14): built now, ahead of the standing recommendation to defer (CLIENT-DECISIONS-RECOMMENDED #20). The tax treatment of the
-- price delta stays open [VERIFY - CA]: the delta is added to the line price like any price and GST stays at the existing placeholder (0, C-25 c).
--
-- v1 scope: field types 'text' and 'choice' only. 'image' needs customer upload (not built) and 'date' has no rules in the spec: both are refused
-- with customisation_type_unsupported. The table (0007) is used as specified; no column is added.
--   text   : max_len 1..limit; price_delta_paise (>= 0) is added when the customer fills the field in.
--   choice : options = [{"value","label","price_delta_paise"?}]; the option's delta is added; the field-level delta must be 0.
--
-- New:
--   catalog.customisation_check(product, values)       never raises; {ok, error, field, normalised, snapshot, delta_paise}
--   catalog.validate_customisation(product, values)    raises the error code (SQLSTATE P0001, detail = field code)
--   api.seller_save_customisation_field(product, field, key) / api.seller_delete_customisation_field(product, code, key)
-- Changed (same behaviour for products without fields):
--   api.add_item / api.guest_add_item gain p_customisation jsonb default null (old signatures dropped)
--   cart.preview_for, api.get_cart, api.place_order: unit price = live price + delta; the line is re-validated against the LIVE field
--   definitions each time (a changed field blocks the line, never bills a stale price). order_item.customisation_values = frozen snapshot.
--   catalog.seller_product_json, api.get_product, api.get_my_order, api.get_seller_order return the fields / chosen values.
-- Limits (platform.config_value, scope global, approved; no row = the built-in default; all [TBD] with the client):
--   catalog.customisation_max_fields 5, catalog.customisation_text_max_len 200 (ceiling for a field's max_len),
--   catalog.customisation_max_options 20, catalog.customisation_max_delta_paise 500000 (per field or option).
-- Error codes (P0001): invalid_input, not_editable, customisation_type_unsupported, too_many_fields, duplicate_field,
--   customisation_required, customisation_too_long, customisation_invalid_choice, customisation_unknown_field, customisation_invalid_value.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- Validation of a customer's values against the product's live field definitions
-- ---------------------------------------------------------------------------------------------------------------------
create function catalog.customisation_check(p_product_id uuid, p_values jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_in jsonb := coalesce(p_values, '{}'::jsonb);
  f record; o jsonb; v_key text; v_val text; v_d bigint; v_label text; v_found boolean;
  v_norm jsonb := '{}'::jsonb; v_snap jsonb := '{}'::jsonb; v_delta bigint := 0;
begin
  if jsonb_typeof(v_in) <> 'object' then
    return jsonb_build_object('ok', false, 'error', 'customisation_invalid_value', 'field', null);
  end if;
  for v_key in select k from jsonb_object_keys(v_in) k loop
    if not exists (select 1 from catalog.customisation_field cf where cf.product_id = p_product_id and cf.code = v_key) then
      return jsonb_build_object('ok', false, 'error', 'customisation_unknown_field', 'field', v_key);
    end if;
  end loop;
  for f in select * from catalog.customisation_field cf where cf.product_id = p_product_id order by cf.code loop
    v_val := null;
    if v_in ? f.code then
      if jsonb_typeof(v_in -> f.code) not in ('string', 'null') then
        return jsonb_build_object('ok', false, 'error', 'customisation_invalid_value', 'field', f.code);
      end if;
      v_val := nullif(btrim(v_in ->> f.code), '');
    end if;
    if v_val is null then
      if f.required then
        return jsonb_build_object('ok', false, 'error', 'customisation_required', 'field', f.code);
      end if;
      continue;
    end if;
    if v_val ~ '[\x01-\x08\x0b-\x1f\x7f]' then
      return jsonb_build_object('ok', false, 'error', 'customisation_invalid_value', 'field', f.code);
    end if;
    v_label := v_val;
    if f.type = 'text' then
      if char_length(v_val) > coalesce(f.max_len, 0) then
        return jsonb_build_object('ok', false, 'error', 'customisation_too_long', 'field', f.code);
      end if;
      v_d := f.price_delta_paise;
    elsif f.type = 'choice' then
      v_found := false; v_d := 0;
      for o in select e from jsonb_array_elements(coalesce(f.options, '[]'::jsonb)) e loop
        if o ->> 'value' = v_val then
          v_found := true; v_label := coalesce(o ->> 'label', v_val);
          v_d := coalesce(nullif(o ->> 'price_delta_paise', '')::bigint, 0);
          exit;
        end if;
      end loop;
      if not v_found then
        return jsonb_build_object('ok', false, 'error', 'customisation_invalid_choice', 'field', f.code);
      end if;
    else
      return jsonb_build_object('ok', false, 'error', 'customisation_type_unsupported', 'field', f.code);
    end if;
    v_norm  := v_norm || jsonb_build_object(f.code, v_val);
    v_snap  := v_snap || jsonb_build_object(f.code, jsonb_build_object(
                 'label', f.label, 'type', f.type, 'value', v_val, 'value_label', v_label, 'price_delta_paise', v_d));
    v_delta := v_delta + v_d;
  end loop;
  return jsonb_build_object('ok', true, 'error', null, 'field', null, 'normalised', v_norm, 'snapshot', v_snap, 'delta_paise', v_delta);
end $$;

create function catalog.validate_customisation(p_product_id uuid, p_values jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb := catalog.customisation_check(p_product_id, p_values);
begin
  if (r ->> 'ok')::boolean is not true then
    raise exception '%', r ->> 'error' using errcode = 'P0001', detail = coalesce(r ->> 'field', '');
  end if;
  return r;
end $$;

-- A field as the storefront and the seller see it
create function catalog.customisation_fields_json(p_product_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'code', f.code, 'label', f.label, 'type', f.type, 'required', f.required, 'max_len', f.max_len,
           'price_delta_paise', f.price_delta_paise, 'options', f.options)
         order by f.code), '[]'::jsonb)
    from catalog.customisation_field f where f.product_id = p_product_id
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Seller RPCs (draft, rejected or paused products; same guards, audit and idempotency as 0057)
-- ---------------------------------------------------------------------------------------------------------------------
create function api.seller_save_customisation_field(p_product_id uuid, p_field jsonb, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; v_body jsonb;
  v_allowed constant text[] := array['code','label','type','required','options','max_len','price_delta_paise'];
  v_key text; v_code text; v_label text; v_type text; v_req boolean; v_maxlen int; v_delta bigint; v_opts jsonb;
  v_cap bigint := cart.config_int('catalog.customisation_max_delta_paise', 500000, 0, 999999);
  v_len_cap int := cart.config_int('catalog.customisation_text_max_len', 200, 1, 1000);
  v_opt_cap int := cart.config_int('catalog.customisation_max_options', 20, 1, 100);
  v_field_cap int := cart.config_int('catalog.customisation_max_fields', 5, 1, 20);
  o jsonb; v_seen text[] := '{}'; v_ov text; v_od bigint; v_clean jsonb := '[]'::jsonb; v_exists boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_product_id is null or p_field is null or jsonb_typeof(p_field) <> 'object' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  for v_key in select jsonb_object_keys(p_field) loop
    if not (v_key = any (v_allowed)) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end loop;
  v_code := p_field ->> 'code'; v_label := btrim(coalesce(p_field ->> 'label', '')); v_type := p_field ->> 'type';
  if v_code is null or v_code !~ '^[a-z][a-z0-9_]{0,29}$' or char_length(v_label) not between 1 and 80 or v_type is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if v_type not in ('text', 'choice') then
    if v_type in ('image', 'date') then raise exception 'customisation_type_unsupported' using errcode = 'P0001'; end if;
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_field ? 'required' and jsonb_typeof(p_field -> 'required') <> 'boolean' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_req := coalesce((p_field ->> 'required')::boolean, false);
  if p_field ? 'price_delta_paise' and (jsonb_typeof(p_field -> 'price_delta_paise') <> 'number'
       or (p_field ->> 'price_delta_paise') !~ '^[0-9]{1,12}$') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_delta := coalesce((p_field ->> 'price_delta_paise')::bigint, 0);
  if v_delta > v_cap then raise exception 'invalid_input' using errcode = 'P0001', detail = 'price_delta_paise above the limit'; end if;

  if v_type = 'text' then
    if p_field ->> 'max_len' is null or jsonb_typeof(p_field -> 'max_len') <> 'number' or (p_field ->> 'max_len') !~ '^[0-9]{1,6}$' then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'text needs max_len';
    end if;
    v_maxlen := (p_field ->> 'max_len')::int;
    if v_maxlen < 1 or v_maxlen > v_len_cap then raise exception 'invalid_input' using errcode = 'P0001', detail = 'max_len out of range'; end if;
    if p_field ? 'options' and jsonb_typeof(p_field -> 'options') <> 'null' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_opts := null;
  else
    if v_delta <> 0 or (p_field ? 'max_len' and jsonb_typeof(p_field -> 'max_len') <> 'null') then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'choice: delta lives on the options, no max_len';
    end if;
    if jsonb_typeof(p_field -> 'options') is distinct from 'array'
       or jsonb_array_length(p_field -> 'options') not between 1 and v_opt_cap then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'choice needs 1..limit options';
    end if;
    for o in select e from jsonb_array_elements(p_field -> 'options') e loop
      if jsonb_typeof(o) <> 'object' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
      for v_key in select jsonb_object_keys(o) loop
        if v_key not in ('value', 'label', 'price_delta_paise') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
      end loop;
      v_ov := btrim(coalesce(o ->> 'value', ''));
      if jsonb_typeof(o -> 'value') is distinct from 'string' or char_length(v_ov) not between 1 and 60
         or v_ov ~ '[\x01-\x1f\x7f]'
         or jsonb_typeof(o -> 'label') is distinct from 'string' or char_length(btrim(o ->> 'label')) not between 1 and 80 then
        raise exception 'invalid_input' using errcode = 'P0001', detail = 'option value/label';
      end if;
      if o ? 'price_delta_paise' and (jsonb_typeof(o -> 'price_delta_paise') <> 'number'
           or (o ->> 'price_delta_paise') !~ '^[0-9]{1,12}$') then
        raise exception 'invalid_input' using errcode = 'P0001';
      end if;
      v_od := coalesce((o ->> 'price_delta_paise')::bigint, 0);
      if v_od > v_cap then raise exception 'invalid_input' using errcode = 'P0001', detail = 'option delta above the limit'; end if;
      if v_ov = any (v_seen) then raise exception 'invalid_input' using errcode = 'P0001', detail = 'duplicate option value'; end if;
      v_seen := array_append(v_seen, v_ov);
      v_clean := v_clean || jsonb_build_array(jsonb_build_object('value', v_ov, 'label', btrim(o ->> 'label'), 'price_delta_paise', v_od));
    end loop;
    v_opts := v_clean; v_maxlen := null;
  end if;

  v_scope := 'seller_save_customisation_field:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'f', p_field)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  p := catalog.lock_product(p_product_id);
  if p.status not in ('draft', 'rejected', 'paused') then raise exception 'not_editable' using errcode = 'P0001'; end if;

  select exists (select 1 from catalog.customisation_field where product_id = p.id and code = v_code) into v_exists;
  if not v_exists and (select count(*) from catalog.customisation_field where product_id = p.id) >= v_field_cap then
    raise exception 'too_many_fields' using errcode = 'P0001';
  end if;
  if v_exists then
    if (select type from catalog.customisation_field where product_id = p.id and code = v_code) <> v_type then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'type cannot change; delete the field and add it again';
    end if;
    update catalog.customisation_field
       set label = v_label, required = v_req, options = v_opts, max_len = v_maxlen, price_delta_paise = v_delta
     where product_id = p.id and code = v_code;
  else
    insert into catalog.customisation_field (id, product_id, code, label, type, required, options, max_len, price_delta_paise)
    values (gen_random_uuid(), p.id, v_code, v_label, v_type, v_req, v_opts, v_maxlen, v_delta);
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', case when v_exists then 'catalog.customisation_field.update' else 'catalog.customisation_field.create' end,
          'catalog.product', p.id::text, nullif(current_setting('app.request_id', true), ''), null,
          jsonb_build_object('code', v_code, 'type', v_type));
  update catalog.product set updated_at = now() where id = p.id;
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

create function api.seller_delete_customisation_field(p_product_id uuid, p_code text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_product_id is null or p_code is null or p_code !~ '^[a-z][a-z0-9_]{0,29}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'seller_delete_customisation_field:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'c', p_code)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  p := catalog.lock_product(p_product_id);
  if p.status not in ('draft', 'rejected', 'paused') then raise exception 'not_editable' using errcode = 'P0001'; end if;
  delete from catalog.customisation_field where product_id = p.id and code = p_code;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.customisation_field.delete', 'catalog.product', p.id::text,
          nullif(current_setting('app.request_id', true), ''), null, jsonb_build_object('code', p_code));
  update catalog.product set updated_at = now() where id = p.id;
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;


-- The seller's product shape (0060) plus the customisation fields.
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
    'customisation_fields', catalog.customisation_fields_json(p.id),
    'can_edit', p.status in ('draft', 'rejected', 'paused'),
    'can_submit', p.status in ('draft', 'rejected') and cardinality(v_gaps) = 0,
    'missing', to_jsonb(v_gaps));
end $$;

-- api.add_item: new optional p_customisation (0081). The old (uuid, int) signature is dropped first.
drop function api.add_item(uuid, int);
create function api.add_item(p_sku_id uuid, p_qty int default 1, p_customisation jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_max_qty   constant int := 20;                    -- [TBD] max per line, same as cart_item_qty_check
  v_cart_id   uuid;
  v_item_id   uuid;
  v_qty       int;
  v_found     boolean;
  v_sku_active boolean;
  v_seller_id uuid;
  v_listing   uuid;
  v_seller_status text;
  v_price     bigint;
  v_product   uuid;
  v_cust      jsonb;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_sku_id is null or p_qty is null or p_qty < 1 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_qty > v_max_qty then
    raise exception 'qty_limit' using errcode = 'P0001';
  end if;

  -- live purchasability: sku active, a live listing, an approved seller, an effective price row
  select true, s.active, p.seller_id, l.id, sel.status, pr.selling_paise, p.id
    into v_found, v_sku_active, v_seller_id, v_listing, v_seller_status, v_price, v_product
    from catalog.sku s
    join catalog.product p on p.id = s.product_id
    left join catalog.listing l on l.product_id = p.id and l.status = 'live'
    left join parties.seller sel on sel.id = p.seller_id
    left join pricing.price pr on pr.sku_id = s.id and pr.valid @> now()
   where s.id = p_sku_id;
  if v_found is not true then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not v_sku_active or v_listing is null or v_seller_status is distinct from 'approved' or v_price is null then
    raise exception 'unavailable' using errcode = 'P0001';
  end if;
  -- 0081: the customer's values are checked against the product's live fields; the stored price includes the delta
  v_cust := catalog.validate_customisation(v_product, p_customisation);

  -- one active cart per user (partial unique index in 0012): conditional insert, then lock the row so concurrent
  -- add/update/remove/clear calls for the same user serialise.
  insert into cart.cart (id, user_id)
  values (gen_random_uuid(), v_uid)
  on conflict (user_id) where status = 'active' and user_id is not null do nothing;
  select c.id into v_cart_id
    from cart.cart c
   where c.user_id = v_uid and c.status = 'active'
     for update;

  insert into cart.cart_item as ci (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
  values (gen_random_uuid(), v_cart_id, p_sku_id, v_seller_id, p_qty, v_cust -> 'normalised', v_price + (v_cust ->> 'delta_paise')::bigint)
  on conflict (cart_id, sku_id, (md5(customisation::text)))
  do update set qty = least(v_max_qty, ci.qty + excluded.qty)
  returning ci.id, ci.qty into v_item_id, v_qty;

  update cart.cart set version = version + 1, updated_at = now() where id = v_cart_id;

  return jsonb_build_object('cart_id', v_cart_id, 'item_id', v_item_id, 'qty', v_qty);
end $$;

drop function api.guest_add_item(text, uuid, int);
create function api.guest_add_item(p_token text, p_sku_id uuid, p_qty int default 1, p_customisation jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hash      text := cart.token_hash(p_token);
  v_max_qty   constant int := 20;                    -- [TBD] max per line, same as cart_item_qty_check
  v_cart_id   uuid;
  v_status    text;
  v_item_id   uuid;
  v_qty       int;
  v_found     boolean;
  v_sku_active boolean;
  v_seller_id uuid;
  v_listing   uuid;
  v_seller_status text;
  v_price     bigint;
  v_product   uuid;
  v_cust      jsonb;
  v_lines     int;
  v_exists    boolean;
begin
  if p_sku_id is null or p_qty is null or p_qty < 1 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_qty > v_max_qty then
    raise exception 'qty_limit' using errcode = 'P0001';
  end if;

  select true, s.active, p.seller_id, l.id, sel.status, pr.selling_paise, p.id
    into v_found, v_sku_active, v_seller_id, v_listing, v_seller_status, v_price, v_product
    from catalog.sku s
    join catalog.product p on p.id = s.product_id
    left join catalog.listing l on l.product_id = p.id and l.status = 'live'
    left join parties.seller sel on sel.id = p.seller_id
    left join pricing.price pr on pr.sku_id = s.id and pr.valid @> now()
   where s.id = p_sku_id;
  if v_found is not true then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not v_sku_active or v_listing is null or v_seller_status is distinct from 'approved' or v_price is null then
    raise exception 'unavailable' using errcode = 'P0001';
  end if;
  v_cust := catalog.validate_customisation(v_product, p_customisation);

  select c.id, c.status into v_cart_id, v_status
    from cart.cart c where c.guest_token_hash = v_hash and c.user_id is null for update;
  if not found then
    -- global cap on new guest carts per minute (soft: no lock, same style as the search log guard, C-51)
    if (select count(*) from cart.cart c where c.user_id is null and c.created_at >= now() - interval '1 minute')
         >= cart.config_int('cart.guest_create_per_minute', 120, 1, 100000) then
      raise exception 'rate_limited' using errcode = 'P0001';
    end if;
    insert into cart.cart (id, guest_token_hash) values (gen_random_uuid(), v_hash)
    on conflict (guest_token_hash) do nothing;
    select c.id, c.status into v_cart_id, v_status
      from cart.cart c where c.guest_token_hash = v_hash and c.user_id is null for update;
  end if;
  if v_status <> 'active' then
    -- a merged (or otherwise closed) guest cart whose cookie survived: start over on the same row (it is empty)
    update cart.cart set status = 'active' where id = v_cart_id;
  end if;

  select count(*)::int, coalesce(bool_or(ci.sku_id = p_sku_id), false) into v_lines, v_exists
    from cart.cart_item ci where ci.cart_id = v_cart_id;
  if not v_exists and v_lines >= cart.config_int('cart.guest_max_lines', 50, 1, 1000) then
    raise exception 'cart_full' using errcode = 'P0001';
  end if;

  insert into cart.cart_item as ci (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
  values (gen_random_uuid(), v_cart_id, p_sku_id, v_seller_id, p_qty, v_cust -> 'normalised', v_price + (v_cust ->> 'delta_paise')::bigint)
  on conflict (cart_id, sku_id, (md5(customisation::text)))
  do update set qty = least(v_max_qty, ci.qty + excluded.qty)
  returning ci.id, ci.qty into v_item_id, v_qty;

  update cart.cart set version = version + 1, updated_at = now() where id = v_cart_id;
  return jsonb_build_object('cart_id', v_cart_id, 'item_id', v_item_id, 'qty', v_qty);
end $$;

-- cart.preview_for: unit price includes the customisation delta; an invalid customisation blocks the line (0081).
create or replace function cart.preview_for(p_cart_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  -- PLACEHOLDER [TBD]: delivery fee in paise (see 0030).
  v_delivery_fee  constant bigint := 0;
  v_lines         jsonb;
  v_sellers       jsonb;
  v_subtotal      bigint;
  v_blocking      int;
  v_count         int;
  v_problems      jsonb := '[]'::jsonb;
begin
  if p_cart_id is not null then
    with flagged as (
      select b.*,
             array_remove(array[
               case when b.is_unavailable then 'unavailable' end,
               case when not b.is_unavailable and b.stock_type <> 'made_to_order' and b.avail < b.qty
                    then 'out_of_stock' end,
               case when not b.is_unavailable and b.cust_bad then 'customisation_invalid' end,
               case when not b.is_unavailable and not b.cust_bad and b.selling_paise <> b.added_price_paise then 'price_changed' end
             ], null) as problems
        from (
          select ci.id as item_id, ci.sku_id, ci.seller_id, ci.qty, ci.added_price_paise, ci.created_at,
                 p.title, s.stock_type, ci.customisation,
                 pr.selling_paise + coalesce((cc.chk ->> 'delta_paise')::bigint, 0) as selling_paise,
                 coalesce(cc.chk -> 'snapshot', '{}'::jsonb) as cust_view,
                 not coalesce((cc.chk ->> 'ok')::boolean, true) as cust_bad,
                 coalesce(st.avail, 0) as avail,
                 not coalesce(s.id is not null and s.active and l.id is not null and p.seller_id = ci.seller_id
                              and sel.status = 'approved' and pr.selling_paise is not null, false) as is_unavailable
            from cart.cart_item ci
            left join catalog.sku s      on s.id = ci.sku_id
            left join catalog.product p  on p.id = s.product_id
            left join catalog.listing l  on l.product_id = p.id and l.status = 'live'
            left join parties.seller sel on sel.id = ci.seller_id
            left join pricing.price pr   on pr.sku_id = ci.sku_id and pr.valid @> now()
            left join lateral (select catalog.customisation_check(p.id, ci.customisation) as chk) cc on true
            left join lateral (select sum(k.on_hand - k.reserved)::int as avail
                                 from inventory.stock k where k.sku_id = ci.sku_id) st on true
           where ci.cart_id = p_cart_id
        ) b
    ),
    lines as (
      select f.*, (f.problems && array['unavailable','out_of_stock','customisation_invalid']) as blocking from flagged f
    )
    select
      (select coalesce(jsonb_agg(jsonb_build_object(
                'item_id', l.item_id, 'sku_id', l.sku_id, 'seller_id', l.seller_id, 'title', l.title, 'qty', l.qty,
                'unit_price_paise', l.selling_paise, 'customisation', l.cust_view,
                'line_total_paise', case when l.selling_paise is null then null else l.selling_paise * l.qty end,
                'added_price_paise', l.added_price_paise,
                'available_qty', greatest(l.avail, 0),
                'problems', to_jsonb(l.problems), 'blocking', l.blocking)
              order by l.created_at, l.item_id), '[]'::jsonb) from lines l),
      (select coalesce(jsonb_agg(jsonb_build_object(
                'seller_id', g.seller_id, 'line_count', g.line_count, 'subtotal_paise', g.subtotal,
                'delivery_fee_paise', v_delivery_fee, 'total_paise', g.subtotal + v_delivery_fee)
              order by g.seller_id), '[]'::jsonb)
         from (select l.seller_id, count(*)::int as line_count, sum(l.selling_paise * l.qty)::bigint as subtotal
                 from lines l where not l.blocking group by l.seller_id) g),
      (select coalesce(sum(l.selling_paise * l.qty), 0)::bigint from lines l where not l.blocking),
      (select count(*)::int from lines l where l.blocking),
      (select count(*)::int from lines)
    into v_lines, v_sellers, v_subtotal, v_blocking, v_count;
  else
    v_lines := '[]'::jsonb; v_sellers := '[]'::jsonb; v_subtotal := 0; v_blocking := 0; v_count := 0;
  end if;

  if v_count = 0 then
    v_problems := '["cart_empty"]'::jsonb;
  end if;

  return jsonb_build_object(
    'ok',                 (v_count > 0 and v_blocking = 0),
    'tax_mode',           'placeholder_no_gst',
    'currency',           'INR',
    'problems',           v_problems,
    'lines',              v_lines,
    'sellers',            v_sellers,
    'delivery_fee_paise', v_delivery_fee,
    'totals',             jsonb_build_object('subtotal_paise', v_subtotal,
                                             'delivery_fee_paise', v_delivery_fee,
                                             'total_paise', v_subtotal + v_delivery_fee)
  );
end $$;

-- api.get_cart: prices include the delta, lines show what was chosen (0081).
create or replace function api.get_cart() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_cart_id uuid;
  v_version int;
  v_items   jsonb;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  select c.id, c.version into v_cart_id, v_version
    from cart.cart c
   where c.user_id = v_uid and c.status = 'active';
  if not found then
    return jsonb_build_object('cart_id', null, 'version', null, 'items', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'item_id', x.item_id, 'sku_id', x.sku_id, 'seller_id', x.seller_id, 'title', x.title, 'qty', x.qty,
           'added_price_paise', x.added_price_paise, 'current_price_paise', x.selling_paise, 'customisation', x.cust_view,
           'price_changed', x.selling_paise is not null and x.selling_paise <> x.added_price_paise,
           'available', x.is_available) order by x.created_at, x.item_id), '[]'::jsonb)
    into v_items
    from (
      select ci.id as item_id, ci.sku_id, ci.seller_id, ci.qty, ci.added_price_paise, ci.created_at,
             p.title, pr.selling_paise + coalesce((cc.chk ->> 'delta_paise')::bigint, 0) as selling_paise,
             coalesce(cc.chk -> 'snapshot', '{}'::jsonb) as cust_view,
             coalesce((cc.chk ->> 'ok')::boolean, true) as cust_ok,
             coalesce(s.id is not null and s.active and l.id is not null and p.seller_id = ci.seller_id
                      and sel.status = 'approved' and pr.selling_paise is not null
                      and coalesce((cc.chk ->> 'ok')::boolean, true), false) as is_available
        from cart.cart_item ci
        left join catalog.sku s      on s.id = ci.sku_id
        left join catalog.product p  on p.id = s.product_id
        left join catalog.listing l  on l.product_id = p.id and l.status = 'live'
        left join parties.seller sel on sel.id = ci.seller_id
        left join pricing.price pr   on pr.sku_id = ci.sku_id and pr.valid @> now()
        left join lateral (select catalog.customisation_check(p.id, ci.customisation) as chk) cc on true
       where ci.cart_id = v_cart_id
    ) x;

  return jsonb_build_object('cart_id', v_cart_id, 'version', v_version, 'items', v_items);
end $$;

-- api.place_order (0041) + customisation: validate, bill the delta, freeze the chosen values. Signature, owner and grants unchanged.
create or replace function api.place_order(
  p_idempotency_key      text,
  p_payment_method       text   default 'cod',
  p_address_id           uuid   default null,
  p_expected_total_paise bigint default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid           uuid := (select auth.uid());
  v_now           timestamptz := now();
  v_scope         text;
  v_hash          bytea;
  v_rows          int;
  v_old_hash      bytea;
  v_old_status    text;
  v_old_body      jsonb;

  v_hold_minutes  int := 15;                 -- PRD 5.2 / DBSCHEMA 25.6 default when reservation.hold_minutes is absent
  v_hold_cfg_id   bigint;
  v_ret_days      int;
  v_ret_cfg_id    bigint;
  v_cod_max       bigint;
  v_cod_max_id    bigint;
  v_cfg_ids       jsonb := '[]'::jsonb;

  v_cart_id       uuid;
  v_cart_ver      int;
  v_addr          record;
  v_addr_id       uuid;
  v_state         text;

  r               record;
  v_n             int := 0;
  v_line          jsonb;
  v_lines         jsonb := '[]'::jsonb;
  v_modes         text[];
  v_mode          text;
  v_rate_id       bigint;
  v_rate_bps      int;
  v_rate_ids      jsonb := '[]'::jsonb;
  v_returnable    boolean;
  v_customised    boolean;
  v_cust          jsonb;
  v_delta         bigint;
  v_tax_id        text;

  v_items_total   bigint;
  v_grand         bigint;
  v_order_id      uuid := gen_random_uuid();
  v_order_no      text;
  v_try           int := 0;
  v_placed_key    text;

  v_ship          record;
  v_ship_id       uuid;
  v_ship_ids      jsonb := '{}'::jsonb;
  v_ship_out      jsonb := '[]'::jsonb;
  v_item_id       uuid;
  v_l             record;
  v_s             record;
  v_loc           uuid;
  v_reserve       jsonb := '[]'::jsonb;
  v_seller_ids    jsonb;
  v_response      jsonb;
  v_prepaid       boolean;
begin
  -- ---------- caller, input ----------
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 1 and 128 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'idempotency key must be 1-128 characters';
  end if;
  if p_payment_method is null or p_payment_method not in ('cod', 'prepaid') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'payment_method must be cod or prepaid';
  end if;
  v_prepaid := (p_payment_method = 'prepaid');   -- 0041: prepaid is built (mock provider); the COD path below is unchanged

  -- ---------- idempotency: claim -> replay or conflict -> work -> store response (DBSCHEMA 4.1) ----------
  v_scope := 'place_order:' || v_uid::text;
  v_hash  := sha256(convert_to(
               jsonb_build_object('payment_method', p_payment_method, 'address_id', p_address_id,
                                  'expected_total_paise', p_expected_total_paise)::text, 'UTF8'));
  insert into platform.idempotency_key (scope, key, request_hash, locked_until)
  values (v_scope, p_idempotency_key, v_hash, v_now + interval '60 seconds')
  on conflict (scope, key) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    select k.request_hash, k.status, k.response_body into v_old_hash, v_old_status, v_old_body
      from platform.idempotency_key k where k.scope = v_scope and k.key = p_idempotency_key;
    if v_old_hash is distinct from v_hash then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
    if v_old_status = 'completed' and v_old_body is not null then
      return v_old_body || jsonb_build_object('replayed', true);
    end if;
    raise exception 'request_in_progress' using errcode = 'P0001';
  end if;

  -- ---------- kill switch and config (read only rows that are approved and in force) ----------
  if exists (select 1 from platform.feature_flag f where f.key = 'checkout.disabled' and f.enabled) then
    raise exception 'checkout_disabled' using errcode = 'P0001';
  end if;
  if not v_prepaid and exists (select 1 from platform.feature_flag f where f.key = 'cod.disabled' and f.enabled) then
    raise exception 'cod_not_available' using errcode = 'P0001';
  end if;

  select (c.value #>> '{}')::int, c.id into v_hold_minutes, v_hold_cfg_id
    from platform.config_value c
   where c.key = 'reservation.hold_minutes' and c.scope = 'global' and c.approved_by is not null and c.valid @> v_now
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,4}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_hold_cfg_id is null or v_hold_minutes <= 0 then
    v_hold_minutes := 15;                                  -- PRD 5.2 default
  else
    v_cfg_ids := v_cfg_ids || to_jsonb(v_hold_cfg_id);
  end if;

  select (c.value #>> '{}')::int, c.id into v_ret_days, v_ret_cfg_id
    from platform.config_value c
   where c.key = 'returns.window_days.default' and c.scope = 'global' and c.approved_by is not null and c.valid @> v_now
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,4}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_ret_cfg_id is not null then v_cfg_ids := v_cfg_ids || to_jsonb(v_ret_cfg_id); end if;   -- value stays null while [TBD]

  select (c.value #>> '{}')::bigint, c.id into v_cod_max, v_cod_max_id
    from platform.config_value c
   where c.key = 'cod.max_order_paise' and c.scope = 'global' and c.approved_by is not null and c.valid @> v_now
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,15}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_cod_max_id is not null then v_cfg_ids := v_cfg_ids || to_jsonb(v_cod_max_id); end if;

  -- ---------- cart (lock order: cart row first, then stock rows ascending inside inventory.reserve) ----------
  select c.id, c.version into v_cart_id, v_cart_ver
    from cart.cart c where c.user_id = v_uid and c.status = 'active' for update;
  if not found or not exists (select 1 from cart.cart_item ci where ci.cart_id = v_cart_id) then
    raise exception 'cart_empty' using errcode = 'P0001';
  end if;
  v_placed_key := 'place:' || v_cart_id::text || ':' || v_cart_ver::text;     -- business key, DBSCHEMA 11.2

  -- ---------- ship-to address (own, not deleted); snapshot below ----------
  v_addr_id := p_address_id;
  if v_addr_id is null then
    select cp.default_address_id into v_addr_id from parties.customer_profile cp where cp.user_id = v_uid;
    if v_addr_id is null then
      raise exception 'address_required' using errcode = 'P0001';
    end if;
  end if;
  select a.* into v_addr from parties.customer_address a
   where a.id = v_addr_id and a.user_id = v_uid and a.deleted_at is null;
  if not found then
    raise exception 'address_not_found' using errcode = 'P0001';
  end if;
  v_state := v_addr.state_code::text;

  -- ---------- revalidate every line with LIVE data; never added_price_paise ----------
  for r in
    select ci.id as cart_item_id, ci.sku_id, ci.seller_id as cart_seller_id, ci.qty, ci.customisation,
           k.id as k_id, k.active as sku_active, k.product_id, k.stock_type, k.lead_time_days, k.variant, k.handling_flags,
           p.seller_id as product_seller_id, p.category_id, p.title, p.hsn_code, p.status as product_status,
           l.id as listing_id,
           s.status as seller_status, s.tax_segment, s.home_state_code, s.legal_name, s.display_name,
           s.gstin, s.enrolment_number, s.udyam_number, s.cod_status,
           pr.id as price_id, pr.selling_paise, pr.mrp_paise,
           ds.modes
      from cart.cart_item ci
      left join catalog.sku k       on k.id = ci.sku_id
      left join catalog.product p   on p.id = k.product_id
      left join catalog.listing l   on l.product_id = p.id and l.status = 'live'
      left join parties.seller s    on s.id = ci.seller_id
      left join pricing.price pr    on pr.sku_id = ci.sku_id and pr.valid @> v_now
      left join parties.seller_delivery_settings ds on ds.seller_id = ci.seller_id
     where ci.cart_id = v_cart_id
     order by ci.created_at, ci.id
  loop
    v_n := v_n + 1;
    if r.k_id is null or not r.sku_active or r.product_status is distinct from 'published' or r.listing_id is null
       or r.seller_status is distinct from 'approved' or r.product_seller_id is distinct from r.cart_seller_id
       or r.price_id is null then
      raise exception 'unavailable' using errcode = 'P0001', detail = 'sku ' || r.sku_id::text;
    end if;

    v_customised := r.customisation <> '{}'::jsonb;
    if not v_prepaid and (r.stock_type = 'made_to_order' or v_customised) then
      raise exception 'cod_not_available' using errcode = 'P0001',
        detail = 'made-to-order or customised item is prepaid only (PRD 5.3); sku ' || r.sku_id::text;
    end if;
    -- 0081: the values are re-validated against the LIVE field definitions (required, choices, max_len); the delta is billed
    v_cust := catalog.validate_customisation(r.product_id, r.customisation);
    v_delta := (v_cust ->> 'delta_paise')::bigint;

    -- Segment B and C sellers sell intra-state only (DBSCHEMA 6 / 11 intra-state lock)
    if r.tax_segment in ('B', 'C') and r.home_state_code::text is distinct from v_state then
      raise exception 'interstate_not_allowed' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;

    v_tax_id := coalesce(r.gstin, r.enrolment_number, r.udyam_number);
    if v_tax_id is null then
      raise exception 'seller_tax_id_missing' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;

    -- delivery mode, PRD 5.9 order SELF -> HYPERLOCAL -> PICKUP; zones / serviceability not built (see header)
    v_modes := r.modes;
    v_mode := case when v_modes is null then null
                   when 'SELF' = any (v_modes) then 'SELF'
                   when 'HYPERLOCAL' = any (v_modes) then 'HYPERLOCAL'
                   when 'PICKUP' = any (v_modes) then 'PICKUP'
                   else null end;
    if v_mode is null then
      raise exception 'delivery_mode_unavailable' using errcode = 'P0001', detail = 'seller ' || r.cart_seller_id::text;
    end if;
    if not v_prepaid and v_mode = 'SELF' and r.cod_status is distinct from 'enabled' then
      raise exception 'cod_not_available' using errcode = 'P0001',
        detail = 'seller ' || r.cart_seller_id::text || ' self-delivery COD is not enabled';
    end if;

    -- commission lookup: product -> category_band -> category -> platform, approved, valid @> order placed time.
    -- No row at all (in particular no platform row) is a stable error, never a default (DBSCHEMA 8).
    select cr.id, cr.rate_bps into v_rate_id, v_rate_bps
      from pricing.commission_rate cr
     where cr.approved_by is not null and cr.valid @> v_now
       and ( (cr.scope = 'product'  and cr.scope_id = r.product_id::text)
          or (cr.scope = 'category_band'
              and case when cr.scope_id ~ '^[0-9]{1,15}-[0-9]{1,15}$'
                       then r.selling_paise between split_part(cr.scope_id, '-', 1)::bigint
                                                and split_part(cr.scope_id, '-', 2)::bigint
                       else false end)
          or (cr.scope = 'category' and cr.scope_id = r.category_id::text)
          or (cr.scope = 'platform' and cr.scope_id = 'platform') )
     order by case cr.scope when 'product' then 1 when 'category_band' then 2 when 'category' then 3 else 4 end,
              lower(cr.valid) desc, cr.id desc
     limit 1;
    if not found then
      raise exception 'commission_rate_missing' using errcode = 'P0001', detail = 'sku ' || r.sku_id::text;
    end if;
    if not v_rate_ids @> to_jsonb(v_rate_id) then v_rate_ids := v_rate_ids || to_jsonb(v_rate_id); end if;

    v_returnable := not ('perishable' = any (r.handling_flags));   -- PRD 4: perishable items are not returnable for change of mind

    v_line := jsonb_build_object(
      'line_no', v_n, 'seller_id', r.cart_seller_id, 'product_id', r.product_id, 'sku_id', r.sku_id, 'qty', r.qty,
      'title', r.title, 'variant', r.variant, 'customisation', v_cust -> 'snapshot', 'delta', v_delta,
      'legal_name', coalesce(r.legal_name, r.display_name), 'tax_id', v_tax_id, 'segment', r.tax_segment,
      'hsn', r.hsn_code, 'mrp', r.mrp_paise + v_delta, 'unit', r.selling_paise + v_delta, 'line_total', (r.selling_paise + v_delta) * r.qty,
      'commission_bps', v_rate_bps, 'commission_rate_id', v_rate_id,
      'stock_type', r.stock_type, 'lead_time_days', r.lead_time_days,
      'return_policy', jsonb_build_object('window_days', v_ret_days, 'returnable', v_returnable, 'reasons', '[]'::jsonb),
      'delivery_mode', v_mode);
    v_lines := v_lines || jsonb_build_array(v_line);
  end loop;

  -- ---------- totals. PLACEHOLDER [TBD]: no GST, delivery fee 0, COD fee 0, round_off 0 ----------
  select sum((l ->> 'line_total')::bigint)::bigint into v_items_total from jsonb_array_elements(v_lines) l;
  v_grand := v_items_total;   -- items - discount(0) + delivery_fee(0, [TBD]) + cod_fee(0, [TBD - client]) + round_off(0)
  if p_expected_total_paise is not null and p_expected_total_paise <> v_grand then
    raise exception 'price_changed' using errcode = 'P0001', detail = 'live total is ' || v_grand::text;
  end if;
  if not v_prepaid and v_cod_max is not null and v_grand > v_cod_max then
    raise exception 'cod_not_available' using errcode = 'P0001', detail = 'above cod.max_order_paise';
  end if;

  -- ---------- order number (collision-safe: existence check + retry, UNIQUE index is the backstop) ----------
  loop
    v_order_no := 'KZ-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
    exit when not exists (select 1 from oms."order" o where o.order_no = v_order_no);
    v_try := v_try + 1;
    if v_try >= 5 then
      raise exception 'order_no_generation_failed' using errcode = 'P0001';
    end if;
  end loop;

  -- ---------- order (status pending_payment; COD confirmation edge is [TBD], see header) ----------
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to,
                           items_total_paise, discount_paise, delivery_fee_paise, cod_fee_paise, round_off_paise, grand_total_paise,
                           fee_config_snapshot, placed_idem_key, placed_at, expires_at)
  values (v_order_id, v_order_no, v_uid, 'pending_payment', p_payment_method, v_state,
          jsonb_build_object('name', v_addr.name, 'phone_e164', v_addr.phone_e164, 'line1', v_addr.line1, 'line2', v_addr.line2,
                             'landmark', v_addr.landmark, 'city', v_addr.city, 'state_code', v_state,
                             'pincode', v_addr.pincode::text, 'address_id', v_addr.id),
          v_items_total, 0, 0, 0, 0, v_grand,
          jsonb_build_object('config_value_ids', v_cfg_ids, 'commission_rate_ids', v_rate_ids,
                             'hsn_rate_ids', '[]'::jsonb, 'fee_band_ids', '[]'::jsonb, 'tax_mode', 'placeholder_no_gst'),
          v_placed_key, v_now, v_now + (v_hold_minutes * interval '1 minute'));

  -- ---------- one shipment per (order x seller); one delivery mode per seller, so per (seller x mode) ----------
  for v_ship in
    select (l ->> 'seller_id')::uuid as seller_id, min(l ->> 'delivery_mode') as delivery_mode,
           sum((l ->> 'line_total')::bigint)::bigint as total
      from jsonb_array_elements(v_lines) l
     group by 1 order by 1
  loop
    v_ship_id := gen_random_uuid();
    insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise)
    values (v_ship_id, v_order_id, v_ship.seller_id, v_ship.delivery_mode, 'pending_payment', p_payment_method,
            case when v_prepaid then 0 else v_ship.total end);
    insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source)
    values (v_ship_id, null, 'pending_payment', v_uid, 'customer', 'order_placed', 'rpc');
    v_ship_ids := v_ship_ids || jsonb_build_object(v_ship.seller_id::text, v_ship_id);
    v_ship_out := v_ship_out || jsonb_build_array(jsonb_build_object(
      'shipment_id', v_ship_id, 'seller_id', v_ship.seller_id, 'delivery_mode', v_ship.delivery_mode,
      'status', 'pending_payment', 'cod_amount_paise', case when v_prepaid then 0 else v_ship.total end));
  end loop;

  -- ---------- immutable item snapshot rows + shipment items ----------
  for v_l in select t.e as e from jsonb_array_elements(v_lines) with ordinality as t(e, n) order by t.n loop
    v_item_id := gen_random_uuid();
    insert into oms.order_item (
      id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot, sku_attributes, customisation_values,
      seller_legal_name, seller_tax_id, tax_segment, hsn, gst_rate_bps, hsn_rate_id, place_of_supply_state,
      mrp_paise, unit_price_paise, discount_alloc_paise, taxable_value_paise, cgst_paise, sgst_paise, igst_paise,
      round_off_paise, line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version,
      stock_type, lead_time_days, return_policy, delivery_mode, promise_at)
    values (
      v_item_id, v_order_id, (v_l.e ->> 'line_no')::smallint, (v_l.e ->> 'seller_id')::uuid,
      (v_l.e ->> 'product_id')::uuid, (v_l.e ->> 'sku_id')::uuid, (v_l.e ->> 'qty')::int,
      jsonb_build_object('en', v_l.e ->> 'title'), v_l.e -> 'variant', v_l.e -> 'customisation',
      v_l.e ->> 'legal_name', v_l.e ->> 'tax_id', v_l.e ->> 'segment', v_l.e ->> 'hsn',
      0, null, v_state,                                              -- PLACEHOLDER [VERIFY - CA]: gst_rate_bps 0, no hsn_rate row
      (v_l.e ->> 'mrp')::bigint, (v_l.e ->> 'unit')::bigint, 0,
      (v_l.e ->> 'line_total')::bigint, 0, 0, 0,                      -- taxable = line total; cgst/sgst/igst = 0 (placeholder)
      0, (v_l.e ->> 'line_total')::bigint,
      (v_l.e ->> 'commission_bps')::int, (v_l.e ->> 'commission_rate_id')::bigint, 'm1-placeholder-no-gst',
      v_l.e ->> 'stock_type', (v_l.e ->> 'lead_time_days')::int, v_l.e -> 'return_policy', v_l.e ->> 'delivery_mode', null);
    insert into oms.shipment_item (shipment_id, order_item_id, qty)
    values ((v_ship_ids ->> (v_l.e ->> 'seller_id'))::uuid, v_item_id, (v_l.e ->> 'qty')::int);
  end loop;

  -- ---------- reserve stock (last: holds the stock row locks for the shortest time) ----------
  -- One reserve line per sku (qty summed over customisation variants); location = the seller's active warehouse with the
  -- most available stock. Sufficiency is decided atomically by inventory.reserve (out_of_stock rolls everything back).
  for v_s in
    select (l ->> 'sku_id')::uuid as sku_id, (l ->> 'seller_id')::uuid as seller_id, sum((l ->> 'qty')::int)::int as qty
      from jsonb_array_elements(v_lines) l group by 1, 2 order by 1
  loop
    select st.location_id into v_loc
      from inventory.stock st
      join parties.seller_warehouse w on w.id = st.location_id and w.seller_id = st.seller_id and w.active
     where st.sku_id = v_s.sku_id and st.seller_id = v_s.seller_id
     order by (st.on_hand - st.reserved) desc, st.location_id
     limit 1;
    if not found then
      raise exception 'out_of_stock' using errcode = 'P0001', detail = 'sku ' || v_s.sku_id::text;
    end if;
    v_reserve := v_reserve || jsonb_build_array(jsonb_build_object('sku_id', v_s.sku_id, 'location_id', v_loc, 'qty', v_s.qty));
  end loop;
  perform inventory.reserve(v_placed_key, v_order_id, v_reserve, v_hold_minutes);
  -- COD: reservations stay 'held'; inventory.commit happens at COD confirmation (PRD 5.3).
  -- PREPAID: reservations stay 'held' for the same hold minutes; api.apply_payment_captured (0039) commits them on capture, the
  -- sweeper expires them otherwise (api.expire_unpaid_prepaid_orders then moves the order to payment_expired). No ledger entry and
  -- no invoice here: both happen on capture.

  -- TODO(0032+): hook point for the two steps the owner deferred (C-25d).
  --   (1) invoice: tax.allocate_invoice_no(...) + tax.invoice rows, once the GST rounding rule is fixed [VERIFY - CA];
  --   (2) COD ledger entry via ledger.post_entry(...), once the COD accounting flow is specified.
  -- Neither runs here. Do not add them without the placeholder removal above.

  -- ---------- clear the cart: converted (items stay until retention deletes them) ----------
  update cart.cart set status = 'converted', version = version + 1, updated_at = v_now where id = v_cart_id;

  -- ---------- outbox (D7), same transaction; no PII in the payload ----------
  select jsonb_agg(distinct (l ->> 'seller_id')) into v_seller_ids from jsonb_array_elements(v_lines) l;
  perform platform.emit_outbox_event(
    'order', v_order_id::text, 'order.placed',
    jsonb_build_object('order_id', v_order_id, 'order_no', v_order_no, 'customer_id', v_uid, 'payment_method', p_payment_method,
                       'status', 'pending_payment', 'grand_total_paise', v_grand, 'seller_ids', v_seller_ids,
                       'shipment_ids', (select jsonb_agg(s ->> 'shipment_id') from jsonb_array_elements(v_ship_out) s),
                       'tax_mode', 'placeholder_no_gst'),
    v_uid);

  -- ---------- response, stored for replay ----------
  v_response := jsonb_build_object(
    'order_id', v_order_id, 'order_no', v_order_no, 'status', 'pending_payment', 'payment_method', p_payment_method,
    'items_total_paise', v_items_total, 'discount_paise', 0, 'delivery_fee_paise', 0, 'cod_fee_paise', 0,
    'round_off_paise', 0, 'grand_total_paise', v_grand, 'expires_at', v_now + (v_hold_minutes * interval '1 minute'),
    'tax_mode', 'placeholder_no_gst', 'shipments', v_ship_out);
  update platform.idempotency_key
     set status = 'completed', response_code = 200, response_body = v_response
   where scope = v_scope and key = p_idempotency_key;
  return v_response;
end $$;

create or replace function api.get_product(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_max_qty constant int := 20;                          -- [TBD] same as cart_item_qty_check / api.add_item
  v_p       record;
  v_skus    jsonb;
  v_sku_ids uuid[];
  v_in_stock boolean;
  v_path    jsonb;
  v_media   jsonb;
begin
  if p_product_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select l.id as listing_id, l.slug, p.id, p.title, p.description, p.attributes, p.origin_country, p.is_maker_made,
         p.category_id, c.slug as category_slug, c.name as category_name, b.name as brand_name,
         sel.id as seller_id, sel.display_name as seller_name, sel.slug as seller_slug,
         sel.gstin as seller_gstin, nullif(btrim(sel.udyam_number), '') as seller_udyam,
         sel.home_state_code::text as seller_state_code,
         (select nullif(btrim(w.address ->> 'city'), '')
            from parties.seller_warehouse w
           where w.seller_id = sel.id and w.active and w.is_pickup
             and nullif(btrim(w.address ->> 'city'), '') is not null
           order by w.id
           limit 1) as seller_city
    into v_p
    from catalog.product p
    join catalog.listing l   on l.product_id = p.id and l.status = 'live'
    join catalog.category c  on c.id = p.category_id and c.active
    join parties.seller sel  on sel.id = p.seller_id and sel.status = 'approved'
    left join catalog.brand b on b.id = p.brand_id
   where p.id = p_product_id and p.status = 'published';
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  select jsonb_agg(jsonb_build_object(
           'sku_id', x.id, 'variant', x.variant, 'stock_type', x.stock_type, 'lead_time_days', x.lead_time_days,
           'price_paise', x.selling_paise, 'mrp_paise', x.mrp_paise,
           'prior_price_paise', x.prior_paise, 'perishable', x.perishable,
           'in_stock', x.max_qty > 0, 'max_qty', x.max_qty)
         order by x.selling_paise, x.seller_sku, x.id),
         array_agg(x.id),
         coalesce(bool_or(x.max_qty > 0), false)
    into v_skus, v_sku_ids, v_in_stock
    from (
      select s.id, s.variant, s.stock_type, s.lead_time_days, s.seller_sku, pr.selling_paise, pr.mrp_paise,
             case when pp.lowest > pr.selling_paise then pp.lowest end as prior_paise,
             ('perishable' = any (s.handling_flags)) as perishable,
             case when s.stock_type = 'made_to_order' then v_max_qty
                  else least(v_max_qty::bigint, greatest(coalesce(st.avail, 0), 0))::int end as max_qty
        from catalog.sku s
        join pricing.price pr on pr.sku_id = s.id and pr.valid @> now()
        left join lateral (select min(h.selling_paise) as lowest
                             from pricing.price h
                            where h.sku_id = s.id and h.id <> pr.id
                              and h.valid && tstzrange(lower(pr.valid) - interval '30 days', lower(pr.valid), '[)')
                          ) pp on lower(pr.valid) > now() - interval '30 days'
        left join lateral (select sum(k.on_hand - k.reserved) as avail
                             from inventory.stock k where k.sku_id = s.id) st on true
       where s.product_id = p_product_id and s.active
    ) x;
  if v_skus is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  with recursive up as (
    select c.id, c.parent_id, c.slug, c.name, 1 as depth from catalog.category c where c.id = v_p.category_id
    union all
    select c.id, c.parent_id, c.slug, c.name, u.depth + 1
      from catalog.category c join up u on c.id = u.parent_id
     where u.depth < 8
  )
  select jsonb_agg(jsonb_build_object('id', u.id, 'slug', u.slug, 'name', u.name) order by u.depth desc)
    into v_path
    from up u;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id, 'owner_type', m.owner_type,
           'sku_id', case when m.owner_type = 'sku' then m.owner_id end,
           'kind', m.kind, 'path', m.storage_path, 'alt', m.alt_text, 'width', m.width, 'height', m.height,
           'ai_generated', m.ai_generated)
         order by (m.owner_type = 'sku'), m.position, m.id), '[]'::jsonb)
    into v_media
    from catalog.media m
   where m.status = 'ready' and m.kind in ('image', 'video')
     and ((m.owner_type = 'product' and m.owner_id = p_product_id)
          or (m.owner_type = 'sku' and m.owner_id = any (v_sku_ids)));

  return jsonb_build_object(
    'tax_mode',         'placeholder_no_gst',
    'currency',         'INR',
    'id',               v_p.id,
    'listing_id',       v_p.listing_id,
    'slug',             v_p.slug,
    'title',            v_p.title,
    'description',      v_p.description,
    'attributes',       v_p.attributes,
    'brand',            v_p.brand_name,
    'origin_country',   v_p.origin_country,
    'is_maker_made',    v_p.is_maker_made,
    'in_stock',         v_in_stock,
    'max_qty_per_line', v_max_qty,
    'category',         jsonb_build_object('id', v_p.category_id, 'slug', v_p.category_slug, 'name', v_p.category_name),
    'category_path',    coalesce(v_path, '[]'::jsonb),
    'seller',           jsonb_build_object('id', v_p.seller_id, 'display_name', v_p.seller_name, 'slug', v_p.seller_slug,
                                           'gstin', v_p.seller_gstin, 'udyam_number', v_p.seller_udyam,
                                           'city', v_p.seller_city, 'state_code', v_p.seller_state_code),
    'delivery',         jsonb_build_object(
                          'self',   coalesce((select 'SELF' = any (d.modes)
                                                from parties.seller_delivery_settings d where d.seller_id = v_p.seller_id), false),
                          'pickup', coalesce((select 'PICKUP' = any (d.modes)
                                                from parties.seller_delivery_settings d where d.seller_id = v_p.seller_id), false)
                                    and exists (select 1 from parties.seller_warehouse w
                                                 where w.seller_id = v_p.seller_id and w.active and w.is_pickup)),
    'skus',             v_skus,
    'customisation_fields', catalog.customisation_fields_json(p_product_id),
    'media',            v_media);
end $$;

create or replace function api.get_my_order(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_o         oms."order"%rowtype;
  v_items     jsonb;
  v_shipments jsonb;
  v_invoices  jsonb;
  v_refunds   jsonb;
  v_can       boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_order_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select * into v_o from oms."order" o where o.id = p_order_id and o.customer_id = v_uid;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';          -- unknown and someone else's look identical
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'),
           'sku_id', i.sku_id, 'variant', i.sku_attributes, 'customisation', i.customisation_values, 'qty', i.qty,
           'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise)
         order by i.line_no), '[]'::jsonb)
    into v_items
    from oms.order_item i where i.order_id = v_o.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', s.id, 'seller_name', sl.display_name, 'status', s.status, 'delivery_mode', s.delivery_mode)
         order by s.created_at, s.id), '[]'::jsonb)
    into v_shipments
    from oms.shipment s
    left join parties.seller sl on sl.id = s.seller_id
   where s.order_id = v_o.id;

  -- sale invoices only (INV / BOS / SIM); platform FEE invoices are addressed to sellers. Empty until issuing exists.
  select coalesce(jsonb_agg(jsonb_build_object('number', v.number, 'status', v.status)
                            order by v.issued_at, v.number), '[]'::jsonb)
    into v_invoices
    from tax.invoice v
   where v.order_id = v_o.id and v.doc_type in ('INV', 'BOS', 'SIM');

  -- refunds of the order's payment intent(s), newest first
  select coalesce(jsonb_agg(jsonb_build_object(
           'refund_id', f.id, 'amount_paise', f.amount_paise, 'status', f.status, 'reason', f.reason,
           'initiated_at', f.initiated_at, 'processed_at', f.processed_at)
         order by f.initiated_at desc, f.id), '[]'::jsonb)
    into v_refunds
    from payments.refund f
    join payments.payment_intent i on i.id = f.intent_id
   where i.order_id = v_o.id;

  -- mirrors the checks of api.cancel_my_order
  v_can := case
    when v_o.status = 'pending_payment' then
      exists (select 1 from oms.shipment s where s.order_id = v_o.id)
      and not exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status <> 'pending_payment')
    when v_o.status = 'confirmed' and v_o.payment_method in ('cod', 'prepaid') then
      exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status = 'confirmed')
      and not exists (select 1 from oms.shipment s where s.order_id = v_o.id and s.status not in ('confirmed', 'cancelled'))
      and (v_o.payment_method = 'cod'
           or exists (select 1 from payments.payment_intent i
                       where i.order_id = v_o.id and i.status in ('captured', 'refunded_partial')))
    else false
  end;

  return jsonb_build_object(
    'order_id', v_o.id, 'order_no', v_o.order_no, 'status', v_o.status, 'payment_method', v_o.payment_method,
    'placed_at', v_o.placed_at, 'tax_mode', 'placeholder_no_gst',
    'totals', jsonb_build_object(
      'items_paise', v_o.items_total_paise, 'delivery_fee_paise', v_o.delivery_fee_paise,
      'cod_fee_paise', v_o.cod_fee_paise, 'round_off_paise', v_o.round_off_paise,
      'grand_total_paise', v_o.grand_total_paise),
    'items', v_items, 'shipments', v_shipments, 'invoices', v_invoices, 'can_cancel', v_can, 'refunds', v_refunds);
end $$;

create or replace function api.get_seller_order(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  v_ids   uuid[];
  v_s     oms.shipment%rowtype;
  v_o     record;
  v_items jsonb;
  v_total bigint;
  v_n     int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_shipment_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);

  select * into v_s from oms.shipment s where s.id = p_shipment_id and s.seller_id = any (v_ids);
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select o.order_no, o.placed_at, o.payment_method, o.status into v_o from oms."order" o where o.id = v_s.order_id;
  -- 0041: a prepaid order that is not paid yet is invisible to the seller (same answer as a missing shipment)
  if v_o.payment_method = 'prepaid' and v_o.status in ('pending_payment', 'payment_failed', 'payment_expired') then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  -- only the items attached to THIS shipment (one seller by construction); i.seller_id = v_s.seller_id is belt and braces
  select coalesce(jsonb_agg(jsonb_build_object(
           'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'),
           'variant', i.sku_attributes, 'customisation', i.customisation_values, 'qty', si.qty,
           'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise)
         order by i.line_no), '[]'::jsonb),
         coalesce(sum(i.line_total_paise), 0)::bigint, coalesce(sum(si.qty), 0)::int
    into v_items, v_total, v_n
    from oms.shipment_item si
    join oms.order_item i on i.id = si.order_item_id
   where si.shipment_id = v_s.id and i.seller_id = v_s.seller_id;

  return jsonb_build_object(
    'shipment_id', v_s.id, 'order_no', v_o.order_no, 'status', v_s.status, 'delivery_mode', v_s.delivery_mode,
    'payment_method', v_s.payment_method, 'cod_amount_paise', v_s.cod_amount_paise,
    'total_paise', v_total, 'item_count', v_n, 'placed_at', v_o.placed_at, 'promise_at', v_s.promise_at,
    'items', v_items);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Privileges and ownership
-- ---------------------------------------------------------------------------------------------------------------------
alter function catalog.customisation_check(uuid, jsonb)     owner to postgres;
alter function catalog.validate_customisation(uuid, jsonb)  owner to postgres;
alter function catalog.customisation_fields_json(uuid)      owner to postgres;
revoke all on function catalog.customisation_check(uuid, jsonb), catalog.validate_customisation(uuid, jsonb),
  catalog.customisation_fields_json(uuid) from public, anon, authenticated, service_role;

revoke all on function api.add_item(uuid, int, jsonb)                from public, anon, service_role;
grant execute on function api.add_item(uuid, int, jsonb)             to authenticated;
revoke all on function api.guest_add_item(text, uuid, int, jsonb)    from public, anon, authenticated, service_role;
grant execute on function api.guest_add_item(text, uuid, int, jsonb) to anon, authenticated;
revoke all on function api.seller_save_customisation_field(uuid, jsonb, text), api.seller_delete_customisation_field(uuid, text, text)
  from public, anon, service_role;
grant execute on function api.seller_save_customisation_field(uuid, jsonb, text), api.seller_delete_customisation_field(uuid, text, text)
  to authenticated;
