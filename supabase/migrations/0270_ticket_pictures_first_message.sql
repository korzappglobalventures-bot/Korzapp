-- 0270_ticket_pictures_first_message.sql (C-270, owner decision 1 of 2026-12-26): a customer may attach up to 3 pictures to the FIRST message of a
-- support ticket, not only to a reply (0226). The seller in scope and `tickets.manage` staff already read a message's pictures through
-- api.ticket_attachments and the storage policy (0226); nothing there changes.
--
--   * api.submit_ticket (the 0093 text) gains `p_attachment_media_ids uuid[] default '{}'`. The six-argument call still works through the default.
--     The same checks as api.post_ticket_message (0226): at most support.attachment_max() (3), distinct, no null, each an uploaded file of the caller in
--     the private bucket and not used by another message, and only when the ticket is a customer ticket (a seller raising a ticket attaches none).
--   * the idempotency hash includes the picture ids only when there are some, so a retry of a ticket without pictures hashes as before.
--   * compliance.erase_user and compliance.build_export are NOT replaced: the first message is a support.message row, so the 0226 export key and the
--     erasure step 2b11 (support.strip_ticket_attachments empties every message of the author) already cover it.

drop function api.submit_ticket(text, text, text, uuid, uuid, text);

create function api.submit_ticket(
  p_category text, p_subject text, p_body text,
  p_order_id uuid default null, p_shipment_id uuid default null, p_idempotency_key text default null,
  p_attachment_media_ids uuid[] default '{}'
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
  v_att uuid[] := coalesce(p_attachment_media_ids, '{}'::uuid[]);
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if v_cat !~ '^[a-z][a-z0-9_]{0,39}$' then raise exception 'invalid_input' using errcode = 'P0001', detail = 'category'; end if;
  if v_subj = '' or char_length(v_subj) > 200 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'subject'; end if;
  if v_body = '' or char_length(v_body) > 8000 then raise exception 'invalid_input' using errcode = 'P0001', detail = 'body'; end if;
  if cardinality(v_att) > support.attachment_max() or cardinality(v_att) <> (select count(distinct x) from unnest(v_att) x)
     or exists (select 1 from unnest(v_att) x where x is null) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'attachment_invalid';
  end if;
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
    v_hash := extensions.digest(v_cat || '|' || v_subj || '|' || v_body || '|' || coalesce(v_order::text, '') || '|' || coalesce(p_shipment_id::text, '')
                                || case when cardinality(v_att) > 0 then '|' || (select string_agg(x::text, ',' order by x) from unnest(v_att) x) else '' end, 'sha256');
    insert into platform.idempotency_key (scope, key, request_hash) values (v_scope, p_idempotency_key, v_hash) on conflict do nothing;
    select * into v_row from platform.idempotency_key where scope = v_scope and key = p_idempotency_key for update;
    if v_row.request_hash <> v_hash then raise exception 'idempotency_conflict' using errcode = 'P0001'; end if;
    if v_row.status = 'completed' then return v_row.response_body; end if;
  end if;

  -- 0270: (after the idempotent replay, whose files are already used) pictures only on a customer ticket; each must be this person's own uploaded file and not already used by a message
  if cardinality(v_att) > 0 then
    if v_type <> 'customer' then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'attachments_not_allowed';
    end if;
    if exists (select 1 from unnest(v_att) x
                where not exists (select 1 from storage.objects o
                                   where o.bucket_id = 'ticket-attachments' and o.name = support.attachment_name(v_uid, x))
                   or exists (select 1 from support.message m where m.attachment_media_ids @> array[x])) then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'attachment_invalid';
    end if;
  end if;

  v_no := support.next_ticket_no();
  insert into support.ticket (id, ticket_no, requester_id, requester_type, seller_id, order_id, shipment_id, category, channel, subject, created_at)
  values (v_id, v_no, v_uid, v_type, v_seller, v_order, p_shipment_id, v_cat, 'web', v_subj, v_now);
  insert into support.message (ticket_id, author_id, author_type, body, attachment_media_ids, created_at)
  values (v_id, v_uid, v_type, v_body, v_att, v_now);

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

alter function api.submit_ticket(text, text, text, uuid, uuid, text, uuid[]) owner to postgres;
revoke all on function api.submit_ticket(text, text, text, uuid, uuid, text, uuid[]) from public, anon, service_role;
grant execute on function api.submit_ticket(text, text, text, uuid, uuid, text, uuid[]) to authenticated;
