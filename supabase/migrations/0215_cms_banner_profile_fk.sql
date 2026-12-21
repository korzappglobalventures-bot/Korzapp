-- 0215_cms_banner_profile_fk.sql
-- DBSCHEMA C-219 (written as C-215, renumbered: the committed banner-variants row holds C-215). Bug: saving a home banner or collection as a staff member who has no identity.user_profile row failed with HTTP 409
-- (foreign key violation 23503 on growth.home_banner.created_by / growth.collection.created_by -> identity.user_profile). Nothing creates a
-- profile row for a staff user (no trigger on auth.users); write RPCs that point at it create it themselves (0077, 0093, 0106). The two CMS
-- inserts of 0092 did not. Fix: both functions add the row first (on conflict do nothing), then run unchanged. Text copied from 0092; only the
-- one insert line is new. The second admin on hosted dev (+91 99999 00003) had no profile row, which is how this was found.
set lock_timeout = '5s';

create or replace function api.cms_save_banner(p_id uuid, p_expected_version int, p_patch jsonb, p_key text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := growth.cms_actor(); v_scope text; v_hash bytea; v_replay jsonb; b growth.home_banner%rowtype; v_old jsonb; v_body jsonb;
  v_start timestamptz; v_end timestamptz;
begin
  insert into identity.user_profile (user_id) values (v_uid) on conflict (user_id) do nothing;   -- FK target of created_by (same step as 0077 / 0106)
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

create or replace function api.cms_save_collection(p_id uuid, p_expected_version int, p_patch jsonb, p_key text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := growth.cms_actor(); v_scope text; v_hash bytea; v_replay jsonb; c growth.collection%rowtype; v_old jsonb; v_body jsonb;
begin
  insert into identity.user_profile (user_id) values (v_uid) on conflict (user_id) do nothing;   -- FK target of created_by (same step as 0077 / 0106)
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
