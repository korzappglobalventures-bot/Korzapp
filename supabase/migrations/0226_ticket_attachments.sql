-- 0226_ticket_attachments.sql (C-229, wave 3 lane 3A item 7): the customer attaches up to 3 pictures to a support ticket reply.
--
--   * private bucket `ticket-attachments` (image/webp, 1 MiB each: a technical default, the same as return-evidence); the customer uploads to
--     customers/{own user id}/tickets/{uuid}.webp; the uuid in the file name is what support.message.attachment_media_ids (0076, always empty until now) stores
--   * storage policies: insert only into your own folder; select for the owner, the ticket's requester, a seller teammate in scope and `tickets.manage`
--     staff, never for anyone else (api.ticket_attachment_readable, the pattern of api.return_evidence_readable). A signed URL is made by the reader's own
--     client; no Edge Function is needed.
--   * api.post_ticket_message (0093 text): the attachments refusal is replaced by checks. Attachments are accepted only from the requester side as a
--     customer, never on an internal note, at most support.attachment_max() = 3 (technical default), distinct, each an uploaded file of the caller and not
--     used by another message. api.submit_ticket is unchanged: a ticket's first message carries no picture, pictures come with a reply.
--   * api.ticket_attachments(ticket): [{message_id, media_id, path}] for the messages the caller may see (internal notes only for staff).
--   * orphan sweep: platform.storage_sweep_buckets / storage_sweep_objects (0133 text) learn the seventh bucket; still a dry run until the owner approves deletion.
--   * privacy: export key ticket_attachments (message id, file id, time; not the file), erasure step 2b11 empties the lists so the files are swept.
--     compliance.erase_user and compliance.build_export are replaced from the 0225 text with one added line each.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ticket-attachments', 'ticket-attachments', false, 1048576, array['image/webp'])
on conflict (id) do nothing;

create index on support.message using gin (attachment_media_ids) where attachment_media_ids <> '{}';

create function support.attachment_max() returns int language sql immutable set search_path = '' as $$ select 3 $$;   -- technical default, not a business rule

create function support.attachment_name(p_user uuid, p_file uuid) returns text language sql immutable set search_path = '' as $$
  select 'customers/' || p_user::text || '/tickets/' || p_file::text || '.webp' $$;

-- the file uuid inside an object name, or null when the name is not of the expected shape
create function support.attachment_uuid(p_name text) returns uuid language sql immutable set search_path = '' as $$
  select case when p_name ~ '^customers/[0-9a-f-]{36}/tickets/[0-9a-f-]{36}\.webp$' then notify.try_uuid(split_part(split_part(p_name, '/', 4), '.', 1)) end $$;

-- may the caller read this object? the owner always; otherwise a ticket party or staff through a message that lists the file
create function api.ticket_attachment_readable(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select support.attachment_uuid(p_name) is not null and exists (
    select 1 from support.message m join support.ticket t on t.id = m.ticket_id
     where m.attachment_media_ids @> array[support.attachment_uuid(p_name)]
       and p_name = support.attachment_name(m.author_id, support.attachment_uuid(p_name))
       and not m.is_internal
       and (t.requester_id = (select auth.uid())
            or (t.seller_id is not null and t.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[])))
            or (select api.has_permission('tickets.manage')))) $$;

create policy ticket_attachments_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'ticket-attachments'
    and case when name ~ '^customers/[0-9a-f-]{36}/tickets/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = (select auth.uid())
             else false end);
create policy ticket_attachments_select on storage.objects for select to authenticated
  using (
    bucket_id = 'ticket-attachments'
    and case when name ~ '^customers/[0-9a-f-]{36}/tickets/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = (select auth.uid()) or (select api.ticket_attachment_readable(name))
             else false end);

create function api.ticket_attachments(p_ticket_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  t support.ticket%rowtype; v_staff boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_ticket_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_staff := (select api.has_permission('tickets.manage'));
  select * into t from support.ticket where id = p_ticket_id;
  if not found or not (t.requester_id = v_uid or v_staff
       or (t.seller_id is not null and t.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[])))) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('message_id', m.id, 'media_id', f.x, 'path', support.attachment_name(m.author_id, f.x))
                                    order by m.id, f.ord)
                     from support.message m, unnest(m.attachment_media_ids) with ordinality as f(x, ord)
                    where m.ticket_id = t.id and (v_staff or not m.is_internal) and m.author_id is not null), '[]'::jsonb);
end $$;

create function support.ticket_attachments_export_json(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('message_id', m.id, 'file_id', f.x, 'sent_at', m.created_at) order by m.id, f.ord), '[]'::jsonb)
    from support.message m, unnest(m.attachment_media_ids) with ordinality as f(x, ord) where m.author_id = p_user $$;

create function support.strip_ticket_attachments(p_user uuid) returns void
language sql security definer set search_path = '' as $$
  update support.message set attachment_media_ids = '{}' where author_id = p_user and attachment_media_ids <> '{}' $$;

alter function support.attachment_max()                          owner to postgres;
alter function support.attachment_name(uuid, uuid)               owner to postgres;
alter function support.attachment_uuid(text)                     owner to postgres;
alter function api.ticket_attachment_readable(text)              owner to postgres;
alter function api.ticket_attachments(uuid)                      owner to postgres;
alter function support.ticket_attachments_export_json(uuid)      owner to postgres;
alter function support.strip_ticket_attachments(uuid)            owner to postgres;
revoke all on function support.attachment_max(), support.attachment_name(uuid, uuid), support.attachment_uuid(text),
  support.ticket_attachments_export_json(uuid), support.strip_ticket_attachments(uuid) from public, anon, authenticated, service_role;
revoke all on function api.ticket_attachment_readable(text) from public, anon, service_role;
grant execute on function api.ticket_attachment_readable(text) to authenticated;     -- a storage policy runs as the caller
revoke all on function api.ticket_attachments(uuid) from public, anon, service_role;
grant execute on function api.ticket_attachments(uuid) to authenticated;

-- ===== api.post_ticket_message: the 0093 text, attachments accepted from the requester as a customer =====
create or replace function api.post_ticket_message(
  p_ticket_id uuid, p_body text, p_attachment_media_ids uuid[] default '{}', p_is_internal boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_body text := btrim(coalesce(p_body, ''));
  t support.ticket%rowtype;
  v_staff boolean; v_is_req boolean; v_in_scope boolean; v_found boolean; v_author text; v_status text; v_mid bigint;
  v_internal boolean := coalesce(p_is_internal, false);
  v_att uuid[];
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if v_body = '' or char_length(v_body) > 8000 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'body'; end if;
  v_att := coalesce(p_attachment_media_ids, '{}'::uuid[]);
  if cardinality(v_att) > support.attachment_max() or cardinality(v_att) <> (select count(distinct x) from unnest(v_att) x)
     or exists (select 1 from unnest(v_att) x where x is null) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'attachment_invalid';
  end if;
  select * into t from support.ticket where id = p_ticket_id for update;
  v_found := found;
  v_staff := (select api.has_permission('tickets.manage'));
  v_is_req := v_found and t.requester_id = v_uid;
  v_in_scope := v_found and t.seller_id is not null and t.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]));
  if not v_found or not (v_is_req or v_in_scope or v_staff) then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_internal and not v_staff then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if t.status in ('resolved','closed') then raise exception 'ticket_closed' using errcode = 'P0001', detail = t.status; end if;

  if v_is_req or v_in_scope then
    v_author := t.requester_type;                    -- requester side (a seller teammate counts as the seller)
  else
    if t.assigned_to is not null and t.assigned_to <> v_uid then raise exception 'not_assignee' using errcode = 'P0001'; end if;
    v_author := 'staff';
  end if;

  -- 0226: pictures only from the person who raised the ticket, never on an internal note; each must be this person's own uploaded file
  -- in the private bucket and not already used by a message
  if cardinality(v_att) > 0 then
    if not v_is_req or v_author <> 'customer' or v_internal then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'attachments_not_allowed';
    end if;
    if exists (select 1 from unnest(v_att) x
                where not exists (select 1 from storage.objects o
                                   where o.bucket_id = 'ticket-attachments' and o.name = support.attachment_name(v_uid, x))
                   or exists (select 1 from support.message m where m.attachment_media_ids @> array[x])) then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'attachment_invalid';
    end if;
  end if;

  insert into support.message (ticket_id, author_id, author_type, body, is_internal, attachment_media_ids)
  values (t.id, v_uid, v_author, v_body, v_internal, v_att) returning id into v_mid;

  v_status := t.status;
  if not v_internal then
    if v_author = 'staff' then
      if t.status = 'open' then v_status := 'pending_' || t.requester_type; end if;
      update support.sla_timer set status = 'met', met_at = now()
       where subject_type = 'ticket' and subject_id = t.id::text and kind = 'first_response' and status = 'running';
    elsif t.status in ('pending_customer','pending_seller','pending_internal') then
      v_status := 'open';
    end if;
  end if;
  update support.ticket
     set status = v_status, version = version + 1,
         assigned_to = case when v_author = 'staff' and assigned_to is null then v_uid else assigned_to end
   where id = t.id;
  perform platform.emit_outbox_event('ticket', t.id::text, 'ticket.message_posted',
    jsonb_build_object('ticket_id', t.id, 'message_id', v_mid, 'author_type', v_author, 'is_internal', v_internal), v_uid);
  return jsonb_build_object('id', v_mid, 'ticket_status', v_status);
end $$;

-- ===== orphan sweep: the 0133 text with the seventh bucket (ticket-attachments) =====
create or replace function platform.storage_sweep_buckets() returns text[]
language sql immutable set search_path = '' as $$
  select array['product-media', 'store-logos', 'pack-proof', 'delivery-proof', 'data-exports', 'return-evidence', 'ticket-attachments']::text[]
$$;

create or replace function platform.storage_sweep_objects(p_bucket text, p_grace_days int, p_names text[] default null)
returns table (name text, referenced boolean, old_enough boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_bucket is null or not (p_bucket = any (platform.storage_sweep_buckets())) then
    raise exception 'bucket_not_allowed' using errcode = 'P0001';
  end if;
  if p_grace_days is null or p_grace_days < 1 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'grace period must be at least 1 day';
  end if;

  if p_bucket = 'product-media' then
    return query
      with refs as (
        select coalesce(catalog.product_media_base(substr(m.storage_path, 15)), substr(m.storage_path, 15)) as base
          from catalog.media m where m.storage_path like 'product-media/%'
        union
        select coalesce(catalog.product_media_base(q.p), q.p)
          from (select regexp_replace(c.image_path, '^product-media/', '') as p from catalog.listing_card c where c.image_path is not null) q
      )
      select o.name, coalesce(catalog.product_media_base(o.name), o.name) in (select r.base from refs r),
             greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  elsif p_bucket = 'pack-proof' then
    return query
      select o.name, exists (select 1 from catalog.media m where m.storage_path = 'pack-proof/' || o.name),
             greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  elsif p_bucket = 'delivery-proof' then
    return query
      select o.name, exists (select 1 from catalog.media m where m.storage_path = 'delivery-proof/' || o.name),
             greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  elsif p_bucket = 'store-logos' then
    return query
      select o.name, exists (select 1 from parties.seller_profile p where p.logo_path = o.name),
             greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  elsif p_bucket = 'data-exports' then
    return query
      select o.name, exists (select 1 from compliance.data_export_request e
                              where e.status in ('requested', 'building', 'ready')
                                and o.name = 'users/' || e.user_id::text || '/exports/' || e.id::text || '.json'),
             greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  elsif p_bucket = 'return-evidence' then
    -- returns.return_evidence.storage_path holds the object name inside the bucket (no bucket prefix). Erasure rewrites it to 'erased/{id}',
    -- which matches no object, so an erased row protects nothing and its file becomes an orphan after the grace period.
    return query
      select o.name, exists (select 1 from returns.return_evidence ev where ev.storage_path = o.name),
             greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  elsif p_bucket = 'ticket-attachments' then
    -- support.message.attachment_media_ids holds the file's uuid; the object is customers/{author}/tickets/{uuid}.webp. A file is referenced when a
    -- message written by that same customer lists its uuid. Erasure empties the list, so an erased person's file becomes an orphan after the grace period.
    return query
      select o.name, exists (select 1 from support.message m
                              where m.author_id is not null and m.attachment_media_ids @> array[support.attachment_uuid(o.name)]
                                and o.name = support.attachment_name(m.author_id, support.attachment_uuid(o.name))),
             greatest(o.created_at, o.updated_at) < pg_catalog.now() - pg_catalog.make_interval(days => p_grace_days)
        from storage.objects o
       where o.bucket_id = p_bucket and o.name not like '%.emptyFolderPlaceholder' and (p_names is null or o.name = any (p_names));
  else
    -- on the allowlist but without a rule: refuse rather than guess (guards a half-finished edit of the list)
    raise exception 'bucket_not_allowed' using errcode = 'P0001', detail = 'no reference rule';
  end if;
end $$;

-- ===== erasure: the 0225 text of compliance.erase_user with ONE added step (2b11) =====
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
  -- 2b10. helpful votes the person gave (0225): the vote rows go and each review's count drops by one. Own function, own test.
  perform reviews.strip_helpful_votes(v_r.user_id);
  -- 2b11. pictures the person attached to support tickets (0226): the lists on their messages are emptied, the files then go with the orphan sweep. Own function, own test.
  perform support.strip_ticket_attachments(v_r.user_id);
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

-- ===== export: the 0225 text of compliance.build_export with ONE added key (ticket_attachments) =====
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
    'customer_inbox', notify.customer_inbox_export_json(v_r.user_id),
    'review_helpful_votes', reviews.helpful_votes_export_json(v_r.user_id),
    'ticket_attachments', support.ticket_attachments_export_json(v_r.user_id))
    into v_out;
  perform compliance.audit(v_r.user_id, 'compliance.export.build', 'compliance.data_export_request', v_r.id::text, null, null);
  return v_out;
end $$;
