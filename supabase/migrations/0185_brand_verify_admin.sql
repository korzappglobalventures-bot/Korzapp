-- 0185_brand_verify_admin (DBSCHEMA C-185): the staff screen that sets a brand's `verified` flag (0177 left it to the database).
--   * catalog.brand_admin_json(brand): the one read shape (id, name, verified, owner platform or seller, product counts, how many OTHER shops use it).
--   * api.admin_brands_list(query, filter, limit, after): alphabetical keyset list, filter all | pending (a shop's own, unverified) | verified | platform.
--   * api.admin_brand_detail(id): the row, up to 10 products that use it, and the audit history.
--   * api.admin_brand_set_verified(id, verified, reason): one person, a reason of 5 to 500 characters, one audit row; the same value again is a no-op.
-- Gate: the existing key catalog.govern (catalog_moderator and super_admin, AAL2, draft mapping). No new permission key.
-- What "verified" does (0177, catalog.brand_selectable): every shop may pick a verified brand. It is a staff statement that the name is not a
-- stranger's trademark; this change does not check any document. Un-verifying never edits a product: products keep their brand_id and their text,
-- the brand just stops being offered to the OTHER shops. The screen shows how many other shops use the brand before the change.
-- Not built: rename, merge, delete, a notice to the owning shop, a gated-brand authorisation file (PRD 4.3), a second approver.
set lock_timeout = '5s';

create function catalog.brand_admin_json(p_brand_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'id', b.id, 'name', b.name, 'verified', b.verified,
           'owner', case when b.seller_id is null then jsonb_build_object('kind', 'platform')
                         else jsonb_build_object('kind', 'seller', 'seller_id', s.id, 'display_name', s.display_name) end,
           'products', u.products, 'live_products', u.live, 'other_shops', u.other_shops)
    from catalog.brand b
    left join parties.seller s on s.id = b.seller_id
    cross join lateral (select count(*)::int as products,
                               count(*) filter (where p.status = 'published')::int as live,
                               count(distinct p.seller_id) filter (where p.seller_id is distinct from b.seller_id)::int as other_shops
                          from catalog.product p where p.brand_id = b.id) u
   where b.id = p_brand_id
$$;
revoke all on function catalog.brand_admin_json(uuid) from public, anon, authenticated, service_role;

create function api.admin_brands_list(p_query text, p_filter text, p_limit int, p_after jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := nullif(btrim(coalesce(p_query, '')), '');
  v_f text := coalesce(nullif(p_filter, ''), 'all');
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_n text := lower(p_after ->> 'n');
  v_id uuid;
  v_items jsonb; v_total int; v_count int; v_ids uuid[]; v_names text[];
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if v_f not in ('all', 'pending', 'verified', 'platform') or (v_q is not null and char_length(v_q) > 60) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_after is not null then
    begin v_id := (p_after ->> 'id')::uuid; exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_n is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  if v_q is not null then v_q := replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_'); end if;

  select count(*)::int into v_total from (
    select 1 from catalog.brand b
     where (v_q is null or lower(b.name) like '%' || v_q || '%' escape '\')
       and case v_f when 'pending' then b.seller_id is not null and not b.verified
                    when 'verified' then b.verified
                    when 'platform' then b.seller_id is null else true end
     limit 5000) c;

  select array_agg(x.id order by x.n, x.id), array_agg(x.n order by x.n, x.id) into v_ids, v_names from (
    select lower(b.name) as n, b.id from catalog.brand b
     where (v_q is null or lower(b.name) like '%' || v_q || '%' escape '\')
       and case v_f when 'pending' then b.seller_id is not null and not b.verified
                    when 'verified' then b.verified
                    when 'platform' then b.seller_id is null else true end
       and (p_after is null or (lower(b.name), b.id) > (v_n, v_id))
     order by lower(b.name), b.id limit v_limit + 1) x;
  v_count := coalesce(cardinality(v_ids), 0);
  select coalesce(jsonb_agg(catalog.brand_admin_json(i) order by o), '[]'::jsonb) into v_items
    from unnest(v_ids[1:v_limit]) with ordinality as t(i, o);
  if v_count > v_limit then
    return jsonb_build_object('items', v_items, 'total', v_total, 'next', jsonb_build_object('n', v_names[v_limit], 'id', v_ids[v_limit]));
  end if;
  return jsonb_build_object('items', v_items, 'total', v_total, 'next', null);
end $$;
revoke all on function api.admin_brands_list(text, text, int, jsonb) from public, anon, service_role;
grant execute on function api.admin_brands_list(text, text, int, jsonb) to authenticated;

create function api.admin_brand_detail(p_brand_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_doc jsonb; v_products jsonb; v_hist jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_brand_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_doc := catalog.brand_admin_json(p_brand_id);
  if v_doc is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'status', p.status, 'shop', s.display_name)
                            order by p.updated_at desc, p.id), '[]'::jsonb) into v_products
    from (select * from catalog.product where brand_id = p_brand_id order by updated_at desc, id limit 10) p
    join parties.seller s on s.id = p.seller_id;
  select coalesce(jsonb_agg(jsonb_build_object('at', h.at, 'action', h.action, 'by_you', h.actor_id = v_uid, 'reason', h.reason,
                                               'before', h.before, 'after', h.after) order by h.at desc, h.id desc), '[]'::jsonb) into v_hist
    from (select * from audit.audit_log a where a.target_type = 'catalog.brand' and a.target_id = p_brand_id::text
           order by a.at desc, a.id desc limit 50) h;
  return jsonb_build_object('brand', v_doc, 'products', v_products, 'history', v_hist);
end $$;
revoke all on function api.admin_brand_detail(uuid) from public, anon, service_role;
grant execute on function api.admin_brand_detail(uuid) to authenticated;

create function api.admin_brand_set_verified(p_brand_id uuid, p_verified boolean, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  b catalog.brand%rowtype;
  v_doc jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_brand_id is null or p_verified is null or char_length(v_reason) not between 5 and 500 or v_reason ~ '[[:cntrl:]]' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into b from catalog.brand where id = p_brand_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if b.verified = p_verified then return catalog.brand_admin_json(b.id); end if;
  update catalog.brand set verified = p_verified where id = b.id;
  v_doc := catalog.brand_admin_json(b.id);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'staff', case when p_verified then 'catalog.brand.verify' else 'catalog.brand.unverify' end, 'catalog.brand', b.id::text, v_reason,
          nullif(current_setting('app.request_id', true), ''), jsonb_build_object('verified', b.verified),
          jsonb_build_object('verified', p_verified, 'name', b.name, 'other_shops', v_doc -> 'other_shops'));
  return v_doc;
end $$;
revoke all on function api.admin_brand_set_verified(uuid, boolean, text) from public, anon, service_role;
grant execute on function api.admin_brand_set_verified(uuid, boolean, text) to authenticated;
