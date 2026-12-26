-- 0282_attribute_hindi_admin: staff can set the Hindi label and the Hindi words of the choices of a category attribute in Catalog governance.
-- docs/DBSCHEMA.md C-282 (owner request 2026-12-26). Depends on 0128 (api.admin_attribute_save and api.admin_category_attributes, text copied from there, their only
-- text), 0277 (catalog.attribute.label_hi) and 0278 (enum_values_hi and its reset trigger).
--   * api.admin_attribute_save gains two parameters WITH DEFAULTS, p_label_hi and p_enum_values_hi, so a call with the old eight arguments still works. The old
--     eight-argument function is dropped in the same file (two overloads would be ambiguous). Meaning of the new values:
--       p_label_hi        null keeps what is stored, an empty text clears it, otherwise 1 to 80 characters.
--       p_enum_values_hi  null keeps what is stored, an empty array clears it, otherwise exactly one non-empty word (up to 80 characters) per choice, in the same
--                         order and number as the choices, and only for an enum. Wrong length, an empty word or a non-enum type is invalid_input.
--     So an older admin screen that does not send them never wipes a Hindi text. When the choices change and no new Hindi list comes with them, the trigger of
--     0278 clears the Hindi list, as before. The answer and the audit row carry both new values.
--   * api.admin_category_attributes (replaced from 0128) returns label_hi and enum_values_hi for own and inherited attributes, so the form can fill them in.
-- Same gate as before: catalog.govern at AAL2, one person, an audit row.
set lock_timeout = '5s';

drop function api.admin_attribute_save(uuid, uuid, text, text, text, text[], boolean, boolean);

create function api.admin_attribute_save(
  p_category_id uuid, p_attribute_id uuid, p_code text, p_label text, p_type text, p_enum_values text[], p_required boolean, p_filterable boolean,
  p_label_hi text default null, p_enum_values_hi text[] default null
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_code text := btrim(coalesce(p_code, ''));
  v_label text := btrim(coalesce(p_label, ''));
  v_enum text[];
  a catalog.attribute%rowtype;
  v_id uuid;
  v_used text[];
  v_hi text;
  v_enum_hi text[];
  v_set_hi boolean := p_label_hi is not null;
  v_set_enum_hi boolean := p_enum_values_hi is not null;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_category_id is null or p_required is null or p_filterable is null or p_type is null
     or v_code !~ '^[a-z][a-z0-9_]{1,39}$' or v_code = any (array['title_hi']::text[])
     or char_length(v_label) not between 1 and 60 or p_type not in ('text', 'number', 'enum', 'bool') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if not exists (select 1 from catalog.category c where c.id = p_category_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  -- Hindi label: null keeps what is stored, an empty text clears it, otherwise 1 to 80 characters
  v_hi := nullif(btrim(coalesce(p_label_hi, '')), '');
  if v_hi is not null and char_length(v_hi) > 80 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_type = 'enum' then
    select array_agg(btrim(x) order by o) into v_enum from unnest(coalesce(p_enum_values, '{}'::text[])) with ordinality t(x, o);
    if v_enum is null or cardinality(v_enum) not between 1 and 50
       or exists (select 1 from unnest(v_enum) x where x = '' or char_length(x) > 60)
       or (select count(distinct x) from unnest(v_enum) x) <> cardinality(v_enum) then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
  else
    v_enum := null;
  end if;
  -- Hindi choices: null keeps what is stored (the trigger of 0278 clears it when the choices change), an empty array clears it, otherwise one non-empty
  -- word of at most 80 characters per choice, in the same order and number as the choices (only an enum has choices)
  if v_set_enum_hi and cardinality(p_enum_values_hi) > 0 then
    select array_agg(btrim(x) order by o) into v_enum_hi from unnest(p_enum_values_hi) with ordinality t(x, o);
    if p_type <> 'enum' or cardinality(v_enum_hi) <> cardinality(v_enum)
       or exists (select 1 from unnest(v_enum_hi) x where x = '' or char_length(x) > 80) then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
  end if;

  if p_attribute_id is null then
    if exists (select 1 from catalog.attribute x where x.category_id = p_category_id and x.code = v_code) then
      raise exception 'attribute_code_taken' using errcode = 'P0001';
    end if;
    if (select count(*) from catalog.attribute x where x.category_id = p_category_id) >= 30 then
      raise exception 'attribute_limit' using errcode = 'P0001';
    end if;
  else
    select * into a from catalog.attribute x where x.id = p_attribute_id and x.category_id = p_category_id for update;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
    if a.code <> v_code then raise exception 'invalid_input' using errcode = 'P0001'; end if;      -- the code is fixed after creation
  end if;
  -- the same code on an ancestor or a descendant would make the seller form show two fields for one key
  if exists (select 1 from catalog.attribute x
              where x.code = v_code and x.category_id <> p_category_id and x.id is distinct from p_attribute_id
                and (x.category_id in (select catalog.category_ancestors(p_category_id)) or x.category_id in (select catalog.category_subtree(p_category_id)))) then
    raise exception 'attribute_code_conflict' using errcode = 'P0001';
  end if;

  if p_attribute_id is not null then
    v_used := catalog.attribute_values_in_use(p_category_id, v_code);
    if cardinality(v_used) > 0 then
      if p_type is distinct from a.type then raise exception 'attribute_in_use' using errcode = 'P0001'; end if;
      if p_type = 'enum' and exists (select 1 from unnest(v_used) u where not (u = any (v_enum))) then
        raise exception 'attribute_in_use' using errcode = 'P0001';
      end if;
    end if;
    update catalog.attribute
       set label = v_label, type = p_type, enum_values = v_enum, required = p_required, filterable = p_filterable,
           label_hi = case when v_set_hi then v_hi else label_hi end,
           enum_values_hi = case when v_set_enum_hi then v_enum_hi else enum_values_hi end
     where id = a.id;
    v_id := a.id;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'staff', 'catalog.attribute.save', 'catalog.attribute', v_id::text, nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('category_id', p_category_id, 'code', a.code, 'label', a.label, 'label_hi', a.label_hi, 'type', a.type, 'enum_values', to_jsonb(a.enum_values),
                               'enum_values_hi', to_jsonb(a.enum_values_hi), 'required', a.required, 'filterable', a.filterable),
            jsonb_build_object('category_id', p_category_id, 'code', v_code, 'label', v_label, 'label_hi', case when v_set_hi then v_hi else a.label_hi end, 'type', p_type,
                               'enum_values', to_jsonb(v_enum), 'enum_values_hi', case when v_set_enum_hi then to_jsonb(v_enum_hi) else to_jsonb(a.enum_values_hi) end,
                               'required', p_required, 'filterable', p_filterable));
  else
    v_id := gen_random_uuid();
    insert into catalog.attribute (id, category_id, code, label, label_hi, type, enum_values, enum_values_hi, required, filterable)
    values (v_id, p_category_id, v_code, v_label, v_hi, p_type, v_enum, v_enum_hi, p_required, p_filterable);
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
    values (v_uid, 'staff', 'catalog.attribute.save', 'catalog.attribute', v_id::text, nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('category_id', p_category_id, 'code', v_code, 'label', v_label, 'label_hi', v_hi, 'type', p_type, 'enum_values', to_jsonb(v_enum),
                               'enum_values_hi', to_jsonb(v_enum_hi), 'required', p_required, 'filterable', p_filterable));
  end if;
  return jsonb_build_object('attribute', (
    select jsonb_build_object('id', x.id, 'code', x.code, 'label', x.label, 'label_hi', x.label_hi, 'type', x.type, 'enum_values', to_jsonb(x.enum_values),
                              'enum_values_hi', to_jsonb(x.enum_values_hi), 'required', x.required, 'filterable', x.filterable,
                              'products_with_value', catalog.attribute_products_with_value(p_category_id, x.code))
      from catalog.attribute x where x.id = v_id));
end $$;
revoke all on function api.admin_attribute_save(uuid, uuid, text, text, text, text[], boolean, boolean, text, text[]) from public, anon, service_role;
grant execute on function api.admin_attribute_save(uuid, uuid, text, text, text, text[], boolean, boolean, text, text[]) to authenticated;

create or replace function api.admin_category_attributes(p_category_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_parent uuid;
  v_own jsonb;
  v_inh jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_category_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select c.parent_id into v_parent from catalog.category c where c.id = p_category_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'code', a.code, 'label', a.label, 'label_hi', a.label_hi, 'type', a.type, 'enum_values', to_jsonb(a.enum_values),
           'enum_values_hi', to_jsonb(a.enum_values_hi), 'required', a.required, 'filterable', a.filterable,
           'products_with_value', catalog.attribute_products_with_value(p_category_id, a.code)) order by a.required desc, a.label, a.code), '[]'::jsonb)
    into v_own from catalog.attribute a where a.category_id = p_category_id;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'code', a.code, 'label', a.label, 'label_hi', a.label_hi, 'type', a.type, 'enum_values', to_jsonb(a.enum_values),
           'enum_values_hi', to_jsonb(a.enum_values_hi), 'required', a.required, 'filterable', a.filterable, 'from_category', c.name) order by a.required desc, a.label, a.code), '[]'::jsonb)
    into v_inh
    from (select * from catalog.applicable_attributes(v_parent)) a join catalog.category c on c.id = a.category_id
   where v_parent is not null;
  return jsonb_build_object('own', v_own, 'inherited', v_inh);
end $$;
revoke all on function api.admin_category_attributes(uuid) from public, anon, service_role;
grant execute on function api.admin_category_attributes(uuid) to authenticated;
