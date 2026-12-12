-- 0070_seller_notifications
-- Source: docs/03-PRD.md 4.2 (Seller: new-order queue, alerts), docs/05-system-design.md 30 (notification pipeline: dedupe on (template, entity, recipient,
-- version)), docs/DBSCHEMA.md 4.2 (outbox), 4.7 (writes only through RPCs), 29.1 (C-71).
-- Depends on 0001 (notify schema, r_notify), 0006/0046 (parties.seller, seller_application_event), 0007 (catalog.product), 0011 (oms.shipment,
-- oms.shipment_event), 0057 (product statuses), 0004 (api.current_seller_ids).
--
-- What this adds: the seller's IN-APP inbox. Not a push channel: WhatsApp / SMS delivery needs the provider account and DLT templates (PHASES P0-5) and is
-- not here. The inbox is the one channel that needs no external service, and it is what the bell and the notifications page read.
--
--   notify.seller_notification (id, seller_id, kind, entity_type, entity_id, params, dedupe_key, created_at, read_at)
--     unique (seller_id, dedupe_key)  = the duplicate guard: the same event can never produce a second row, whatever replays it.
--   Producers are AFTER triggers on the rows that already record each fact, so the notification commits in the SAME transaction as the fact and cannot be
--   lost or doubled by a relay retry, and no producing RPC had to be changed:
--     oms.shipment_event      to_status confirmed                      -> order_new          (the seller has a new order to accept)
--                             cancelled / delivered / delivery_failed / returned_to_seller, actor not the seller -> order_update (params.status)
--     catalog.product         in_review -> published                   -> product_approved
--                             in_review -> rejected                    -> product_rejected   (params.reason = the moderator's fix hint)
--                             draft or rejected -> in_review           -> product_in_review  (params.resubmission true when it was rejected)
--     parties.seller_application_event  approved / rejected / info_requested -> kyc_approved / kyc_rejected / kyc_info_needed (params.reason)
--     parties.seller          status -> warned / on_hold / suspended   -> account_alert      (params.status)
--   Each producer swallows its own failure with a WARNING: a notification problem must never roll back an order, a KYC decision or a moderation.
--
--   api.my_notifications(p_limit, p_after, p_unread_only)  -> {items[], next, unread_count}   keyset by (created_at, id), newest first
--   api.mark_notifications_read(p_ids uuid[])              -> {updated, unread_count}         null ids = mark all of the caller's; idempotent
-- Isolation: both RPCs reach only rows whose seller_id is in api.current_seller_ids(); another seller's ids update nothing. EXECUTE: authenticated only.
-- The inbox carries no customer name, phone or address: params hold the order number, status or a moderator's reason, nothing more.
set lock_timeout = '5s';

grant usage on schema notify to r_notify;
alter schema notify owner to r_notify;

create table notify.seller_notification (
  id          uuid        primary key default gen_random_uuid(),
  seller_id   uuid        not null references parties.seller(id),
  kind        text        not null check (kind in ('order_new','order_update','product_approved','product_rejected','product_in_review',
                                                    'kyc_approved','kyc_rejected','kyc_info_needed','account_alert')),
  entity_type text        not null check (entity_type in ('shipment','product','seller')),
  entity_id   uuid        not null,
  params      jsonb       not null default '{}'::jsonb,
  dedupe_key  text        not null check (char_length(dedupe_key) between 1 and 200),
  created_at  timestamptz not null default clock_timestamp(),   -- not now(): rows made in one transaction keep their order
  read_at     timestamptz,
  unique (seller_id, dedupe_key)                              -- the duplicate guard; also serves the seller_id FK
);
create index seller_notification_inbox on notify.seller_notification (seller_id, created_at desc, id desc);
create index seller_notification_unread on notify.seller_notification (seller_id) where read_at is null;

alter table notify.seller_notification enable row level security;
create policy seller_reads_own on notify.seller_notification for select to authenticated
  using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));   -- no table grant: reads go through the RPC
alter table notify.seller_notification owner to r_notify;

-- ---------------------------------------------------------------------------------------------------------------------
-- The one writer. Called by the triggers below; not callable by clients.
-- ---------------------------------------------------------------------------------------------------------------------
create function notify.add_seller_notification(p_seller_id uuid, p_kind text, p_entity_type text, p_entity_id uuid, p_params jsonb, p_dedupe text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into notify.seller_notification (seller_id, kind, entity_type, entity_id, params, dedupe_key)
  values (p_seller_id, p_kind, p_entity_type, p_entity_id, coalesce(p_params, '{}'::jsonb), p_dedupe)
  on conflict (seller_id, dedupe_key) do nothing;
exception when others then
  raise warning 'seller notification not written (%): %', p_kind, sqlerrm;
end $$;

create function notify.on_shipment_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_s oms.shipment%rowtype; v_no text;
begin
  if new.to_status = 'confirmed'
     or (new.to_status in ('cancelled','delivered','delivery_failed','returned_to_seller') and new.actor_role is distinct from 'seller') then
    select * into v_s from oms.shipment where id = new.shipment_id;
    if found then
      select o.order_no::text into v_no from oms."order" o where o.id = v_s.order_id;
      perform notify.add_seller_notification(
        v_s.seller_id, case when new.to_status = 'confirmed' then 'order_new' else 'order_update' end, 'shipment', v_s.id,
        jsonb_build_object('order_no', v_no, 'status', new.to_status),
        'shipment:' || v_s.id::text || ':' || new.to_status || ':' || new.id::text);
    end if;
  end if;
  return null;
exception when others then
  raise warning 'shipment notification skipped: %', sqlerrm;
  return null;
end $$;
create trigger seller_notify after insert on oms.shipment_event
  for each row execute function notify.on_shipment_event();

create function notify.on_product_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status is not distinct from old.status then return null; end if;
  if old.status = 'in_review' and new.status = 'published' then
    perform notify.add_seller_notification(new.seller_id, 'product_approved', 'product', new.id,
      jsonb_build_object('title', new.title), 'product:' || new.id::text || ':approved:' || new.version::text);
  elsif old.status = 'in_review' and new.status = 'rejected' then
    perform notify.add_seller_notification(new.seller_id, 'product_rejected', 'product', new.id,
      jsonb_build_object('title', new.title, 'reason', new.review_reason), 'product:' || new.id::text || ':rejected:' || new.version::text);
  elsif old.status in ('draft','rejected') and new.status = 'in_review' then
    perform notify.add_seller_notification(new.seller_id, 'product_in_review', 'product', new.id,
      jsonb_build_object('title', new.title, 'resubmission', old.status = 'rejected'), 'product:' || new.id::text || ':in_review:' || new.version::text);
  end if;
  return null;
exception when others then
  raise warning 'product notification skipped: %', sqlerrm;
  return null;
end $$;
create trigger seller_notify after update of status on catalog.product
  for each row execute function notify.on_product_status();

create function notify.on_application_event() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind in ('approved','rejected','info_requested') then
    perform notify.add_seller_notification(new.seller_id,
      case new.kind when 'approved' then 'kyc_approved' when 'rejected' then 'kyc_rejected' else 'kyc_info_needed' end,
      'seller', new.seller_id, jsonb_build_object('reason', new.reason), 'kyc:' || new.id::text);
  end if;
  return null;
exception when others then
  raise warning 'kyc notification skipped: %', sqlerrm;
  return null;
end $$;
create trigger seller_notify after insert on parties.seller_application_event
  for each row execute function notify.on_application_event();

create function notify.on_seller_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.status in ('warned','on_hold','suspended') then
    perform notify.add_seller_notification(new.id, 'account_alert', 'seller', new.id,
      jsonb_build_object('status', new.status), 'seller-status:' || new.id::text || ':' || new.status || ':' || new.version::text);
  end if;
  return null;
exception when others then
  raise warning 'account notification skipped: %', sqlerrm;
  return null;
end $$;
create trigger seller_notify after update of status on parties.seller
  for each row execute function notify.on_seller_status();

-- ---------------------------------------------------------------------------------------------------------------------
-- api.my_notifications
-- ---------------------------------------------------------------------------------------------------------------------
create function api.my_notifications(p_limit int default 20, p_after jsonb default null, p_unread_only boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_ids uuid[]; v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_at timestamptz; v_id uuid; v_items jsonb; v_next jsonb; v_unread int; v_count int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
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

-- ---------------------------------------------------------------------------------------------------------------------
-- api.mark_notifications_read: only the caller's sellers' rows; ids of anyone else update nothing.
-- ---------------------------------------------------------------------------------------------------------------------
create function api.mark_notifications_read(p_ids uuid[] default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_ids uuid[]; v_n int; v_unread int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_ids is not null and cardinality(p_ids) > 200 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
  update notify.seller_notification n set read_at = now()
   where n.seller_id = any (v_ids) and n.read_at is null and (p_ids is null or n.id = any (p_ids));
  get diagnostics v_n = row_count;
  select count(*) into v_unread from notify.seller_notification n where n.seller_id = any (v_ids) and n.read_at is null;
  return jsonb_build_object('updated', v_n, 'unread_count', v_unread);
end $$;

revoke all on function api.my_notifications(int, jsonb, boolean) from public, anon, service_role;
grant execute on function api.my_notifications(int, jsonb, boolean) to authenticated;
revoke all on function api.mark_notifications_read(uuid[]) from public, anon, service_role;
grant execute on function api.mark_notifications_read(uuid[]) to authenticated;
revoke all on function notify.add_seller_notification(uuid, text, text, uuid, jsonb, text) from public, anon, authenticated, service_role;
revoke all on function notify.on_shipment_event() from public, anon, authenticated, service_role;
revoke all on function notify.on_product_status() from public, anon, authenticated, service_role;
revoke all on function notify.on_application_event() from public, anon, authenticated, service_role;
revoke all on function notify.on_seller_status() from public, anon, authenticated, service_role;
