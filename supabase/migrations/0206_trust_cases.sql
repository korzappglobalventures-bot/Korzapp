-- 0206_trust_cases
-- Source: docs/03-PRD.md 4.3 (Trust and safety: fraud and COD-abuse queues with reason codes, fake-review queue), 5.3 (COD risk gate), docs/DBSCHEMA.md 29.1 (C-206).
-- Depends on 0004 (api.has_permission), 0005 (fraud.review: ops_admin and super_admin), 0011 (oms.order), 0077 (reviews.review), 0121 (returns.return_request),
-- 0186 (erase_user text, replaced below with ONE added step).
--
-- Replaces the UI-only mock of the admin Trust and safety desk. A staff member opens a case against a customer, sets a risk level, and can flag it, FREEZE
-- COD for that customer, SUSPEND that customer's reviews, lift either, or dismiss the case. Every action needs a note of 3..500 characters and is audited.
--   parties.trust_case          one row per case (status open, flagged, dismissed; the two freezes are separate switches, so both can be on)
--   parties.trust_case_event    the history of a case (what was done, the note, who, when)
-- THE EFFECTS ARE REAL AND ENFORCED IN THE DATABASE, not in a screen:
--   * COD freeze: a BEFORE INSERT trigger on oms."order" refuses a cod order of a frozen customer with 'cod_frozen' (prepaid is untouched).
--   * Reviews suspended: a trigger on reviews.review refuses a new review, and a change of the rating, title or body, with 'reviews_suspended'.
--     Blanking the words (erasure) and moderation status changes still work.
--   * Dismiss lifts both. A dismissed case is final; a new problem is a new case (one live case per customer and type).
-- Cases are opened BY STAFF ONLY. NOTHING is detected automatically: what counts as "abuse" (how many refused orders, which window) is a business value
-- [TBD, client] and no threshold is invented. The case page shows real counts about the customer so the person deciding can look.
-- Not built: linked accounts, device or IP signals (not stored anywhere), automatic cases, a notice to the customer.
--   api.trust_find_customer(phone)                          exact phone -> {found, customer_id, name, phone (masked), live_cases} (audit row, also when not found)
--   api.trust_open_case(customer, type, risk, note)         opens a case
--   api.trust_act(case, action, note, expected_version)     flag | freeze_cod | lift_cod | suspend_reviews | lift_reviews | dismiss
--   api.trust_cases_list(status, type, limit, after)        keyset list
--   api.trust_case_detail(case)                             one case with customer facts and history (audit row)
-- Gate: fraud.review (AAL2 through api.has_permission). Error codes (P0001): not_authenticated, forbidden, invalid_input, not_found, note_required,
-- case_exists, invalid_state, stale_version, own_account.
set lock_timeout = '5s';

create sequence parties.trust_case_no_seq;

create table parties.trust_case (
  id                uuid        primary key default gen_random_uuid(),
  case_no           text        not null unique,
  type              text        not null check (type in ('cod_abuse', 'return_abuse', 'fake_review', 'other')),
  customer_id       uuid        not null,                  -- identity.user_profile(user_id); no FK, so an erased profile never blocks anything
  risk_level        text        not null default 'medium' check (risk_level in ('low', 'medium', 'high')),
  status            text        not null default 'open' check (status in ('open', 'flagged', 'dismissed')),
  cod_frozen        boolean     not null default false,
  reviews_suspended boolean     not null default false,
  opened_by         uuid        not null,
  opened_at         timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  version           int         not null default 1,
  check (status <> 'dismissed' or (not cod_frozen and not reviews_suspended))
);
create unique index trust_case_one_live on parties.trust_case (customer_id, type) where status <> 'dismissed';
create index trust_case_effects on parties.trust_case (customer_id) where cod_frozen or reviews_suspended;
create index trust_case_list on parties.trust_case (opened_at desc, id desc);
alter table parties.trust_case enable row level security;      -- no policy and no grant: RPCs only

create table parties.trust_case_event (
  id         uuid        primary key default gen_random_uuid(),
  case_id    uuid        not null references parties.trust_case (id),
  kind       text        not null check (kind in ('opened', 'flagged', 'cod_frozen', 'cod_lifted', 'reviews_suspended', 'reviews_lifted', 'dismissed')),
  note       text        not null check (char_length(note) between 1 and 500),
  actor_id   uuid        not null,
  created_at timestamptz not null default now()
);
create index trust_case_event_case on parties.trust_case_event (case_id, created_at, id);
alter table parties.trust_case_event enable row level security;
alter table parties.trust_case owner to r_parties;
alter table parties.trust_case_event owner to r_parties;

-- ===== enforcement =====
create function parties.trust_cod_frozen(p_customer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from parties.trust_case c where c.customer_id = p_customer and c.cod_frozen)
$$;
create function parties.trust_reviews_suspended(p_customer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from parties.trust_case c where c.customer_id = p_customer and c.reviews_suspended)
$$;

create function parties.tg_trust_cod_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.payment_method = 'cod' and parties.trust_cod_frozen(new.customer_id) then
    raise exception 'cod_frozen' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger trust_cod_guard before insert on oms."order" for each row execute function parties.tg_trust_cod_guard();

create function parties.tg_trust_review_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if parties.trust_reviews_suspended(new.customer_id) and (
       tg_op = 'INSERT'
       or new.rating is distinct from old.rating
       or (new.body is not null and new.body is distinct from old.body)
       or (new.title is not null and new.title is distinct from old.title)) then
    raise exception 'reviews_suspended' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger trust_review_guard before insert or update of rating, title, body on reviews.review
  for each row execute function parties.tg_trust_review_guard();

-- ===== helpers =====
create function parties.trust_actor() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('fraud.review')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return v_uid;
end $$;

create function parties.trust_mask_phone(p_phone text) returns text
language sql immutable set search_path = '' as $$
  select case when p_phone is null or char_length(p_phone) < 2 then null else '••••••••' || right(p_phone, 2) end
$$;

create function parties.trust_case_json(c parties.trust_case) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'case_no', c.case_no, 'type', c.type, 'risk_level', c.risk_level, 'status', c.status,
           'cod_frozen', c.cod_frozen, 'reviews_suspended', c.reviews_suspended, 'version', c.version, 'opened_at', c.opened_at,
           'customer_id', c.customer_id,
           'customer_name', (select p.display_name from identity.user_profile p where p.user_id = c.customer_id),
           'customer_phone', parties.trust_mask_phone((select p.phone_e164 from identity.user_profile p where p.user_id = c.customer_id)))
$$;

create function parties.strip_trust_personal_data(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update parties.trust_case_event set note = '[removed]'
   where case_id in (select id from parties.trust_case where customer_id = p_user) and note <> '[removed]';
end $$;

-- ===== find a customer by exact phone =====
create function api.trust_find_customer(p_phone text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.trust_actor(); v_digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'); v_e164 text; p record;
begin
  if v_digits ~ '^[6-9][0-9]{9}$' then v_e164 := '+91' || v_digits;
  elsif v_digits ~ '^91[6-9][0-9]{9}$' then v_e164 := '+' || v_digits;
  else raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select u.user_id, u.display_name, u.phone_e164 into p
    from identity.user_profile u
    join parties.customer_profile cp on cp.user_id = u.user_id
   where u.phone_e164 = v_e164 and u.status is distinct from 'erased';
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'trust.customer_lookup', 'identity.user_profile', coalesce(p.user_id::text, '-'), nullif(current_setting('app.request_id', true), ''),
          null, jsonb_build_object('found', p.user_id is not null));
  if p.user_id is null then return jsonb_build_object('found', false); end if;      -- an answer, not an error, so the audit row above is kept
  return jsonb_build_object('found', true, 'customer_id', p.user_id, 'name', p.display_name, 'phone', parties.trust_mask_phone(p.phone_e164),
    'live_cases', (select count(*) from parties.trust_case c where c.customer_id = p.user_id and c.status <> 'dismissed'));
end $$;

-- ===== open =====
create function api.trust_open_case(p_customer_id uuid, p_type text, p_risk_level text, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.trust_actor(); v_note text := btrim(coalesce(p_note, '')); c parties.trust_case%rowtype;
begin
  if p_customer_id is null or p_type is null or p_type not in ('cod_abuse', 'return_abuse', 'fake_review', 'other')
     or coalesce(p_risk_level, 'medium') not in ('low', 'medium', 'high') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if char_length(v_note) not between 3 and 500 then raise exception 'note_required' using errcode = 'P0001'; end if;
  if p_customer_id = v_uid then raise exception 'own_account' using errcode = 'P0001'; end if;
  if not exists (select 1 from parties.customer_profile cp where cp.user_id = p_customer_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  begin
    insert into parties.trust_case (case_no, type, customer_id, risk_level, opened_by)
    values ('TC-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYY') || '-' || lpad(nextval('parties.trust_case_no_seq')::text, 4, '0'),
            p_type, p_customer_id, coalesce(p_risk_level, 'medium'), v_uid)
    returning * into c;
  exception when unique_violation then raise exception 'case_exists' using errcode = 'P0001';
  end;
  insert into parties.trust_case_event (case_id, kind, note, actor_id) values (c.id, 'opened', v_note, v_uid);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'parties.trust_case.open', 'parties.trust_case', c.id::text, nullif(current_setting('app.request_id', true), ''), null,
          jsonb_build_object('case_no', c.case_no, 'type', c.type, 'risk_level', c.risk_level));
  return parties.trust_case_json(c);
end $$;

-- ===== act =====
create function api.trust_act(p_id uuid, p_action text, p_note text, p_expected_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := parties.trust_actor(); v_note text := btrim(coalesce(p_note, '')); c parties.trust_case%rowtype; o parties.trust_case%rowtype;
  v_kinds text[] := '{}'; k text;
begin
  if p_id is null or p_action is null or p_action not in ('flag', 'freeze_cod', 'lift_cod', 'suspend_reviews', 'lift_reviews', 'dismiss') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if char_length(v_note) not between 3 and 500 then raise exception 'note_required' using errcode = 'P0001'; end if;
  select * into c from parties.trust_case where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_expected_version is null or c.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if c.status = 'dismissed' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  o := c;
  if p_action = 'flag' then
    if c.status = 'flagged' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    c.status := 'flagged'; v_kinds := array['flagged'];
  elsif p_action = 'freeze_cod' then
    if c.cod_frozen then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    c.cod_frozen := true; c.status := 'flagged'; v_kinds := array['cod_frozen'];
  elsif p_action = 'lift_cod' then
    if not c.cod_frozen then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    c.cod_frozen := false; v_kinds := array['cod_lifted'];
  elsif p_action = 'suspend_reviews' then
    if c.reviews_suspended then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    c.reviews_suspended := true; c.status := 'flagged'; v_kinds := array['reviews_suspended'];
  elsif p_action = 'lift_reviews' then
    if not c.reviews_suspended then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    c.reviews_suspended := false; v_kinds := array['reviews_lifted'];
  else
    if c.cod_frozen then v_kinds := v_kinds || array['cod_lifted']; end if;
    if c.reviews_suspended then v_kinds := v_kinds || array['reviews_lifted']; end if;
    v_kinds := v_kinds || array['dismissed'];
    c.status := 'dismissed'; c.cod_frozen := false; c.reviews_suspended := false;
  end if;
  update parties.trust_case set status = c.status, cod_frozen = c.cod_frozen, reviews_suspended = c.reviews_suspended,
         version = version + 1, updated_at = now() where id = c.id returning * into c;
  foreach k in array v_kinds loop
    insert into parties.trust_case_event (case_id, kind, note, actor_id) values (c.id, k, v_note, v_uid);
  end loop;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'parties.trust_case.' || p_action, 'parties.trust_case', c.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', o.status, 'cod_frozen', o.cod_frozen, 'reviews_suspended', o.reviews_suspended),
          jsonb_build_object('status', c.status, 'cod_frozen', c.cod_frozen, 'reviews_suspended', c.reviews_suspended));
  return parties.trust_case_json(c);
end $$;

-- ===== list =====
create function api.trust_cases_list(p_status text default null, p_type text default null, p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_limit int; v_at timestamptz; v_id uuid; v_items jsonb; v_n int;
begin
  perform parties.trust_actor();
  if (p_status is not null and p_status not in ('open', 'flagged', 'dismissed'))
     or (p_type is not null and p_type not in ('cod_abuse', 'return_abuse', 'fake_review', 'other')) or p_limit is null or p_limit < 1 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin v_at := (p_after ->> 'at')::timestamptz; v_id := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_at is null or v_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  with page as (
    select c.* from parties.trust_case c
     where (p_status is null or c.status = p_status) and (p_type is null or c.type = p_type)
       and (p_after is null or (c.opened_at, c.id) < (v_at, v_id))
     order by c.opened_at desc, c.id desc limit v_limit + 1),
  shown as (select * from page order by opened_at desc, id desc limit v_limit)
  select coalesce(jsonb_agg(parties.trust_case_json(row(s.*)::parties.trust_case) order by s.opened_at desc, s.id desc), '[]'::jsonb), (select count(*) from page)
    into v_items, v_n from shown s;
  return jsonb_build_object('items', v_items,
    'next', case when v_n > v_limit then jsonb_build_object('at', v_items -> (v_limit - 1) ->> 'opened_at', 'id', v_items -> (v_limit - 1) ->> 'id') end,
    'counts', (select jsonb_build_object('open', count(*) filter (where status = 'open'), 'flagged', count(*) filter (where status = 'flagged'),
                                         'dismissed', count(*) filter (where status = 'dismissed')) from parties.trust_case));
end $$;

-- ===== detail =====
create function api.trust_case_detail(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := parties.trust_actor(); c parties.trust_case%rowtype;
begin
  if p_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into c from parties.trust_case where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'parties.trust_case.view', 'parties.trust_case', c.id::text, nullif(current_setting('app.request_id', true), ''), null, '{}'::jsonb);
  return parties.trust_case_json(c) || jsonb_build_object(
    'facts', jsonb_build_object(
      'orders', (select count(*) from oms."order" o where o.customer_id = c.customer_id),
      'cod_orders', (select count(*) from oms."order" o where o.customer_id = c.customer_id and o.payment_method = 'cod'),
      'failed_cod_deliveries', (select count(*) from oms.shipment s join oms."order" o on o.id = s.order_id
                                 where o.customer_id = c.customer_id and o.payment_method = 'cod' and s.status = 'delivery_failed'),
      'returns', (select count(*) from returns.return_request r where r.customer_id = c.customer_id),
      'reviews', (select count(*) from reviews.review r where r.customer_id = c.customer_id)),
    'history', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'note', e.note, 'at', e.created_at,
                  'by', (select p.display_name from identity.user_profile p where p.user_id = e.actor_id)) order by e.created_at desc, e.id desc)
                           from parties.trust_case_event e where e.case_id = c.id), '[]'::jsonb));
end $$;

revoke all on function parties.trust_cod_frozen(uuid), parties.trust_reviews_suspended(uuid), parties.tg_trust_cod_guard(), parties.tg_trust_review_guard(),
  parties.trust_actor(), parties.trust_mask_phone(text), parties.trust_case_json(parties.trust_case), parties.strip_trust_personal_data(uuid)
  from public, anon, authenticated, service_role;
revoke all on function api.trust_find_customer(text), api.trust_open_case(uuid, text, text, text), api.trust_act(uuid, text, text, int),
  api.trust_cases_list(text, text, int, jsonb), api.trust_case_detail(uuid) from public, anon, service_role;
grant execute on function api.trust_find_customer(text), api.trust_open_case(uuid, text, text, text), api.trust_act(uuid, text, text, int),
  api.trust_cases_list(text, text, int, jsonb), api.trust_case_detail(uuid) to authenticated;

-- ===== erasure: the 0186 text of compliance.erase_user with ONE added step (2b8) =====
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
  -- 2b3. Verified Maker personal data of a seller this user owns (workshop location, video link, note); own function, own test.
  --      A seller owner is blocked from this flow by erasure_blockers today, so this call is a safeguard for when that rule changes.
  perform compliance.strip_maker_personal_data(v_r.user_id);
  -- 2b4. staff access history (0115): erasure_blockers refuses anybody with an invited, active or suspended membership, so only removed or lapsed
  --      history can be here. The free text goes; ids, kinds, roles, statuses and times stay so the trail still reads. Own function, own test.
  perform compliance.strip_staff_access_personal_data(v_r.user_id);
  -- 2b5. return requests (0121): the customer's free text, the reasons they typed on events and the photo paths. erasure_blockers refuses a return that is still open.
  perform returns.strip_personal_data(v_r.user_id);
  -- 2b6. notification preferences and the send log (0152): the preference row goes, jobs and log rows are unlinked from the person. Own function, own test.
  perform notify.strip_personal_data(v_r.user_id);
  -- 2b7. rider delivery (0186): the rider's first name, the partner tracking link, the partner's raw event payloads and the event notes of this person's orders. Own function, own test.
  perform logistics.strip_personal_data(v_r.user_id);
  -- 2b8. trust cases (0206): the staff-written notes that may name this person; the case, its flags and the times stay. Own function, own test.
  perform parties.strip_trust_personal_data(v_r.user_id);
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
