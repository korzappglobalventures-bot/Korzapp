-- 0093_delivery_agent_read_gaps_2
-- Source: supabase/migrations/0005_seed_rbac.sql (seller_delivery_agent: "Delivery module only: no prices, no payouts"), docs/DBSCHEMA.md 29.1 (C-95).
-- Depends on 0089 (parties.seller_ids_full) and the files named below.
--
-- Round 2 of the delivery-agent cut-off (0089 did money and the catalog, 0090 the fulfilment writes). A person who is ONLY a delivery agent at a seller
-- now gets, for that seller, the answer a stranger gets from: the store profile (read and write), the in-app notifications, the seller side of
-- support tickets, and the seller side of reviews and Q&A. Bulk upload needs no change: it only calls the product functions, which already refuse an
-- agent through catalog.guard_seller (0089).
--   get_my_store, update_store_profile        not_found
--   my_notifications                          an empty inbox; mark_notifications_read marks nothing
--   submit_ticket, post_ticket_message, list_my_tickets, get_ticket
--                                             a ticket is seen through the seller scope only by the owner and non-agent staff; an agent still
--                                             reaches the tickets that are their OWN as a customer
--   seller_reviews, seller_questions, seller_reply_review, answer_question   forbidden / not_found as for a person with no seller
-- Bodies are the latest text of each function with api.current_seller_ids() changed to parties.seller_ids_full(). Sources:
--   api.get_my_store  (text from 0043_store_profile.sql)
--   api.update_store_profile  (text from 0046_seller_onboarding.sql)
--   api.my_notifications  (text from 0070_seller_notifications.sql)
--   api.mark_notifications_read  (text from 0070_seller_notifications.sql)
--   api.submit_ticket  (text from 0076_support_tickets.sql)
--   api.post_ticket_message  (text from 0076_support_tickets.sql)
--   api.list_my_tickets  (text from 0076_support_tickets.sql)
--   api.get_ticket  (text from 0076_support_tickets.sql)
--   api.seller_reviews  (text from 0077_reviews_and_questions.sql)
--   api.seller_questions  (text from 0077_reviews_and_questions.sql)
--   api.seller_reply_review  (text from 0077_reviews_and_questions.sql)
--   api.answer_question  (text from 0077_reviews_and_questions.sql)
-- Not changed: row-level policies on notify.seller_notification, parties.seller_profile, support.ticket and reviews.* (no client table grant; reads go
-- through the functions above).
set lock_timeout = '5s';

create or replace function api.get_my_store(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_ids uuid[];
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  if p_seller_id is null then
    if cardinality(v_ids) = 0 then
      raise exception 'not_found' using errcode = 'P0001';
    elsif cardinality(v_ids) > 1 then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'seller id required';
    end if;
    v_id := v_ids[1];
  else
    if not (p_seller_id = any (v_ids)) then
      raise exception 'not_found' using errcode = 'P0001';        -- not one of the caller's sellers and unknown look identical
    end if;
    v_id := p_seller_id;
  end if;
  return parties.store_profile_json(v_id);
end $$;

create or replace function api.update_store_profile(
  p_seller_id        uuid,
  p_expected_version int,
  p_patch            jsonb,
  p_idempotency_key  text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_allowed   constant text[] := array['display_name', 'description', 'maker_story', 'logo_path',
                                       'grievance_name', 'grievance_phone', 'grievance_email'];
  v_scope     text;
  v_hash      bytea;
  v_rows      int;
  v_old_hash  bytea;
  v_old_status text;
  v_old_body  jsonb;
  v_key       text;
  v_s         parties.seller%rowtype;
  v_p         parties.seller_profile%rowtype;
  v_name      text;
  v_desc      text;
  v_story     text;
  v_logo      text;
  v_gname     text;
  v_gphone    text;
  v_gemail    text;
  v_before    jsonb;
  v_after     jsonb;
  v_body      jsonb;
begin
  -- ---------- caller, input ----------
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_seller_id is null or p_expected_version is null or p_expected_version < 0
     or p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 1 and 128 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'idempotency key must be 1-128 characters';
  end if;

  -- ---------- idempotency: claim -> replay or conflict -> work -> store response (DBSCHEMA 4.1) ----------
  v_scope := 'update_store_profile:' || v_uid::text;
  v_hash  := sha256(convert_to(
               jsonb_build_object('seller_id', p_seller_id, 'expected_version', p_expected_version, 'patch', p_patch)::text, 'UTF8'));
  insert into platform.idempotency_key (scope, key, request_hash, locked_until)
  values (v_scope, p_idempotency_key, v_hash, now() + interval '60 seconds')
  on conflict (scope, key) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    select k.request_hash, k.status, k.response_body into v_old_hash, v_old_status, v_old_body
      from platform.idempotency_key k where k.scope = v_scope and k.key = p_idempotency_key;
    if v_old_hash is distinct from v_hash then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
    if v_old_status = 'completed' and v_old_body is not null then
      return v_old_body || jsonb_build_object('replayed', true);
    end if;
    raise exception 'request_in_progress' using errcode = 'P0001';
  end if;

  -- ---------- who may do this ----------
  select * into v_s from parties.seller s
   where s.id = p_seller_id and s.id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[]));
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not (select api.has_seller_permission(p_seller_id, 'store.settings')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if v_s.status not in ('applied', 'kyc_pending', 'kyc_info_needed', 'approved', 'live', 'warned') then
    raise exception 'seller_not_editable' using errcode = 'P0001';
  end if;

  -- ---------- patch shape: known keys only, each a string or null ----------
  for v_key in select jsonb_object_keys(p_patch) loop
    if v_key <> all (v_allowed) or jsonb_typeof(p_patch -> v_key) not in ('string', 'null') then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'unknown or non-text field ' || v_key;
    end if;
  end loop;

  -- ---------- lock the profile row (created empty on first save), then the version check ----------
  insert into parties.seller_profile (seller_id) values (p_seller_id) on conflict (seller_id) do nothing;
  select * into v_p from parties.seller_profile where seller_id = p_seller_id for update;
  if v_p.version <> p_expected_version then
    raise exception 'stale_version' using errcode = 'P0001';
  end if;

  -- ---------- apply the patch to the current values, then validate the resulting state ----------
  v_name   := v_s.display_name;
  v_desc   := v_p.description;
  v_story  := v_p.maker_story;
  v_logo   := v_p.logo_path;
  v_gname  := v_p.grievance_name;
  v_gphone := v_p.grievance_phone;
  v_gemail := v_p.grievance_email;
  if p_patch ? 'display_name'     then v_name   := nullif(btrim(p_patch ->> 'display_name'), '');     end if;
  if p_patch ? 'description'      then v_desc   := nullif(btrim(p_patch ->> 'description'), '');      end if;
  if p_patch ? 'maker_story'      then v_story  := nullif(btrim(p_patch ->> 'maker_story'), '');      end if;
  if p_patch ? 'logo_path'        then v_logo   := nullif(btrim(p_patch ->> 'logo_path'), '');        end if;
  if p_patch ? 'grievance_name'   then v_gname  := nullif(btrim(p_patch ->> 'grievance_name'), '');   end if;
  if p_patch ? 'grievance_phone'  then v_gphone := nullif(btrim(p_patch ->> 'grievance_phone'), '');  end if;
  if p_patch ? 'grievance_email'  then v_gemail := nullif(btrim(p_patch ->> 'grievance_email'), '');  end if;

  if v_name is null or char_length(v_name) not between 3 and 60 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'display_name must be 3-60 characters';
  end if;
  if v_desc is not null and char_length(v_desc) > 300 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'description is at most 300 characters';
  end if;
  if v_story is not null and char_length(v_story) > 2000 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'maker_story is at most 2000 characters';
  end if;
  if v_logo is not null and v_logo !~ ('^sellers/' || p_seller_id::text || '/logo/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'logo_path must be this store''s own logo upload';
  end if;
  if v_gname is not null and char_length(v_gname) > 120 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'grievance_name is at most 120 characters';
  end if;
  if v_gphone is not null and v_gphone !~ '^\+91[6-9][0-9]{9}$' then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'grievance_phone must be +91 and ten digits';
  end if;
  if v_gemail is null or char_length(v_gemail) > 254 or v_gemail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'grievance_email is required and must be an email address';
  end if;

  -- ---------- write only when something changed; audit in the same transaction (explicit, masked) ----------
  v_before := jsonb_build_object('display_name', v_s.display_name, 'description', v_p.description, 'maker_story', v_p.maker_story,
                                 'logo_path', v_p.logo_path, 'grievance_name', v_p.grievance_name,
                                 'phone', v_p.grievance_phone, 'email', v_p.grievance_email);
  v_after  := jsonb_build_object('display_name', v_name, 'description', v_desc, 'maker_story', v_story,
                                 'logo_path', v_logo, 'grievance_name', v_gname,
                                 'phone', v_gphone, 'email', v_gemail);
  if v_before is distinct from v_after then
    if v_name is distinct from v_s.display_name then
      update parties.seller set display_name = v_name, version = version + 1, updated_at = now() where id = p_seller_id;
    end if;
    update parties.seller_profile
       set logo_path = v_logo, description = v_desc, maker_story = v_story, grievance_name = v_gname,
           grievance_phone = v_gphone, grievance_email = v_gemail,
           version = version + 1, updated_at = now(), updated_by = v_uid
     where seller_id = p_seller_id;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'seller', 'parties.store_profile.update', 'parties.seller_profile', p_seller_id::text,
            nullif(current_setting('app.request_id', true), ''), audit.mask_pii(v_before), audit.mask_pii(v_after));
  end if;

  v_body := parties.store_profile_json(p_seller_id);
  update platform.idempotency_key
     set status = 'completed', response_code = 200, response_body = v_body
   where scope = v_scope and key = p_idempotency_key;
  return v_body;
end $$;

create or replace function api.my_notifications(p_limit int default 20, p_after jsonb default null, p_unread_only boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_ids uuid[]; v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_at timestamptz; v_id uuid; v_items jsonb; v_next jsonb; v_unread int; v_count int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  if p_after is not null and p_after <> 'null'::jsonb then      -- a JSON null cursor (the last page's `next`) means the first page
    if jsonb_typeof(p_after) <> 'object' or p_after ->> 'created_at' is null or p_after ->> 'id' is null then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    begin v_at := (p_after ->> 'created_at')::timestamptz; v_id := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
  end if;

  select count(*) into v_unread from notify.seller_notification n where n.seller_id = any (v_ids) and n.read_at is null;

  with page as (
    select n.* from notify.seller_notification n
     where n.seller_id = any (v_ids)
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
      from (select n.created_at, n.id from notify.seller_notification n
             where n.seller_id = any (v_ids) and (not coalesce(p_unread_only, false) or n.read_at is null)
               and (v_at is null or (n.created_at, n.id) < (v_at, v_id))
             order by n.created_at desc, n.id desc offset v_limit - 1 limit 1) t;
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next, 'unread_count', v_unread);
end $$;

create or replace function api.mark_notifications_read(p_ids uuid[] default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_ids uuid[]; v_n int; v_unread int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_ids is not null and cardinality(p_ids) > 200 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  update notify.seller_notification n set read_at = now()
   where n.seller_id = any (v_ids) and n.read_at is null and (p_ids is null or n.id = any (p_ids));
  get diagnostics v_n = row_count;
  select count(*) into v_unread from notify.seller_notification n where n.seller_id = any (v_ids) and n.read_at is null;
  return jsonb_build_object('updated', v_n, 'unread_count', v_unread);
end $$;

create or replace function api.submit_ticket(
  p_category text, p_subject text, p_body text,
  p_order_id uuid default null, p_shipment_id uuid default null, p_idempotency_key text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_cat text := btrim(coalesce(p_category, ''));
  v_subj text := btrim(coalesce(p_subject, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_ids uuid[]; v_seller uuid;
  v_order uuid := p_order_id; v_ship oms.shipment%rowtype;
  v_owns boolean := false; v_type text;
  v_id uuid := gen_random_uuid(); v_no text; v_now timestamptz := now();
  v_fr int; v_rs int; v_fr_due timestamptz; v_rs_due timestamptz;
  v_scope text; v_hash bytea; v_row platform.idempotency_key; v_result jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if v_cat !~ '^[a-z][a-z0-9_]{0,39}$' then raise exception 'invalid_input' using errcode = 'P0001', detail = 'category'; end if;
  if v_subj = '' or char_length(v_subj) > 200 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'subject'; end if;
  if v_body = '' or char_length(v_body) > 8000 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'body'; end if;
  if not exists (select 1 from identity.user_profile up where up.user_id = v_uid) then
    raise exception 'profile_required' using errcode = 'P0001';
  end if;

  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  if cardinality(v_ids) = 1 then v_seller := v_ids[1]; end if;

  if p_shipment_id is not null then
    select * into v_ship from oms.shipment s where s.id = p_shipment_id;
    if not found or (v_order is not null and v_ship.order_id <> v_order) then
      raise exception 'not_found' using errcode = 'P0001', detail = 'shipment_id';
    end if;
    v_order := v_ship.order_id;
  end if;
  if v_order is not null then
    v_owns := exists (select 1 from oms."order" o where o.id = v_order and o.customer_id = v_uid);
  end if;

  if v_seller is not null and not v_owns then
    v_type := 'seller';
    if v_order is not null and not exists (select 1 from oms.shipment s where s.order_id = v_order and s.seller_id = v_seller)
       or p_shipment_id is not null and v_ship.seller_id <> v_seller then
      raise exception 'not_found' using errcode = 'P0001', detail = 'order_id';
    end if;
  else
    v_type := 'customer'; v_seller := null;
    if v_order is not null and not v_owns then raise exception 'not_found' using errcode = 'P0001', detail = 'order_id'; end if;
  end if;

  if p_idempotency_key is not null then
    v_scope := 'submit_ticket:' || v_uid::text;
    v_hash := extensions.digest(v_cat || '|' || v_subj || '|' || v_body || '|' || coalesce(v_order::text, '') || '|' || coalesce(p_shipment_id::text, ''), 'sha256');
    insert into platform.idempotency_key (scope, key, request_hash) values (v_scope, p_idempotency_key, v_hash) on conflict do nothing;
    select * into v_row from platform.idempotency_key where scope = v_scope and key = p_idempotency_key for update;
    if v_row.request_hash <> v_hash then raise exception 'idempotency_conflict' using errcode = 'P0001'; end if;
    if v_row.status = 'completed' then return v_row.response_body; end if;
  end if;

  v_no := support.next_ticket_no();
  insert into support.ticket (id, ticket_no, requester_id, requester_type, seller_id, order_id, shipment_id, category, channel, subject, created_at)
  values (v_id, v_no, v_uid, v_type, v_seller, v_order, p_shipment_id, v_cat, 'web', v_subj, v_now);
  insert into support.message (ticket_id, author_id, author_type, body, created_at) values (v_id, v_uid, v_type, v_body, v_now);

  v_fr := support.config_hours('support.ticket.first_response_hours');
  v_rs := support.config_hours('support.ticket.resolve_hours');
  if v_fr is not null then
    v_fr_due := v_now + make_interval(hours => v_fr);
    insert into support.sla_timer (subject_type, subject_id, kind, due_at) values ('ticket', v_id::text, 'first_response', v_fr_due);
  end if;
  if v_rs is not null then
    v_rs_due := v_now + make_interval(hours => v_rs);
    insert into support.sla_timer (subject_type, subject_id, kind, due_at) values ('ticket', v_id::text, 'resolve', v_rs_due);
  end if;

  perform platform.emit_outbox_event('ticket', v_id::text, 'ticket.created',
    jsonb_build_object('ticket_id', v_id, 'requester_type', v_type, 'category', v_cat), v_uid);
  v_result := jsonb_build_object('id', v_id, 'ticket_no', v_no, 'status', 'open',
                                 'first_response_due_at', v_fr_due, 'resolve_due_at', v_rs_due);
  if p_idempotency_key is not null then
    update platform.idempotency_key set status = 'completed', response_code = 200, response_body = v_result
     where scope = v_scope and key = p_idempotency_key;
  end if;
  return v_result;
end $$;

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
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if v_body = '' or char_length(v_body) > 8000 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'body'; end if;
  if coalesce(cardinality(p_attachment_media_ids), 0) > 0 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'attachments_not_supported';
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

  insert into support.message (ticket_id, author_id, author_type, body, is_internal)
  values (t.id, v_uid, v_author, v_body, v_internal) returning id into v_mid;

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

create or replace function api.list_my_tickets(p_limit int default 20, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_limit int; v_ids uuid[]; v_ts timestamptz; v_aid uuid; v_items jsonb; v_next jsonb; v_n int; v_more boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin v_ts := (p_after ->> 'created_at')::timestamptz; v_aid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_ts is null or v_aid is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  with page as (
    select t.* from support.ticket t
     where (t.requester_id = v_uid or (t.seller_id is not null and t.seller_id = any (v_ids)))
       and (p_after is null or (t.created_at, t.id) < (v_ts, v_aid))
     order by t.created_at desc, t.id desc limit v_limit + 1
  ), shown as (select id, created_at from page order by created_at desc, id desc limit v_limit)
  select coalesce(jsonb_agg(support.ticket_item(t, false) order by s.created_at desc, s.id desc), '[]'::jsonb), count(*),
         (select count(*) from page) > v_limit
    into v_items, v_n, v_more from shown s join support.ticket t on t.id = s.id;
  if v_more then
    v_next := jsonb_build_object('created_at', v_items -> (v_n - 1) ->> 'created_at', 'id', v_items -> (v_n - 1) ->> 'id');
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next);
end $$;

create or replace function api.get_ticket(p_ticket_id uuid, p_message_after bigint default null, p_message_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  t support.ticket%rowtype; v_staff boolean; v_limit int; v_msgs jsonb; v_n int; v_more boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_message_limit is null or p_message_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_message_limit, 200);
  v_staff := (select api.has_permission('tickets.manage'));
  select * into t from support.ticket where id = p_ticket_id;
  if not found or not (t.requester_id = v_uid or v_staff
       or (t.seller_id is not null and t.seller_id = any (coalesce((select parties.seller_ids_full()), '{}'::uuid[])))) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  with page as (
    select m.* from support.message m
     where m.ticket_id = t.id and (v_staff or not m.is_internal) and (p_message_after is null or m.id > p_message_after)
     order by m.id limit v_limit + 1
  ), shown as (select * from page order by id limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'author_type', s.author_type, 'body', s.body, 'created_at', s.created_at,
           'mine', s.author_id = v_uid)
           || case when v_staff then jsonb_build_object('author_id', s.author_id, 'is_internal', s.is_internal) else '{}'::jsonb end
           order by s.id), '[]'::jsonb), count(*), (select count(*) from page) > v_limit
    into v_msgs, v_n, v_more from shown s;
  return jsonb_build_object('ticket', support.ticket_item(t, v_staff), 'messages', v_msgs,
    'messages_next', case when v_more then (v_msgs -> (v_n - 1) ->> 'id')::bigint end);
end $$;

create or replace function api.seller_reviews(p_limit int default 25, p_after jsonb default null, p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ids uuid[] := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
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
           'body', s.body, 'created_at', s.created_at, 'answers', s.answers) order by s.created_at desc, s.id desc), '[]'::jsonb),
         (select count(*) from page)
    into v_items, v_n from shown s;
  return jsonb_build_object('items', v_items,
    'next', case when v_n > v_limit then jsonb_build_object('created_at', v_items -> (v_limit - 1) ->> 'created_at', 'id', v_items -> (v_limit - 1) ->> 'id') end);
end $$;

create or replace function api.seller_reply_review(p_review_id uuid, p_reply text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_reply text := btrim(coalesce(p_reply, '')); r reviews.review%rowtype;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_review_id is null or char_length(v_reply) not between 2 and 2000 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from reviews.review where id = p_review_id for update;
  -- another seller's review is "not found", not "forbidden": the id is not confirmed to exist
  if not found or r.seller_id <> all (coalesce((select parties.seller_ids_full()), '{}'::uuid[]))
     or cardinality(coalesce((select parties.seller_ids_full()), '{}'::uuid[])) = 0 then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if r.status <> 'published' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if r.seller_reply is not null then raise exception 'already_replied' using errcode = 'P0001'; end if;
  update reviews.review set seller_reply = v_reply, seller_replied_at = now(), version = version + 1 where id = r.id;
  return jsonb_build_object('id', r.id, 'seller_reply', v_reply);
end $$;

create or replace function api.answer_question(p_question_id uuid, p_body text, p_answerer_type text) returns jsonb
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
    if v_seller <> all (coalesce((select parties.seller_ids_full()), '{}'::uuid[])) or cardinality(coalesce((select parties.seller_ids_full()), '{}'::uuid[])) = 0 then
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
