-- 0076_support_tickets
-- Source: docs/03-PRD.md section 4.1 (help centre, ticket on any order), section 8; docs/DBSCHEMA.md section 19 (DDL used as
-- written), 4.6 (oms.transition machine 'ticket'), 29.1 (C-76). Depends on 0001 (support schema, r_support),
-- 0004/0040 (identity.user_profile, api.current_seller_ids, api.has_permission with the AAL2 rule), 0005 (identity.permission),
-- 0006 (parties.seller), 0010 (platform.emit_outbox_event), 0011 (oms."order", oms.shipment), 0066 (support schema owner).
--
-- Built: support.ticket, support.message, support.sla_timer (tickets only; grievance rows keep their own due columns, C-66) and
--   api.submit_ticket(category, subject, body, order_id, shipment_id, idempotency_key)  customer or seller; caller identity decides who
--   api.post_ticket_message(ticket_id, body, attachment_media_ids, is_internal)
--   api.list_my_tickets(limit, after)         keyset (created_at, id), newest first; own tickets + the caller's seller scope
--   api.get_ticket(ticket_id, message_after, message_limit)   ticket + messages (internal notes only for staff)
--   api.support_queue(status, scope, limit, after)             staff; priority then age
--   api.assign_ticket(ticket_id, assignee) / api.set_ticket_status(ticket_id, status) / api.set_ticket_priority(ticket_id, priority)  staff
-- Staff permission: tickets.manage (new, C-76: grievance.manage is the grievance officer's key and support_agent had none).
-- Config (all [TBD], no row = no timer / no deadline enforced): support.ticket.first_response_hours, support.ticket.resolve_hours.
-- NOT built: the SLA sweeper (breach event), attachments (see post_ticket_message), auto-close of resolved tickets, export and
--   erasure of ticket text (compliance.build_export / erase_user hooks), a staff UI.
set lock_timeout = '5s';

-- ===== tables (DBSCHEMA 19, verbatim apart from ownership and RLS) =====
create table support.ticket (
  id uuid primary key,
  ticket_no text not null unique,
  requester_id uuid not null references identity.user_profile(user_id),
  requester_type text not null check (requester_type in ('customer','seller')),
  seller_id uuid references parties.seller(id),
  order_id uuid references oms."order"(id), shipment_id uuid references oms.shipment(id),
  category text not null,
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  status text not null default 'open'
    check (status in ('open','pending_customer','pending_seller','pending_internal','resolved','closed')),
  channel text not null check (channel in ('app','web','whatsapp','phone','email','field')),
  assigned_to uuid references identity.user_profile(user_id),
  subject text not null check (char_length(subject) <= 200),
  resolved_at timestamptz, closed_at timestamptz,
  version int not null default 0, created_at timestamptz not null default now()
);
create index on support.ticket (requester_id, created_at desc);
create index on support.ticket (seller_id, status) where seller_id is not null;
create index on support.ticket (order_id) where order_id is not null;
create index on support.ticket (assigned_to, status) where status not in ('resolved','closed');
create index on support.ticket (status, priority, created_at) where status not in ('resolved','closed');

create table support.message (
  id bigint generated always as identity primary key,
  ticket_id uuid not null references support.ticket(id),
  author_id uuid references identity.user_profile(user_id),
  author_type text not null check (author_type in ('customer','seller','staff','bot','system')),
  body text not null check (char_length(body) <= 8000),
  is_internal boolean not null default false,
  attachment_media_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index on support.message (ticket_id, id);
create index on support.message (author_id) where author_id is not null;

create table support.sla_timer (
  id bigint generated always as identity primary key,
  subject_type text not null check (subject_type in ('ticket','grievance','return_refund','settlement_checker','seller_kyc')),
  subject_id text not null,
  kind text not null,
  due_at timestamptz not null,
  status text not null default 'running' check (status in ('running','met','breached','cancelled')),
  paused_at timestamptz, met_at timestamptz, breached_at timestamptz,
  escalated boolean not null default false,
  unique (subject_type, subject_id, kind)
);
create index on support.sla_timer (due_at) where status = 'running';

-- ===== RLS (defence in depth: no table grant exists, every read and write goes through the api RPCs) =====
alter table support.ticket enable row level security;
alter table support.message enable row level security;
alter table support.sla_timer enable row level security;
create policy requester_reads_own on support.ticket for select to authenticated
  using (requester_id = (select auth.uid()));
create policy seller_reads_scope on support.ticket for select to authenticated
  using (seller_id is not null and seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
create policy staff_reads on support.ticket for select to authenticated
  using ((select api.has_permission('tickets.manage')));
-- message: visible when its ticket is visible (the ticket policies apply inside the subquery); internal notes staff only
create policy reads_public_notes on support.message for select to authenticated
  using (is_internal = false and exists (select 1 from support.ticket t where t.id = ticket_id));
create policy staff_reads on support.message for select to authenticated
  using ((select api.has_permission('tickets.manage')));
create policy staff_reads on support.sla_timer for select to authenticated
  using ((select api.has_permission('tickets.manage')));

alter table support.ticket owner to r_support;
alter table support.message owner to r_support;
alter table support.sla_timer owner to r_support;
alter sequence support.message_id_seq owner to r_support;
alter sequence support.sla_timer_id_seq owner to r_support;

-- ===== permission =====
-- Draft mapping like 0005 (owner to review): super_admin, ops_admin and support_agent can work tickets.
insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'tickets.manage'),
  ('00000000-0000-7000-9000-000000000006', 'tickets.manage'),
  ('00000000-0000-7000-9000-00000000000a', 'tickets.manage')
on conflict do nothing;

-- ===== ticket_no: human reference like grievance_no (0066), not a legal number =====
create sequence support.ticket_no_seq;
alter sequence support.ticket_no_seq owner to r_support;
create function support.next_ticket_no() returns text
language sql volatile security definer set search_path = '' as $$
  select 'T-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('support.ticket_no_seq')::text, 6, '0')
$$;
revoke all on function support.next_ticket_no() from public, anon, authenticated;
alter function support.next_ticket_no() owner to r_support;

-- hours from platform.config_value; null when there is no approved row (then no timer is created)
create function support.config_hours(p_key text) returns int
language sql stable security definer set search_path = '' as $$
  select (c.value #>> '{}')::int
    from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,5}$' and (c.value #>> '{}')::int > 0
   order by lower(c.valid) desc, c.id desc limit 1
$$;
revoke all on function support.config_hours(text) from public, anon, authenticated;
alter function support.config_hours(text) owner to postgres;

-- does this user hold tickets.manage (used to vet an assignee; the caller's own check is api.has_permission)
create function support.user_can_manage_tickets(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from identity.user_role ur join identity.permission p on p.role_id = ur.role_id
                  where ur.user_id = p_user and ur.revoked_at is null and p.code = 'tickets.manage')
      or exists (select 1 from identity.staff_membership sm join identity.permission p on p.role_id = sm.role_id
                  where sm.user_id = p_user and sm.status = 'active' and p.code = 'tickets.manage')
$$;
revoke all on function support.user_can_manage_tickets(uuid) from public, anon, authenticated;

-- ===== api.submit_ticket -> {id, ticket_no, status, first_response_due_at, resolve_due_at} =====
-- requester_type / requester_id / seller_id come from the caller, never from a parameter: exactly one seller scope and no
-- customer ownership of the cited order = a seller ticket; otherwise a customer ticket (several seller scopes: customer,
-- never guess which seller, C-76).
create function api.submit_ticket(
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

  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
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

-- ===== api.post_ticket_message -> {id, ticket_status} =====
-- Allowed: the requester; anyone in the ticket's seller scope; staff with tickets.manage (a ticket assigned to another
-- person refuses with not_assignee; an unassigned one is taken by the first staff poster). Status moves (enforced here,
-- oms.transition has only two ticket edges, C-76): closed and resolved accept no message (a new ticket is raised instead;
-- a reopen window is [TBD]); the requester's message moves pending_* back to open; a public reply by someone else moves
-- open to pending_<requester_type> (waiting on the requester); internal notes change nothing.
create function api.post_ticket_message(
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
  v_in_scope := v_found and t.seller_id is not null and t.seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]));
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

-- ===== shared item shape for list_my_tickets and support_queue =====
create function support.ticket_item(t support.ticket, p_staff boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'ticket_no', t.ticket_no, 'category', t.category, 'subject', t.subject, 'status', t.status,
    'order_id', t.order_id, 'order_no', (select o.order_no from oms."order" o where o.id = t.order_id),
    'created_at', t.created_at)
  || case when p_staff then jsonb_build_object(
    'requester_id', t.requester_id, 'requester_type', t.requester_type, 'seller_id', t.seller_id,
    'priority', t.priority, 'assigned_to', t.assigned_to, 'channel', t.channel,
    'first_response_due_at', (select s.due_at from support.sla_timer s where s.subject_type = 'ticket' and s.subject_id = t.id::text and s.kind = 'first_response'),
    'first_response_status', (select s.status from support.sla_timer s where s.subject_type = 'ticket' and s.subject_id = t.id::text and s.kind = 'first_response'),
    'resolve_due_at', (select s.due_at from support.sla_timer s where s.subject_type = 'ticket' and s.subject_id = t.id::text and s.kind = 'resolve'),
    'resolve_status', (select s.status from support.sla_timer s where s.subject_type = 'ticket' and s.subject_id = t.id::text and s.kind = 'resolve'))
  else '{}'::jsonb end
$$;
revoke all on function support.ticket_item(support.ticket, boolean) from public, anon, authenticated;

-- ===== api.list_my_tickets -> {items, next}; keyset (created_at, id) newest first =====
create function api.list_my_tickets(p_limit int default 20, p_after jsonb default null) returns jsonb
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
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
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

-- ===== api.get_ticket -> {ticket, messages, messages_next} =====
-- Messages are oldest first, keyset on message id. Staff see internal notes and author ids; everyone else sees
-- author_type only and no internal notes.
create function api.get_ticket(p_ticket_id uuid, p_message_after bigint default null, p_message_limit int default 100) returns jsonb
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
       or (t.seller_id is not null and t.seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])))) then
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

-- ===== staff: api.support_queue -> {items, next} =====
-- p_status null = every open state; p_scope all | mine | unassigned. Order: urgent first, then oldest first.
create function api.support_queue(p_status text default null, p_scope text default 'all', p_limit int default 25, p_after jsonb default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_limit int; v_rank int; v_ts timestamptz; v_aid uuid; v_items jsonb; v_n int; v_next jsonb; v_more boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('tickets.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_status is not null and p_status not in ('open','pending_customer','pending_seller','pending_internal','resolved','closed') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'status'; end if;
  if p_scope is null or p_scope not in ('all','mine','unassigned') then raise exception 'invalid_input' using errcode = 'P0001', detail = 'scope'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 50);
  if p_after is not null then
    begin v_rank := (p_after ->> 'rank')::int; v_ts := (p_after ->> 'created_at')::timestamptz; v_aid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_rank is null or v_ts is null or v_aid is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  with q as (
    select t.*, case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end as rnk
      from support.ticket t
     where ((p_status is null and t.status not in ('resolved','closed')) or t.status = p_status)
       and (p_scope = 'all' or (p_scope = 'mine' and t.assigned_to = v_uid) or (p_scope = 'unassigned' and t.assigned_to is null))
  ), page as (
    select * from q where p_after is null or (rnk, created_at, id) > (v_rank, v_ts, v_aid)
     order by rnk, created_at, id limit v_limit + 1
  ), shown as (select id, rnk, created_at from page order by rnk, created_at, id limit v_limit)
  select coalesce(jsonb_agg(support.ticket_item(t, true) || jsonb_build_object('rank', s.rnk) order by s.rnk, s.created_at, s.id), '[]'::jsonb),
         count(*), (select count(*) from page) > v_limit
    into v_items, v_n, v_more from shown s join support.ticket t on t.id = s.id;
  if v_more then
    v_next := jsonb_build_object('rank', (v_items -> (v_n - 1) ->> 'rank')::int, 'created_at', v_items -> (v_n - 1) ->> 'created_at', 'id', v_items -> (v_n - 1) ->> 'id');
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next);
end $$;

-- ===== staff actions =====
create function api.assign_ticket(p_ticket_id uuid, p_assignee uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t support.ticket%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('tickets.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select * into t from support.ticket where id = p_ticket_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if t.status = 'closed' then raise exception 'ticket_closed' using errcode = 'P0001'; end if;
  if p_assignee is not null and not support.user_can_manage_tickets(p_assignee) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'assignee'; end if;
  update support.ticket set assigned_to = p_assignee, version = version + 1 where id = t.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'support.ticket.assign', 'support.ticket', t.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('assigned_to', t.assigned_to), jsonb_build_object('assigned_to', p_assignee));
  return jsonb_build_object('id', t.id, 'assigned_to', p_assignee);
end $$;

-- staff status matrix (enforced here, C-76): open -> pending_* | resolved; pending_* -> open | other pending_* | resolved;
-- resolved -> open | closed; closed is final.
create function api.set_ticket_status(p_ticket_id uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t support.ticket%rowtype; v_ok boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('tickets.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_status is null or p_status not in ('open','pending_customer','pending_seller','pending_internal','resolved','closed') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'status'; end if;
  select * into t from support.ticket where id = p_ticket_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  v_ok := case
    when t.status = p_status then false
    when t.status = 'open' then p_status like 'pending\_%' or p_status = 'resolved'
    when t.status like 'pending\_%' then p_status = 'open' or p_status like 'pending\_%' or p_status = 'resolved'
    when t.status = 'resolved' then p_status in ('open','closed')
    else false end;
  if not v_ok then raise exception 'invalid_transition' using errcode = 'P0001', detail = t.status || '>' || p_status; end if;
  update support.ticket
     set status = p_status, version = version + 1,
         resolved_at = case when p_status = 'resolved' then now() when p_status = 'open' then null else resolved_at end,
         closed_at = case when p_status = 'closed' then now() else closed_at end,
         assigned_to = coalesce(assigned_to, v_uid)
   where id = t.id;
  if p_status in ('resolved','closed') then
    update support.sla_timer set status = 'met', met_at = now()
     where subject_type = 'ticket' and subject_id = t.id::text and kind = 'resolve' and status = 'running';
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'support.ticket.status', 'support.ticket', t.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', t.status), jsonb_build_object('status', p_status));
  perform platform.emit_outbox_event('ticket', t.id::text, 'ticket.status_changed',
    jsonb_build_object('ticket_id', t.id, 'from', t.status, 'to', p_status), v_uid);
  return jsonb_build_object('id', t.id, 'status', p_status);
end $$;

create function api.set_ticket_priority(p_ticket_id uuid, p_priority text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t support.ticket%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('tickets.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_priority is null or p_priority not in ('low','normal','high','urgent') then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'priority'; end if;
  select * into t from support.ticket where id = p_ticket_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if t.status = 'closed' then raise exception 'ticket_closed' using errcode = 'P0001'; end if;
  update support.ticket set priority = p_priority, version = version + 1 where id = t.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'support.ticket.priority', 'support.ticket', t.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('priority', t.priority), jsonb_build_object('priority', p_priority));
  return jsonb_build_object('id', t.id, 'priority', p_priority);
end $$;

-- ===== grants: authenticated only =====
revoke all on function api.submit_ticket(text, text, text, uuid, uuid, text) from public, anon;
revoke all on function api.post_ticket_message(uuid, text, uuid[], boolean) from public, anon;
revoke all on function api.list_my_tickets(int, jsonb) from public, anon;
revoke all on function api.get_ticket(uuid, bigint, int) from public, anon;
revoke all on function api.support_queue(text, text, int, jsonb) from public, anon;
revoke all on function api.assign_ticket(uuid, uuid) from public, anon;
revoke all on function api.set_ticket_status(uuid, text) from public, anon;
revoke all on function api.set_ticket_priority(uuid, text) from public, anon;
grant execute on function api.submit_ticket(text, text, text, uuid, uuid, text) to authenticated;
grant execute on function api.post_ticket_message(uuid, text, uuid[], boolean) to authenticated;
grant execute on function api.list_my_tickets(int, jsonb) to authenticated;
grant execute on function api.get_ticket(uuid, bigint, int) to authenticated;
grant execute on function api.support_queue(text, text, int, jsonb) to authenticated;
grant execute on function api.assign_ticket(uuid, uuid) to authenticated;
grant execute on function api.set_ticket_status(uuid, text) to authenticated;
grant execute on function api.set_ticket_priority(uuid, text) to authenticated;
