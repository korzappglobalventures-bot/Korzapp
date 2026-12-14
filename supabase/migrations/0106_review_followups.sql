-- 0106_review_followups
-- Source: docs/STOREFRONT-BACKLOG.md section 2 (reviews: "Left"), docs/03-PRD.md section 4.1 (Reviews and ratings: report abuse) and the
-- trust-and-safety fake-review queue, docs/DBSCHEMA.md section 18 and 29.1 C-110. Depends on 0077 (reviews), 0070 (seller
-- notifications), 0086 (published tab), 0091 (the latest text of compliance.build_export and compliance.erase_user).
--
-- WHAT THIS ADDS
--   Customer RPCs (authenticated)
--     api.my_reviews(product_id)                    the caller's reviews of ONE product, one row per review (a product bought twice can
--                                                   have two): id, order_item_id, status, rating, title, body, language, version, editable
--     api.edit_my_review(id, version, rating, title, body, language)   a real change sends the review back to `pending`
--     api.delete_my_review(id, version)             soft delete: status removed, words and seller reply cleared
--     api.report_review(id, reason, note)           "Report this review"; one report per person per version of the words
--   Public read (anon + authenticated)
--     api.product_ratings(product_ids[])            {product_id, count, average} for the cards; absent when there are no published reviews
--   Staff RPCs (listings.moderate at AAL2)
--     api.review_reports_queue(limit, after)        published reviews with open reports: count, reasons, note text; NEVER the reporter
--     api.review_reports_dismiss(review_id, reason) "keep": resolves the open reports, the review stays published
--   Tables / columns
--     reviews.review_report                         NEW
--     reviews.review.author_removed_at              NEW: the author deleted it (a moderator removal leaves it null)
--     reviews.review.content_version                NEW: bumped ONLY when the author changes the words or rating (see C-110)
--   Seller notification kind `review_new` (extends the CHECK list of 0070), written by an AFTER trigger when a review becomes published.
--   Config (global, approved, in force): reviews.edit_window_days [TBD, client] (no row = no limit),
--     reviews.write_rate_per_hour and reviews.report_rate_per_hour (technical, developer-chosen, default 20, no row seeded).
--   Replaced: reviews.tg_review_aggregate (0077 text, one early-return line added), compliance.build_export and compliance.erase_user
--     (0105 text, statements ADDED: the 0091 + 0105 Verified Maker text with the review reports on top). Any later change to those two must start from THIS file.
--
-- RULES (owner decisions 2026-12-14)
--   * Every real change by the author (rating, title or body) sends the review back to pending: the words were moderated. A no-op
--     (same rating, title and body) changes nothing and does not bump the version. The seller reply and its timestamp are cleared
--     (the old reply stays in the audit row); the seller can reply again after re-publication.
--   * Delete is soft. The item stays "already reviewed" (reviews.item_state refuses any existing row): a developer choice, reversible.
--   * A report never hides a review and never touches the rating. The reporter is never shown to anyone but is stored for the unique
--     key, the rate limit and the export. A shop owner may report a review of their own shop; it only adds to the count.
--   * Audit rows keep ratings, statuses and text LENGTHS, not the customer's words (the audit log is not erased with the person).
--
-- Error codes (SQLSTATE P0001, message = stable code): forbidden, invalid_input, not_found, invalid_state, stale_version, window_closed,
-- rate_limited, own_content.
set lock_timeout = '5s';

-- =====================================================================================================================
-- Columns and the report table
-- =====================================================================================================================
alter table reviews.review add column author_removed_at timestamptz;
alter table reviews.review add column content_version int not null default 0 check (content_version >= 0);

create table reviews.review_report (
  id             uuid primary key default gen_random_uuid(),
  review_id      uuid not null references reviews.review(id),
  reporter_id    uuid not null references identity.user_profile(user_id),
  review_version int  not null check (review_version >= 0),          -- reviews.review.content_version when the report was made
  reason         text not null check (reason in ('fake_or_paid', 'offensive', 'off_topic', 'personal_info', 'spam_or_ad', 'other')),
  note           text check (char_length(note) <= 300),
  created_at     timestamptz not null default now(),
  resolved_at    timestamptz,
  resolved_by    uuid,                                                -- the staff member who kept it; null when closed by the system
  resolution     text check (resolution in ('kept', 'edited', 'removed')),
  check ((resolved_at is null) = (resolution is null)),
  unique (review_id, reporter_id, review_version)
);
create index on reviews.review_report (reporter_id, created_at);       -- the hourly rate limit
create index on reviews.review_report (review_id) where resolved_at is null;   -- the staff queue
alter table reviews.review_report enable row level security;           -- no policy and no grant: reads go through the staff RPC only
alter table reviews.review_report owner to r_reviews;

-- =====================================================================================================================
-- Config readers (same reading rule as reviews.window_days: approved, in force, a whole number; absent or malformed = null)
-- =====================================================================================================================
create function reviews.cfg_int(p_key text) returns int
language sql stable security definer set search_path = '' as $$
  select (c.value #>> '{}')::int
    from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[1-9][0-9]{0,4}$'
   order by lower(c.valid) desc, c.id desc limit 1
$$;
create function reviews.edit_window_days() returns int language sql stable security definer set search_path = '' as $$
  select reviews.cfg_int('reviews.edit_window_days')                        -- [TBD, client]: no row = no limit
$$;
create function reviews.write_rate_per_hour() returns int language sql stable security definer set search_path = '' as $$
  select coalesce(reviews.cfg_int('reviews.write_rate_per_hour'), 20)       -- technical value chosen by the developer, not a business rule
$$;
create function reviews.report_rate_per_hour() returns int language sql stable security definer set search_path = '' as $$
  select coalesce(reviews.cfg_int('reviews.report_rate_per_hour'), 20)      -- technical value chosen by the developer, not a business rule
$$;

-- the first delivered / picked-up event of any shipment carrying the item (same rule as reviews.item_state)
create function reviews.first_delivered_at(p_order_item_id uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select min(e.occurred_at)
    from oms.order_item oi
    join oms."order" o on o.id = oi.order_id
    join oms.shipment_item si on si.order_item_id = oi.id
    join oms.shipment_event e on e.shipment_id = si.shipment_id
   where oi.id = p_order_item_id and e.to_status in ('delivered', 'picked_up_by_customer') and e.occurred_at >= o.placed_at
$$;

-- may the author still edit? true when no window is configured, or the window since first delivery is still open
create function reviews.edit_open(p_order_item_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_win int := reviews.edit_window_days(); v_d timestamptz;
begin
  if v_win is null then return true; end if;
  v_d := reviews.first_delivered_at(p_order_item_id);
  return v_d is not null and now() <= v_d + make_interval(days => v_win);
end $$;

-- edit and delete writes of this person in the last hour (counted from the audit log; index on (actor_id, at))
create function reviews.writes_last_hour(p_user uuid) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from audit.audit_log a
   where a.actor_id = p_user and a.action in ('reviews.review.edit', 'reviews.review.delete') and a.at > now() - interval '1 hour'
$$;

-- =====================================================================================================================
-- The aggregate consumer: 0077 text with ONE added early return (a review that is neither entering nor leaving published, such as a
-- pending review whose rating the author changes, used to recount and emit a review.unpublished event for a review never published).
-- =====================================================================================================================
create or replace function reviews.tg_review_aggregate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_n int; v_sum int; v_hist int[];
begin
  if tg_op = 'INSERT' then
    if new.status <> 'published' then return null; end if;
  elsif old.status <> 'published' and new.status <> 'published' then
    return null;                                   -- never published, still not published (C-110)
  elsif (old.status = 'published') = (new.status = 'published') and old.rating = new.rating then
    return null;                                   -- neither entering nor leaving published, rating unchanged
  end if;
  -- two moderators on the same product serialise here, so the recount below sees the other's committed row
  perform pg_advisory_xact_lock(hashtextextended('reviews.aggregate:' || new.product_id::text, 0));
  select count(*)::int, coalesce(sum(r.rating), 0)::int,
         array[count(*) filter (where r.rating = 1), count(*) filter (where r.rating = 2), count(*) filter (where r.rating = 3),
               count(*) filter (where r.rating = 4), count(*) filter (where r.rating = 5)]::int[]
    into v_n, v_sum, v_hist
    from reviews.review r where r.product_id = new.product_id and r.status = 'published';
  insert into reviews.rating_summary as s (product_id, review_count, rating_sum, histogram, updated_at)
  values (new.product_id, v_n, v_sum, v_hist, now())
  on conflict (product_id) do update
     set review_count = excluded.review_count, rating_sum = excluded.rating_sum, histogram = excluded.histogram, updated_at = now();
  -- the card read model, when a row exists (nothing writes it yet; harmless then)
  update catalog.listing_card c
     set rating_avg = case when v_n = 0 then null else round(v_sum::numeric / v_n, 2) end, rating_count = v_n
    from catalog.listing l
   where l.id = c.listing_id and l.product_id = new.product_id;
  perform platform.emit_outbox_event('review', new.id::text,
            case when new.status = 'published' then 'review.published' else 'review.unpublished' end,
            jsonb_build_object('review_id', new.id, 'product_id', new.product_id, 'seller_id', new.seller_id,
                               'rating', new.rating, 'review_count', v_n, 'rating_sum', v_sum), null);
  return null;
end $$;

-- open reports close themselves when the words change or the review is removed (so "open" always means "still about live words")
create function reviews.tg_review_reports_close() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.content_version <> old.content_version then
    update reviews.review_report set resolved_at = now(), resolution = 'edited' where review_id = new.id and resolved_at is null;
  elsif new.status = 'removed' and old.status <> 'removed' then
    update reviews.review_report set resolved_at = now(), resolution = 'removed' where review_id = new.id and resolved_at is null;
  end if;
  return null;
end $$;
create trigger review_reports_close after update of status, content_version on reviews.review
  for each row execute function reviews.tg_review_reports_close();

-- =====================================================================================================================
-- Seller notification: a review became published (new, or after a moderator approved it, or after an edit was approved again)
-- =====================================================================================================================
-- The CHECK is rebuilt from what it allows TODAY plus 'review_new', so another migration's kinds (0105 added the maker_* ones) are never lost.
do $$
declare v_name text; v_def text; v_kinds text[];
begin
  select c.conname, pg_get_constraintdef(c.oid) into v_name, v_def from pg_constraint c
   where c.conrelid = 'notify.seller_notification'::regclass and c.contype = 'c'
     and pg_get_constraintdef(c.oid) like '%kind%' and pg_get_constraintdef(c.oid) like '%order_new%';
  if v_name is null then raise exception 'seller_notification kind check not found'; end if;
  -- Postgres prints this CHECK in one of two forms: ARRAY['a'::text, 'b'::text] (written as a list) or '{a,b}'::text[] (rebuilt by an earlier
  -- migration with format(%L::text[])). Read both, or a rebuilt list would be read as empty and every other kind would be refused.
  if v_def ~ '\{[a-z_,]+\}' then
    select array_agg(distinct k order by k) into v_kinds from unnest(string_to_array((regexp_match(v_def, '\{([a-z_,]+)\}'))[1], ',')) k;
  else
    select array_agg(distinct m[1] order by m[1]) into v_kinds from regexp_matches(v_def, '''([a-z_]+)''::text', 'g') m;
  end if;
  if v_kinds is null or not (v_kinds @> array['order_new', 'kyc_approved']) then raise exception 'seller_notification kinds not read: %', v_def; end if;
  v_kinds := (select array_agg(distinct k order by k) from unnest(v_kinds || array['review_new']) k);
  execute format('alter table notify.seller_notification drop constraint %I', v_name);
  execute format('alter table notify.seller_notification add constraint seller_notification_kind_check check (kind = any (%L::text[]))', v_kinds);
end $$;

create function notify.on_review_published() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_title text;
begin
  if new.status = 'published' and old.status is distinct from 'published' then
    select p.title into v_title from catalog.product p where p.id = new.product_id;
    -- one per review for ever (dedupe key): a re-publication after an author edit does not notify again. No customer details, no review text.
    perform notify.add_seller_notification(new.seller_id, 'review_new', 'product', new.product_id,
      jsonb_build_object('title', v_title, 'rating', new.rating), 'review:' || new.id::text);
  end if;
  return null;
exception when others then
  raise warning 'review notification skipped: %', sqlerrm;
  return null;
end $$;
create trigger seller_notify after update of status on reviews.review
  for each row execute function notify.on_review_published();

-- =====================================================================================================================
-- Customer: read, edit, delete
-- =====================================================================================================================
create function api.my_reviews(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_product_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', r.id, 'order_item_id', r.order_item_id, 'status', r.status, 'rating', r.rating, 'title', r.title, 'body', r.body,
             'language', r.language, 'version', r.version, 'seller_reply', r.seller_reply, 'created_at', r.created_at,
             'author_removed', r.author_removed_at is not null,
             'editable', r.status <> 'removed' and reviews.edit_open(r.order_item_id))
           order by r.created_at desc, r.id)
      from reviews.review r where r.customer_id = v_uid and r.product_id = p_product_id), '[]'::jsonb);
end $$;

create function api.edit_my_review(p_review_id uuid, p_version int, p_rating int, p_title text default null, p_body text default null,
                                   p_language text default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_body  text := nullif(btrim(coalesce(p_body, '')), '');
  r reviews.review%rowtype;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_review_id is null or p_version is null or p_rating is null or p_rating not between 1 and 5
     or char_length(coalesce(v_title, '')) > 120 or char_length(coalesce(v_body, '')) > 4000
     or (p_language is not null and p_language not in ('hi', 'en', 'hinglish')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  -- someone else's review is "not found", not "forbidden": the id is not confirmed to exist
  select * into r from reviews.review where id = p_review_id and customer_id = v_uid for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if r.status = 'removed' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if r.version <> p_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  -- nothing changed: no new version, no moderation, no reply cleared
  if r.rating = p_rating and r.title is not distinct from v_title and r.body is not distinct from v_body then
    return jsonb_build_object('id', r.id, 'status', r.status, 'version', r.version, 'changed', false);
  end if;
  if not reviews.edit_open(r.order_item_id) then raise exception 'window_closed' using errcode = 'P0001'; end if;
  if reviews.writes_last_hour(v_uid) >= reviews.write_rate_per_hour() then raise exception 'rate_limited' using errcode = 'P0001'; end if;
  update reviews.review
     set rating = p_rating, title = v_title, body = v_body, language = coalesce(p_language, language),
         status = 'pending', moderation_reason = null, moderated_by = null, moderated_at = null,
         seller_reply = null, seller_replied_at = null,
         content_version = content_version + 1, version = version + 1
   where id = r.id;
  perform reviews.audit(v_uid, 'customer', 'reviews.review.edit', 'reviews.review', r.id::text, null,
    jsonb_build_object('status', r.status, 'rating', r.rating, 'title_len', char_length(coalesce(r.title, '')), 'body_len', char_length(coalesce(r.body, '')),
                       'seller_reply', r.seller_reply, 'seller_replied_at', r.seller_replied_at),
    jsonb_build_object('status', 'pending', 'rating', p_rating, 'title_len', char_length(coalesce(v_title, '')), 'body_len', char_length(coalesce(v_body, ''))));
  return jsonb_build_object('id', r.id, 'status', 'pending', 'version', r.version + 1, 'changed', true);
end $$;

create function api.delete_my_review(p_review_id uuid, p_version int) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); r reviews.review%rowtype;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_review_id is null or p_version is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from reviews.review where id = p_review_id and customer_id = v_uid for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  -- a retry after success is harmless
  if r.author_removed_at is not null then
    return jsonb_build_object('id', r.id, 'status', 'removed', 'version', r.version, 'changed', false);
  end if;
  if r.status = 'removed' then raise exception 'invalid_state' using errcode = 'P0001'; end if;   -- removed by a moderator
  if r.version <> p_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if reviews.writes_last_hour(v_uid) >= reviews.write_rate_per_hour() then raise exception 'rate_limited' using errcode = 'P0001'; end if;
  update reviews.review
     set status = 'removed', title = null, body = null, media_ids = '{}', seller_reply = null, seller_replied_at = null,
         author_removed_at = now(), version = version + 1
   where id = r.id;
  perform reviews.audit(v_uid, 'customer', 'reviews.review.delete', 'reviews.review', r.id::text, null,
    jsonb_build_object('status', r.status, 'rating', r.rating, 'seller_reply', r.seller_reply),
    jsonb_build_object('status', 'removed'));
  return jsonb_build_object('id', r.id, 'status', 'removed', 'version', r.version + 1, 'changed', true);
end $$;

-- =====================================================================================================================
-- Report this review
-- =====================================================================================================================
create function api.report_review(p_review_id uuid, p_reason text, p_note text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_author uuid; v_status text; v_ver int; v_id uuid;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_review_id is null or p_reason is null or p_reason not in ('fake_or_paid', 'offensive', 'off_topic', 'personal_info', 'spam_or_ad', 'other')
     or char_length(coalesce(v_note, '')) > 300 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  -- only a published review can be reported; any other state looks like a missing review
  select r.customer_id, r.status, r.content_version into v_author, v_status, v_ver from reviews.review r where r.id = p_review_id;
  if not found or v_status <> 'published' then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_author = v_uid then raise exception 'own_content' using errcode = 'P0001'; end if;
  -- already reported these words: a harmless repeat, not counted against the rate limit
  if exists (select 1 from reviews.review_report x where x.review_id = p_review_id and x.reporter_id = v_uid and x.review_version = v_ver) then
    return jsonb_build_object('ok', true, 'already_reported', true);
  end if;
  if (select count(*) from reviews.review_report x where x.reporter_id = v_uid and x.created_at > now() - interval '1 hour')
       >= reviews.report_rate_per_hour() then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  insert into identity.user_profile (user_id) values (v_uid) on conflict (user_id) do nothing;      -- FK target (see submit_review)
  insert into reviews.review_report (review_id, reporter_id, review_version, reason, note)
  values (p_review_id, v_uid, v_ver, p_reason, v_note)
  on conflict (review_id, reporter_id, review_version) do nothing
  returning id into v_id;
  return jsonb_build_object('ok', true, 'already_reported', v_id is null);
end $$;

-- =====================================================================================================================
-- Public: ratings for a page of cards
-- =====================================================================================================================
create function api.product_ratings(p_product_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_product_ids is null or cardinality(p_product_ids) > 100 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('product_id', s.product_id, 'count', s.review_count,
                                        'average', round(s.rating_sum::numeric / s.review_count, 2)) order by s.product_id)
      from reviews.rating_summary s
     where s.product_id = any (p_product_ids) and s.review_count > 0), '[]'::jsonb);
end $$;

-- =====================================================================================================================
-- Staff: the reported reviews (listings.moderate at AAL2). Counts, reasons and note text only; never who reported.
-- =====================================================================================================================
create function api.review_reports_queue(p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int; v_ts timestamptz; v_id uuid; v_items jsonb; v_n int; v_total int;
begin
  if (select auth.uid()) is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin v_ts := (p_after ->> 'created_at')::timestamptz; v_id := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_ts is null or v_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  select count(distinct r.id)::int into v_total
    from reviews.review_report x join reviews.review r on r.id = x.review_id where x.resolved_at is null and r.status = 'published';
  with open as (
    select r.id, count(*)::int as n, max(x.created_at) as last_at
      from reviews.review_report x join reviews.review r on r.id = x.review_id
     where x.resolved_at is null and r.status = 'published' group by r.id
  ), page as (
    select * from open where p_after is null or (last_at, id) < (v_ts, v_id) order by last_at desc, id desc limit v_limit + 1
  ), shown as (select * from page order by last_at desc, id desc limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'product_id', r.product_id, 'product_title', p.title, 'rating', r.rating, 'title', r.title, 'body', r.body,
           'language', r.language, 'verified_purchase', r.verified_purchase, 'reviewer', reviews.first_name(r.customer_id),
           'created_at', r.created_at, 'report_count', s.n, 'last_reported_at', s.last_at,
           'reasons', (select jsonb_object_agg(g.reason, g.c)
                         from (select x.reason, count(*)::int as c from reviews.review_report x
                                where x.review_id = r.id and x.resolved_at is null group by x.reason) g),
           'notes', coalesce((select jsonb_agg(m.note order by m.created_at desc)
                                from (select x.note, x.created_at from reviews.review_report x
                                       where x.review_id = r.id and x.resolved_at is null and x.note is not null
                                       order by x.created_at desc limit 20) m), '[]'::jsonb),
           'own_content', r.customer_id = (select auth.uid())) order by s.last_at desc, s.id desc), '[]'::jsonb),
         (select count(*) from page)
    into v_items, v_n
    from shown s join reviews.review r on r.id = s.id join catalog.product p on p.id = r.product_id;
  return jsonb_build_object('total', v_total, 'items', v_items,
    'next', case when v_n > v_limit then jsonb_build_object('created_at', v_items -> (v_limit - 1) ->> 'last_reported_at', 'id', v_items -> (v_limit - 1) ->> 'id') end);
end $$;

create function api.review_reports_dismiss(p_review_id uuid, p_reason text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_author uuid; v_n int;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_review_id is null or char_length(coalesce(v_reason, '')) > 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select r.customer_id into v_author from reviews.review r where r.id = p_review_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_author = v_uid then raise exception 'own_content' using errcode = 'P0001'; end if;
  update reviews.review_report set resolved_at = now(), resolved_by = v_uid, resolution = 'kept'
   where review_id = p_review_id and resolved_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  perform reviews.audit(v_uid, 'staff', 'reviews.review.reports_dismiss', 'reviews.review', p_review_id::text, v_reason,
                        jsonb_build_object('open_reports', v_n), jsonb_build_object('open_reports', 0));
  return jsonb_build_object('id', p_review_id, 'dismissed', v_n);
end $$;

-- =====================================================================================================================
-- Ownership and privileges
-- =====================================================================================================================
revoke all on function reviews.cfg_int(text), reviews.edit_window_days(), reviews.write_rate_per_hour(), reviews.report_rate_per_hour(),
  reviews.first_delivered_at(uuid), reviews.edit_open(uuid), reviews.writes_last_hour(uuid), reviews.tg_review_aggregate(),
  reviews.tg_review_reports_close(), notify.on_review_published()
  from public, anon, authenticated, service_role;

revoke all on function api.my_reviews(uuid), api.edit_my_review(uuid, int, int, text, text, text), api.delete_my_review(uuid, int),
  api.report_review(uuid, text, text), api.product_ratings(uuid[]), api.review_reports_queue(int, jsonb), api.review_reports_dismiss(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function api.my_reviews(uuid), api.edit_my_review(uuid, int, int, text, text, text), api.delete_my_review(uuid, int),
  api.report_review(uuid, text, text), api.review_reports_queue(int, jsonb), api.review_reports_dismiss(uuid, text) to authenticated;
grant execute on function api.product_ratings(uuid[]) to anon, authenticated;

-- =====================================================================================================================
-- Privacy centre hooks: the 0091 text with statements ADDED (the reporter's own reports in the export; their notes blanked on erasure).
-- Same signature, owner and grants. Any later change must start from THIS text.
-- =====================================================================================================================
create or replace function compliance.build_export(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_r     compliance.data_export_request%rowtype;
  v_phone text;
  v_out   jsonb;
begin
  select * into v_r from compliance.data_export_request e where e.id = p_request_id and e.status = 'building';
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select u.phone into v_phone from auth.users u where u.id = v_r.user_id;
  select jsonb_build_object(
    'generated_at', now(),
    'profile', (select jsonb_build_object('display_name', p.display_name, 'email', p.email, 'status', p.status, 'created_at', p.created_at)
                  from identity.user_profile p where p.user_id = v_r.user_id),
    'phone_e164', case when v_phone is null then null else '+' || ltrim(v_phone, '+') end,
    'addresses', coalesce((select jsonb_agg(jsonb_build_object(
                    'name', a.name, 'phone_e164', a.phone_e164, 'line1', a.line1, 'line2', a.line2, 'landmark', a.landmark,
                    'city', a.city, 'state_code', a.state_code::text, 'pincode', a.pincode::text,
                    'is_default', a.id = cp.default_address_id,
                    'delivery_pin', case when a.geo is null then null else jsonb_build_object(
                       'lat', extensions.st_y(a.geo::extensions.geometry), 'lng', extensions.st_x(a.geo::extensions.geometry),
                       'accuracy_m', a.geo_accuracy_m, 'captured_at', a.geo_captured_at, 'source', a.geo_source) end) order by a.name, a.id)
                  from parties.customer_address a
                  left join parties.customer_profile cp on cp.user_id = a.user_id
                 where a.user_id = v_r.user_id and a.deleted_at is null), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
                    'order_no', o.order_no, 'status', o.status, 'payment_method', o.payment_method, 'placed_at', o.placed_at,
                    'ship_to', o.ship_to - 'address_id',
                    'delivery_pin', (select jsonb_build_object('lat', extensions.st_y(d.geo::extensions.geometry), 'lng', extensions.st_x(d.geo::extensions.geometry),
                                'accuracy_m', d.accuracy_m, 'captured_at', d.captured_at, 'source', d.source)
                                from oms.order_dropoff_point d where d.order_id = o.id),
                    'totals', jsonb_build_object('items_paise', o.items_total_paise, 'delivery_fee_paise', o.delivery_fee_paise,
                                                 'cod_fee_paise', o.cod_fee_paise, 'round_off_paise', o.round_off_paise,
                                                 'grand_total_paise', o.grand_total_paise),
                    'items', (select coalesce(jsonb_agg(jsonb_build_object(
                                'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'), 'qty', i.qty,
                                'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise,
                                'seller_legal_name', i.seller_legal_name) order by i.line_no), '[]'::jsonb)
                                from oms.order_item i where i.order_id = o.id),
                    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('number', v.number, 'status', v.status, 'issued_at', v.issued_at,
                                'total_paise', v.total_paise) order by v.issued_at), '[]'::jsonb)
                                from tax.invoice v where v.order_id = o.id and v.doc_type in ('INV', 'BOS', 'SIM')),
                    'refunds', (select coalesce(jsonb_agg(jsonb_build_object('amount_paise', r.amount_paise, 'status', r.status,
                                'reason', r.reason, 'initiated_at', r.initiated_at, 'processed_at', r.processed_at) order by r.initiated_at), '[]'::jsonb)
                                from payments.refund r join payments.payment_intent pi on pi.id = r.intent_id where pi.order_id = o.id))
                  order by o.placed_at desc)
                  from oms."order" o where o.customer_id = v_r.user_id), '[]'::jsonb),
    'wishlist', coalesce((select jsonb_agg(jsonb_build_object('title', p.title, 'saved_at', w.created_at) order by w.created_at desc, w.product_id)
                  from growth.wishlist_item w join catalog.product p on p.id = w.product_id where w.user_id = v_r.user_id), '[]'::jsonb),
    'recently_viewed', coalesce((select jsonb_agg(jsonb_build_object('title', p.title, 'viewed_at', rv0.viewed_at) order by rv0.viewed_at desc, rv0.product_id)
                  from growth.recently_viewed_item rv0 join catalog.product p on p.id = rv0.product_id where rv0.user_id = v_r.user_id), '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'rating', rv.rating, 'title', rv.title, 'body', rv.body,
                    'language', rv.language, 'status', rv.status, 'seller_reply', rv.seller_reply, 'created_at', rv.created_at)
                    order by rv.created_at desc, rv.id)
                  from reviews.review rv join catalog.product p on p.id = rv.product_id where rv.customer_id = v_r.user_id), '[]'::jsonb),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'body', q.body, 'status', q.status, 'created_at', q.created_at)
                    order by q.created_at desc, q.id)
                  from reviews.question q join catalog.product p on p.id = q.product_id where q.customer_id = v_r.user_id), '[]'::jsonb),
    'answers', coalesce((select jsonb_agg(jsonb_build_object('type', a.answerer_type, 'body', a.body, 'status', a.status, 'created_at', a.created_at)
                    order by a.created_at desc, a.id)
                  from reviews.answer a where a.answered_by = v_r.user_id), '[]'::jsonb),
    'maker_verifications', coalesce((select jsonb_agg(jsonb_build_object('method', m.method, 'status', m.status, 'note', m.note, 'reason', m.reason,
                    'requested_at', m.requested_at, 'decided_at', coalesce(m.revoked_at, m.verified_at), 'badge_valid_to', m.badge_valid_to,
                    'workshop_location', m.evidence -> 'geo', 'video_link', m.evidence ->> 'video_url',
                    'photos', coalesce(jsonb_array_length(m.evidence -> 'files'), 0)) order by m.requested_at desc, m.id)
                  from parties.seller_maker_verification m join parties.seller s on s.id = m.seller_id where s.owner_user_id = v_r.user_id), '[]'::jsonb),
    'review_reports', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'reason', x.reason, 'note', x.note, 'created_at', x.created_at)
                    order by x.created_at desc, x.id)
                  from reviews.review_report x join reviews.review rv1 on rv1.id = x.review_id join catalog.product p on p.id = rv1.product_id
                 where x.reporter_id = v_r.user_id), '[]'::jsonb),
    'consents', coalesce((select jsonb_agg(jsonb_build_object('purpose', c.purpose, 'status', c.status, 'recorded_at', c.recorded_at,
                    'source', c.source, 'channel', c.channel) order by c.id)
                  from compliance.consent_record c where c.user_id = v_r.user_id), '[]'::jsonb))
    into v_out;
  perform compliance.audit(v_r.user_id, 'compliance.export.build', 'compliance.data_export_request', v_r.id::text, null, null);
  return v_out;
end $$;

create or replace function compliance.erase_user(p_request_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_r   compliance.erasure_request%rowtype;
  v_why text[];
  v_p   text;
begin
  select * into v_r from compliance.erasure_request e where e.id = p_request_id and e.status in ('pending', 'processing') for update;
  if not found then
    return false;                                                  -- cancelled, completed or unknown: nothing to do
  end if;
  v_why := compliance.erasure_blockers(v_r.user_id);
  if cardinality(v_why) > 0 then
    update compliance.erasure_request set last_block_reasons = v_why, attempts = attempts + 1 where id = v_r.id;
    return false;
  end if;
  update compliance.erasure_request set status = 'processing', last_block_reasons = null, attempts = attempts + 1 where id = v_r.id;

  -- 0. the drop-off pin of every order (the order and its ship_to snapshot stay; the precise point goes)
  delete from oms.order_dropoff_point where order_id in (select o.id from oms."order" o where o.customer_id = v_r.user_id);
  -- 1. saved addresses (and with them their pins) and the default pointer (orders keep their own ship_to snapshot)
  delete from parties.customer_address where user_id = v_r.user_id;
  update parties.customer_profile set default_address_id = null, marketing_opt_in = false where user_id = v_r.user_id;
  -- 2. marketing and other consents: a withdrawal row for every purpose still granted (the ledger itself is kept)
  insert into compliance.consent_record (user_id, purpose, status, channel, source, proof)
  select c.user_id, c.purpose, 'withdrawn', 'erasure', 'system', jsonb_build_object('erasure_request', v_r.id)
    from compliance.consent_current c where c.user_id = v_r.user_id and c.status = 'granted';
  -- 2b. the saved list (wishlist)
  delete from growth.wishlist_item where user_id = v_r.user_id;
  -- 2b2. browsing history (recently viewed)
  delete from growth.recently_viewed_item where user_id = v_r.user_id;
  -- 2b3. Verified Maker requests of a seller this user owns: the workshop location, the video link and the note go (the decision, reason and dates stay as
  --      the record; the photos stay in the private bucket, which has no sweep rule yet: see STOREFRONT-BACKLOG). A seller owner is blocked from this flow by
  --      erasure_blockers today, so this is a safeguard for when that rule changes.
  update parties.seller_maker_verification m set evidence = m.evidence - 'geo' - 'video_url', note = null
    from parties.seller s where s.id = m.seller_id and s.owner_user_id = v_r.user_id
     and (m.evidence ? 'geo' or m.evidence ? 'video_url' or m.note is not null);
  -- 2c. reviews, questions, answers: the words go, the rating stays (anonymised: the profile below becomes a tombstone).
  --     Rows are updated, not deleted, so the product's published aggregate is unchanged and a seller reply stays attached to
  --     a rating. A placeholder keeps the length checks of the question and answer tables satisfied.
  update reviews.review set title = null, body = null, media_ids = '{}', version = version + 1
   where customer_id = v_r.user_id and (title is not null or body is not null or cardinality(media_ids) > 0);
  update reviews.question set body = '[removed]', version = version + 1 where customer_id = v_r.user_id and body <> '[removed]';
  update reviews.answer set body = '[removed]', version = version + 1 where answered_by = v_r.user_id and body <> '[removed]';
  -- 2c2. reports this person made: the free-text note goes; the row keeps the tombstone profile as reporter (no name, phone or email left)
  update reviews.review_report set note = null where reporter_id = v_r.user_id and note is not null;
  -- 3. open carts (the customer's own, not orders)
  delete from cart.cart_item where cart_id in (select id from cart.cart where user_id = v_r.user_id);
  delete from cart.cart where user_id = v_r.user_id;
  -- 4. profile fields; the row stays as a tombstone with status erased
  insert into identity.user_profile (user_id, status) values (v_r.user_id, 'erased')
  on conflict (user_id) do update
     set display_name = null, email = null, phone_e164 = null, status = 'erased', version = identity.user_profile.version + 1, updated_at = now();
  -- 5. data exports: a ready file expires now (the worker deletes the file), a queued one fails
  update compliance.data_export_request set expires_at = now() where user_id = v_r.user_id and status = 'ready' and expires_at > now();
  update compliance.data_export_request set status = 'failed', error_code = 'user_erased' where user_id = v_r.user_id and status in ('requested', 'building');
  -- 6. the login: the old identity can no longer sign in, and the phone is free for a fresh account
  update auth.users
     set phone = null, email = null, banned_until = now() + interval '100 years', raw_user_meta_data = '{}'::jsonb, raw_app_meta_data = '{}'::jsonb,
         phone_change = '', email_change = '', confirmation_token = '', recovery_token = '', email_change_token_new = '',
         email_change_token_current = '', phone_change_token = '', reauthentication_token = '',
         phone_confirmed_at = null, email_confirmed_at = null, last_sign_in_at = null, updated_at = now()
   where id = v_r.user_id;
  delete from auth.one_time_tokens where user_id = v_r.user_id;
  -- search history: the free-text query may hold what the person typed (P3); unlink and blank it
  update search.query_log set user_id = null, session_hash = null, query = '' where user_id = v_r.user_id;
  delete from auth.sessions where user_id = v_r.user_id;            -- refresh tokens cascade
  delete from auth.refresh_tokens where user_id = v_r.user_id::text;
  delete from auth.identities where user_id = v_r.user_id;
  delete from auth.mfa_factors where user_id = v_r.user_id;

  update compliance.erasure_request set status = 'completed', completed_at = now(), last_error = null where id = v_r.id;
  perform compliance.audit(v_r.user_id, 'compliance.erasure.complete', 'compliance.erasure_request', v_r.id::text, null, null);
  perform platform.emit_outbox_event('user', v_r.user_id::text, 'user.erased', jsonb_build_object('user_id', v_r.user_id, 'request_id', v_r.id), null);
  return true;
end $$;
