-- 0235 seller brand rename and delete (DBSCHEMA C-238, wave 3 lane 3B item 6). Closes the "not built: rename or delete of a brand" of 0177.
--   * api.seller_my_brands(seller): the shop's OWN brands with how many of its products use each (nothing of other shops).
--   * api.seller_rename_brand(seller, brand, name, key): only the shop's own, still unverified brand. Same name rules and the same uniqueness as
--     seller_create_brand (2 to 60 characters, no control characters, unique ignoring case and spacing; a name another brand holds answers
--     brand_name_taken). A rename changes the name only: the verified flag, the owner and the products' brand_id are untouched (a verified brand
--     is refused with brand_verified, because a staff check was made on the old name). The search read model and product pages show the new
--     name on the next rebuild of the search documents (nightly, 0055) or the next page read; nothing here forces a rebuild.
--   * api.seller_delete_brand(seller, brand, key): only the shop's own, unverified brand that no product uses (any status) and no commission batch
--     points at; otherwise brand_in_use (never silently unsets a product's brand). Audited.
-- Errors (P0001): invalid_input, not_found (a brand that is not the shop's own, or unknown), brand_verified, brand_in_use, brand_name_taken.
set lock_timeout = '5s';

create function api.seller_my_brands(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform catalog.guard_seller(p_seller_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'verified', b.verified,
                                        'products', (select count(*)::int from catalog.product p where p.brand_id = b.id)) order by lower(b.name), b.id)
      from catalog.brand b where b.seller_id = p_seller_id), '[]'::jsonb);
end $$;

create function api.seller_rename_brand(p_seller_id uuid, p_brand_id uuid, p_name text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; v_name text; b catalog.brand%rowtype; v_body jsonb;
begin
  perform catalog.guard_seller(p_seller_id);
  v_name := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  if p_brand_id is null or char_length(v_name) not between 2 and 60 or v_name ~ '[[:cntrl:]]' or p_idempotency_key is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'seller_rename_brand:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', p_seller_id, 'b', p_brand_id, 'n', v_name)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  select * into b from catalog.brand x where x.id = p_brand_id and x.seller_id = p_seller_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if b.verified then raise exception 'brand_verified' using errcode = 'P0001'; end if;
  if b.name <> v_name then
    if exists (select 1 from catalog.brand x where lower(btrim(x.name)) = lower(v_name) and x.id <> b.id) then
      raise exception 'brand_name_taken' using errcode = 'P0001';
    end if;
    update catalog.brand set name = v_name where id = b.id;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'seller', 'catalog.brand.rename', 'catalog.brand', b.id::text, nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('name', b.name), jsonb_build_object('name', v_name));
  end if;
  v_body := jsonb_build_object('id', b.id, 'name', v_name, 'verified', false, 'own', true);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

create function api.seller_delete_brand(p_seller_id uuid, p_brand_id uuid, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; b catalog.brand%rowtype; v_body jsonb;
begin
  perform catalog.guard_seller(p_seller_id);
  if p_brand_id is null or p_idempotency_key is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_scope := 'seller_delete_brand:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', p_seller_id, 'b', p_brand_id)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  select * into b from catalog.brand x where x.id = p_brand_id and x.seller_id = p_seller_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if b.verified then raise exception 'brand_verified' using errcode = 'P0001'; end if;
  if exists (select 1 from catalog.product p where p.brand_id = b.id)
     or exists (select 1 from pricing.commission_batch cb where cb.kind = 'brand' and cb.target_id = b.id) then
    raise exception 'brand_in_use' using errcode = 'P0001';
  end if;
  delete from catalog.brand where id = b.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.brand.delete', 'catalog.brand', b.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('seller_id', p_seller_id, 'name', b.name), null);
  v_body := jsonb_build_object('id', b.id, 'deleted', true);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

revoke all on function api.seller_my_brands(uuid), api.seller_rename_brand(uuid, uuid, text, text), api.seller_delete_brand(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function api.seller_my_brands(uuid), api.seller_rename_brand(uuid, uuid, text, text), api.seller_delete_brand(uuid, uuid, text) to authenticated;
