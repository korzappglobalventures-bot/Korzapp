-- 0086_support_followups
-- Source: docs/DBSCHEMA.md 29.1 C-88; closes the gaps (a) and (b) logged in C-79. Depends on 0076 (support tickets) and 0077 (reviews).
--
-- Two read RPCs, nothing else changes (no table, no existing function):
--   api.review_moderation_published(kind, limit, after)  published reviews | questions | answers, newest first (listings.moderate)
--   api.support_staff()                                   active platform staff who can work tickets, for the assignee picker
-- Both are SECURITY DEFINER with an empty search_path, granted to `authenticated` only, and go through api.has_permission, so a
-- platform permission needs an AAL2 token (C-33).
set lock_timeout = '5s';

-- ===== api.review_moderation_published(kind, limit, after) -> {kind, total, items, next} =====
-- Same shape as api.review_moderation_queue (0077) but status = 'published' and newest first, so a moderator can reach `remove`
-- (api.review_moderate: published -> removed, reason required). Keyset (created_at, id) descending; `next` is the last shown row.
-- Rejected, removed and pending rows are never listed.
create function api.review_moderation_published(p_kind text default 'review', p_limit int default 25, p_after jsonb default null) returns jsonb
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
    select count(*)::int into v_total from reviews.review where status = 'published';
    with page as (
      select r.* from reviews.review r where r.status = 'published' and (p_after is null or (r.created_at, r.id) < (v_ts, v_id))
       order by r.created_at desc, r.id desc limit v_limit + 1
    ), shown as (select * from page order by created_at desc, id desc limit v_limit)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', s.id, 'product_id', s.product_id, 'product_title', p.title, 'seller_id', s.seller_id, 'rating', s.rating,
             'title', s.title, 'body', s.body, 'language', s.language, 'verified_purchase', s.verified_purchase,
             'media_count', cardinality(s.media_ids), 'reviewer', reviews.first_name(s.customer_id), 'created_at', s.created_at,
             'own_content', s.customer_id = (select auth.uid())) order by s.created_at desc, s.id desc), '[]'::jsonb),
           (select count(*) from page)
      into v_items, v_n from shown s join catalog.product p on p.id = s.product_id;
  elsif p_kind = 'question' then
    select count(*)::int into v_total from reviews.question where status = 'published';
    with page as (
      select q.* from reviews.question q where q.status = 'published' and (p_after is null or (q.created_at, q.id) < (v_ts, v_id))
       order by q.created_at desc, q.id desc limit v_limit + 1
    ), shown as (select * from page order by created_at desc, id desc limit v_limit)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', s.id, 'product_id', s.product_id, 'product_title', p.title, 'body', s.body,
             'asker', reviews.first_name(s.customer_id), 'created_at', s.created_at,
             'own_content', s.customer_id = (select auth.uid())) order by s.created_at desc, s.id desc), '[]'::jsonb),
           (select count(*) from page)
      into v_items, v_n from shown s join catalog.product p on p.id = s.product_id;
  else
    select count(*)::int into v_total from reviews.answer where status = 'published';
    with page as (
      select a.* from reviews.answer a where a.status = 'published' and (p_after is null or (a.created_at, a.id) < (v_ts, v_id))
       order by a.created_at desc, a.id desc limit v_limit + 1
    ), shown as (select * from page order by created_at desc, id desc limit v_limit)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', s.id, 'question_id', s.question_id, 'question', q.body, 'product_id', q.product_id, 'product_title', p.title,
             'answerer_type', s.answerer_type, 'body', s.body, 'created_at', s.created_at,
             'own_content', s.answered_by = (select auth.uid())) order by s.created_at desc, s.id desc), '[]'::jsonb),
           (select count(*) from page)
      into v_items, v_n from shown s join reviews.question q on q.id = s.question_id join catalog.product p on p.id = q.product_id;
  end if;
  return jsonb_build_object('kind', p_kind, 'total', v_total, 'items', v_items,
    'next', case when v_n > v_limit then jsonb_build_object('created_at', v_items -> (v_limit - 1) ->> 'created_at', 'id', v_items -> (v_limit - 1) ->> 'id') end);
end $$;

-- ===== api.support_staff() -> [{id, name}] =====
-- Who a ticket can be assigned to. Mirrors support.user_can_manage_tickets (the check api.assign_ticket applies to the assignee):
-- an unrevoked user_role or an active PLATFORM staff_membership whose role holds tickets.manage, and an active profile. Suspended,
-- invited or removed members and revoked roles are left out. `name` is the profile display name only (null when unset; the screen
-- shows a fallback): no email and no phone leave this function. Capped at 200 rows, ordered by name then id.
create function api.support_staff() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_out jsonb;
begin
  if (select auth.uid()) is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if not (select api.has_permission('tickets.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  with staff as (
    select ur.user_id from identity.user_role ur join identity.permission p on p.role_id = ur.role_id
     where ur.revoked_at is null and p.code = 'tickets.manage'
    union
    select sm.user_id from identity.staff_membership sm join identity.permission p on p.role_id = sm.role_id
     where sm.status = 'active' and sm.org_scope = 'platform' and p.code = 'tickets.manage'
  ), listed as (
    select s.user_id, nullif(btrim(coalesce(up.display_name, '')), '') as name
      from staff s join identity.user_profile up on up.user_id = s.user_id
     where up.status = 'active'
     order by 2 nulls last, 1 limit 200
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', l.user_id, 'name', l.name) order by l.name nulls last, l.user_id), '[]'::jsonb)
    into v_out from listed l;
  return v_out;
end $$;

revoke all on function api.review_moderation_published(text, int, jsonb), api.support_staff() from public, anon, authenticated, service_role;
grant execute on function api.review_moderation_published(text, int, jsonb), api.support_staff() to authenticated;
