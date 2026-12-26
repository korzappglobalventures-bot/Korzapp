-- 0278_attribute_enum_values_hi: Hindi words for the choices of a category attribute (a dropdown), shown by the seller form and the product page.
-- docs/DBSCHEMA.md C-278. Depends on 0277 (label_hi; api.list_category_attributes and api.get_product_attributes, text copied from there).
--
--   * catalog.attribute.enum_values_hi text[] (nullable): the Hindi word for each entry of enum_values, same order, same length. The STORED value
--     stays the English choice ("Vegetarian"): search, the submit check (0072) and old products depend on it, and a Hindi word can change
--     without touching any product. Only what is DISPLAYED is translated.
--     check: null, or an enum with the same number of entries, none empty and none null.
--   * trigger catalog.attribute_enum_hi_reset: when an update changes enum_values and does not change enum_values_hi, enum_values_hi is cleared,
--     so a choice list edited in admin Catalog governance (api.admin_attribute_save, 0128) can never meet a Hindi list of another length. The
--     admin form has no Hindi field yet; until it does, an edited list shows English choices.
--   * api.list_category_attributes (replaced from 0277) gains ONE key per attribute, enum_values_hi (null when unset).
--   * api.get_product_attributes (replaced from 0277) gains ONE key per row, value_hi: for an enum attribute with a Hindi list, the Hindi word of the
--     stored choice; null otherwise (text, number, bool, an enum without a Hindi list, or a stored value no longer in the list).
-- Everything else (order, privileges, visibility rules) is unchanged. The dev seed fills the Hindi words of its own attributes.
set lock_timeout = '5s';

alter table catalog.attribute
  add column enum_values_hi text[],
  add constraint attribute_enum_values_hi_shape check (
    enum_values_hi is null
    or (enum_values is not null
        and cardinality(enum_values_hi) = cardinality(enum_values)
        and array_position(enum_values_hi, null) is null
        and array_position(enum_values_hi, '') is null));

create function catalog.attribute_enum_hi_reset() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.enum_values is distinct from old.enum_values and new.enum_values_hi is not distinct from old.enum_values_hi then
    new.enum_values_hi := null;
  end if;
  return new;
end $$;
revoke all on function catalog.attribute_enum_hi_reset() from public, anon, authenticated, service_role;

create trigger attribute_enum_hi_reset
  before update on catalog.attribute
  for each row execute function catalog.attribute_enum_hi_reset();

create or replace function api.list_category_attributes(p_category_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_category_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not exists (select 1 from catalog.category c where c.id = p_category_id and c.active) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return jsonb_build_object('attributes', coalesce((
    select jsonb_agg(jsonb_build_object('code', a.code, 'label', a.label, 'label_hi', a.label_hi, 'type', a.type,
                                        'enum_values', to_jsonb(a.enum_values), 'enum_values_hi', to_jsonb(a.enum_values_hi),
                                        'required', a.required)
                     order by a.required desc, a.label, a.code)
      from catalog.applicable_attributes(p_category_id) a), '[]'::jsonb));
end $$;

create or replace function api.get_product_attributes(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_category uuid;
  v_attrs    jsonb;
  v_bad      text[];
begin
  if p_product_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select p.category_id, p.attributes
    into v_category, v_attrs
    from catalog.product p
    join catalog.listing l   on l.product_id = p.id and l.status = 'live'
    join catalog.category c  on c.id = p.category_id and c.active
    join parties.seller sel  on sel.id = p.seller_id and sel.status = 'approved'
   where p.id = p_product_id and p.status = 'published';
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  v_bad := catalog.attribute_problems(v_category, v_attrs);

  return jsonb_build_object('attributes', coalesce((
    select jsonb_agg(jsonb_build_object(
             'code', a.code, 'label', a.label, 'label_hi', a.label_hi, 'type', a.type, 'value', v_attrs -> a.code,
             'value_hi', case when a.type = 'enum' and a.enum_values_hi is not null
                              then to_jsonb(a.enum_values_hi[array_position(a.enum_values, v_attrs ->> a.code)]) end)
             order by a.required desc, a.label, a.code)
      from catalog.applicable_attributes(v_category) a
     where jsonb_typeof(v_attrs -> a.code) in ('string', 'number', 'boolean')
       and not (jsonb_typeof(v_attrs -> a.code) = 'string' and btrim(v_attrs ->> a.code) = '')
       and not (a.code = any (v_bad))), '[]'::jsonb));
end $$;

revoke all on function api.list_category_attributes(uuid) from public, anon, service_role;
grant execute on function api.list_category_attributes(uuid) to authenticated;
revoke all on function api.get_product_attributes(uuid) from public, anon, authenticated, service_role;
grant execute on function api.get_product_attributes(uuid) to anon, authenticated;
