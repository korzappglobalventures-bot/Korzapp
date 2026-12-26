-- 0250_category_name_hi (DBSCHEMA C-253): a Hindi name for a category, set by staff in catalog governance, shown by the storefront in Hindi.
--   * catalog.category.name_hi (nullable, 2 to 80 characters): no value is written by this file; a category without one shows its English name.
--   * api.list_categories (replaced from its only text, 0033) gains ONE key, name_hi (null when unset); every other key is unchanged.
--   * catalog.gov_category_rows (replaced from 0128, the only text) gains the same key so the admin tree can show and edit it.
--   * api.admin_category_set_name_hi(category, name_hi, reason): one person, key catalog.govern (AAL2), one audit row with before and after.
--     An empty or null value clears the Hindi name. The English name, slug and path never change here.
-- Not built: Hindi names for the search facet list (search.* functions are another lane's), Hindi attribute labels, a translation workflow.
set lock_timeout = '5s';

alter table catalog.category
  add column name_hi text,
  add constraint category_name_hi_len check (name_hi is null or char_length(name_hi) between 2 and 80);

create or replace function api.list_categories() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_items jsonb;
begin
  with recursive tree as (
    select c.id, c.parent_id, c.slug, c.name, c.name_hi, c.sort_order, 1 as depth
      from catalog.category c
     where c.parent_id is null and c.active
    union all
    select c.id, c.parent_id, c.slug, c.name, c.name_hi, c.sort_order, t.depth + 1
      from catalog.category c
      join tree t on c.parent_id = t.id
     where c.active and t.depth < 8
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'parent_id', t.parent_id, 'slug', t.slug, 'name', t.name, 'name_hi', t.name_hi,
           'sort_order', t.sort_order, 'depth', t.depth)
         order by t.depth, t.sort_order, t.name, t.id), '[]'::jsonb)
    into v_items
    from tree t;
  return jsonb_build_object('categories', v_items);
end $$;

create or replace function catalog.gov_category_rows(p_id uuid default null)
returns table (id uuid, depth int, sort_order int, name text, doc jsonb)
language sql stable set search_path = '' as $$
  with recursive tree as (
    select c.id, c.parent_id, c.slug, c.name, c.name_hi, c.wave, c.active, c.restricted, c.required_licences, c.sort_order, 1 as depth
      from catalog.category c where c.parent_id is null
    union all
    select c.id, c.parent_id, c.slug, c.name, c.name_hi, c.wave, c.active, c.restricted, c.required_licences, c.sort_order, t.depth + 1
      from catalog.category c join tree t on c.parent_id = t.id where t.depth < 8
  ), pc as (
    select p.category_id, count(*) filter (where p.status = 'published')::int as live_products,
           count(distinct p.seller_id) filter (where p.status = 'published')::int as live_sellers
      from catalog.product p group by p.category_id
  )
  select t.id, t.depth, t.sort_order, t.name,
         jsonb_build_object(
           'id', t.id, 'parent_id', t.parent_id, 'slug', t.slug, 'name', t.name, 'name_hi', t.name_hi, 'depth', t.depth, 'sort_order', t.sort_order,
           'wave', t.wave, 'active', t.active, 'restricted', t.restricted, 'required_licences', to_jsonb(t.required_licences),
           'child_count', (select count(*)::int from catalog.category x where x.parent_id = t.id),
           'attribute_count', (select count(*)::int from catalog.attribute a where a.category_id = t.id),
           'live_products', coalesce(pc.live_products, 0), 'live_sellers', coalesce(pc.live_sellers, 0))
    from tree t left join pc on pc.category_id = t.id
   where p_id is null or t.id = p_id
$$;

create function api.admin_category_set_name_hi(p_category_id uuid, p_name_hi text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_new text := nullif(btrim(coalesce(p_name_hi, '')), '');
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  c catalog.category%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_category_id is null or (v_new is not null and (char_length(v_new) not between 2 and 80 or v_new ~ '[[:cntrl:]]'))
     or (v_reason is not null and char_length(v_reason) > 500) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into c from catalog.category x where x.id = p_category_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.name_hi is not distinct from v_new then
    return jsonb_build_object('category', (select r.doc from catalog.gov_category_rows(c.id) r));
  end if;
  update catalog.category set name_hi = v_new where id = c.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'staff', 'catalog.category.name_hi', 'catalog.category', c.id::text, v_reason,
          nullif(current_setting('app.request_id', true), ''), jsonb_build_object('name_hi', c.name_hi), jsonb_build_object('name_hi', v_new));
  return jsonb_build_object('category', (select r.doc from catalog.gov_category_rows(c.id) r));
end $$;
revoke all on function api.admin_category_set_name_hi(uuid, text, text) from public, anon, service_role;
grant execute on function api.admin_category_set_name_hi(uuid, text, text) to authenticated;
