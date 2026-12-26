-- 0277_attribute_label_hi: a Hindi label for a category attribute, shown by the seller form and the storefront product page in Hindi.
-- docs/DBSCHEMA.md C-277. Depends on 0007 (catalog.attribute), 0072 (api.list_category_attributes, text copied from there), 0276
-- (api.get_product_attributes, text copied from there). Same idea as catalog.category.name_hi (0250).
--
--   * catalog.attribute.label_hi (nullable, 1 to 80 characters). No value is written by this file; an attribute without one shows its English label.
--     The dev seed supabase/seed/dev_catalog_categories.sql fills it for its own attributes.
--   * api.list_category_attributes (replaced from its only text, 0072) gains ONE key per attribute, label_hi (null when unset); every other key,
--     the order and the privileges are unchanged.
--   * api.get_product_attributes (replaced from 0276) gains ONE key per row, label_hi (null when unset); nothing else changes.
-- Not changed: the VALUES of enum attributes stay as the seller chose them (English words such as "Vegetarian"); only the label is translated.
-- admin_attribute_save (0128) does not take a Hindi label yet, so an attribute staff add in admin has none until that screen gets a field.
set lock_timeout = '5s';

alter table catalog.attribute
  add column label_hi text,
  add constraint attribute_label_hi_len check (label_hi is null or char_length(label_hi) between 1 and 80);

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
                                        'enum_values', to_jsonb(a.enum_values), 'required', a.required)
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
    select jsonb_agg(jsonb_build_object('code', a.code, 'label', a.label, 'label_hi', a.label_hi, 'type', a.type, 'value', v_attrs -> a.code)
                     order by a.required desc, a.label, a.code)
      from catalog.applicable_attributes(v_category) a
     where jsonb_typeof(v_attrs -> a.code) in ('string', 'number', 'boolean')
       and not (jsonb_typeof(v_attrs -> a.code) = 'string' and btrim(v_attrs ->> a.code) = '')
       and not (a.code = any (v_bad))), '[]'::jsonb));
end $$;

-- Privileges re-asserted exactly as before (create or replace keeps them; stated so the file is self-checking).
revoke all on function api.list_category_attributes(uuid) from public, anon, service_role;
grant execute on function api.list_category_attributes(uuid) to authenticated;
revoke all on function api.get_product_attributes(uuid) from public, anon, authenticated, service_role;
grant execute on function api.get_product_attributes(uuid) to anon, authenticated;
