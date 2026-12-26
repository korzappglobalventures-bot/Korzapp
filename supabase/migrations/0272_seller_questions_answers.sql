-- 0272_seller_questions_answers.sql (C-272, owner decision 20 of 2026-12-26, class B): api.seller_questions also returns the published answers of each question,
-- so the seller sees what was already answered (their own answer, a customer's or staff's) under the question.
--   * The 0093 text of api.seller_questions with ONE added key per item: `answer_items`, up to 10 published answers, oldest first:
--     {id, body, answered_at, answerer_type, answered_by_name}. answered_by_name is the FIRST WORD of the answerer's display name, null for staff (shown as
--     "Korzapp" by the screen) and null when the person has no name. No user id is returned.
--   * The existing key `answers` stays the COUNT of published answers (0077 and its pgTAP rely on it; the plan said "answers" for the list, which would have
--     changed the type of a key already in use: logged in DBSCHEMA C-272).
--   * Scope and refusals are unchanged: only the shop's own published questions (parties.seller_ids_full), a delivery-agent-only user gets `forbidden`.
--   * Editing an answer stays out of scope.
set lock_timeout = '5s';

create or replace function api.seller_questions(p_limit int default 25, p_after jsonb default null, p_unanswered_only boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ids uuid[] := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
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
           'body', s.body, 'created_at', s.created_at, 'answers', s.answers,
           'answer_items', coalesce((
             select jsonb_agg(jsonb_build_object('id', x.id, 'body', x.body, 'answered_at', x.created_at, 'answerer_type', x.answerer_type,
                                                 'answered_by_name', x.first_name) order by x.created_at, x.id)
               from (select a.id, a.body, a.created_at, a.answerer_type,
                            case when a.answerer_type = 'staff' then null
                                 else nullif(split_part(btrim(coalesce(u.display_name, '')), ' ', 1), '') end as first_name
                       from reviews.answer a left join identity.user_profile u on u.user_id = a.answered_by
                      where a.question_id = s.id and a.status = 'published'
                      order by a.created_at, a.id limit 10) x), '[]'::jsonb))
           order by s.created_at desc, s.id desc), '[]'::jsonb),
         (select count(*) from page)
    into v_items, v_n from shown s;
  return jsonb_build_object('items', v_items,
    'next', case when v_n > v_limit then jsonb_build_object('created_at', v_items -> (v_limit - 1) ->> 'created_at', 'id', v_items -> (v_limit - 1) ->> 'id') end);
end $$;
