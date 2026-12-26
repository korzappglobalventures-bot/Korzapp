-- 0251_brand_rename_merge_delete (DBSCHEMA C-254): the staff actions 0185 left out ("Not built: rename, merge, delete").
--   * api.admin_brand_rename(brand, name, reason): a new name (2 to 60 characters, spaces collapsed, no control character); unique ignoring case and
--     spacing like the seller screen (0177 index), else brand_name_taken. Products keep the brand; their search rows are touched (updated_at) so the
--     next indexer run shows the new name.
--   * api.admin_brand_merge(from, into, reason): every product of brand `from` moves to brand `into`, then `from` is deleted. Refused when a product's
--     shop may not use `into` (it belongs to another shop and is not verified): brand_not_shared; the same brand twice is invalid_input. No product text,
--     price or status changes; only brand_id (and updated_at).
--   * api.admin_brand_delete(brand, reason): only a brand no product uses (brand_in_use otherwise) and no media row points at (brand_in_use).
--   All three: key catalog.govern (catalog_moderator and super_admin, AAL2, draft mapping, no new key), one person, a reason of 5 to 500 characters,
--   one audit row each (before and after; merge writes it on the surviving brand and names the removed one). Nobody is notified (owner decision for this
--   wave); no second approver exists for brands today, so none is added.
-- Not built: a notice to the owning shop, a second approver, undo of a merge (the audit row holds the product count and the removed name only).
set lock_timeout = '5s';

create function api.admin_brand_rename(p_brand_id uuid, p_name text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  b catalog.brand%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_brand_id is null or char_length(v_name) not between 2 and 60 or v_name ~ '[[:cntrl:]]'
     or char_length(v_reason) not between 5 and 500 or v_reason ~ '[[:cntrl:]]' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into b from catalog.brand where id = p_brand_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if b.name = v_name then return catalog.brand_admin_json(b.id); end if;
  if exists (select 1 from catalog.brand x where x.id <> b.id and lower(btrim(x.name)) = lower(v_name)) then
    raise exception 'brand_name_taken' using errcode = 'P0001';
  end if;
  update catalog.brand set name = v_name where id = b.id;
  update catalog.product set updated_at = now() where brand_id = b.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'staff', 'catalog.brand.rename', 'catalog.brand', b.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('name', b.name), jsonb_build_object('name', v_name));
  return catalog.brand_admin_json(b.id);
end $$;
revoke all on function api.admin_brand_rename(uuid, text, text) from public, anon, service_role;
grant execute on function api.admin_brand_rename(uuid, text, text) to authenticated;

create function api.admin_brand_merge(p_from uuid, p_into uuid, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  f catalog.brand%rowtype;
  t catalog.brand%rowtype;
  v_moved int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_from is null or p_into is null or p_from = p_into or char_length(v_reason) not between 5 and 500 or v_reason ~ '[[:cntrl:]]' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  perform 1 from catalog.brand where id in (p_from, p_into) order by id for update;
  select * into f from catalog.brand where id = p_from;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into t from catalog.brand where id = p_into;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  -- a shop's own unverified brand cannot be handed to another shop's product
  if t.seller_id is not null and not t.verified and exists (
       select 1 from catalog.product p where p.brand_id = f.id and p.seller_id is distinct from t.seller_id) then
    raise exception 'brand_not_shared' using errcode = 'P0001';
  end if;
  update catalog.product set brand_id = t.id, updated_at = now() where brand_id = f.id;
  get diagnostics v_moved = row_count;
  delete from catalog.brand where id = f.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'staff', 'catalog.brand.merge', 'catalog.brand', t.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('removed_brand_id', f.id, 'removed_name', f.name),
          jsonb_build_object('name', t.name, 'moved_products', v_moved));
  return jsonb_build_object('brand', catalog.brand_admin_json(t.id), 'moved', v_moved);
end $$;
revoke all on function api.admin_brand_merge(uuid, uuid, text) from public, anon, service_role;
grant execute on function api.admin_brand_merge(uuid, uuid, text) to authenticated;

create function api.admin_brand_delete(p_brand_id uuid, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  b catalog.brand%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_brand_id is null or char_length(v_reason) not between 5 and 500 or v_reason ~ '[[:cntrl:]]' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into b from catalog.brand where id = p_brand_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if exists (select 1 from catalog.product p where p.brand_id = b.id)
     or exists (select 1 from catalog.media m where m.owner_type = 'brand' and m.owner_id = b.id) then
    raise exception 'brand_in_use' using errcode = 'P0001';
  end if;
  delete from catalog.brand where id = b.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'staff', 'catalog.brand.delete', 'catalog.brand', b.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('name', b.name, 'verified', b.verified, 'seller_id', b.seller_id), null);
  return jsonb_build_object('deleted', true, 'name', b.name);
end $$;
revoke all on function api.admin_brand_delete(uuid, text) from public, anon, service_role;
grant execute on function api.admin_brand_delete(uuid, text) to authenticated;
