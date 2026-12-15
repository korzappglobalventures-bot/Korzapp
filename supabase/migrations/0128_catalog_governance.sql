-- 0128_catalog_governance
-- Source: docs/03-PRD.md "Catalog governance and moderation" and "Category waves and gates", docs/DBSCHEMA.md section 7 (catalog.category,
-- catalog.attribute), section 25.3 (permissions), section 29.1 C-132 (this entry).
-- Depends on 0004 / 0040 (api.has_permission, AAL2 rule), 0005 (roles), 0007 (catalog), 0072 (catalog.applicable_attributes, attribute checks).
-- Nothing from 0057 / 0072 is replaced; they are only read.
--
-- Replaces the UI-only mocks of the admin "Catalog governance" (categories and attributes tab) and "Category waves" screens:
--   api.admin_categories_list()                 the whole tree (capped at 500) with counts and the licence vocabulary
--   api.admin_category_detail(category)         one category, its counts and its change history from the audit log
--   api.admin_category_create(...)              a new category
--   api.admin_category_update(category, patch, reason)   name, parent, wave, active, restricted, licences, sort order
--   api.admin_category_attributes(category)     the category's own attributes (with how many products hold a value) and the inherited ones
--   api.admin_attribute_save(...)               create or edit an attribute
--   api.admin_attribute_delete(attribute, reason)
--
-- Permission: a NEW key 'catalog.govern' (owner decision 2026-12-15), draft mapping super_admin and catalog_moderator. Not an admin entry key.
-- api.has_permission requires an AAL2 token for platform roles (0040) and is not changed.
--
-- What a change may do to live products (nothing is hidden or broken silently; the stricter option was chosen where a business rule is open):
--   * deactivating a category is REFUSED while any product in it (or below it) is published, in review or paused (category_has_live_products), and
--     while it has an active child (category_has_active_children): search, browse and the product page all require the product's own category to be
--     active, so deactivating would hide live listings. A business decision for the client (PHASES section 15 #59).
--   * moving a category to another parent is REFUSED while its subtree has such products (the search read model stores each product's ancestors).
--   * restricting a category or adding licences is allowed: live listings stay live, but a product in it can no longer be (re)submitted because of the
--     existing 'category_licence' gap (0057, 0060, 0072). The caller sees the impact counts and they are stored in the audit row.
--   * wave is a label: nothing reads it. Slug is fixed after creation (URLs, search filters). A category is never deleted, only deactivated.
--   * attribute code is fixed after creation; a type change, or removing an enum option that products still hold, is refused (attribute_in_use);
--     making an attribute required changes nothing for existing products (it only applies at the next submit, 0072); removing an attribute keeps the
--     stored values on the products (0072 keeps keys the category does not define). 'filterable' is stored only: search has no facets yet.
-- Licence vocabulary: only words already in the PRD and the DBSCHEMA column comment (catalog.licence_codes()); rows already holding other values keep them.
-- Technical caps (developer-chosen, no config rows): 500 categories listed, 30 attributes per category, 50 enum values, label 60 characters, depth 8.
-- Error codes (SQLSTATE P0001, message = stable code): not_authenticated, forbidden, invalid_input, not_found, slug_taken, reason_required,
-- category_has_live_products, category_has_active_children, parent_cycle, parent_inactive, attribute_code_taken, attribute_code_conflict,
-- attribute_in_use, attribute_limit.
set lock_timeout = '5s';

-- ===== permission (draft mapping like 0005 / 0127; the owner reviews the role matrix) =====
insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'catalog.govern'),
  ('00000000-0000-7000-9000-000000000007', 'catalog.govern')
on conflict do nothing;

-- ===== helpers (no client grant) =====
create function catalog.licence_codes() returns text[]
language sql immutable set search_path = '' as $$
  select array['bis', 'cosmetics', 'drug_licence', 'fssai', 'legal_metrology', 'toys']::text[]
$$;

create function catalog.category_subtree(p_id uuid) returns setof uuid
language sql stable set search_path = '' as $$
  with recursive t as (
    select c.id, 1 as d from catalog.category c where c.id = p_id
    union all
    select c.id, t.d + 1 from catalog.category c join t on c.parent_id = t.id where t.d < 8
  ) select id from t
$$;

create function catalog.category_ancestors(p_id uuid) returns setof uuid
language sql stable set search_path = '' as $$
  with recursive u as (
    select c.id, c.parent_id, 1 as d from catalog.category c where c.id = p_id
    union all
    select c.id, c.parent_id, u.d + 1 from catalog.category c join u on c.id = u.parent_id where u.d < 8
  ) select id from u
$$;

-- products below a category that a change could affect: busy = published, in review or paused; live = published
create function catalog.category_usage(p_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'busy_products', count(*) filter (where p.status in ('published', 'in_review', 'paused'))::int,
    'live_products', count(*) filter (where p.status = 'published')::int,
    'live_sellers', count(distinct p.seller_id) filter (where p.status = 'published')::int)
    from catalog.product p where p.category_id in (select catalog.category_subtree(p_id))
$$;

-- one row per category as the admin sees it; counts are for the category itself (not its children)
create function catalog.gov_category_rows(p_id uuid default null)
returns table (id uuid, depth int, sort_order int, name text, doc jsonb)
language sql stable set search_path = '' as $$
  with recursive tree as (
    select c.id, c.parent_id, c.slug, c.name, c.wave, c.active, c.restricted, c.required_licences, c.sort_order, 1 as depth
      from catalog.category c where c.parent_id is null
    union all
    select c.id, c.parent_id, c.slug, c.name, c.wave, c.active, c.restricted, c.required_licences, c.sort_order, t.depth + 1
      from catalog.category c join tree t on c.parent_id = t.id where t.depth < 8
  ), pc as (
    select p.category_id, count(*) filter (where p.status = 'published')::int as live_products,
           count(distinct p.seller_id) filter (where p.status = 'published')::int as live_sellers
      from catalog.product p group by p.category_id
  )
  select t.id, t.depth, t.sort_order, t.name,
         jsonb_build_object(
           'id', t.id, 'parent_id', t.parent_id, 'slug', t.slug, 'name', t.name, 'depth', t.depth, 'sort_order', t.sort_order,
           'wave', t.wave, 'active', t.active, 'restricted', t.restricted, 'required_licences', to_jsonb(t.required_licences),
           'child_count', (select count(*)::int from catalog.category x where x.parent_id = t.id),
           'attribute_count', (select count(*)::int from catalog.attribute a where a.category_id = t.id),
           'live_products', coalesce(pc.live_products, 0), 'live_sellers', coalesce(pc.live_sellers, 0))
    from tree t left join pc on pc.category_id = t.id
   where p_id is null or t.id = p_id
$$;

revoke all on function catalog.licence_codes() from public, anon, authenticated, service_role;
revoke all on function catalog.category_subtree(uuid) from public, anon, authenticated, service_role;
revoke all on function catalog.category_ancestors(uuid) from public, anon, authenticated, service_role;
revoke all on function catalog.category_usage(uuid) from public, anon, authenticated, service_role;
revoke all on function catalog.gov_category_rows(uuid) from public, anon, authenticated, service_role;

-- ===== api.admin_categories_list =====
create function api.admin_categories_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_items jsonb;
  v_n int;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select count(*)::int into v_n from catalog.category;
  select coalesce(jsonb_agg(x.doc order by x.depth, x.sort_order, x.name, x.id), '[]'::jsonb) into v_items
    from (select * from catalog.gov_category_rows() order by depth, sort_order, name, id limit 500) x;
  return jsonb_build_object('categories', v_items, 'licence_codes', to_jsonb(catalog.licence_codes()), 'truncated', v_n > 500);
end $$;
revoke all on function api.admin_categories_list() from public, anon, service_role;
grant execute on function api.admin_categories_list() to authenticated;

-- ===== api.admin_category_detail =====
create function api.admin_category_detail(p_category_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_doc jsonb;
  v_hist jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_category_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select r.doc into v_doc from catalog.gov_category_rows(p_category_id) r;
  if v_doc is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'at', h.at, 'action', h.action, 'actor_role', h.actor_role, 'by_you', h.actor_id = v_uid,
           'reason', h.reason, 'before', h.before, 'after', h.after) order by h.at desc, h.id desc), '[]'::jsonb)
    into v_hist
    from (select a.* from audit.audit_log a
           where (a.target_type = 'catalog.category' and a.target_id = p_category_id::text)
              or (a.target_type = 'catalog.attribute' and coalesce(a.after, a.before) ->> 'category_id' = p_category_id::text)
           order by a.at desc, a.id desc limit 50) h;
  return jsonb_build_object('category', v_doc, 'usage', catalog.category_usage(p_category_id), 'history', v_hist);
end $$;
revoke all on function api.admin_category_detail(uuid) from public, anon, service_role;
grant execute on function api.admin_category_detail(uuid) to authenticated;

-- ===== api.admin_category_create =====
create function api.admin_category_create(
  p_parent_id uuid, p_slug text, p_name text, p_wave int, p_restricted boolean, p_required_licences text[]
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_name text := btrim(coalesce(p_name, ''));
  v_wave int := coalesce(p_wave, 1);
  v_lic text[];
  v_parent catalog.category%rowtype;
  v_id uuid := gen_random_uuid();
  v_path text;
  v_depth int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug) not between 2 and 60
     or char_length(v_name) not between 2 and 80 or v_wave not between 1 and 3 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(distinct x order by x), '{}'::text[]) into v_lic from unnest(coalesce(p_required_licences, '{}'::text[])) x;
  if not (v_lic <@ catalog.licence_codes()) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_parent_id is not null then
    select * into v_parent from catalog.category c where c.id = p_parent_id;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
    if not v_parent.active then raise exception 'parent_inactive' using errcode = 'P0001'; end if;
    select count(*)::int into v_depth from catalog.category_ancestors(p_parent_id);
    if v_depth >= 7 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_path := coalesce(v_parent.path, v_parent.slug) || '/' || v_slug;
  else
    v_path := v_slug;
  end if;
  if exists (select 1 from catalog.category c where c.slug = v_slug) then raise exception 'slug_taken' using errcode = 'P0001'; end if;
  insert into catalog.category (id, parent_id, slug, name, path, wave, required_licences, restricted, sort_order, active)
  values (v_id, p_parent_id, v_slug, v_name, v_path, v_wave, v_lic, coalesce(p_restricted, false),
          coalesce((select max(c.sort_order) + 1 from catalog.category c where c.parent_id is not distinct from p_parent_id), 1), true);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'staff', 'catalog.category.create', 'catalog.category', v_id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('slug', v_slug, 'name', v_name, 'parent_id', p_parent_id, 'wave', v_wave,
                             'restricted', coalesce(p_restricted, false), 'required_licences', to_jsonb(v_lic)));
  return jsonb_build_object('category', (select r.doc from catalog.gov_category_rows(v_id) r));
end $$;
revoke all on function api.admin_category_create(uuid, text, text, int, boolean, text[]) from public, anon, service_role;
grant execute on function api.admin_category_create(uuid, text, text, int, boolean, text[]) to authenticated;

-- ===== api.admin_category_update =====
create function api.admin_category_update(p_category_id uuid, p_patch jsonb, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_allowed constant text[] := array['name', 'parent_id', 'wave', 'active', 'restricted', 'required_licences', 'sort_order'];
  v_key text;
  c catalog.category%rowtype;
  n catalog.category%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_usage jsonb;
  v_parent catalog.category%rowtype;
  v_new_parent uuid;
  v_depth int;
  v_height int;
  v_old_path text;
  v_lic text[];
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_category_id is null or p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  for v_key in select jsonb_object_keys(p_patch) loop
    if not (v_key = any (v_allowed)) then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end loop;
  select * into c from catalog.category x where x.id = p_category_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  n := c;
  v_usage := catalog.category_usage(p_category_id);

  if p_patch ? 'name' then
    if jsonb_typeof(p_patch -> 'name') <> 'string' or char_length(btrim(p_patch ->> 'name')) not between 2 and 80 then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    n.name := btrim(p_patch ->> 'name');
  end if;
  if p_patch ? 'sort_order' then
    if jsonb_typeof(p_patch -> 'sort_order') <> 'number' or (p_patch ->> 'sort_order') !~ '^[0-9]{1,5}$' then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    n.sort_order := (p_patch ->> 'sort_order')::int;
  end if;
  if p_patch ? 'wave' then
    if jsonb_typeof(p_patch -> 'wave') <> 'number' or (p_patch ->> 'wave') !~ '^[1-3]$' then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    n.wave := (p_patch ->> 'wave')::int;
  end if;
  if p_patch ? 'restricted' then
    if jsonb_typeof(p_patch -> 'restricted') <> 'boolean' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    n.restricted := (p_patch ->> 'restricted')::boolean;
  end if;
  if p_patch ? 'active' then
    if jsonb_typeof(p_patch -> 'active') <> 'boolean' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    n.active := (p_patch ->> 'active')::boolean;
  end if;
  if p_patch ? 'required_licences' then
    if jsonb_typeof(p_patch -> 'required_licences') <> 'array'
       or exists (select 1 from jsonb_array_elements(p_patch -> 'required_licences') e where jsonb_typeof(e) <> 'string') then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    select coalesce(array_agg(distinct e.v order by e.v), '{}'::text[]) into v_lic
      from jsonb_array_elements_text(p_patch -> 'required_licences') e(v);
    -- values already stored are kept even when they are not in the vocabulary; a NEW value must be in it
    if exists (select 1 from unnest(v_lic) x where not (x = any (catalog.licence_codes())) and not (x = any (c.required_licences))) then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    n.required_licences := v_lic;
  end if;
  if p_patch ? 'parent_id' then
    if jsonb_typeof(p_patch -> 'parent_id') not in ('string', 'null') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_new_parent := case when jsonb_typeof(p_patch -> 'parent_id') = 'null' then null else (p_patch ->> 'parent_id')::uuid end;
    n.parent_id := v_new_parent;
  end if;

  -- a reason is needed for every change that can alter what a seller or a shopper sees
  if (n.active is distinct from c.active or n.restricted is distinct from c.restricted or n.required_licences is distinct from c.required_licences
      or n.wave is distinct from c.wave or n.parent_id is distinct from c.parent_id) and (v_reason is null or char_length(v_reason) < 3) then
    raise exception 'reason_required' using errcode = 'P0001';
  end if;

  if n.active is distinct from c.active then
    if not n.active then
      if (v_usage ->> 'busy_products')::int > 0 then raise exception 'category_has_live_products' using errcode = 'P0001'; end if;
      if exists (select 1 from catalog.category x where x.parent_id = c.id and x.active) then
        raise exception 'category_has_active_children' using errcode = 'P0001';
      end if;
    elsif c.parent_id is not null and not exists (select 1 from catalog.category x where x.id = c.parent_id and x.active) then
      raise exception 'parent_inactive' using errcode = 'P0001';
    end if;
  end if;

  if n.parent_id is distinct from c.parent_id then
    if n.parent_id is not null then
      if n.parent_id = c.id or exists (select 1 from catalog.category_subtree(c.id) s where s = n.parent_id) then
        raise exception 'parent_cycle' using errcode = 'P0001';
      end if;
      select * into v_parent from catalog.category x where x.id = n.parent_id;
      if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
      if not v_parent.active then raise exception 'parent_inactive' using errcode = 'P0001'; end if;
      select count(*)::int into v_depth from catalog.category_ancestors(n.parent_id);
    else
      v_depth := 0;
    end if;
    with recursive d as (
      select x.id, 1 as h from catalog.category x where x.id = c.id
      union all
      select x.id, d.h + 1 from catalog.category x join d on x.parent_id = d.id where d.h < 8)
    select max(h) into v_height from d;
    if v_depth + v_height > 8 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    if (v_usage ->> 'busy_products')::int > 0 then raise exception 'category_has_live_products' using errcode = 'P0001'; end if;
    v_old_path := c.path;
    n.path := case when n.parent_id is null then c.slug else coalesce(v_parent.path, v_parent.slug) || '/' || c.slug end;
  end if;

  update catalog.category set name = n.name, parent_id = n.parent_id, wave = n.wave, active = n.active, restricted = n.restricted,
         required_licences = n.required_licences, sort_order = n.sort_order, path = n.path
   where id = c.id;
  if n.path is distinct from c.path and v_old_path is not null then
    update catalog.category d set path = n.path || substr(d.path, char_length(v_old_path) + 1)
     where d.id <> c.id and d.id in (select catalog.category_subtree(c.id)) and starts_with(d.path, v_old_path || '/');
  end if;

  if n.name is distinct from c.name then v_before := v_before || jsonb_build_object('name', c.name); v_after := v_after || jsonb_build_object('name', n.name); end if;
  if n.parent_id is distinct from c.parent_id then v_before := v_before || jsonb_build_object('parent_id', c.parent_id); v_after := v_after || jsonb_build_object('parent_id', n.parent_id); end if;
  if n.wave is distinct from c.wave then v_before := v_before || jsonb_build_object('wave', c.wave); v_after := v_after || jsonb_build_object('wave', n.wave); end if;
  if n.active is distinct from c.active then v_before := v_before || jsonb_build_object('active', c.active); v_after := v_after || jsonb_build_object('active', n.active); end if;
  if n.restricted is distinct from c.restricted then v_before := v_before || jsonb_build_object('restricted', c.restricted); v_after := v_after || jsonb_build_object('restricted', n.restricted); end if;
  if n.required_licences is distinct from c.required_licences then
    v_before := v_before || jsonb_build_object('required_licences', to_jsonb(c.required_licences));
    v_after := v_after || jsonb_build_object('required_licences', to_jsonb(n.required_licences));
  end if;
  if n.sort_order is distinct from c.sort_order then v_before := v_before || jsonb_build_object('sort_order', c.sort_order); v_after := v_after || jsonb_build_object('sort_order', n.sort_order); end if;
  if v_after <> '{}'::jsonb then
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
    values (v_uid, 'staff', 'catalog.category.update', 'catalog.category', c.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
            v_before, v_after || jsonb_build_object('impact', v_usage));
  end if;
  return jsonb_build_object('category', (select r.doc from catalog.gov_category_rows(c.id) r), 'impact', v_usage);
end $$;
revoke all on function api.admin_category_update(uuid, jsonb, text) from public, anon, service_role;
grant execute on function api.admin_category_update(uuid, jsonb, text) to authenticated;

-- ===== attributes =====
-- products below the category that hold a value for the code (a null or empty value is "not set")
create function catalog.attribute_values_in_use(p_category_id uuid, p_code text) returns text[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(distinct p.attributes ->> p_code), '{}'::text[])
    from catalog.product p
   where p.category_id in (select catalog.category_subtree(p_category_id))
     and nullif(btrim(coalesce(p.attributes ->> p_code, '')), '') is not null
$$;
create function catalog.attribute_products_with_value(p_category_id uuid, p_code text) returns int
language sql stable set search_path = '' as $$
  select count(*)::int from catalog.product p
   where p.category_id in (select catalog.category_subtree(p_category_id))
     and nullif(btrim(coalesce(p.attributes ->> p_code, '')), '') is not null
$$;
revoke all on function catalog.attribute_values_in_use(uuid, text) from public, anon, authenticated, service_role;
revoke all on function catalog.attribute_products_with_value(uuid, text) from public, anon, authenticated, service_role;

create function api.admin_category_attributes(p_category_id uuid) returns jsonb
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
           'id', a.id, 'code', a.code, 'label', a.label, 'type', a.type, 'enum_values', to_jsonb(a.enum_values),
           'required', a.required, 'filterable', a.filterable,
           'products_with_value', catalog.attribute_products_with_value(p_category_id, a.code)) order by a.required desc, a.label, a.code), '[]'::jsonb)
    into v_own from catalog.attribute a where a.category_id = p_category_id;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'code', a.code, 'label', a.label, 'type', a.type, 'enum_values', to_jsonb(a.enum_values),
           'required', a.required, 'filterable', a.filterable, 'from_category', c.name) order by a.required desc, a.label, a.code), '[]'::jsonb)
    into v_inh
    from (select * from catalog.applicable_attributes(v_parent)) a join catalog.category c on c.id = a.category_id
   where v_parent is not null;
  return jsonb_build_object('own', v_own, 'inherited', v_inh);
end $$;
revoke all on function api.admin_category_attributes(uuid) from public, anon, service_role;
grant execute on function api.admin_category_attributes(uuid) to authenticated;

create function api.admin_attribute_save(
  p_category_id uuid, p_attribute_id uuid, p_code text, p_label text, p_type text, p_enum_values text[], p_required boolean, p_filterable boolean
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
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_category_id is null or p_required is null or p_filterable is null or p_type is null
     or v_code !~ '^[a-z][a-z0-9_]{1,39}$' or v_code = any (array['title_hi']::text[])
     or char_length(v_label) not between 1 and 60 or p_type not in ('text', 'number', 'enum', 'bool') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if not exists (select 1 from catalog.category c where c.id = p_category_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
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
    update catalog.attribute set label = v_label, type = p_type, enum_values = v_enum, required = p_required, filterable = p_filterable where id = a.id;
    v_id := a.id;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'staff', 'catalog.attribute.save', 'catalog.attribute', v_id::text, nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('category_id', p_category_id, 'code', a.code, 'label', a.label, 'type', a.type, 'enum_values', to_jsonb(a.enum_values),
                               'required', a.required, 'filterable', a.filterable),
            jsonb_build_object('category_id', p_category_id, 'code', v_code, 'label', v_label, 'type', p_type, 'enum_values', to_jsonb(v_enum),
                               'required', p_required, 'filterable', p_filterable));
  else
    v_id := gen_random_uuid();
    insert into catalog.attribute (id, category_id, code, label, type, enum_values, required, filterable)
    values (v_id, p_category_id, v_code, v_label, p_type, v_enum, p_required, p_filterable);
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
    values (v_uid, 'staff', 'catalog.attribute.save', 'catalog.attribute', v_id::text, nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('category_id', p_category_id, 'code', v_code, 'label', v_label, 'type', p_type, 'enum_values', to_jsonb(v_enum),
                               'required', p_required, 'filterable', p_filterable));
  end if;
  return jsonb_build_object('attribute', (
    select jsonb_build_object('id', x.id, 'code', x.code, 'label', x.label, 'type', x.type, 'enum_values', to_jsonb(x.enum_values),
                              'required', x.required, 'filterable', x.filterable,
                              'products_with_value', catalog.attribute_products_with_value(p_category_id, x.code))
      from catalog.attribute x where x.id = v_id));
end $$;
revoke all on function api.admin_attribute_save(uuid, uuid, text, text, text, text[], boolean, boolean) from public, anon, service_role;
grant execute on function api.admin_attribute_save(uuid, uuid, text, text, text, text[], boolean, boolean) to authenticated;

create function api.admin_attribute_delete(p_attribute_id uuid, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  a catalog.attribute%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_n int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_attribute_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if v_reason is null or char_length(v_reason) < 3 then raise exception 'reason_required' using errcode = 'P0001'; end if;
  select * into a from catalog.attribute x where x.id = p_attribute_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  v_n := catalog.attribute_products_with_value(a.category_id, a.code);
  delete from catalog.attribute where id = a.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before)
  values (v_uid, 'staff', 'catalog.attribute.delete', 'catalog.attribute', a.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('category_id', a.category_id, 'code', a.code, 'label', a.label, 'type', a.type, 'required', a.required,
                             'products_with_value', v_n));
  return jsonb_build_object('removed', true, 'products_with_value', v_n);
end $$;
revoke all on function api.admin_attribute_delete(uuid, text) from public, anon, service_role;
grant execute on function api.admin_attribute_delete(uuid, text) to authenticated;
