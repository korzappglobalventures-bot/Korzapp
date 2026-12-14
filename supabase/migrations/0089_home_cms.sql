-- 0089_home_cms
-- Source: docs/03-PRD.md section 4.1 ("Home and discovery": banners, deals, collections such as "New makers"), docs/05-system-design.md
-- section 9 (home route cache tags `cms:home`, `collection:*`), docs/DBSCHEMA.md section 4.5 (config pattern), 4.7 (writes only
-- through RPCs), 29.1 (C-89).
-- Depends on 0001 (growth schema, r_growth), 0005 (permission `cms.edit`), 0040 (api.has_permission needs AAL2 for platform roles),
-- 0050 (search.live_rows, the live price / stock / image card that search, wishlist and recently viewed share), 0053
-- (parties.idem_claim / idem_done).
--
-- v1 is deliberately small: a handful of banners and a handful of CURATED product lists. No rules engine, no promotions engine.
--   growth.home_banner      image (public bucket `cms-banners`), link, labels (en / hi), active flag, optional window, position
--   growth.collection       title (en / hi), kind 'curated' | 'deals', active flag, position
--   growth.collection_item  (collection, product, position): the curated, ordered product list
-- "Deals" is a display flag on a curated list ("kind = deals"): the storefront already shows the prior price / discount from the
-- live MRP, so there is no discount calculation here. Coupons and sale events are a separate Launch item.
--
-- Admin RPCs (authenticated; every one needs `cms.edit`, which needs AAL2 for platform roles since 0040):
--   api.cms_list_home()                                         -> {banners[], collections[]}  everything, inactive too
--   api.cms_get_collection(id)                                  -> collection with its items
--   api.cms_find_products(q, limit)                             -> live products to pick from
--   api.cms_save_banner(id|null, expected_version|null, patch, key)
--   api.cms_set_banner_active(id, active, expected_version, key)
--   api.cms_reorder_banners(ids[], key)
--   api.cms_save_collection(id|null, expected_version|null, patch, key)
--   api.cms_set_collection_active(id, active, expected_version, key)
--   api.cms_reorder_collections(ids[], key)
--   api.cms_set_collection_items(id, product_ids[], expected_version, key)
-- Public RPC (anon + authenticated):
--   api.get_home_content()  -> {banners[], collections[]}  ACTIVE ones only, banners inside their window, collection items only
--                              for products that are for sale now (search.live_rows); a collection with none is left out.
-- Writes are idempotent by key, optimistic by `version` (stale_version), audited (audit.audit_log) and emit an outbox event
-- `cms.home_changed` so the storefront cache tag `cms:home` can be revalidated.
--
-- No business value is invented. Active / inactive is the admin's choice; dates apply only when the admin sets them. Two TECHNICAL
-- caps read optional global config (no row = the default shown; not [TBD]):
--   cms.max_active_banners       1..99, default 10     cms.collection_max_items   1..48, default 24
--
-- Error codes (SQLSTATE P0001, message = stable code): not_authenticated, forbidden, invalid_input, not_found, stale_version,
-- too_many_active, collection_full, product_unavailable, banner_incomplete.
set lock_timeout = '5s';

-- ===== tables =====
create table growth.home_banner (
  id          uuid        primary key default gen_random_uuid(),
  image_path  text        not null check (image_path ~ '^banners/[0-9a-f-]{36}\.webp$'),
  alt_en      text        not null check (char_length(alt_en) between 1 and 200),
  alt_hi      text        check (alt_hi is null or char_length(alt_hi) between 1 and 200),
  label_en    text        check (label_en is null or char_length(label_en) between 1 and 80),
  label_hi    text        check (label_hi is null or char_length(label_hi) between 1 and 80),
  link        text        not null check (char_length(link) <= 500 and link ~ '^(/([^/[:space:]][^[:space:]]*)?|https://[^[:space:]]+)$'),
  is_active   boolean     not null default false,
  starts_at   timestamptz,
  ends_at     timestamptz,
  position    int         not null default 0,
  version     int         not null default 1,
  created_by  uuid        not null references identity.user_profile(user_id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (starts_at is null or ends_at is null or ends_at > starts_at)
);
create index home_banner_order on growth.home_banner (position, created_at);

create table growth.collection (
  id          uuid        primary key default gen_random_uuid(),
  title_en    text        not null check (char_length(title_en) between 1 and 80),
  title_hi    text        check (title_hi is null or char_length(title_hi) between 1 and 80),
  kind        text        not null default 'curated' check (kind in ('curated', 'deals')),
  is_active   boolean     not null default false,
  position    int         not null default 0,
  version     int         not null default 1,
  created_by  uuid        not null references identity.user_profile(user_id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index collection_order on growth.collection (position, created_at);

create table growth.collection_item (
  collection_id uuid not null references growth.collection(id) on delete cascade,
  product_id    uuid not null references catalog.product(id),
  position      int  not null,
  primary key (collection_id, product_id)
);
create index collection_item_order on growth.collection_item (collection_id, position);
create index collection_item_product on growth.collection_item (product_id);

-- No grant on any of them: every read and write goes through the RPCs below (security definer).
alter table growth.home_banner     enable row level security;
alter table growth.collection      enable row level security;
alter table growth.collection_item enable row level security;
alter table growth.home_banner     owner to r_growth;
alter table growth.collection      owner to r_growth;
alter table growth.collection_item owner to r_growth;

-- ===== technical caps (optional config, whole number in range; no row = default) =====
create function growth.cms_cap(p_key text, p_default int, p_max int) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select (c.value #>> '{}')::int
      from platform.config_value c
     where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
       and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[1-9][0-9]{0,2}$' and (c.value #>> '{}')::int <= p_max
     order by lower(c.valid) desc, c.id desc limit 1), p_default)
$$;
revoke all on function growth.cms_cap(text, int, int) from public, anon, authenticated, service_role;
alter function growth.cms_cap(text, int, int) owner to postgres;

-- ===== the one gate every admin RPC starts with =====
create function growth.cms_actor() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('cms.edit')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return v_uid;
end $$;
revoke all on function growth.cms_actor() from public, anon, authenticated, service_role;
alter function growth.cms_actor() owner to postgres;

-- ===== JSON shapes =====
create function growth.cms_banner_json(b growth.home_banner) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', b.id, 'image_path', b.image_path, 'alt_en', b.alt_en, 'alt_hi', b.alt_hi,
    'label_en', b.label_en, 'label_hi', b.label_hi, 'link', b.link, 'is_active', b.is_active,
    'starts_at', b.starts_at, 'ends_at', b.ends_at, 'position', b.position, 'version', b.version,
    'live_now', b.is_active and (b.starts_at is null or b.starts_at <= now()) and (b.ends_at is null or b.ends_at > now()))
$$;
revoke all on function growth.cms_banner_json(growth.home_banner) from public, anon, authenticated, service_role;
alter function growth.cms_banner_json(growth.home_banner) owner to postgres;

create function growth.cms_collection_json(c growth.collection, p_with_items boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'title_en', c.title_en, 'title_hi', c.title_hi, 'kind', c.kind,
    'is_active', c.is_active, 'position', c.position, 'version', c.version,
    'item_count', (select count(*) from growth.collection_item i where i.collection_id = c.id))
    || case when p_with_items then jsonb_build_object('items', coalesce((
         select jsonb_agg(jsonb_build_object('product_id', i.product_id, 'title', p.title, 'for_sale', l.product_id is not null)
                          order by i.position)
           from growth.collection_item i
           join catalog.product p on p.id = i.product_id
           left join search.live_rows(array(select x.product_id from growth.collection_item x where x.collection_id = c.id)) l
                  on l.product_id = i.product_id
          where i.collection_id = c.id), '[]'::jsonb)) else '{}'::jsonb end
$$;
revoke all on function growth.cms_collection_json(growth.collection, boolean) from public, anon, authenticated, service_role;
alter function growth.cms_collection_json(growth.collection, boolean) owner to postgres;

create function growth.cms_audit(p_actor uuid, p_action text, p_type text, p_id uuid, p_before jsonb, p_after jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (p_actor, 'platform_staff', p_action, p_type, p_id::text, nullif(current_setting('app.request_id', true), ''), p_before, p_after);
  perform platform.emit_outbox_event('cms', 'home', 'cms.home_changed', jsonb_build_object('target', p_type, 'id', p_id), p_actor);
end $$;
revoke all on function growth.cms_audit(uuid, text, text, uuid, jsonb, jsonb) from public, anon, authenticated, service_role;
alter function growth.cms_audit(uuid, text, text, uuid, jsonb, jsonb) owner to postgres;

-- optional text field of a patch: absent -> keep, JSON null or blank -> null, else trimmed text
create function growth.cms_text(p_patch jsonb, p_key text, p_old text) returns text
language sql immutable set search_path = '' as $$
  select case when not (p_patch ? p_key) then p_old
              when jsonb_typeof(p_patch -> p_key) = 'null' then null
              else nullif(btrim(p_patch ->> p_key), '') end
$$;
revoke all on function growth.cms_text(jsonb, text, text) from public, anon, authenticated, service_role;
alter function growth.cms_text(jsonb, text, text) owner to postgres;

-- =====================================================================================================================
-- Reads for the admin screen
-- =====================================================================================================================
create function api.cms_list_home() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform growth.cms_actor();
  return jsonb_build_object(
    'banners', coalesce((select jsonb_agg(growth.cms_banner_json(b) order by b.position, b.created_at, b.id) from growth.home_banner b), '[]'::jsonb),
    'collections', coalesce((select jsonb_agg(growth.cms_collection_json(c, false) order by c.position, c.created_at, c.id) from growth.collection c), '[]'::jsonb),
    'limits', jsonb_build_object('max_active_banners', growth.cms_cap('cms.max_active_banners', 10, 99),
                                 'collection_max_items', growth.cms_cap('cms.collection_max_items', 24, 48)));
end $$;

create function api.cms_get_collection(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c growth.collection%rowtype;
begin
  perform growth.cms_actor();
  if p_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into c from growth.collection where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  return growth.cms_collection_json(c, true);
end $$;

-- products an editor can add: live, for sale now. Title match, newest first. Max 20.
create function api.cms_find_products(p_query text, p_limit int default 10) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_q text := btrim(coalesce(p_query, '')); v_ids uuid[]; v_out jsonb;
begin
  perform growth.cms_actor();
  if char_length(v_q) < 2 or char_length(v_q) > 80 or p_limit is null or p_limit < 1 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_ids := array(select p.id from catalog.product p join catalog.listing l on l.product_id = p.id and l.status = 'live'
                  where p.status = 'published' and p.title ilike '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
                  order by l.published_at desc nulls last, p.id limit 60);
  select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object(
           'product_id', r.product_id, 'title', r.title, 'price_paise', r.price_paise, 'in_stock', r.in_stock,
           'seller', r.seller_name, 'image_path', r.image_path) order by r.published_at desc nulls last, r.product_id), '[]'::jsonb))
    into v_out
    from (select * from search.live_rows(v_ids) limit least(p_limit, 20)) r;
  return v_out;
end $$;

-- =====================================================================================================================
-- Banners
-- =====================================================================================================================
create function api.cms_save_banner(p_id uuid, p_expected_version int, p_patch jsonb, p_key text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := growth.cms_actor(); v_scope text; v_hash bytea; v_replay jsonb; b growth.home_banner%rowtype; v_old jsonb; v_body jsonb;
  v_start timestamptz; v_end timestamptz;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object'
     or exists (select 1 from jsonb_object_keys(p_patch) k
                 where k not in ('image_path', 'alt_en', 'alt_hi', 'label_en', 'label_hi', 'link', 'starts_at', 'ends_at')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'cms_save_banner:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('i', p_id, 'v', p_expected_version, 'p', p_patch)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  if p_id is null then
    b.image_path := p_patch ->> 'image_path';
    b.alt_en := growth.cms_text(p_patch, 'alt_en', null);
    b.link := growth.cms_text(p_patch, 'link', null);
    if b.image_path is null or b.alt_en is null or b.link is null then raise exception 'banner_incomplete' using errcode = 'P0001'; end if;
  else
    select * into b from growth.home_banner where id = p_id for update;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
    if p_expected_version is null or b.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
    v_old := growth.cms_banner_json(b);
    if p_patch ? 'image_path' then b.image_path := p_patch ->> 'image_path'; end if;
    if p_patch ? 'alt_en' then b.alt_en := growth.cms_text(p_patch, 'alt_en', b.alt_en); end if;
    if p_patch ? 'link' then b.link := growth.cms_text(p_patch, 'link', b.link); end if;
  end if;
  b.alt_hi   := growth.cms_text(p_patch, 'alt_hi', b.alt_hi);
  b.label_en := growth.cms_text(p_patch, 'label_en', b.label_en);
  b.label_hi := growth.cms_text(p_patch, 'label_hi', b.label_hi);
  begin
    v_start := case when not (p_patch ? 'starts_at') then b.starts_at when jsonb_typeof(p_patch -> 'starts_at') = 'null' then null else (p_patch ->> 'starts_at')::timestamptz end;
    v_end   := case when not (p_patch ? 'ends_at') then b.ends_at when jsonb_typeof(p_patch -> 'ends_at') = 'null' then null else (p_patch ->> 'ends_at')::timestamptz end;
  exception when others then raise exception 'invalid_input' using errcode = 'P0001';
  end;
  b.starts_at := v_start; b.ends_at := v_end;

  begin
    if p_id is null then
      insert into growth.home_banner (image_path, alt_en, alt_hi, label_en, label_hi, link, starts_at, ends_at, position, created_by)
      values (b.image_path, b.alt_en, b.alt_hi, b.label_en, b.label_hi, b.link, b.starts_at, b.ends_at,
              coalesce((select max(x.position) from growth.home_banner x), 0) + 1, v_uid)
      returning * into b;
    else
      update growth.home_banner set image_path = b.image_path, alt_en = b.alt_en, alt_hi = b.alt_hi, label_en = b.label_en,
             label_hi = b.label_hi, link = b.link, starts_at = b.starts_at, ends_at = b.ends_at, version = version + 1, updated_at = now()
       where id = b.id returning * into b;
    end if;
  exception when check_violation or not_null_violation then raise exception 'invalid_input' using errcode = 'P0001';
  end;
  v_body := growth.cms_banner_json(b);
  perform growth.cms_audit(v_uid, case when p_id is null then 'cms.banner.create' else 'cms.banner.update' end, 'growth.home_banner', b.id, v_old, v_body);
  perform parties.idem_done(v_scope, p_key, v_body);
  return v_body;
end $$;

create function api.cms_set_banner_active(p_id uuid, p_active boolean, p_expected_version int, p_key text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := growth.cms_actor(); v_scope text; v_hash bytea; v_replay jsonb; b growth.home_banner%rowtype; v_old jsonb; v_body jsonb;
begin
  if p_id is null or p_active is null or p_expected_version is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_scope := 'cms_banner_active:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('i', p_id, 'a', p_active, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  select * into b from growth.home_banner where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if b.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if p_active and not b.is_active
     and (select count(*) from growth.home_banner x where x.is_active) >= growth.cms_cap('cms.max_active_banners', 10, 99) then
    raise exception 'too_many_active' using errcode = 'P0001';
  end if;
  v_old := growth.cms_banner_json(b);
  update growth.home_banner set is_active = p_active, version = version + 1, updated_at = now() where id = b.id returning * into b;
  v_body := growth.cms_banner_json(b);
  perform growth.cms_audit(v_uid, case when p_active then 'cms.banner.activate' else 'cms.banner.deactivate' end, 'growth.home_banner', b.id, v_old, v_body);
  perform parties.idem_done(v_scope, p_key, v_body);
  return v_body;
end $$;

create function api.cms_reorder_banners(p_ids uuid[], p_key text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := growth.cms_actor(); v_scope text; v_hash bytea; v_replay jsonb; v_body jsonb;
begin
  if p_ids is null or cardinality(p_ids) = 0 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_scope := 'cms_reorder_banners:' || v_uid::text;
  v_hash := sha256(convert_to(to_jsonb(p_ids)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  perform 1 from growth.home_banner for update;
  -- the list must be every banner exactly once
  if (select count(distinct x) from unnest(p_ids) x) <> cardinality(p_ids)
     or cardinality(p_ids) <> (select count(*) from growth.home_banner)
     or exists (select 1 from unnest(p_ids) x where not exists (select 1 from growth.home_banner b where b.id = x)) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  update growth.home_banner b set position = o.n, updated_at = now() from unnest(p_ids) with ordinality o(id, n) where b.id = o.id and b.position <> o.n;
  v_body := jsonb_build_object('banners', coalesce((select jsonb_agg(growth.cms_banner_json(b) order by b.position, b.created_at, b.id) from growth.home_banner b), '[]'::jsonb));
  perform growth.cms_audit(v_uid, 'cms.banner.reorder', 'growth.home_banner', p_ids[1], null, to_jsonb(p_ids));
  perform parties.idem_done(v_scope, p_key, v_body);
  return v_body;
end $$;

-- =====================================================================================================================
-- Collections
-- =====================================================================================================================
create function api.cms_save_collection(p_id uuid, p_expected_version int, p_patch jsonb, p_key text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := growth.cms_actor(); v_scope text; v_hash bytea; v_replay jsonb; c growth.collection%rowtype; v_old jsonb; v_body jsonb;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object'
     or exists (select 1 from jsonb_object_keys(p_patch) k where k not in ('title_en', 'title_hi', 'kind')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'cms_save_collection:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('i', p_id, 'v', p_expected_version, 'p', p_patch)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  if p_id is null then
    c.title_en := growth.cms_text(p_patch, 'title_en', null);
    c.kind := coalesce(p_patch ->> 'kind', 'curated');
    if c.title_en is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  else
    select * into c from growth.collection where id = p_id for update;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
    if p_expected_version is null or c.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
    v_old := growth.cms_collection_json(c, false);
    if p_patch ? 'title_en' then c.title_en := growth.cms_text(p_patch, 'title_en', c.title_en); end if;
    if p_patch ? 'kind' then c.kind := p_patch ->> 'kind'; end if;
  end if;
  c.title_hi := growth.cms_text(p_patch, 'title_hi', c.title_hi);
  begin
    if p_id is null then
      insert into growth.collection (title_en, title_hi, kind, position, created_by)
      values (c.title_en, c.title_hi, c.kind, coalesce((select max(x.position) from growth.collection x), 0) + 1, v_uid)
      returning * into c;
    else
      update growth.collection set title_en = c.title_en, title_hi = c.title_hi, kind = c.kind, version = version + 1, updated_at = now()
       where id = c.id returning * into c;
    end if;
  exception when check_violation or not_null_violation then raise exception 'invalid_input' using errcode = 'P0001';
  end;
  v_body := growth.cms_collection_json(c, false);
  perform growth.cms_audit(v_uid, case when p_id is null then 'cms.collection.create' else 'cms.collection.update' end, 'growth.collection', c.id, v_old, v_body);
  perform parties.idem_done(v_scope, p_key, v_body);
  return v_body;
end $$;

create function api.cms_set_collection_active(p_id uuid, p_active boolean, p_expected_version int, p_key text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := growth.cms_actor(); v_scope text; v_hash bytea; v_replay jsonb; c growth.collection%rowtype; v_old jsonb; v_body jsonb;
begin
  if p_id is null or p_active is null or p_expected_version is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_scope := 'cms_collection_active:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('i', p_id, 'a', p_active, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  select * into c from growth.collection where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  v_old := growth.cms_collection_json(c, false);
  update growth.collection set is_active = p_active, version = version + 1, updated_at = now() where id = c.id returning * into c;
  v_body := growth.cms_collection_json(c, false);
  perform growth.cms_audit(v_uid, case when p_active then 'cms.collection.activate' else 'cms.collection.deactivate' end, 'growth.collection', c.id, v_old, v_body);
  perform parties.idem_done(v_scope, p_key, v_body);
  return v_body;
end $$;

create function api.cms_reorder_collections(p_ids uuid[], p_key text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := growth.cms_actor(); v_scope text; v_hash bytea; v_replay jsonb; v_body jsonb;
begin
  if p_ids is null or cardinality(p_ids) = 0 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_scope := 'cms_reorder_collections:' || v_uid::text;
  v_hash := sha256(convert_to(to_jsonb(p_ids)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  perform 1 from growth.collection for update;
  if (select count(distinct x) from unnest(p_ids) x) <> cardinality(p_ids)
     or cardinality(p_ids) <> (select count(*) from growth.collection)
     or exists (select 1 from unnest(p_ids) x where not exists (select 1 from growth.collection c where c.id = x)) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  update growth.collection c set position = o.n, updated_at = now() from unnest(p_ids) with ordinality o(id, n) where c.id = o.id and c.position <> o.n;
  v_body := jsonb_build_object('collections', coalesce((select jsonb_agg(growth.cms_collection_json(c, false) order by c.position, c.created_at, c.id) from growth.collection c), '[]'::jsonb));
  perform growth.cms_audit(v_uid, 'cms.collection.reorder', 'growth.collection', p_ids[1], null, to_jsonb(p_ids));
  perform parties.idem_done(v_scope, p_key, v_body);
  return v_body;
end $$;

-- replaces the ordered product list. Every product must be for sale now (live_rows), no repeats, within the cap.
create function api.cms_set_collection_items(p_id uuid, p_product_ids uuid[], p_expected_version int, p_key text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := growth.cms_actor(); v_scope text; v_hash bytea; v_replay jsonb; c growth.collection%rowtype; v_old jsonb; v_body jsonb;
begin
  if p_id is null or p_product_ids is null or p_expected_version is null or array_position(p_product_ids, null) is not null
     or (select count(distinct x) from unnest(p_product_ids) x) <> cardinality(p_product_ids) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if cardinality(p_product_ids) > growth.cms_cap('cms.collection_max_items', 24, 48) then raise exception 'collection_full' using errcode = 'P0001'; end if;
  v_scope := 'cms_collection_items:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('i', p_id, 'p', p_product_ids, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  select * into c from growth.collection where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  -- products already in the list stay (they may have gone off sale since); only NEW ones must be for sale now
  if exists (select 1 from unnest(p_product_ids) x
              where not exists (select 1 from growth.collection_item i where i.collection_id = c.id and i.product_id = x)
                and not exists (select 1 from search.live_rows(array[x]))) then
    raise exception 'product_unavailable' using errcode = 'P0001';
  end if;
  v_old := growth.cms_collection_json(c, false);
  delete from growth.collection_item where collection_id = c.id;
  insert into growth.collection_item (collection_id, product_id, position)
  select c.id, o.id, o.n from unnest(p_product_ids) with ordinality o(id, n);
  update growth.collection set version = version + 1, updated_at = now() where id = c.id returning * into c;
  v_body := growth.cms_collection_json(c, true);
  perform growth.cms_audit(v_uid, 'cms.collection.items', 'growth.collection', c.id, v_old, jsonb_build_object('count', cardinality(p_product_ids)));
  perform parties.idem_done(v_scope, p_key, v_body);
  return v_body;
end $$;

-- =====================================================================================================================
-- Public read. Active only. A banner shows inside its window (a null bound is open). A collection shows its products that are
-- for sale now, in the editor's order; one with none is left out. The card has the shape the storefront ProductList renders.
-- =====================================================================================================================
create function api.get_home_content() returns jsonb
language sql stable security definer set search_path = '' as $$
  with ban as (
    select b.* from growth.home_banner b
     where b.is_active and (b.starts_at is null or b.starts_at <= now()) and (b.ends_at is null or b.ends_at > now())
     order by b.position, b.created_at, b.id
     limit growth.cms_cap('cms.max_active_banners', 10, 99)
  ),
  col as (
    select c.* from growth.collection c where c.is_active order by c.position, c.created_at, c.id limit 20
  ),
  cand as (
    select i.collection_id, i.product_id, i.position from growth.collection_item i where i.collection_id in (select id from col)
  ),
  live as (select * from search.live_rows(array(select distinct product_id from cand))),
  cards as (
    select k.collection_id, k.position,
           jsonb_build_object('product_id', l.product_id, 'listing_id', l.listing_id, 'slug', l.slug, 'title', l.title,
             'price_paise', l.price_paise, 'mrp_paise', l.mrp_paise, 'in_stock', l.in_stock,
             'image', case when l.image_path is null then null else jsonb_build_object('path', l.image_path, 'alt', l.image_alt) end,
             'category', jsonb_build_object('id', l.category_id, 'slug', l.cat_slug, 'name', l.cat_name),
             'seller', jsonb_build_object('id', l.seller_id, 'display_name', l.seller_name, 'slug', l.seller_slug)) as card
      from cand k join live l on l.product_id = k.product_id
  ),
  colj as (
    select c.position, c.created_at, c.id,
           jsonb_build_object('id', c.id, 'kind', c.kind, 'title_en', c.title_en, 'title_hi', c.title_hi,
             'items', (select jsonb_agg(x.card order by x.position) from cards x where x.collection_id = c.id)) as j
      from col c
     where exists (select 1 from cards x where x.collection_id = c.id)
  )
  select jsonb_build_object(
    'banners', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'image_path', b.image_path, 'alt_en', b.alt_en, 'alt_hi', b.alt_hi,
                          'label_en', b.label_en, 'label_hi', b.label_hi, 'link', b.link) order by b.position, b.created_at, b.id) from ban b), '[]'::jsonb),
    'collections', coalesce((select jsonb_agg(j order by position, created_at, id) from colj), '[]'::jsonb))
$$;

-- =====================================================================================================================
-- Privileges
-- =====================================================================================================================
revoke all on function api.cms_list_home(), api.cms_get_collection(uuid), api.cms_find_products(text, int),
  api.cms_save_banner(uuid, int, jsonb, text), api.cms_set_banner_active(uuid, boolean, int, text), api.cms_reorder_banners(uuid[], text),
  api.cms_save_collection(uuid, int, jsonb, text), api.cms_set_collection_active(uuid, boolean, int, text),
  api.cms_reorder_collections(uuid[], text), api.cms_set_collection_items(uuid, uuid[], int, text), api.get_home_content()
  from public, anon, authenticated, service_role;
grant execute on function api.cms_list_home(), api.cms_get_collection(uuid), api.cms_find_products(text, int),
  api.cms_save_banner(uuid, int, jsonb, text), api.cms_set_banner_active(uuid, boolean, int, text), api.cms_reorder_banners(uuid[], text),
  api.cms_save_collection(uuid, int, jsonb, text), api.cms_set_collection_active(uuid, boolean, int, text),
  api.cms_reorder_collections(uuid[], text), api.cms_set_collection_items(uuid, uuid[], int, text) to authenticated;
grant execute on function api.get_home_content() to anon, authenticated;

-- =====================================================================================================================
-- Storage: public bucket for banner images. Only a staff member with cms.edit may write; reads need no policy (public bucket).
-- =====================================================================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cms-banners', 'cms-banners', true, 1048576, array['image/webp'])
on conflict (id) do nothing;

create policy cms_banners_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'cms-banners' and name ~ '^banners/[0-9a-f-]{36}\.webp$' and (select api.has_permission('cms.edit')));
create policy cms_banners_delete on storage.objects for delete to authenticated
  using (bucket_id = 'cms-banners' and name ~ '^banners/[0-9a-f-]{36}\.webp$' and (select api.has_permission('cms.edit')));
