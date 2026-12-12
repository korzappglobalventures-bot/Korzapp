-- 0072_category_attributes
-- Source: docs/03-PRD.md 4.2 (Catalog: "category attributes"), docs/DBSCHEMA.md 7 (catalog.attribute: category_id, code, label, type, enum_values,
-- required, filterable), 29.1 (C-70).
-- Depends on 0007 (catalog.attribute), 0033 (list_categories), 0057/0060 (product writes, product_gaps).
--
-- catalog.attribute already is the source of truth for "which attributes does a category have". It has NO rows yet: which attributes each category
-- needs is the client's decision, so this migration seeds none. It adds:
--   api.list_category_attributes(category_id)   the attributes that apply to a category: its own plus every ancestor's (a "Clothing" attribute applies
--                                                to "Clothing > Kurtas"). Read only, authenticated.
--   catalog.attribute_problems(category, attrs)  type check of the VALUES for the codes the category defines (text <= 200 chars, number, bool, enum in
--                                                enum_values). A null value means "not set". Keys the category does not define are NOT rejected: they are
--                                                kept (search reads attributes->>'title_hi', and a category change must not silently drop data).
--   trigger catalog.product_attributes_check     rejects a product write (insert, or update of attributes / category_id) whose values fail that check,
--                                                with invalid_input. Covers api.seller_create_product and api.seller_update_product without redefining them.
--   catalog.product_gaps (replaced)              0060 body plus 'attribute:<code>' for every REQUIRED attribute of the category that has no value, so
--                                                api.seller_submit_product refuses with incomplete and the seller form lists what is missing.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- Applicable attributes: the category and its ancestors
-- ---------------------------------------------------------------------------------------------------------------------
create function catalog.applicable_attributes(p_category_id uuid)
returns setof catalog.attribute
language sql stable security definer set search_path = '' as $$
  with recursive up as (
    select c.id, c.parent_id, 1 as depth from catalog.category c where c.id = p_category_id
    union all
    select c.id, c.parent_id, u.depth + 1 from catalog.category c join up u on c.id = u.parent_id where u.depth < 8
  )
  select a.* from catalog.attribute a join up on up.id = a.category_id
   order by a.required desc, a.label, a.code;
$$;

create function catalog.attribute_problems(p_category_id uuid, p_attrs jsonb) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare r catalog.attribute; v jsonb; v_out text[] := '{}';
begin
  if p_attrs is null or jsonb_typeof(p_attrs) <> 'object' then return array['attributes'::text]; end if;
  for r in select * from catalog.applicable_attributes(p_category_id) loop
    v := p_attrs -> r.code;
    if v is null or jsonb_typeof(v) = 'null' then continue; end if;
    if r.type = 'text' then
      if jsonb_typeof(v) <> 'string' or char_length(btrim(v #>> '{}')) > 200 then v_out := array_append(v_out, r.code); end if;
    elsif r.type = 'number' then
      if jsonb_typeof(v) <> 'number' then v_out := array_append(v_out, r.code); end if;
    elsif r.type = 'bool' then
      if jsonb_typeof(v) <> 'boolean' then v_out := array_append(v_out, r.code); end if;
    else  -- enum
      if jsonb_typeof(v) <> 'string' or r.enum_values is null or not ((v #>> '{}') = any (r.enum_values)) then
        v_out := array_append(v_out, r.code);
      end if;
    end if;
  end loop;
  return v_out;
end $$;

create function catalog.product_attributes_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if cardinality(catalog.attribute_problems(new.category_id, new.attributes)) > 0 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'attribute value does not match the category attribute type';
  end if;
  return new;
end $$;

create trigger product_attributes_check
  before insert or update of attributes, category_id on catalog.product
  for each row execute function catalog.product_attributes_check();

-- ---------------------------------------------------------------------------------------------------------------------
-- Gaps: required attributes without a value block submission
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
  if exists (select 1 from catalog.category c where c.id = p.category_id and (c.restricted or cardinality(c.required_licences) > 0)) then
    v_gaps := array_append(v_gaps, 'category_licence'::text);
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
-- api.list_category_attributes
-- ---------------------------------------------------------------------------------------------------------------------
create function api.list_category_attributes(p_category_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_category_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not exists (select 1 from catalog.category c where c.id = p_category_id and c.active) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return jsonb_build_object('attributes', coalesce((
    select jsonb_agg(jsonb_build_object('code', a.code, 'label', a.label, 'type', a.type,
                                        'enum_values', to_jsonb(a.enum_values), 'required', a.required)
                     order by a.required desc, a.label, a.code)
      from catalog.applicable_attributes(p_category_id) a), '[]'::jsonb));
end $$;

revoke all on function api.list_category_attributes(uuid) from public, anon, service_role;
grant execute on function api.list_category_attributes(uuid) to authenticated;
revoke all on function catalog.applicable_attributes(uuid) from public, anon, authenticated, service_role;
revoke all on function catalog.attribute_problems(uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function catalog.product_attributes_check() from public, anon, authenticated, service_role;
