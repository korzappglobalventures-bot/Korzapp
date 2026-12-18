-- 0207_content_pages_faqs
-- Source: docs/03-PRD.md 4.3 (Content and CMS: static and legal pages (versioned), FAQs), docs/DBSCHEMA.md 29.1 (C-207). Depends on 0092 (growth.cms_actor: cms.edit at AAL2).
--
-- Replaces the UI-only mock of the admin Content desk. Two things, both plain text (never HTML):
--   1. STATIC AND LEGAL PAGES, versioned, per page and language. Six pages: terms, privacy, returns, shipping, seller_agreement, grievance; languages en and hi.
--      growth.page_version holds every version: draft (at most one per page and language), published (at most one) or retired (kept for ever).
--      A person writes the draft; a DIFFERENT person publishes it (maker and checker). Publishing retires the previous published version.
--      The storefront shows the published text of terms, privacy, returns and shipping; where nothing is published it keeps the old placeholder.
--      The LEGAL TEXT itself comes from the client and counsel; nothing is seeded and nothing is invented here.
--   2. FAQs: question and answer in English (required) and Hindi (optional, the storefront falls back to English), a position, draft or published.
--      One person may edit and publish. At most 100 FAQs (a technical cap).
-- NOTIFICATION TEMPLATES are not here: they live in notify.* (0150 to 0153) and have their own read-only desk, /notifications.
--   api.page_list() / page_get(key, locale) / page_save_draft(key, locale, title, body, expected_rev) / page_publish(key, locale, draft_version) /
--   api.page_discard_draft(key, locale, expected_rev)        staff, cms.edit, AAL2
--   api.faq_list() / faq_save(id, expected_version, patch) / faq_set_status(id, status, expected_version) / faq_delete(id) / faq_reorder(ids)   staff, cms.edit
--   api.get_static_page(key, locale) / api.list_faqs(locale)   public (anon and authenticated), published rows only
-- Error codes (P0001): not_authenticated, forbidden, invalid_input, not_found, stale_version, maker_checker, too_many_faqs, faq_incomplete.
set lock_timeout = '5s';

create table growth.page_version (
  id           uuid        primary key default gen_random_uuid(),
  page_key     text        not null check (page_key in ('terms', 'privacy', 'returns', 'shipping', 'seller_agreement', 'grievance')),
  locale       text        not null check (locale in ('en', 'hi')),
  version      int         not null check (version >= 1),
  status       text        not null check (status in ('draft', 'published', 'retired')),
  title        text        not null check (char_length(title) between 1 and 200),
  body         text        not null check (char_length(body) between 1 and 60000),
  rev          int         not null default 1,
  edited_by    uuid        not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  published_by uuid,
  published_at timestamptz,
  unique (page_key, locale, version),
  check ((status = 'draft') = (published_at is null))
);
create unique index page_one_published on growth.page_version (page_key, locale) where status = 'published';
create unique index page_one_draft on growth.page_version (page_key, locale) where status = 'draft';
alter table growth.page_version enable row level security;     -- no policy and no grant: RPCs only

create table growth.faq (
  id          uuid        primary key default gen_random_uuid(),
  position    int         not null default 0,
  status      text        not null default 'draft' check (status in ('draft', 'published')),
  question_en text        not null check (char_length(question_en) between 1 and 300),
  answer_en   text        not null check (char_length(answer_en) between 1 and 4000),
  question_hi text        check (question_hi is null or char_length(question_hi) between 1 and 300),
  answer_hi   text        check (answer_hi is null or char_length(answer_hi) between 1 and 4000),
  version     int         not null default 1,
  created_by  uuid        not null,
  updated_by  uuid        not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check ((question_hi is null) = (answer_hi is null))
);
create index faq_order on growth.faq (position, created_at, id);
alter table growth.faq enable row level security;

create function growth.page_name(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select p.display_name from identity.user_profile p where p.user_id = p_user
$$;
revoke all on function growth.page_name(uuid) from public, anon, authenticated, service_role;

-- ===== pages =====
create function api.page_list() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform growth.cms_actor();
  return coalesce((
    select jsonb_agg(jsonb_build_object('page_key', k.key, 'locale', l.locale,
      'published', (select jsonb_build_object('version', v.version, 'title', v.title, 'published_at', v.published_at, 'published_by', growth.page_name(v.published_by))
                      from growth.page_version v where v.page_key = k.key and v.locale = l.locale and v.status = 'published'),
      'draft', (select jsonb_build_object('version', v.version, 'rev', v.rev, 'title', v.title, 'updated_at', v.updated_at, 'edited_by', growth.page_name(v.edited_by),
                                          'mine', v.edited_by = (select auth.uid()))
                  from growth.page_version v where v.page_key = k.key and v.locale = l.locale and v.status = 'draft'))
      order by k.ord, l.locale)
    from (values ('terms', 1), ('privacy', 2), ('returns', 3), ('shipping', 4), ('seller_agreement', 5), ('grievance', 6)) k(key, ord)
    cross join (values ('en'), ('hi')) l(locale)), '[]'::jsonb);
end $$;

create function api.page_get(p_key text, p_locale text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := growth.cms_actor();
begin
  if p_key is null or p_locale is null or p_key not in ('terms', 'privacy', 'returns', 'shipping', 'seller_agreement', 'grievance') or p_locale not in ('en', 'hi') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'page_key', p_key, 'locale', p_locale,
    'published', (select jsonb_build_object('version', v.version, 'title', v.title, 'body', v.body, 'published_at', v.published_at)
                    from growth.page_version v where v.page_key = p_key and v.locale = p_locale and v.status = 'published'),
    'draft', (select jsonb_build_object('version', v.version, 'rev', v.rev, 'title', v.title, 'body', v.body, 'updated_at', v.updated_at,
                                        'edited_by', growth.page_name(v.edited_by), 'mine', v.edited_by = v_uid)
                from growth.page_version v where v.page_key = p_key and v.locale = p_locale and v.status = 'draft'),
    'history', coalesce((select jsonb_agg(jsonb_build_object('version', v.version, 'status', v.status, 'title', v.title, 'published_at', v.published_at,
                           'published_by', growth.page_name(v.published_by)) order by v.version desc)
                           from growth.page_version v where v.page_key = p_key and v.locale = p_locale), '[]'::jsonb));
end $$;

create function api.page_save_draft(p_key text, p_locale text, p_title text, p_body text, p_expected_rev int default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := growth.cms_actor(); v_title text := btrim(coalesce(p_title, '')); d growth.page_version%rowtype;
begin
  if p_key is null or p_locale is null or p_key not in ('terms', 'privacy', 'returns', 'shipping', 'seller_agreement', 'grievance') or p_locale not in ('en', 'hi')
     or char_length(v_title) not between 1 and 200 or p_body is null or char_length(btrim(p_body)) not between 1 and 60000 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into d from growth.page_version where page_key = p_key and locale = p_locale and status = 'draft' for update;
  if found then
    if p_expected_rev is null or d.rev <> p_expected_rev then raise exception 'stale_version' using errcode = 'P0001'; end if;
    update growth.page_version set title = v_title, body = p_body, rev = rev + 1, edited_by = v_uid, updated_at = now() where id = d.id returning * into d;
  else
    if p_expected_rev is not null then raise exception 'stale_version' using errcode = 'P0001'; end if;
    insert into growth.page_version (page_key, locale, version, status, title, body, edited_by)
    values (p_key, p_locale, coalesce((select max(v.version) from growth.page_version v where v.page_key = p_key and v.locale = p_locale), 0) + 1, 'draft', v_title, p_body, v_uid)
    returning * into d;
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'growth.page.save_draft', 'growth.page_version', d.id::text, nullif(current_setting('app.request_id', true), ''), null,
          jsonb_build_object('page_key', p_key, 'locale', p_locale, 'version', d.version, 'rev', d.rev));
  return jsonb_build_object('version', d.version, 'rev', d.rev);
end $$;

create function api.page_discard_draft(p_key text, p_locale text, p_expected_rev int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := growth.cms_actor(); d growth.page_version%rowtype;
begin
  select * into d from growth.page_version where page_key = p_key and locale = p_locale and status = 'draft' for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_expected_rev is null or d.rev <> p_expected_rev then raise exception 'stale_version' using errcode = 'P0001'; end if;
  delete from growth.page_version where id = d.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'growth.page.discard_draft', 'growth.page_version', d.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('page_key', p_key, 'locale', p_locale, 'version', d.version), null);
  return jsonb_build_object('discarded', true);
end $$;

create function api.page_publish(p_key text, p_locale text, p_draft_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := growth.cms_actor(); d growth.page_version%rowtype;
begin
  select * into d from growth.page_version where page_key = p_key and locale = p_locale and status = 'draft' for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_draft_version is null or d.version <> p_draft_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if d.edited_by = v_uid then raise exception 'maker_checker' using errcode = 'P0001'; end if;       -- the last editor cannot publish their own text
  update growth.page_version set status = 'retired' where page_key = p_key and locale = p_locale and status = 'published';
  update growth.page_version set status = 'published', published_by = v_uid, published_at = now(), updated_at = now() where id = d.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'growth.page.publish', 'growth.page_version', d.id::text, nullif(current_setting('app.request_id', true), ''), null,
          jsonb_build_object('page_key', p_key, 'locale', p_locale, 'version', d.version, 'edited_by', d.edited_by));
  perform platform.emit_outbox_event('page', p_key || ':' || p_locale, 'cms.page_published', jsonb_build_object('page_key', p_key, 'locale', p_locale, 'version', d.version), v_uid);
  return jsonb_build_object('page_key', p_key, 'locale', p_locale, 'version', d.version, 'status', 'published');
end $$;

create function api.get_static_page(p_key text, p_locale text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('title', v.title, 'body', v.body, 'version', v.version, 'published_at', v.published_at)
    from growth.page_version v where v.page_key = p_key and v.locale = p_locale and v.status = 'published'
$$;

-- ===== FAQs =====
create function growth.faq_json(f growth.faq) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', f.id, 'position', f.position, 'status', f.status, 'question_en', f.question_en, 'answer_en', f.answer_en,
    'question_hi', f.question_hi, 'answer_hi', f.answer_hi, 'version', f.version, 'updated_at', f.updated_at, 'updated_by', growth.page_name(f.updated_by))
$$;
revoke all on function growth.faq_json(growth.faq) from public, anon, authenticated, service_role;

create function api.faq_list() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform growth.cms_actor();
  return coalesce((select jsonb_agg(growth.faq_json(f) order by f.position, f.created_at, f.id) from growth.faq f), '[]'::jsonb);
end $$;

create function api.faq_save(p_id uuid, p_expected_version int, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := growth.cms_actor(); f growth.faq%rowtype; v_key text;
  v_q_en text; v_a_en text; v_q_hi text; v_a_hi text;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  for v_key in select jsonb_object_keys(p_patch) loop
    if v_key not in ('question_en', 'answer_en', 'question_hi', 'answer_hi', 'position') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end loop;
  if p_id is null then
    if p_expected_version is not null then raise exception 'stale_version' using errcode = 'P0001'; end if;
    if (select count(*) from growth.faq) >= 100 then raise exception 'too_many_faqs' using errcode = 'P0001'; end if;
    v_q_en := btrim(coalesce(p_patch ->> 'question_en', '')); v_a_en := btrim(coalesce(p_patch ->> 'answer_en', ''));
    v_q_hi := nullif(btrim(coalesce(p_patch ->> 'question_hi', '')), ''); v_a_hi := nullif(btrim(coalesce(p_patch ->> 'answer_hi', '')), '');
    if v_q_en = '' or v_a_en = '' then raise exception 'faq_incomplete' using errcode = 'P0001'; end if;
    begin
      insert into growth.faq (position, question_en, answer_en, question_hi, answer_hi, created_by, updated_by)
      values (coalesce((select max(x.position) + 1 from growth.faq x), 0), v_q_en, v_a_en, v_q_hi, v_a_hi, v_uid, v_uid) returning * into f;
    exception when check_violation then raise exception 'invalid_input' using errcode = 'P0001'; end;
  else
    select * into f from growth.faq where id = p_id for update;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
    if p_expected_version is null or f.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
    v_q_en := case when p_patch ? 'question_en' then btrim(coalesce(p_patch ->> 'question_en', '')) else f.question_en end;
    v_a_en := case when p_patch ? 'answer_en' then btrim(coalesce(p_patch ->> 'answer_en', '')) else f.answer_en end;
    v_q_hi := case when p_patch ? 'question_hi' then nullif(btrim(coalesce(p_patch ->> 'question_hi', '')), '') else f.question_hi end;
    v_a_hi := case when p_patch ? 'answer_hi' then nullif(btrim(coalesce(p_patch ->> 'answer_hi', '')), '') else f.answer_hi end;
    if v_q_en = '' or v_a_en = '' then raise exception 'faq_incomplete' using errcode = 'P0001'; end if;
    begin
      update growth.faq set question_en = v_q_en, answer_en = v_a_en, question_hi = v_q_hi, answer_hi = v_a_hi,
             position = case when p_patch ? 'position' then greatest((p_patch ->> 'position')::int, 0) else position end,
             version = version + 1, updated_by = v_uid, updated_at = now() where id = f.id returning * into f;
    exception when check_violation or invalid_text_representation then raise exception 'invalid_input' using errcode = 'P0001'; end;
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'growth.faq.save', 'growth.faq', f.id::text, nullif(current_setting('app.request_id', true), ''), null, jsonb_build_object('version', f.version, 'status', f.status));
  return growth.faq_json(f);
end $$;

create function api.faq_set_status(p_id uuid, p_status text, p_expected_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := growth.cms_actor(); f growth.faq%rowtype;
begin
  if p_status is null or p_status not in ('draft', 'published') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into f from growth.faq where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_expected_version is null or f.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  update growth.faq set status = p_status, version = version + 1, updated_by = v_uid, updated_at = now() where id = f.id returning * into f;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'growth.faq.' || case p_status when 'published' then 'publish' else 'unpublish' end, 'growth.faq', f.id::text,
          nullif(current_setting('app.request_id', true), ''), null, jsonb_build_object('version', f.version, 'status', f.status));
  return growth.faq_json(f);
end $$;

create function api.faq_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := growth.cms_actor(); f growth.faq%rowtype;
begin
  delete from growth.faq where id = p_id returning * into f;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'growth.faq.delete', 'growth.faq', f.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', f.status, 'question_en', left(f.question_en, 100)), null);
  return jsonb_build_object('deleted', true);
end $$;

create function api.faq_reorder(p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := growth.cms_actor();
begin
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 100 or (select count(distinct x) from unnest(p_ids) x) <> cardinality(p_ids) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  update growth.faq f set position = o.n - 1, version = f.version + 1, updated_by = v_uid, updated_at = now()
    from unnest(p_ids) with ordinality o(id, n) where f.id = o.id and f.position <> o.n - 1;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'growth.faq.reorder', 'growth.faq', '-', nullif(current_setting('app.request_id', true), ''), null, jsonb_build_object('count', cardinality(p_ids)));
  return jsonb_build_object('reordered', cardinality(p_ids));
end $$;

create function api.list_faqs(p_locale text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id,
           'question', case when p_locale = 'hi' then coalesce(f.question_hi, f.question_en) else f.question_en end,
           'answer', case when p_locale = 'hi' then coalesce(f.answer_hi, f.answer_en) else f.answer_en end)
         order by f.position, f.created_at, f.id), '[]'::jsonb)
    from growth.faq f where f.status = 'published'
$$;

revoke all on function api.page_list(), api.page_get(text, text), api.page_save_draft(text, text, text, text, int), api.page_discard_draft(text, text, int),
  api.page_publish(text, text, int), api.faq_list(), api.faq_save(uuid, int, jsonb), api.faq_set_status(uuid, text, int), api.faq_delete(uuid), api.faq_reorder(uuid[])
  from public, anon, service_role;
grant execute on function api.page_list(), api.page_get(text, text), api.page_save_draft(text, text, text, text, int), api.page_discard_draft(text, text, int),
  api.page_publish(text, text, int), api.faq_list(), api.faq_save(uuid, int, jsonb), api.faq_set_status(uuid, text, int), api.faq_delete(uuid), api.faq_reorder(uuid[])
  to authenticated;
revoke all on function api.get_static_page(text, text), api.list_faqs(text) from public, service_role;
grant execute on function api.get_static_page(text, text), api.list_faqs(text) to anon, authenticated;
