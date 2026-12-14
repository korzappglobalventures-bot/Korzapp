-- 0077_reviews_and_questions
-- Source: docs/03-PRD.md section 4.1 ("Reviews and ratings": verified buyers only, product ratings, report abuse; Q&A) and
-- section 8 (honest ratings), docs/DBSCHEMA.md section 18 (DDL, used as written), section 29.1 (C-78), docs/05-system-design.md
-- section 39 (display-only aggregates). Depends on 0001 (reviews schema, r_reviews), 0004 (api.has_permission,
-- api.current_seller_ids), 0007 (catalog.product, catalog.listing_card), 0010 (platform.emit_outbox_event), 0011 (oms),
-- 0064 + 0068 (compliance.build_export and compliance.erase_user, both replaced below with added statements only), 0071
-- (the delivered / picked_up_by_customer shipment event).
--
-- WHAT THIS ADDS
--   reviews.review, reviews.question, reviews.answer      exactly as DBSCHEMA 18 (no column added or changed)
--   reviews.rating_summary                                 NEW (C-78): per-product count, sum, 1..5 histogram of PUBLISHED reviews
--   Customer RPCs (authenticated)
--     api.my_review_eligibility(product_id)                {eligible, reason, order_item_id, review}
--     api.submit_review(order_item_id, rating, title, body, language, media_ids)
--     api.submit_question(product_id, body)
--     api.answer_question(question_id, body, answerer_type)   seller | staff | customer
--   Seller RPCs (authenticated, own seller only)
--     api.seller_reply_review(review_id, reply)            one reply per review, shown at once
--     api.seller_reviews(limit, after, status)             reviews on the caller's sellers, all statuses
--     api.seller_questions(limit, after, unanswered_only)  published questions on the caller's sellers
--   Moderation RPCs (authenticated, listings.moderate at AAL2)
--     api.review_moderation_queue(kind, limit, after)      pending reviews | questions | answers, oldest first
--     api.review_moderate(kind, id, action, reason)        publish | reject | remove
--   Public reads (anon + authenticated)
--     api.list_product_reviews(product_id, limit, before_at, before_id, rating)   {summary, items, has_more, next}
--     api.list_product_questions(product_id, limit, before_at, before_id)         {items (with published answers), has_more, next}
--
-- WHO PUBLISHES WHAT (owner decision): a review, a question, a customer answer and a staff answer are PENDING until a moderator
-- publishes them. A seller's answer to a question about their own product and a seller's reply to their own published review
-- are shown at once (low risk; a moderator can still remove an answer). Nothing in the PRD marks staff content as pre-trusted,
-- so staff answers are moderated like the rest. A moderator may not moderate content they wrote.
--
-- AGGREGATE (C-78): a trigger on reviews.review recomputes the product's summary from its published rows whenever a row enters
-- or leaves `published`, in the same transaction, under a per-product advisory lock. It also writes rating_avg and rating_count
-- into catalog.listing_card (the table has no projector yet; the update touches nothing when the row is absent) and emits the
-- outbox event review.published / review.unpublished so a future projector can take over with no further migration.
-- search.product_doc holds no rating (C-44) and search.live_rows is not changed here: a rating on search cards is a later step.
--
-- Config (global, approved, in force), same reading rule as 0061 / 0068:
--   reviews.window_days   [TBD, client] days after delivery in which a review may be written. NO ROW = NO DEADLINE.
--
-- Error codes (SQLSTATE P0001, message = stable code): forbidden, invalid_input, not_found, not_delivered, already_reviewed,
-- window_closed, media_not_supported (review photos wait for an upload path), invalid_state, already_replied, own_content.
--
-- Privacy: review and question text is personal data. compliance.erase_user blanks title, body and media of the person's
-- reviews (the rating stays, anonymised) and replaces question and answer text with a placeholder; compliance.build_export
-- includes them.
set lock_timeout = '5s';

grant usage on schema reviews to r_reviews;
alter schema reviews owner to r_reviews;
grant usage on schema reviews to anon, authenticated;

-- =====================================================================================================================
-- Tables: DBSCHEMA section 18, verbatim
-- =====================================================================================================================
create table reviews.review (
  id uuid primary key,
  order_item_id uuid not null unique references oms.order_item(id),   -- one review per purchased item
  product_id uuid not null references catalog.product(id),
  seller_id uuid not null references parties.seller(id),
  customer_id uuid not null references identity.user_profile(user_id),
  rating smallint not null check (rating between 1 and 5),
  title text check (char_length(title) <= 120),
  body text check (char_length(body) <= 4000),
  language text not null default 'hi' check (language in ('hi','en','hinglish')),
  media_ids uuid[] not null default '{}',
  verified_purchase boolean not null default true,
  status text not null default 'pending'
    check (status in ('pending','published','rejected','removed')),
  moderation_reason text, moderated_by uuid, moderated_at timestamptz,
  helpful_count int not null default 0 check (helpful_count >= 0),
  seller_reply text, seller_replied_at timestamptz,
  version int not null default 0,
  created_at timestamptz not null default now()
);
create index on reviews.review (product_id, created_at desc) where status = 'published';
create index on reviews.review (seller_id) where status = 'published';
create index on reviews.review (customer_id);
create index on reviews.review (status, created_at) where status = 'pending';

create table reviews.question (
  id uuid primary key,
  product_id uuid not null references catalog.product(id),
  customer_id uuid not null references identity.user_profile(user_id),
  body text not null check (char_length(body) between 5 and 1000),
  status text not null default 'pending' check (status in ('pending','published','rejected','removed')),
  created_at timestamptz not null default now(), version int not null default 0
);
create index on reviews.question (product_id, created_at desc) where status = 'published';
create index on reviews.question (customer_id);
create index on reviews.question (status, created_at) where status = 'pending';     -- moderation queue (not in the spec; same pattern as review)

create table reviews.answer (
  id uuid primary key,
  question_id uuid not null references reviews.question(id),
  answered_by uuid not null references identity.user_profile(user_id),
  answerer_type text not null check (answerer_type in ('seller','customer','staff')),
  body text not null check (char_length(body) between 2 and 2000),
  status text not null default 'pending' check (status in ('pending','published','rejected','removed')),
  created_at timestamptz not null default now(), version int not null default 0
);
create index on reviews.answer (question_id, created_at) where status = 'published';
create index on reviews.answer (answered_by);
create index on reviews.answer (status, created_at) where status = 'pending';       -- moderation queue

-- the display aggregate (C-78): derived, rebuildable from reviews.review, never edited by a client
create table reviews.rating_summary (
  product_id   uuid primary key references catalog.product(id),
  review_count int  not null default 0 check (review_count >= 0),
  rating_sum   int  not null default 0 check (rating_sum >= 0),
  histogram    int[] not null default '{0,0,0,0,0}' check (cardinality(histogram) = 5),     -- index 1 = one star ... index 5 = five stars
  updated_at   timestamptz not null default now()
);

alter table reviews.review         enable row level security;
alter table reviews.question       enable row level security;
alter table reviews.answer         enable row level security;
alter table reviews.rating_summary enable row level security;

-- Policies as DBSCHEMA 18 says. No grant exists for anon: the public reads go through the api.list_* functions.
create policy public_reads_published on reviews.review for select to authenticated using (status = 'published');
create policy customer_reads_own     on reviews.review for select to authenticated using (customer_id = (select auth.uid()));
create policy seller_reads_own       on reviews.review for select to authenticated
  using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy moderator_reads        on reviews.review for select to authenticated using ((select api.has_permission('listings.moderate')));

create policy public_reads_published on reviews.question for select to authenticated using (status = 'published');
create policy customer_reads_own     on reviews.question for select to authenticated using (customer_id = (select auth.uid()));
create policy moderator_reads        on reviews.question for select to authenticated using ((select api.has_permission('listings.moderate')));

create policy public_reads_published on reviews.answer for select to authenticated using (status = 'published');
create policy author_reads_own       on reviews.answer for select to authenticated using (answered_by = (select auth.uid()));
create policy moderator_reads        on reviews.answer for select to authenticated using ((select api.has_permission('listings.moderate')));

create policy public_read on reviews.rating_summary for select to anon, authenticated using (true);

grant select on reviews.review, reviews.question, reviews.answer to authenticated;
grant select on reviews.rating_summary to anon, authenticated;

alter table reviews.review         owner to r_reviews;
alter table reviews.question       owner to r_reviews;
alter table reviews.answer         owner to r_reviews;
alter table reviews.rating_summary owner to r_reviews;

-- =====================================================================================================================
-- Helpers (internal: no EXECUTE for any client role)
-- =====================================================================================================================
-- reviews.window_days: null when unset or malformed (= no deadline)
create function reviews.window_days() returns int
language sql stable security definer set search_path = '' as $$
  select (c.value #>> '{}')::int
    from platform.config_value c
   where c.key = 'reviews.window_days' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[1-9][0-9]{0,4}$'
   order by lower(c.valid) desc, c.id desc limit 1
$$;

-- reviews.item_state(order_item, user): the ONE eligibility rule.
--   not_found (no such item, or it is not this user's: the two are not told apart) | not_delivered | already_reviewed |
--   window_closed | eligible
create function reviews.item_state(p_order_item_id uuid, p_user uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_customer uuid; v_placed timestamptz; v_delivered timestamptz; v_window int;
begin
  select o.customer_id, o.placed_at into v_customer, v_placed
    from oms.order_item oi join oms."order" o on o.id = oi.order_id
   where oi.id = p_order_item_id;
  if not found or v_customer is distinct from p_user then return 'not_found'; end if;
  -- the first delivered / picked-up event of any shipment carrying this item; occurred_at >= placed_at prunes partitions (C-62)
  select min(e.occurred_at) into v_delivered
    from oms.shipment_item si
    join oms.shipment_event e on e.shipment_id = si.shipment_id
   where si.order_item_id = p_order_item_id and e.to_status in ('delivered', 'picked_up_by_customer')
     and e.occurred_at >= v_placed;
  if v_delivered is null then return 'not_delivered'; end if;
  if exists (select 1 from reviews.review r where r.order_item_id = p_order_item_id) then return 'already_reviewed'; end if;
  v_window := reviews.window_days();
  if v_window is not null and now() > v_delivered + make_interval(days => v_window) then return 'window_closed'; end if;
  return 'eligible';
end $$;

create function reviews.audit(p_actor uuid, p_role text, p_action text, p_type text, p_id text, p_reason text, p_before jsonb, p_after jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (p_actor, p_role, p_action, p_type, p_id, p_reason, nullif(current_setting('app.request_id', true), ''), p_before, p_after);
end $$;

-- first word of the display name; null when the person has none (or was erased)
create function reviews.first_name(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select nullif(split_part(btrim(coalesce(p.display_name, '')), ' ', 1), '') from identity.user_profile p where p.user_id = p_user
$$;

-- =====================================================================================================================
-- The aggregate consumer (C-78)
-- =====================================================================================================================
create function reviews.tg_review_aggregate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_n int; v_sum int; v_hist int[];
begin
  if tg_op = 'INSERT' then
    if new.status <> 'published' then return null; end if;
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
create trigger review_aggregate after insert or update of status, rating on reviews.review
  for each row execute function reviews.tg_review_aggregate();

-- =====================================================================================================================
-- api.my_review_eligibility(product_id) -> {eligible, reason, order_item_id, review: {id, status, rating} | null}
--   reason (when not eligible): not_purchased | not_delivered | already_reviewed | window_closed
-- =====================================================================================================================
create function api.my_review_eligibility(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_item uuid; v_state text; v_best text := 'not_purchased'; v_best_item uuid; v_rank int := 0; v_r int; v_rev jsonb;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_product_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  for v_item in
    select oi.id from oms.order_item oi join oms."order" o on o.id = oi.order_id
     where o.customer_id = v_uid and oi.product_id = p_product_id order by o.placed_at desc, oi.id
  loop
    v_state := reviews.item_state(v_item, v_uid);
    v_r := case v_state when 'eligible' then 5 when 'window_closed' then 4 when 'already_reviewed' then 3 when 'not_delivered' then 2 else 1 end;
    if v_r > v_rank then v_rank := v_r; v_best := v_state; v_best_item := v_item; end if;
    exit when v_state = 'eligible';
  end loop;
  select jsonb_build_object('id', r.id, 'status', r.status, 'rating', r.rating) into v_rev
    from reviews.review r where r.customer_id = v_uid and r.product_id = p_product_id order by r.created_at desc limit 1;
  return jsonb_build_object('eligible', v_best = 'eligible',
                            'reason', case when v_best = 'eligible' then null else v_best end,
                            'order_item_id', case when v_best = 'eligible' then v_best_item end,
                            'review', v_rev);
end $$;

-- =====================================================================================================================
-- api.submit_review: always a verified purchase (there is no other path). Starts pending.
-- =====================================================================================================================
create function api.submit_review(p_order_item_id uuid, p_rating int, p_title text default null, p_body text default null,
                                  p_language text default 'hi', p_media_ids uuid[] default '{}')
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_body  text := nullif(btrim(coalesce(p_body, '')), '');
  v_state text; v_id uuid; v_product uuid; v_seller uuid;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_order_item_id is null or p_rating is null or p_rating not between 1 and 5
     or char_length(coalesce(v_title, '')) > 120 or char_length(coalesce(v_body, '')) > 4000
     or p_language is null or p_language not in ('hi', 'en', 'hinglish') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if cardinality(coalesce(p_media_ids, '{}'::uuid[])) > 0 then
    raise exception 'media_not_supported' using errcode = 'P0001';       -- known gap: no review-photo upload path yet (C-78)
  end if;
  -- serialise this customer's attempts on this item so a double click cannot reach the unique constraint
  perform pg_advisory_xact_lock(hashtextextended('reviews.submit:' || p_order_item_id::text, 0));
  v_state := reviews.item_state(p_order_item_id, v_uid);
  if v_state <> 'eligible' then raise exception '%', v_state using errcode = 'P0001'; end if;
  select oi.product_id, oi.seller_id into v_product, v_seller from oms.order_item oi where oi.id = p_order_item_id;
  insert into identity.user_profile (user_id) values (v_uid) on conflict (user_id) do nothing;     -- FK target (see submit_question)
  v_id := gen_random_uuid();
  insert into reviews.review (id, order_item_id, product_id, seller_id, customer_id, rating, title, body, language, verified_purchase, status)
  values (v_id, p_order_item_id, v_product, v_seller, v_uid, p_rating::smallint, v_title, v_body, p_language, true, 'pending');
  return jsonb_build_object('id', v_id, 'status', 'pending');
end $$;

-- =====================================================================================================================
-- Questions and answers
-- =====================================================================================================================
create function api.submit_question(p_product_id uuid, p_body text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_body text := btrim(coalesce(p_body, '')); v_id uuid;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_product_id is null or char_length(v_body) not between 5 and 1000 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not exists (select 1 from catalog.product p where p.id = p_product_id and p.status = 'published') then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  -- the asker needs a profile row for the foreign key (customers have none until they edit it)
  insert into identity.user_profile (user_id) values (v_uid) on conflict (user_id) do nothing;
  v_id := gen_random_uuid();
  insert into reviews.question (id, product_id, customer_id, body, status) values (v_id, p_product_id, v_uid, v_body, 'pending');
  return jsonb_build_object('id', v_id, 'status', 'pending');
end $$;

create function api.answer_question(p_question_id uuid, p_body text, p_answerer_type text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_body text := btrim(coalesce(p_body, '')); v_id uuid; v_status text;
  v_seller uuid;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_question_id is null or char_length(v_body) not between 2 and 2000
     or p_answerer_type is null or p_answerer_type not in ('seller', 'customer', 'staff') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  -- only a published question can be answered
  select p.seller_id into v_seller
    from reviews.question q join catalog.product p on p.id = q.product_id
   where q.id = p_question_id and q.status = 'published';
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_answerer_type = 'seller' then
    if v_seller <> all (coalesce((select api.current_seller_ids()), '{}'::uuid[])) or cardinality(coalesce((select api.current_seller_ids()), '{}'::uuid[])) = 0 then
      raise exception 'forbidden' using errcode = 'P0001';
    end if;
    v_status := 'published';                                   -- a seller answering about their own product: shown at once
  elsif p_answerer_type = 'staff' then
    if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
    v_status := 'pending';                                      -- the PRD does not mark staff content as pre-trusted (C-78)
  else
    v_status := 'pending';
  end if;
  insert into identity.user_profile (user_id) values (v_uid) on conflict (user_id) do nothing;
  v_id := gen_random_uuid();
  insert into reviews.answer (id, question_id, answered_by, answerer_type, body, status)
  values (v_id, p_question_id, v_uid, p_answerer_type, v_body, v_status);
  return jsonb_build_object('id', v_id, 'status', v_status);
end $$;

-- =====================================================================================================================
-- Seller side
-- =====================================================================================================================
create function api.seller_reply_review(p_review_id uuid, p_reply text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_reply text := btrim(coalesce(p_reply, '')); r reviews.review%rowtype;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_review_id is null or char_length(v_reply) not between 2 and 2000 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from reviews.review where id = p_review_id for update;
  -- another seller's review is "not found", not "forbidden": the id is not confirmed to exist
  if not found or r.seller_id <> all (coalesce((select api.current_seller_ids()), '{}'::uuid[]))
     or cardinality(coalesce((select api.current_seller_ids()), '{}'::uuid[])) = 0 then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if r.status <> 'published' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if r.seller_reply is not null then raise exception 'already_replied' using errcode = 'P0001'; end if;
  update reviews.review set seller_reply = v_reply, seller_replied_at = now(), version = version + 1 where id = r.id;
  return jsonb_build_object('id', r.id, 'seller_reply', v_reply);
end $$;

create function api.seller_reviews(p_limit int default 25, p_after jsonb default null, p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ids uuid[] := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
  v_limit int; v_ts timestamptz; v_id uuid; v_items jsonb; v_n int;
begin
  if (select auth.uid()) is null or cardinality(v_ids) = 0 then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_limit is null or p_limit < 1 or (p_status is not null and p_status not in ('pending', 'published', 'rejected', 'removed')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin v_ts := (p_after ->> 'created_at')::timestamptz; v_id := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_ts is null or v_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  with page as (
    select r.* from reviews.review r
     where r.seller_id = any (v_ids) and (p_status is null or r.status = p_status)
       and (p_after is null or (r.created_at, r.id) < (v_ts, v_id))
     order by r.created_at desc, r.id desc limit v_limit + 1
  ), shown as (select * from page order by created_at desc, id desc limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'product_id', s.product_id, 'product_title', p.title, 'rating', s.rating, 'title', s.title, 'body', s.body,
           'language', s.language, 'status', s.status, 'created_at', s.created_at, 'seller_reply', s.seller_reply,
           'seller_replied_at', s.seller_replied_at, 'reviewer', reviews.first_name(s.customer_id))
           order by s.created_at desc, s.id desc), '[]'::jsonb),
         (select count(*) from page)
    into v_items, v_n
    from shown s join catalog.product p on p.id = s.product_id;
  return jsonb_build_object('items', v_items,
    'next', case when v_n > v_limit then jsonb_build_object('created_at', v_items -> (v_limit - 1) ->> 'created_at', 'id', v_items -> (v_limit - 1) ->> 'id') end);
end $$;

create function api.seller_questions(p_limit int default 25, p_after jsonb default null, p_unanswered_only boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ids uuid[] := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
  v_limit int; v_ts timestamptz; v_id uuid; v_items jsonb; v_n int;
begin
  if (select auth.uid()) is null or cardinality(v_ids) = 0 then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin v_ts := (p_after ->> 'created_at')::timestamptz; v_id := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_ts is null or v_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  with page as (
    select q.id, q.product_id, q.body, q.created_at, p.title as product_title,
           (select count(*)::int from reviews.answer a where a.question_id = q.id and a.status = 'published') as answers
      from reviews.question q join catalog.product p on p.id = q.product_id
     where p.seller_id = any (v_ids) and q.status = 'published'
       and (not coalesce(p_unanswered_only, false) or not exists (select 1 from reviews.answer a where a.question_id = q.id and a.status = 'published'))
       and (p_after is null or (q.created_at, q.id) < (v_ts, v_id))
     order by q.created_at desc, q.id desc limit v_limit + 1
  ), shown as (select * from page order by created_at desc, id desc limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'product_id', s.product_id, 'product_title', s.product_title,
           'body', s.body, 'created_at', s.created_at, 'answers', s.answers) order by s.created_at desc, s.id desc), '[]'::jsonb),
         (select count(*) from page)
    into v_items, v_n from shown s;
  return jsonb_build_object('items', v_items,
    'next', case when v_n > v_limit then jsonb_build_object('created_at', v_items -> (v_limit - 1) ->> 'created_at', 'id', v_items -> (v_limit - 1) ->> 'id') end);
end $$;

-- =====================================================================================================================
-- Moderation (listings.moderate, AAL2 through api.has_permission)
-- =====================================================================================================================
create function api.review_moderation_queue(p_kind text default 'review', p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int; v_ts timestamptz; v_id uuid; v_items jsonb; v_n int; v_total int;
begin
  if (select auth.uid()) is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_kind is null or p_kind not in ('review', 'question', 'answer') or p_limit is null or p_limit < 1 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin v_ts := (p_after ->> 'created_at')::timestamptz; v_id := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_ts is null or v_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;

  if p_kind = 'review' then
    select count(*)::int into v_total from reviews.review where status = 'pending';
    with page as (
      select r.* from reviews.review r where r.status = 'pending' and (p_after is null or (r.created_at, r.id) > (v_ts, v_id))
       order by r.created_at asc, r.id asc limit v_limit + 1
    ), shown as (select * from page order by created_at asc, id asc limit v_limit)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', s.id, 'product_id', s.product_id, 'product_title', p.title, 'seller_id', s.seller_id, 'rating', s.rating,
             'title', s.title, 'body', s.body, 'language', s.language, 'verified_purchase', s.verified_purchase,
             'media_count', cardinality(s.media_ids), 'reviewer', reviews.first_name(s.customer_id), 'created_at', s.created_at,
             'own_content', s.customer_id = (select auth.uid())) order by s.created_at asc, s.id asc), '[]'::jsonb),
           (select count(*) from page)
      into v_items, v_n from shown s join catalog.product p on p.id = s.product_id;
  elsif p_kind = 'question' then
    select count(*)::int into v_total from reviews.question where status = 'pending';
    with page as (
      select q.* from reviews.question q where q.status = 'pending' and (p_after is null or (q.created_at, q.id) > (v_ts, v_id))
       order by q.created_at asc, q.id asc limit v_limit + 1
    ), shown as (select * from page order by created_at asc, id asc limit v_limit)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', s.id, 'product_id', s.product_id, 'product_title', p.title, 'body', s.body,
             'asker', reviews.first_name(s.customer_id), 'created_at', s.created_at,
             'own_content', s.customer_id = (select auth.uid())) order by s.created_at asc, s.id asc), '[]'::jsonb),
           (select count(*) from page)
      into v_items, v_n from shown s join catalog.product p on p.id = s.product_id;
  else
    select count(*)::int into v_total from reviews.answer where status = 'pending';
    with page as (
      select a.* from reviews.answer a where a.status = 'pending' and (p_after is null or (a.created_at, a.id) > (v_ts, v_id))
       order by a.created_at asc, a.id asc limit v_limit + 1
    ), shown as (select * from page order by created_at asc, id asc limit v_limit)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', s.id, 'question_id', s.question_id, 'question', q.body, 'product_id', q.product_id, 'product_title', p.title,
             'answerer_type', s.answerer_type, 'body', s.body, 'created_at', s.created_at,
             'own_content', s.answered_by = (select auth.uid())) order by s.created_at asc, s.id asc), '[]'::jsonb),
           (select count(*) from page)
      into v_items, v_n from shown s join reviews.question q on q.id = s.question_id join catalog.product p on p.id = q.product_id;
  end if;
  return jsonb_build_object('kind', p_kind, 'total', v_total, 'items', v_items,
    'next', case when v_n > v_limit then jsonb_build_object('created_at', v_items -> (v_limit - 1) ->> 'created_at', 'id', v_items -> (v_limit - 1) ->> 'id') end);
end $$;

-- api.review_moderate(kind, id, action, reason) -> {kind, id, status}
--   publish: pending -> published                  reject: pending -> rejected (reason required)
--   remove:  published -> removed (reason required)
-- A moderator may not act on content they wrote. The decision is audited with the reason.
create function api.review_moderate(p_kind text, p_id uuid, p_action text, p_reason text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_status text; v_author uuid; v_to text;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_kind is null or p_kind not in ('review', 'question', 'answer') or p_id is null
     or p_action is null or p_action not in ('publish', 'reject', 'remove')
     or (p_action in ('reject', 'remove') and (v_reason is null or char_length(v_reason) < 3 or char_length(v_reason) > 500)) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_kind = 'review' then
    select r.status, r.customer_id into v_status, v_author from reviews.review r where r.id = p_id for update;
  elsif p_kind = 'question' then
    select q.status, q.customer_id into v_status, v_author from reviews.question q where q.id = p_id for update;
  else
    select a.status, a.answered_by into v_status, v_author from reviews.answer a where a.id = p_id for update;
  end if;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_author = v_uid then raise exception 'own_content' using errcode = 'P0001'; end if;
  v_to := case p_action when 'publish' then 'published' when 'reject' then 'rejected' else 'removed' end;
  if not ((p_action in ('publish', 'reject') and v_status = 'pending') or (p_action = 'remove' and v_status = 'published')) then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if p_kind = 'review' then
    update reviews.review set status = v_to, moderation_reason = v_reason, moderated_by = v_uid, moderated_at = now(), version = version + 1 where id = p_id;
  elsif p_kind = 'question' then
    update reviews.question set status = v_to, version = version + 1 where id = p_id;
  else
    update reviews.answer set status = v_to, version = version + 1 where id = p_id;
  end if;
  perform reviews.audit(v_uid, 'staff', 'reviews.' || p_kind || '.' || p_action, 'reviews.' || p_kind, p_id::text, v_reason,
                        jsonb_build_object('status', v_status), jsonb_build_object('status', v_to));
  return jsonb_build_object('kind', p_kind, 'id', p_id, 'status', v_to);
end $$;

-- =====================================================================================================================
-- Public reads
-- =====================================================================================================================
-- {summary: {count, average, histogram[1..5 stars]}, items: [...], has_more, next}. Every published rating counts and shows:
-- there is no filter that hides low ratings (PRD section 8). `p_rating` narrows the LIST only, never the summary.
create function api.list_product_reviews(p_product_id uuid, p_limit int default 10, p_before_at timestamptz default null,
                                         p_before_id uuid default null, p_rating int default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int; v_items jsonb; v_n int; v_sum jsonb;
begin
  if p_product_id is null or p_limit is null or p_limit < 1 or (p_before_at is null) <> (p_before_id is null)
     or (p_rating is not null and p_rating not between 1 and 5) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, 30);
  select jsonb_build_object('count', s.review_count,
           'average', case when s.review_count = 0 then null else round(s.rating_sum::numeric / s.review_count, 2) end,
           'histogram', to_jsonb(s.histogram))
    into v_sum from reviews.rating_summary s where s.product_id = p_product_id;
  v_sum := coalesce(v_sum, jsonb_build_object('count', 0, 'average', null, 'histogram', jsonb_build_array(0, 0, 0, 0, 0)));

  with page as (
    select r.* from reviews.review r
     where r.product_id = p_product_id and r.status = 'published' and (p_rating is null or r.rating = p_rating)
       and (p_before_at is null or (r.created_at, r.id) < (p_before_at, p_before_id))
     order by r.created_at desc, r.id desc limit v_limit + 1
  ), shown as (select * from page order by created_at desc, id desc limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'rating', s.rating, 'title', s.title, 'body', s.body, 'language', s.language,
           'verified_purchase', s.verified_purchase, 'reviewer', reviews.first_name(s.customer_id), 'created_at', s.created_at,
           'helpful_count', s.helpful_count, 'seller_reply', s.seller_reply, 'seller_replied_at', s.seller_replied_at)
           order by s.created_at desc, s.id desc), '[]'::jsonb),
         (select count(*) from page)
    into v_items, v_n from shown s;
  return jsonb_build_object('summary', v_sum, 'items', v_items, 'has_more', v_n > v_limit,
    'next', case when v_n > v_limit then jsonb_build_object('before_at', v_items -> (v_limit - 1) ->> 'created_at', 'before_id', v_items -> (v_limit - 1) ->> 'id') end);
end $$;

create function api.list_product_questions(p_product_id uuid, p_limit int default 10, p_before_at timestamptz default null,
                                           p_before_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int; v_items jsonb; v_n int;
begin
  if p_product_id is null or p_limit is null or p_limit < 1 or (p_before_at is null) <> (p_before_id is null) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, 30);
  with page as (
    select q.* from reviews.question q
     where q.product_id = p_product_id and q.status = 'published'
       and (p_before_at is null or (q.created_at, q.id) < (p_before_at, p_before_id))
     order by q.created_at desc, q.id desc limit v_limit + 1
  ), shown as (select * from page order by created_at desc, id desc limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'body', s.body, 'asker', reviews.first_name(s.customer_id), 'created_at', s.created_at,
           'answers', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'body', a.body, 'answerer_type', a.answerer_type,
                                   'created_at', a.created_at) order by a.created_at, a.id)
                                  from reviews.answer a where a.question_id = s.id and a.status = 'published'), '[]'::jsonb))
           order by s.created_at desc, s.id desc), '[]'::jsonb),
         (select count(*) from page)
    into v_items, v_n from shown s;
  return jsonb_build_object('items', v_items, 'has_more', v_n > v_limit,
    'next', case when v_n > v_limit then jsonb_build_object('before_at', v_items -> (v_limit - 1) ->> 'created_at', 'before_id', v_items -> (v_limit - 1) ->> 'id') end);
end $$;

-- =====================================================================================================================
-- Ownership and privileges
-- =====================================================================================================================
revoke all on function reviews.window_days(), reviews.item_state(uuid, uuid), reviews.first_name(uuid),
  reviews.audit(uuid, text, text, text, text, text, jsonb, jsonb), reviews.tg_review_aggregate()
  from public, anon, authenticated, service_role;

revoke all on function api.my_review_eligibility(uuid), api.submit_review(uuid, int, text, text, text, uuid[]),
  api.submit_question(uuid, text), api.answer_question(uuid, text, text), api.seller_reply_review(uuid, text),
  api.seller_reviews(int, jsonb, text), api.seller_questions(int, jsonb, boolean),
  api.review_moderation_queue(text, int, jsonb), api.review_moderate(text, uuid, text, text),
  api.list_product_reviews(uuid, int, timestamptz, uuid, int), api.list_product_questions(uuid, int, timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function api.my_review_eligibility(uuid), api.submit_review(uuid, int, text, text, text, uuid[]),
  api.submit_question(uuid, text), api.answer_question(uuid, text, text), api.seller_reply_review(uuid, text),
  api.seller_reviews(int, jsonb, text), api.seller_questions(int, jsonb, boolean),
  api.review_moderation_queue(text, int, jsonb), api.review_moderate(text, uuid, text, text) to authenticated;
grant execute on function api.list_product_reviews(uuid, int, timestamptz, uuid, int), api.list_product_questions(uuid, int, timestamptz, uuid)
  to anon, authenticated;

-- =====================================================================================================================
-- Privacy centre hooks (0064, as replaced by 0068). Same signature, owner and grants; each function is the 0068 text with
-- statements ADDED, none removed: build_export gains reviews, questions, answers; erase_user anonymises them.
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
                    'is_default', a.id = cp.default_address_id) order by a.name, a.id)
                  from parties.customer_address a
                  left join parties.customer_profile cp on cp.user_id = a.user_id
                 where a.user_id = v_r.user_id and a.deleted_at is null), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
                    'order_no', o.order_no, 'status', o.status, 'payment_method', o.payment_method, 'placed_at', o.placed_at,
                    'ship_to', o.ship_to - 'address_id',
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

  -- 1. saved addresses and the default pointer (orders keep their own ship_to snapshot)
  delete from parties.customer_address where user_id = v_r.user_id;
  update parties.customer_profile set default_address_id = null, marketing_opt_in = false where user_id = v_r.user_id;
  -- 2. marketing and other consents: a withdrawal row for every purpose still granted (the ledger itself is kept)
  insert into compliance.consent_record (user_id, purpose, status, channel, source, proof)
  select c.user_id, c.purpose, 'withdrawn', 'erasure', 'system', jsonb_build_object('erasure_request', v_r.id)
    from compliance.consent_current c where c.user_id = v_r.user_id and c.status = 'granted';
  -- 2b. the saved list (wishlist)
  delete from growth.wishlist_item where user_id = v_r.user_id;
  -- 2c. reviews, questions, answers: the words go, the rating stays (anonymised: the profile below becomes a tombstone).
  --     Rows are updated, not deleted, so the product's published aggregate is unchanged and a seller reply stays attached to
  --     a rating. A placeholder keeps the length checks of the question and answer tables satisfied.
  update reviews.review set title = null, body = null, media_ids = '{}', version = version + 1
   where customer_id = v_r.user_id and (title is not null or body is not null or cardinality(media_ids) > 0);
  update reviews.question set body = '[removed]', version = version + 1 where customer_id = v_r.user_id and body <> '[removed]';
  update reviews.answer set body = '[removed]', version = version + 1 where answered_by = v_r.user_id and body <> '[removed]';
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
