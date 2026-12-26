-- 0252_banned_keywords_takedown (DBSCHEMA C-255): staff-kept banned words that FLAG a product for the moderator, and a staff takedown of a published product.
--
-- Banned words (key catalog.govern, AAL2, one person, audit row):
--   * catalog.banned_keyword (word stored lower-case, spaces collapsed, 2 to 60 characters, unique; note up to 200). NO word is seeded.
--     api.admin_banned_keywords_list(), admin_banned_keyword_add(word, note), admin_banned_keyword_remove(id, reason).
--     At most 500 words (developer-chosen technical cap, answer keyword_limit). Matching is a case-insensitive substring of the title and
--     description (so it also works for Hindi text, which has no reliable word boundary in Postgres); a substring can match inside a longer word,
--     which is why a match only FLAGS.
--   * catalog.product_flag (product_id, words[], flagged_at): written by the AFTER UPDATE OF status trigger catalog.flag_banned_words() when a product
--     enters in_review (first submission, resubmission after a rejection, or a resume). It never changes the status, never blocks the seller's save
--     or submit (the function swallows its own failure with a WARNING), and is cleared by the next entry into review when no word matches.
--   * api.moderation_flags(product_ids[]) (key listings.moderate): the matched words for up to 50 products, read by the moderation queue.
-- Takedown (key listings.moderate, AAL2; the same maker-checker rule as api.review_product: the shop's owner or creator cannot):
--   * api.admin_product_takedown(product, reason, expected_version): a PUBLISHED product becomes paused, its live listing paused with paused_reason
--     'compliance' (an existing value). The shop cannot resume it (0057/0079 already refuse a resume when paused_reason is not 'seller'), can still edit
--     and archive it. The reason (5 to 2000 characters) is kept as review_reason and sent to the shop in an in-app notification (kind product_taken_down,
--     params title and reason). The seller appeals by raising a support ticket; no appeal workflow is built.
--   * api.admin_product_lift_takedown(product, reason, expected_version): paused with a compliance listing -> in_review (back to the queue, so a
--     paused-and-edited product is reviewed again, like 0079); the usual "sent for review" notice follows.
--   * api.moderation_takedown_state(product) and api.moderation_find_products(query, status): what the review page and the finder need.
-- notify.seller_notification.kind gets 'product_taken_down' by reading the CURRENT constraint and adding to it, so a kind added by another lane
-- (low_stock, auto_paused, ...) is kept whatever the order of migrations. The seller app shows an unknown kind as a generic line until its own text is added.
-- Not built: auto-reject, auto-takedown, a banned-word scan of PUBLISHED products, an appeal workflow, a list of all taken-down products.
set lock_timeout = '5s';

-- ===== notification kind =====
do $$
declare v_def text; v_kinds text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint
   where conrelid = 'notify.seller_notification'::regclass and conname = 'seller_notification_kind_check';
  select array_agg(m[1]) into v_kinds from regexp_matches(substring(v_def from '\{(.*)\}'), '([a-z_]+)', 'g') m;
  if not ('product_taken_down' = any (v_kinds)) then
    v_kinds := array_append(v_kinds, 'product_taken_down'::text);
    alter table notify.seller_notification drop constraint seller_notification_kind_check;
    execute format('alter table notify.seller_notification add constraint seller_notification_kind_check check (kind = any (%L::text[]))', v_kinds);
  end if;
end $$;

-- ===== tables =====
create table catalog.banned_keyword (
  id         uuid primary key default gen_random_uuid(),
  word       text not null check (char_length(word) between 2 and 60),
  note       text check (note is null or char_length(note) <= 200),
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create unique index banned_keyword_word_key on catalog.banned_keyword (word);
alter table catalog.banned_keyword enable row level security;   -- no policy, no client grant: read and written only by the functions below
alter table catalog.banned_keyword owner to r_catalog;

create table catalog.product_flag (
  product_id uuid primary key references catalog.product(id) on delete cascade,
  words      text[] not null check (cardinality(words) between 1 and 50),
  flagged_at timestamptz not null default now()
);
alter table catalog.product_flag enable row level security;
alter table catalog.product_flag owner to r_catalog;

-- ===== the flagging trigger =====
create function catalog.flag_banned_words() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_text text; v_words text[];
begin
  if new.status is distinct from old.status and new.status = 'in_review' then
    v_text := lower(coalesce(new.title, '') || ' ' || coalesce(new.description, ''));
    select array_agg(k.word order by k.word) into v_words
      from catalog.banned_keyword k where position(k.word in v_text) > 0;
    if v_words is null then
      delete from catalog.product_flag where product_id = new.id;
    else
      insert into catalog.product_flag (product_id, words, flagged_at) values (new.id, v_words[1:50], now())
      on conflict (product_id) do update set words = excluded.words, flagged_at = excluded.flagged_at;
    end if;
  end if;
  return null;
exception when others then
  raise warning 'banned word check skipped: %', sqlerrm;
  return null;
end $$;
revoke all on function catalog.flag_banned_words() from public, anon, authenticated, service_role;
create trigger product_flag_banned_words after update of status on catalog.product
  for each row execute function catalog.flag_banned_words();

-- ===== banned word desk =====
create function api.admin_banned_keywords_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object('id', k.id, 'word', k.word, 'note', k.note, 'created_at', k.created_at,
                                        'by_you', k.created_by = v_uid) order by k.word)
      from catalog.banned_keyword k), '[]'::jsonb), 'limit', 500);
end $$;
revoke all on function api.admin_banned_keywords_list() from public, anon, service_role;
grant execute on function api.admin_banned_keywords_list() to authenticated;

create function api.admin_banned_keyword_add(p_word text, p_note text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_word text := lower(btrim(regexp_replace(coalesce(p_word, ''), '\s+', ' ', 'g')));
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  k catalog.banned_keyword%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if char_length(v_word) not between 2 and 60 or v_word ~ '[[:cntrl:]]' or (v_note is not null and (char_length(v_note) > 200 or v_note ~ '[[:cntrl:]]')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if exists (select 1 from catalog.banned_keyword x where x.word = v_word) then raise exception 'keyword_exists' using errcode = 'P0001'; end if;
  if (select count(*) from catalog.banned_keyword) >= 500 then raise exception 'keyword_limit' using errcode = 'P0001'; end if;
  insert into catalog.banned_keyword (word, note, created_by) values (v_word, v_note, v_uid) returning * into k;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'staff', 'catalog.banned_keyword.add', 'catalog.banned_keyword', k.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('word', k.word));
  return jsonb_build_object('id', k.id, 'word', k.word, 'note', k.note, 'created_at', k.created_at, 'by_you', true);
end $$;
revoke all on function api.admin_banned_keyword_add(text, text) from public, anon, service_role;
grant execute on function api.admin_banned_keyword_add(text, text) to authenticated;

create function api.admin_banned_keyword_remove(p_id uuid, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  k catalog.banned_keyword%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_id is null or char_length(v_reason) not between 5 and 500 or v_reason ~ '[[:cntrl:]]' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  delete from catalog.banned_keyword where id = p_id returning * into k;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before)
  values (v_uid, 'staff', 'catalog.banned_keyword.remove', 'catalog.banned_keyword', k.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('word', k.word));
  return jsonb_build_object('removed', true);
end $$;
revoke all on function api.admin_banned_keyword_remove(uuid, text) from public, anon, service_role;
grant execute on function api.admin_banned_keyword_remove(uuid, text) to authenticated;

-- ===== moderator reads =====
create function api.moderation_flags(p_product_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_product_ids is null or cardinality(p_product_ids) > 50 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return jsonb_build_object('flags', coalesce((
    select jsonb_agg(jsonb_build_object('product_id', f.product_id, 'words', to_jsonb(f.words)) order by f.product_id)
      from catalog.product_flag f
      join catalog.product p on p.id = f.product_id and p.status = 'in_review'
     where f.product_id = any (p_product_ids)), '[]'::jsonb));
end $$;
revoke all on function api.moderation_flags(uuid[]) from public, anon, service_role;
grant execute on function api.moderation_flags(uuid[]) to authenticated;

create function api.moderation_find_products(p_query text, p_status text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_q text := btrim(coalesce(p_query, ''));
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if char_length(v_q) not between 2 and 60 or (p_status is not null and p_status not in ('published', 'paused', 'in_review')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_q := replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_');
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object('product_id', x.id, 'title', x.title, 'status', x.status, 'version', x.version,
                                        'seller', jsonb_build_object('id', x.seller_id, 'display_name', x.display_name)) order by x.updated_at desc, x.id)
      from (select p.id, p.title, p.status, p.version, p.seller_id, s.display_name, p.updated_at
              from catalog.product p join parties.seller s on s.id = p.seller_id
             where p.status = coalesce(p_status, p.status) and p.status in ('published', 'paused', 'in_review')
               and lower(p.title) like '%' || v_q || '%' escape '\'
             order by p.updated_at desc, p.id limit 20) x), '[]'::jsonb));
end $$;
revoke all on function api.moderation_find_products(text, text) from public, anon, service_role;
grant execute on function api.moderation_find_products(text, text) to authenticated;

create function api.moderation_takedown_state(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p catalog.product%rowtype; v_on boolean; a audit.audit_log%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_product_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into p from catalog.product where id = p_product_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  v_on := p.status = 'paused' and exists (select 1 from catalog.listing l where l.product_id = p.id and l.status = 'paused' and l.paused_reason = 'compliance');
  if v_on then
    select * into a from audit.audit_log x where x.target_type = 'catalog.product' and x.target_id = p.id::text and x.action = 'catalog.product.takedown'
     order by x.at desc, x.id desc limit 1;
  end if;
  return jsonb_build_object('taken_down', v_on, 'status', p.status, 'version', p.version,
                            'reason', case when v_on then a.reason end, 'at', case when v_on then a.at end,
                            'by_you', case when v_on then a.actor_id = v_uid end);
end $$;
revoke all on function api.moderation_takedown_state(uuid) from public, anon, service_role;
grant execute on function api.moderation_takedown_state(uuid) to authenticated;

-- ===== takedown and lift =====
create function api.admin_product_takedown(p_product_id uuid, p_reason text, p_expected_version int) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  p catalog.product%rowtype; v_owner uuid; v_creator uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_product_id is null or p_expected_version is null or p_expected_version < 1 or char_length(v_reason) not between 5 and 2000 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into p from catalog.product where id = p_product_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select owner_user_id, created_by into v_owner, v_creator from parties.seller where id = p.seller_id;
  if v_uid in (v_owner, v_creator) then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  if p.status <> 'published' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if p.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  update catalog.product set status = 'paused', review_reason = v_reason, version = version + 1, updated_at = now() where id = p.id;
  update catalog.listing set status = 'paused', paused_reason = 'compliance', updated_at = now(), version = version + 1
   where product_id = p.id and status = 'live';
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'moderator', 'catalog.product.takedown', 'catalog.product', p.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', 'published'), jsonb_build_object('status', 'paused'));
  perform platform.emit_outbox_event('product', p.id::text, 'product.taken_down', jsonb_build_object('product_id', p.id, 'seller_id', p.seller_id), v_uid);
  perform notify.add_seller_notification(p.seller_id, 'product_taken_down', 'product', p.id,
    jsonb_build_object('title', p.title, 'reason', v_reason), 'product:' || p.id::text || ':taken_down:' || (p.version + 1)::text);
  return jsonb_build_object('product_id', p.id, 'status', 'paused', 'version', p.version + 1);
end $$;
revoke all on function api.admin_product_takedown(uuid, text, int) from public, anon, service_role;
grant execute on function api.admin_product_takedown(uuid, text, int) to authenticated;

create function api.admin_product_lift_takedown(p_product_id uuid, p_reason text, p_expected_version int) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  p catalog.product%rowtype; v_owner uuid; v_creator uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_product_id is null or p_expected_version is null or p_expected_version < 1 or char_length(v_reason) not between 5 and 2000 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into p from catalog.product where id = p_product_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select owner_user_id, created_by into v_owner, v_creator from parties.seller where id = p.seller_id;
  if v_uid in (v_owner, v_creator) then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  if p.status <> 'paused' or not exists (select 1 from catalog.listing l where l.product_id = p.id and l.status = 'paused' and l.paused_reason = 'compliance') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if p.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  update catalog.product set status = 'in_review', review_reason = null, version = version + 1, updated_at = now() where id = p.id;
  update catalog.listing set status = 'in_review', paused_reason = null, updated_at = now(), version = version + 1
   where product_id = p.id and status = 'paused';
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'moderator', 'catalog.product.takedown_lift', 'catalog.product', p.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', 'paused'), jsonb_build_object('status', 'in_review'));
  perform platform.emit_outbox_event('product', p.id::text, 'product.submitted', jsonb_build_object('product_id', p.id, 'seller_id', p.seller_id), v_uid);
  return jsonb_build_object('product_id', p.id, 'status', 'in_review', 'version', p.version + 1);
end $$;
revoke all on function api.admin_product_lift_takedown(uuid, text, int) from public, anon, service_role;
grant execute on function api.admin_product_lift_takedown(uuid, text, int) to authenticated;
