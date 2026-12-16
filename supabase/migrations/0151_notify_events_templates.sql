-- 0151_notify_events_templates
-- Source: docs/05-system-design.md 30 (event -> notify lane -> dedupe -> consent -> locale -> template -> send), docs/03-PRD.md 312 (notifications),
-- docs/DBSCHEMA.md 22.1 and 29.1 (C-151, this entry), 0087 / 0099 (the complainant's copy: support.grievance.copy_sent_at).
-- Depends on 0150 (notify.job, enqueue_job, template), 0011 (oms), 0066 (support.grievance), 0076 (support.ticket), 0064 (privacy events),
-- 0077 (review.published), 0006 (parties.seller), 0010 (platform.emit_outbox_event).
--
-- WHAT THIS ADDS
--   notify.event_rule     data, not code: (event type -> resolver -> template key -> category -> channel chain). A new feature plugs in by adding
--                         rows and templates. RETURNS: `return.*` events already reach the notify lane; add rules and templates for them when the
--                         returns lane wants messages. Nothing for returns is built here.
--   notify.resolve        ONE function that turns (resolver, aggregate id, payload) into recipients and small scalar variables. It reads the
--                         database, so a payload can never name someone else's phone. It returns NO contact value.
--   notify.plan_event     what the worker calls per outbox event: runs every enabled rule, enqueues jobs idempotently, returns how many were new.
--   shipment.delivered    a new outbox event (trigger on oms.shipment_event, swallows its own failure like the 0070 triggers): delivery had no event.
--   notify.template       starter drafts (en and hi, SMS and WhatsApp share a wording): NOT approved, no DLT id. Only the sandbox may use a draft.
--   notify.mark_dead_events is not needed: a malformed event raises here, the consumer retries it and sends it to the notify_dlq queue.
--
-- DECISIONS (owner approved the defaults, 2026-12-16)
--   * The delivery code is NEVER in a message body. A dispatch message for SELF and PICKUP says to open the order to see it (order_dispatched_code).
--   * order.placed produces a message only for prepaid orders: for cash on delivery the confirmation follows at once and two messages would cost twice.
--   * One message per recipient per event; the seller gets one message per owner even when one order spans several of their shops.
--   * The complainant's copy goes to the contact given on the form: a phone first (WhatsApp, then SMS), an email only on the email channel.
--
-- NOT built: grievance_rejected wording (a rejected grievance sends nothing yet, asked in CLIENT-DECISIONS), marketing templates (none exist),
-- a message for ticket status changes, payment and refund messages (they belong to the payments lane), return messages.
set lock_timeout = '5s';

-- ===== rules =====
create table notify.event_rule (
  id              int generated always as identity primary key,
  event_type      text not null check (char_length(event_type) between 3 and 80),
  resolver        text not null check (resolver in ('order_customer', 'order_customer_prepaid', 'shipment_customer', 'shipment_customer_code',
                    'shipment_customer_plain', 'order_sellers', 'ticket_requester', 'review_seller', 'grievance_received',
                    'grievance_acknowledged', 'grievance_resolved', 'user_self', 'erasure_scheduled')),
  template_key    text not null check (template_key ~ '^[a-z][a-z0-9_]{2,60}$'),
  category        text not null default 'transactional' check (category in ('transactional', 'marketing', 'legal')),
  chain           text[] not null default '{whatsapp,sms}' check (cardinality(chain) between 1 and 3 and chain <@ array['whatsapp', 'sms', 'email']),
  once_per_entity boolean not null default false,
  enabled         boolean not null default true,
  unique (event_type, template_key)
);
create index on notify.event_rule (event_type) where enabled;
alter table notify.event_rule enable row level security;
alter table notify.event_rule owner to r_notify;

insert into notify.event_rule (event_type, resolver, template_key, category, chain, once_per_entity) values
  ('order.placed',                'order_customer_prepaid',   'order_placed',          'transactional', '{whatsapp,sms}', true),
  ('order.confirmed',             'order_customer',           'order_confirmed',       'transactional', '{whatsapp,sms}', true),
  ('order.confirmed',             'order_sellers',            'seller_new_order',      'transactional', '{whatsapp,sms}', false),
  ('order.cancelled',             'order_customer',           'order_cancelled',       'transactional', '{whatsapp,sms}', true),
  ('shipment.packed',             'shipment_customer',        'order_packed',          'transactional', '{whatsapp,sms}', true),
  ('shipment.out_for_delivery',   'shipment_customer_plain',  'order_dispatched',      'transactional', '{whatsapp,sms}', true),
  ('shipment.out_for_delivery',   'shipment_customer_code',   'order_dispatched_code', 'transactional', '{whatsapp,sms}', true),
  ('shipment.delivered',          'shipment_customer',        'order_delivered',       'transactional', '{whatsapp,sms}', true),
  ('ticket.message_posted',       'ticket_requester',         'ticket_reply',          'transactional', '{whatsapp,sms}', false),
  ('review.published',            'review_seller',            'seller_new_review',     'transactional', '{whatsapp,sms}', true),
  ('grievance.received',          'grievance_received',       'grievance_received',    'legal',         '{whatsapp,sms,email}', true),
  ('grievance.status_changed',    'grievance_acknowledged',   'grievance_acknowledged','legal',         '{whatsapp,sms,email}', true),
  ('grievance.status_changed',    'grievance_resolved',       'grievance_resolved',    'legal',         '{whatsapp,sms,email}', true),
  ('privacy.export_ready',        'user_self',                'export_ready',          'transactional', '{whatsapp,sms}', false),
  ('privacy.erasure_requested',   'erasure_scheduled',        'erasure_scheduled',     'transactional', '{whatsapp,sms}', false);

-- ===== resolver =====
create function notify.resolve(p_resolver text, p_aggregate_id text, p_payload jsonb)
returns table (kind text, ref text, user_id uuid, entity_type text, entity_id text, vars jsonb, locale text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_order uuid;
  v_ship  uuid;
  v_g     support.grievance%rowtype;
begin
  p_payload := coalesce(p_payload, '{}'::jsonb);

  if p_resolver in ('order_customer', 'order_customer_prepaid') then
    v_order := nullif(p_payload ->> 'order_id', '')::uuid;
    return query
      select 'user'::text, o.customer_id::text, o.customer_id, 'order'::text, o.id::text,
             jsonb_build_object('order_no', o.order_no::text),
             case when pr.locale = 'hi-IN' then 'hi' else 'en' end
        from oms."order" o left join identity.user_profile pr on pr.user_id = o.customer_id
       where o.id = v_order and (p_resolver = 'order_customer' or o.payment_method <> 'cod');

  elsif p_resolver in ('shipment_customer', 'shipment_customer_code', 'shipment_customer_plain') then
    v_ship := coalesce(nullif(p_payload ->> 'shipment_id', '')::uuid, nullif(p_aggregate_id, '')::uuid);
    return query
      select 'user'::text, o.customer_id::text, o.customer_id, 'shipment'::text, s.id::text,
             jsonb_build_object('order_no', o.order_no::text, 'shop', sl.display_name),
             case when pr.locale = 'hi-IN' then 'hi' else 'en' end
        from oms.shipment s
        join oms."order" o on o.id = s.order_id
        join parties.seller sl on sl.id = s.seller_id
        left join identity.user_profile pr on pr.user_id = o.customer_id
       where s.id = v_ship
         and (p_resolver = 'shipment_customer'
              or (p_resolver = 'shipment_customer_code' and s.delivery_mode in ('SELF', 'PICKUP'))
              or (p_resolver = 'shipment_customer_plain' and s.delivery_mode not in ('SELF', 'PICKUP')));

  elsif p_resolver = 'order_sellers' then
    v_order := nullif(p_payload ->> 'order_id', '')::uuid;
    return query
      select 'user'::text, w.owner::text, w.owner, 'order'::text, v_order::text,
             jsonb_build_object('order_no', o.order_no::text),
             case when pr.locale = 'hi-IN' then 'hi' else 'en' end
        from (select distinct sl.owner_user_id as owner from oms.shipment s join parties.seller sl on sl.id = s.seller_id where s.order_id = v_order) w
        join oms."order" o on o.id = v_order
        left join identity.user_profile pr on pr.user_id = w.owner;

  elsif p_resolver = 'ticket_requester' then
    -- a staff reply the requester may see; an internal note never leaves the building
    if coalesce(p_payload ->> 'author_type', '') <> 'staff' or coalesce((p_payload ->> 'is_internal')::boolean, true) then return; end if;
    return query
      select 'user'::text, t.requester_id::text, t.requester_id, 'ticket'::text, t.id::text,
             jsonb_build_object('ticket_no', t.ticket_no),
             case when pr.locale = 'hi-IN' then 'hi' else 'en' end
        from support.ticket t left join identity.user_profile pr on pr.user_id = t.requester_id
       where t.id = coalesce(nullif(p_payload ->> 'ticket_id', '')::uuid, nullif(p_aggregate_id, '')::uuid);

  elsif p_resolver = 'review_seller' then
    return query
      select 'user'::text, sl.owner_user_id::text, sl.owner_user_id, 'review'::text, p_aggregate_id,
             '{}'::jsonb,
             case when pr.locale = 'hi-IN' then 'hi' else 'en' end
        from parties.seller sl left join identity.user_profile pr on pr.user_id = sl.owner_user_id
       where sl.id = nullif(p_payload ->> 'seller_id', '')::uuid;

  elsif p_resolver in ('grievance_received', 'grievance_acknowledged', 'grievance_resolved') then
    if p_resolver = 'grievance_acknowledged' and coalesce(p_payload ->> 'to', '') <> 'acknowledged' then return; end if;
    if p_resolver = 'grievance_resolved' and coalesce(p_payload ->> 'to', '') <> 'resolved' then return; end if;
    select * into v_g from support.grievance g
     where g.id = coalesce(nullif(p_payload ->> 'grievance_id', '')::uuid, nullif(p_aggregate_id, '')::uuid);
    if not found then return; end if;
    return query
      select 'grievance_contact'::text, v_g.id::text, v_g.complainant_id, 'grievance'::text, v_g.id::text,
             jsonb_build_object('grievance_no', v_g.grievance_no),
             coalesce((select case when pr.locale = 'hi-IN' then 'hi' else 'en' end from identity.user_profile pr where pr.user_id = v_g.complainant_id), 'en');

  elsif p_resolver = 'user_self' then
    return query
      select 'user'::text, u.user_id::text, u.user_id, 'user'::text, u.user_id::text, '{}'::jsonb,
             case when u.locale = 'hi-IN' then 'hi' else 'en' end
        from identity.user_profile u where u.user_id = nullif(p_payload ->> 'user_id', '')::uuid;

  elsif p_resolver = 'erasure_scheduled' then
    return query
      select 'user'::text, u.user_id::text, u.user_id, 'user'::text, nullif(p_payload ->> 'request_id', ''),
             jsonb_build_object('date', to_char((nullif(p_payload ->> 'due_at', '')::timestamptz) at time zone 'Asia/Kolkata', 'DD Mon YYYY')),
             case when u.locale = 'hi-IN' then 'hi' else 'en' end
        from identity.user_profile u
       where u.user_id = nullif(p_payload ->> 'user_id', '')::uuid and nullif(p_payload ->> 'due_at', '') is not null;
  end if;
end $$;

-- ===== planner =====
create function notify.plan_event(p_event jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_type  text := p_event ->> 'event_type';
  v_id    bigint;
  rl      notify.event_rule%rowtype;
  rc      record;
  v_new   int := 0;
  v_job   bigint;
begin
  if p_event is null or jsonb_typeof(p_event) <> 'object' or v_type is null or (p_event ->> 'event_id') !~ '^[0-9]{1,18}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_id := (p_event ->> 'event_id')::bigint;
  for rl in select * from notify.event_rule r where r.event_type = v_type and r.enabled order by r.id loop
    for rc in select * from notify.resolve(rl.resolver, p_event ->> 'aggregate_id', p_event -> 'payload') loop
      if rl.once_per_entity and rc.entity_id is not null and exists (
           select 1 from notify.job j where j.template_key = rl.template_key and j.recipient_kind = rc.kind and j.recipient_ref = rc.ref
              and j.entity_id = rc.entity_id and j.status <> 'dead') then
        continue;
      end if;
      v_job := notify.enqueue_job(v_id, v_type, rl.template_key, rl.category, rl.chain, rc.kind, rc.ref, rc.user_id, rc.entity_type,
                                  rc.entity_id, rc.vars, rc.locale);
      if v_job is not null then v_new := v_new + 1; end if;
    end loop;
  end loop;
  return v_new;
end $$;

-- ===== the delivery event that did not exist =====
create function notify.tg_shipment_delivered() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype;
begin
  if new.to_status = 'delivered' then
    select * into s from oms.shipment where id = new.shipment_id;
    if found then
      perform platform.emit_outbox_event('shipment', s.id::text, 'shipment.delivered',
        jsonb_build_object('shipment_id', s.id, 'order_id', s.order_id, 'seller_id', s.seller_id, 'delivery_mode', s.delivery_mode), new.actor_id);
    end if;
  end if;
  return null;
exception when others then
  raise warning 'shipment.delivered event not written: %', sqlerrm;     -- a notification problem must never roll back a delivery
  return null;
end $$;
create trigger notify_shipment_delivered after insert on oms.shipment_event for each row execute function notify.tg_shipment_delivered();

-- ===== starter wording (DRAFT; SMS and WhatsApp share it; Hindi needs a native review, docs/hindi-review/hindi-strings-notifications.csv) =====
insert into notify.template (template_key, channel, locale, category, body, variables, status)
select k.key, c.channel, k.locale, k.category, k.body, k.vars, 'draft'
  from (values
    ('order_placed',          'en', 'transactional', 'Korza: We have received your order {{order_no}}. We will confirm it shortly.', array['order_no']),
    ('order_placed',          'hi', 'transactional', 'Korza: आपका ऑर्डर {{order_no}} हमें मिल गया है। जल्द ही इसकी पुष्टि होगी।', array['order_no']),
    ('order_confirmed',       'en', 'transactional', 'Korza: Your order {{order_no}} is confirmed.', array['order_no']),
    ('order_confirmed',       'hi', 'transactional', 'Korza: आपका ऑर्डर {{order_no}} पक्का हो गया है।', array['order_no']),
    ('order_cancelled',       'en', 'transactional', 'Korza: Your order {{order_no}} was cancelled. Open the order for details.', array['order_no']),
    ('order_cancelled',       'hi', 'transactional', 'Korza: आपका ऑर्डर {{order_no}} रद्द हो गया है। ब्योरे के लिए ऑर्डर खोलें।', array['order_no']),
    ('order_packed',          'en', 'transactional', 'Korza: Your order {{order_no}} from {{shop}} is packed.', array['order_no', 'shop']),
    ('order_packed',          'hi', 'transactional', 'Korza: {{shop}} से आपका ऑर्डर {{order_no}} पैक हो गया है।', array['order_no', 'shop']),
    ('order_dispatched',      'en', 'transactional', 'Korza: Your order {{order_no}} from {{shop}} is on its way.', array['order_no', 'shop']),
    ('order_dispatched',      'hi', 'transactional', 'Korza: {{shop}} से आपका ऑर्डर {{order_no}} रास्ते में है।', array['order_no', 'shop']),
    ('order_dispatched_code', 'en', 'transactional', 'Korza: Your order {{order_no}} from {{shop}} is on its way. Open the order in Korza to see your delivery code.', array['order_no', 'shop']),
    ('order_dispatched_code', 'hi', 'transactional', 'Korza: {{shop}} से आपका ऑर्डर {{order_no}} रास्ते में है। डिलीवरी कोड देखने के लिए Korza में ऑर्डर खोलें।', array['order_no', 'shop']),
    ('order_delivered',       'en', 'transactional', 'Korza: Your order {{order_no}} from {{shop}} was delivered. Thank you.', array['order_no', 'shop']),
    ('order_delivered',       'hi', 'transactional', 'Korza: {{shop}} से आपका ऑर्डर {{order_no}} डिलीवर हो गया है। धन्यवाद।', array['order_no', 'shop']),
    ('ticket_reply',          'en', 'transactional', 'Korza: There is a new reply on your support ticket {{ticket_no}}. Open it in Korza.', array['ticket_no']),
    ('ticket_reply',          'hi', 'transactional', 'Korza: आपके सहायता टिकट {{ticket_no}} पर नया जवाब आया है। Korza में खोलें।', array['ticket_no']),
    ('seller_new_order',      'en', 'transactional', 'Korza: New order {{order_no}} is waiting for you. Open the seller app to accept it.', array['order_no']),
    ('seller_new_order',      'hi', 'transactional', 'Korza: नया ऑर्डर {{order_no}} आपका इंतज़ार कर रहा है। स्वीकार करने के लिए सेलर ऐप खोलें।', array['order_no']),
    ('seller_new_review',     'en', 'transactional', 'Korza: A customer reviewed one of your products. Open Reviews to reply.', array[]::text[]),
    ('seller_new_review',     'hi', 'transactional', 'Korza: किसी ग्राहक ने आपके एक उत्पाद की समीक्षा की है। जवाब देने के लिए समीक्षाएँ खोलें।', array[]::text[]),
    ('grievance_received',    'en', 'legal',         'Korza: We have recorded your grievance {{grievance_no}}. Keep this number to check its status.', array['grievance_no']),
    ('grievance_received',    'hi', 'legal',         'Korza: आपकी शिकायत {{grievance_no}} दर्ज हो गई है। स्थिति देखने के लिए यह नंबर संभालकर रखें।', array['grievance_no']),
    ('grievance_acknowledged','en', 'legal',         'Korza: Your grievance {{grievance_no}} has been acknowledged and is being looked at.', array['grievance_no']),
    ('grievance_acknowledged','hi', 'legal',         'Korza: आपकी शिकायत {{grievance_no}} मिल गई है और उस पर काम हो रहा है।', array['grievance_no']),
    ('grievance_resolved',    'en', 'legal',         'Korza: Your grievance {{grievance_no}} has been resolved. See the status page for the reply.', array['grievance_no']),
    ('grievance_resolved',    'hi', 'legal',         'Korza: आपकी शिकायत {{grievance_no}} का समाधान हो गया है। जवाब के लिए स्थिति पेज देखें।', array['grievance_no']),
    ('export_ready',          'en', 'transactional', 'Korza: Your data export is ready. Open Account, then Privacy, to download it.', array[]::text[]),
    ('export_ready',          'hi', 'transactional', 'Korza: आपका डेटा एक्सपोर्ट तैयार है। डाउनलोड के लिए अकाउंट, फिर प्राइवेसी खोलें।', array[]::text[]),
    ('erasure_scheduled',     'en', 'transactional', 'Korza: Your account deletion is scheduled for {{date}}. You can cancel it before then from Account, Privacy.', array['date']),
    ('erasure_scheduled',     'hi', 'transactional', 'Korza: आपके अकाउंट का हटाया जाना {{date}} को तय है। उससे पहले अकाउंट, प्राइवेसी से इसे रद्द कर सकते हैं।', array['date'])
  ) as k(key, locale, category, body, vars)
  cross join (values ('sms'), ('whatsapp')) as c(channel)
on conflict do nothing;

-- ===== grants =====
revoke all on function notify.resolve(text, text, jsonb), notify.plan_event(jsonb) from public, anon, authenticated, service_role;
grant execute on function notify.plan_event(jsonb) to r_worker, postgres;
