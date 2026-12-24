-- 0220_customer_inbox (DBSCHEMA C-223). Wave 3, lane 3A item 1: the customer's IN-APP inbox (bell in the header Account menu, /account/inbox).
-- Source: docs/05-system-design.md 30 (notification pipeline; this is the one channel that needs no provider), 0070 (the SELLER inbox this copies),
-- 0151 (the outbox events the customer already gets by SMS / WhatsApp), docs/03-PRD.md 312.
-- Depends on 0002 (platform.outbox_event), 0070 (notify schema owner r_notify), 0011 (oms), 0076 (support.ticket), 0121 / 0132 (returns, returns.short_code),
-- 0206 (the latest compliance.erase_user) and 0196 (the latest compliance.build_export).
--
-- WHAT THIS ADDS
--   notify.customer_inbox (id, user_id, kind, entity_type, entity_id, params, dedupe_key, created_at, read_at), unique (user_id, dedupe_key).
--   ONE producer: an AFTER INSERT trigger on platform.outbox_event for the event types the customer already gets by outbox (order.confirmed,
--   order.cancelled, shipment.packed / out_for_delivery / delivered, ticket.message_posted for a staff reply that is not an internal note, and
--   return.* events whose payload status is one the customer should hear about). The row commits in the same transaction as the fact, so a relay retry
--   cannot lose or double it (dedupe key = the outbox event id). The producer swallows its own failure with a WARNING: an inbox problem must never roll back
--   an order, a ticket reply or a return step. It does NOT depend on the notify kill switch or on a provider: the inbox sends nothing outside the app.
--   The text is built by the storefront from `kind` and `params` (order number, shop name, short return code, ticket number, return status). No new
--   business wording, no phone, no address, no delivery code, no amount.
--   api.my_inbox(limit, after, unread_only) -> {items[], next, unread_count}   keyset by (created_at, id), newest first, capped at 50 per page
--   api.my_inbox_unread()                    -> int                              for the header badge (cheap, index-only)
--   api.mark_inbox_read(ids)                 -> {updated, unread_count}          null ids = mark all of the caller's; idempotent
--   notify.inbox_retention_days()            approved config row `inbox.retention_days` (a whole number 1..3650). NO ROW = 90 days: a TECHNICAL DEFAULT chosen
--                                            by the developer, not a business rule. The reads hide older rows and the daily job notify.purge_customer_inbox
--                                            (pg_cron `notify-inbox-purge`) deletes them.
-- Privacy: the inbox is personal data. notify.customer_inbox_export_json goes into the export (key customer_inbox), notify.strip_customer_inbox deletes the
-- rows on erasure. compliance.erase_user is replaced from the 0206 text and compliance.build_export from the 0196 text with ONE call line each.
-- Isolation: the table has RLS on and no client grant; the three RPCs reach only user_id = auth.uid(). EXECUTE: authenticated only.
set lock_timeout = '5s';

create function notify.try_uuid(p_text text) returns uuid
language plpgsql immutable set search_path = '' as $$
begin
  return p_text::uuid;
exception when others then
  return null;
end $$;

create table notify.customer_inbox (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null,
  kind        text        not null check (kind in ('order_confirmed','order_cancelled','order_packed','order_out_for_delivery','order_delivered',
                                                    'return_update','ticket_reply')),
  entity_type text        not null check (entity_type in ('order','return','ticket')),
  entity_id   uuid        not null,
  params      jsonb       not null default '{}'::jsonb,
  dedupe_key  text        not null check (char_length(dedupe_key) between 1 and 200),
  created_at  timestamptz not null default clock_timestamp(),   -- not now(): rows made in one transaction keep their order
  read_at     timestamptz,
  unique (user_id, dedupe_key)                                  -- the duplicate guard; also serves the user lookups
);
create index customer_inbox_list on notify.customer_inbox (user_id, created_at desc, id desc);
create index customer_inbox_unread on notify.customer_inbox (user_id) where read_at is null;
create index customer_inbox_age on notify.customer_inbox (created_at);        -- the purge job
alter table notify.customer_inbox enable row level security;
create policy customer_reads_own on notify.customer_inbox for select to authenticated using (user_id = (select auth.uid()));   -- no table grant: reads go through the RPC
alter table notify.customer_inbox owner to r_notify;

-- retention: null-safe reader, no row = 90 days (technical default)
create function notify.inbox_retention_days() returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select (c.value #>> '{}')::int
                     from platform.config_value c
                    where c.key = 'inbox.retention_days' and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
                      and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[1-9][0-9]{0,3}$' and (c.value #>> '{}')::int <= 3650
                    order by lower(c.valid) desc, c.id desc limit 1), 90)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The producer.
-- ---------------------------------------------------------------------------------------------------------------------
create function notify.on_outbox_customer_inbox() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_t      text  := new.event_type;
  v_p      jsonb := coalesce(new.payload, '{}'::jsonb);
  v_user   uuid;  v_kind text;  v_etype text;  v_eid uuid;  v_params jsonb;
  v_status text;
begin
  if v_t in ('order.confirmed', 'order.cancelled') then
    select o.customer_id, o.id, jsonb_build_object('order_no', o.order_no::text)
      into v_user, v_eid, v_params
      from oms."order" o where o.id = notify.try_uuid(v_p ->> 'order_id');
    v_kind := case v_t when 'order.confirmed' then 'order_confirmed' else 'order_cancelled' end;
    v_etype := 'order';

  elsif v_t in ('shipment.packed', 'shipment.out_for_delivery', 'shipment.delivered') then
    select o.customer_id, o.id, jsonb_build_object('order_no', o.order_no::text, 'shop', sl.display_name)
      into v_user, v_eid, v_params
      from oms.shipment s
      join oms."order" o on o.id = s.order_id
      join parties.seller sl on sl.id = s.seller_id
     where s.id = coalesce(notify.try_uuid(v_p ->> 'shipment_id'), notify.try_uuid(new.aggregate_id));
    v_kind := case v_t when 'shipment.packed' then 'order_packed' when 'shipment.out_for_delivery' then 'order_out_for_delivery' else 'order_delivered' end;
    v_etype := 'order';

  elsif v_t = 'ticket.message_posted' then
    -- a staff reply the requester may see; an internal note never reaches the inbox
    if coalesce(v_p ->> 'author_type', '') <> 'staff' or coalesce((v_p ->> 'is_internal')::boolean, true) then return null; end if;
    select t.requester_id, t.id, jsonb_build_object('ticket_no', t.ticket_no)
      into v_user, v_eid, v_params
      from support.ticket t where t.id = coalesce(notify.try_uuid(v_p ->> 'ticket_id'), notify.try_uuid(new.aggregate_id));
    v_kind := 'ticket_reply'; v_etype := 'ticket';

  elsif v_t like 'return.%' then
    v_status := v_p ->> 'status';
    -- staff alerts (overdue, refund alert), the request itself and the customer's own cancel are not inbox news
    if v_t in ('return.requested', 'return.cancelled', 'return.refund_overdue', 'return.refund_alert')
       or v_status is null
       or v_status not in ('pickup_scheduled', 'dropoff_pending', 'pickup_rejected', 'return_picked_up', 'qc_passed', 'qc_failed_claim', 'refunded', 'refund_denied') then
      return null;
    end if;
    select q.customer_id, q.id, jsonb_build_object('status', v_status, 'code', returns.short_code(q.id), 'order_no', o.order_no::text)
      into v_user, v_eid, v_params
      from returns.return_request q join oms."order" o on o.id = q.order_id
     where q.id = coalesce(notify.try_uuid(v_p ->> 'return_id'), notify.try_uuid(new.aggregate_id));
    v_kind := 'return_update'; v_etype := 'return';
  end if;

  if v_user is not null and v_kind is not null then
    insert into notify.customer_inbox (user_id, kind, entity_type, entity_id, params, dedupe_key)
    values (v_user, v_kind, v_etype, v_eid, coalesce(v_params, '{}'::jsonb), 'outbox:' || new.id::text)
    on conflict (user_id, dedupe_key) do nothing;
  end if;
  return null;
exception when others then
  raise warning 'customer inbox row not written (%): %', v_t, sqlerrm;
  return null;
end $$;

create trigger customer_inbox after insert on platform.outbox_event
  for each row
  when (new.event_type in ('order.confirmed', 'order.cancelled', 'shipment.packed', 'shipment.out_for_delivery', 'shipment.delivered', 'ticket.message_posted')
        or new.event_type like 'return.%')
  execute function notify.on_outbox_customer_inbox();

-- ---------------------------------------------------------------------------------------------------------------------
-- Reads and the mark-read write.
-- ---------------------------------------------------------------------------------------------------------------------
create function api.my_inbox(p_limit int default 20, p_after jsonb default null, p_unread_only boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_since timestamptz := now() - make_interval(days => notify.inbox_retention_days());
  v_at timestamptz; v_id uuid; v_items jsonb; v_next jsonb; v_unread int; v_count int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_after is not null and p_after <> 'null'::jsonb then      -- a JSON null cursor (the last page's `next`) means the first page
    if jsonb_typeof(p_after) <> 'object' or p_after ->> 'created_at' is null or p_after ->> 'id' is null then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    begin v_at := (p_after ->> 'created_at')::timestamptz; v_id := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
  end if;

  select count(*) into v_unread from notify.customer_inbox n where n.user_id = v_uid and n.read_at is null and n.created_at >= v_since;

  with page as (
    select n.* from notify.customer_inbox n
     where n.user_id = v_uid and n.created_at >= v_since
       and (not coalesce(p_unread_only, false) or n.read_at is null)
       and (v_at is null or (n.created_at, n.id) < (v_at, v_id))
     order by n.created_at desc, n.id desc
     limit v_limit + 1)
  select count(*), coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'entity_type', x.entity_type, 'entity_id', x.entity_id,
                                                          'params', x.params, 'created_at', x.created_at, 'read', x.read_at is not null)
                                       order by x.created_at desc, x.id desc) filter (where x.rn <= v_limit), '[]'::jsonb)
    into v_count, v_items
    from (select p.*, row_number() over (order by p.created_at desc, p.id desc) as rn from page p) x;

  if v_count > v_limit then
    select jsonb_build_object('created_at', t.created_at, 'id', t.id) into v_next
      from (select n.created_at, n.id from notify.customer_inbox n
             where n.user_id = v_uid and n.created_at >= v_since and (not coalesce(p_unread_only, false) or n.read_at is null)
               and (v_at is null or (n.created_at, n.id) < (v_at, v_id))
             order by n.created_at desc, n.id desc offset v_limit - 1 limit 1) t;
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next, 'unread_count', v_unread);
end $$;

create function api.my_inbox_unread() returns int
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  return (select count(*)::int from notify.customer_inbox n
           where n.user_id = v_uid and n.read_at is null and n.created_at >= now() - make_interval(days => notify.inbox_retention_days()));
end $$;

create function api.mark_inbox_read(p_ids uuid[] default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_n int; v_unread int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_ids is not null and cardinality(p_ids) > 200 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  update notify.customer_inbox n set read_at = now()
   where n.user_id = v_uid and n.read_at is null and (p_ids is null or n.id = any (p_ids));
  get diagnostics v_n = row_count;
  select count(*) into v_unread from notify.customer_inbox n
   where n.user_id = v_uid and n.read_at is null and n.created_at >= now() - make_interval(days => notify.inbox_retention_days());
  return jsonb_build_object('updated', v_n, 'unread_count', v_unread);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Retention job, export and erasure hooks.
-- ---------------------------------------------------------------------------------------------------------------------
create function notify.purge_customer_inbox() returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  delete from notify.customer_inbox where id in (
    select id from notify.customer_inbox where created_at < now() - make_interval(days => notify.inbox_retention_days()) limit 20000);
  get diagnostics v_n = row_count;
  return v_n;
end $$;
select cron.schedule('notify-inbox-purge', '43 3 * * *', $$select notify.purge_customer_inbox()$$);

create function notify.customer_inbox_export_json(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', n.kind, 'params', n.params, 'created_at', n.created_at, 'read', n.read_at is not null)
                            order by n.created_at, n.id), '[]'::jsonb)
    from notify.customer_inbox n where n.user_id = p_user $$;

create function notify.strip_customer_inbox(p_user uuid) returns void
language sql security definer set search_path = '' as $$
  delete from notify.customer_inbox where user_id = p_user $$;

alter function notify.customer_inbox_export_json(uuid) owner to postgres;
alter function notify.strip_customer_inbox(uuid) owner to postgres;

revoke all on function api.my_inbox(int, jsonb, boolean) from public, anon, service_role;
grant execute on function api.my_inbox(int, jsonb, boolean) to authenticated;
revoke all on function api.my_inbox_unread() from public, anon, service_role;
grant execute on function api.my_inbox_unread() to authenticated;
revoke all on function api.mark_inbox_read(uuid[]) from public, anon, service_role;
grant execute on function api.mark_inbox_read(uuid[]) to authenticated;
revoke all on function notify.try_uuid(text) from public, anon, authenticated, service_role;
revoke all on function notify.inbox_retention_days() from public, anon, authenticated, service_role;
revoke all on function notify.on_outbox_customer_inbox() from public, anon, authenticated, service_role;
revoke all on function notify.purge_customer_inbox() from public, anon, authenticated, service_role;
revoke all on function notify.customer_inbox_export_json(uuid) from public, anon, authenticated, service_role;
revoke all on function notify.strip_customer_inbox(uuid) from public, anon, authenticated, service_role;

-- ===== erasure: the 0206 text of compliance.erase_user with ONE added step (2b9) =====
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
  -- 2b9. the customer's in-app inbox (0220): order, return and ticket lines. Own function, own test.
  perform notify.strip_customer_inbox(v_r.user_id);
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

-- ===== export: the 0196 text of compliance.build_export with ONE added key (customer_inbox) =====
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
                    'totals', jsonb_build_object('items_paise', o.items_total_paise, 'discount_paise', o.discount_paise, 'coupon_code', o.coupon_code, 'delivery_fee_paise', o.delivery_fee_paise,
                                                 'cod_fee_paise', o.cod_fee_paise, 'round_off_paise', o.round_off_paise,
                                                 'grand_total_paise', o.grand_total_paise),
                    'items', (select coalesce(jsonb_agg(jsonb_build_object(
                                'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'), 'qty', i.qty,
                                'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise, 'discount_paise', i.discount_alloc_paise,
                                'seller_legal_name', i.seller_legal_name) order by i.line_no), '[]'::jsonb)
                                from oms.order_item i where i.order_id = o.id),
                    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('number', v.number, 'status', v.status, 'issued_at', v.issued_at,
                                'total_paise', v.total_paise) order by v.issued_at), '[]'::jsonb)
                                from tax.invoice v where v.order_id = o.id and v.doc_type in ('INV', 'BOS', 'SIM')),
                    'shipments', (select coalesce(jsonb_agg(jsonb_build_object('delivery_mode', s.delivery_mode, 'status', s.status,
                                'slot', parties.slot_json(s.slot, s.slot_label)) order by s.created_at, s.id), '[]'::jsonb)
                                from oms.shipment s where s.order_id = o.id),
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
    'staff_access', jsonb_build_object(
      'memberships', coalesce((select jsonb_agg(jsonb_build_object('role', ro.code, 'scope', m.org_scope, 'status', m.status,
                      'granted_at', m.created_at, 'status_changed_at', m.status_changed_at) order by m.created_at, m.id)
                    from identity.staff_membership m join identity.role ro on ro.id = m.role_id where m.user_id = v_r.user_id), '[]'::jsonb),
      'legacy_roles', coalesce((select jsonb_agg(jsonb_build_object('role', ro.code, 'granted_at', ur.granted_at, 'revoked_at', ur.revoked_at)
                      order by ur.granted_at, ur.id)
                    from identity.user_role ur join identity.role ro on ro.id = ur.role_id
                   where ur.user_id = v_r.user_id and ro.scope = 'platform'), '[]'::jsonb),
      'requests', coalesce((select jsonb_agg(jsonb_build_object('kind', q.kind, 'role', ro.code, 'status', q.status,
                      'about_me', q.target_user_id = v_r.user_id, 'requested_at', q.requested_at, 'decided_at', q.decided_at)
                      order by q.requested_at, q.id)
                    from identity.staff_access_request q join identity.role ro on ro.id = q.role_id
                   where q.target_user_id = v_r.user_id or q.requested_by = v_r.user_id or q.decided_by = v_r.user_id), '[]'::jsonb)),
    'returns', coalesce((select jsonb_agg(jsonb_build_object('short_code', returns.short_code(q.id), 'status', q.status, 'requested_at', q.created_at,
                    'choice', q.customer_choice, 'note', q.customer_note, 'photos', (select count(*) from returns.return_evidence ev where ev.return_id = q.id),
                    'lines', returns.lines_json(q.id), 'events', returns.events_json(q.id, false)) order by q.created_at desc, q.id)
                  from returns.return_request q where q.customer_id = v_r.user_id), '[]'::jsonb),
    'credit_notes', coalesce((select jsonb_agg(jsonb_build_object('number', cn.number, 'reason', cn.reason, 'issued_at', cn.issued_at,
                    'total_paise', cn.total_paise, 'invoice_number', iv.number,
                    'return', (select returns.short_code(q.id) from returns.return_request q where q.refund_id = cn.refund_id),
                    'refund', (select jsonb_build_object('amount_paise', f.amount_paise, 'status', f.status, 'processed_at', f.processed_at)
                                 from payments.refund f where f.id = cn.refund_id)) order by cn.issued_at, cn.id)
                  from tax.credit_note cn join tax.invoice iv on iv.id = cn.invoice_id join oms."order" od on od.id = iv.order_id
                 where od.customer_id = v_r.user_id), '[]'::jsonb),
    'consents', coalesce((select jsonb_agg(jsonb_build_object('purpose', c.purpose, 'status', c.status, 'recorded_at', c.recorded_at,
                    'source', c.source, 'channel', c.channel) order by c.id)
                  from compliance.consent_record c where c.user_id = v_r.user_id), '[]'::jsonb),
    'notifications', notify.export_json(v_r.user_id),
    'rider_deliveries', logistics.export_json(v_r.user_id),
    'rider_return_pickups', logistics.return_pickup_export_json(v_r.user_id),
    'customer_inbox', notify.customer_inbox_export_json(v_r.user_id))
    into v_out;
  perform compliance.audit(v_r.user_id, 'compliance.export.build', 'compliance.data_export_request', v_r.id::text, null, null);
  return v_out;
end $$;
