-- 0152_notify_preferences_privacy
-- Source: docs/03-PRD.md 312 (consent and quiet hours), docs/05-system-design.md 30 (consent / category check, quiet hours, locale), docs/DBSCHEMA.md
-- 22.1 (notify.preference), 20 (consent ledger), 29.1 (C-152, this entry), docs/RULES.md (personal data export and erasure).
-- Depends on 0150 (notify.job, notification_log, channel_plan), 0151 (rules), 0064 (compliance.consent_current, api.set_my_consent,
-- compliance.require_user, compliance.audit, build_export, erase_user), 0121 (erase_user text), 0135 (build_export text).
--
-- WHAT THIS ADDS
--   notify.preference           one row per person: the order of channels they want (default WhatsApp, then SMS). Marketing consent is NOT here:
--                               it stays in the consent ledger (compliance.consent_record), the only place consent lives.
--   notify.channel_plan         REPLACED (0150 text): the decision made when a job is created.
--       transactional and legal  always allowed. The person's channel order is honoured; if none of their chosen channels is on the rule's chain
--                                the rule's own chain is used instead, so an order or grievance message can never be lost to a preference.
--       marketing                needs a granted ledger row for the channel's purpose (marketing_sms, marketing_whatsapp, marketing_email), is
--                                stopped by the kill switch flag notify.marketing_off, and is DELAYED (not dropped) out of quiet hours.
--                                No marketing template or rule exists today; this is the gate for when one does.
--   notify.quiet_hours_end      reads the config row notify.quiet_hours ('HH:MM-HH:MM', IST, may wrap midnight). The window is [TBD, client]:
--                               NO row means no quiet hours (nothing is invented). It applies to marketing only.
--   api.my_notification_prefs / api.set_my_notification_prefs   the person's channel order (signed in; sellers use the same pair for their login).
--   notify.export_json / notify.strip_personal_data            the privacy hooks. Export lists what was sent (when, which template, which channel,
--                               the outcome) and never a body or a recipient hash. Erasure deletes the preference, cancels queued jobs, unlinks the
--                               log and jobs from the person and clears their variables.
--   compliance.erase_user / compliance.build_export            REPLACED from the latest text on origin/main (0121 and 0135), one added line each.
--
-- STOP replies and provider unsubscribe webhooks are not built (they come with the real provider); until then opt-out is the consent ledger.
set lock_timeout = '5s';

create function notify.channels_ok(p_c text[]) returns boolean
language sql immutable set search_path = '' as $$
  select p_c is not null and cardinality(p_c) between 1 and 3 and p_c <@ array['whatsapp', 'sms', 'email']::text[]
     and cardinality(p_c) = (select count(distinct x) from unnest(p_c) x)
$$;

create table notify.preference (
  user_id       uuid primary key references identity.user_profile(user_id),
  channel_order text[] not null default '{whatsapp,sms}' check (notify.channels_ok(channel_order)),
  version       int not null default 0,
  updated_at    timestamptz not null default now()
);
alter table notify.preference enable row level security;
alter table notify.preference owner to r_notify;

insert into platform.feature_flag (key, description, kind, enabled, rollout_pct, updated_by, version) values
  ('notify.marketing_off', 'Stops every promotional message. Order, delivery and legal messages are not affected.', 'kill_switch', false, 100,
   '00000000-0000-0000-0000-000000000000', 0)
on conflict (key) do nothing;

-- the end of the quiet window that contains p_now, or null (no row, a bad row, or not inside the window)
create function notify.quiet_hours_end(p_now timestamptz) returns timestamptz
language plpgsql stable security definer set search_path = '' as $$
declare
  v    text;
  v_s  time;
  v_e  time;
  v_l  timestamp := p_now at time zone 'Asia/Kolkata';
  v_t  time := (p_now at time zone 'Asia/Kolkata')::time;
  v_end timestamp;
begin
  select c.value #>> '{}' into v from platform.config_value c
   where c.key = 'notify.quiet_hours' and c.scope = 'global' and c.approved_by is not null and c.valid @> pg_catalog.now()
     and pg_catalog.jsonb_typeof(c.value) = 'string'
   order by pg_catalog.lower(c.valid) desc, c.id desc limit 1;
  if v is null or v !~ '^([01][0-9]|2[0-3]):[0-5][0-9]-([01][0-9]|2[0-3]):[0-5][0-9]$' then return null; end if;   -- a bad value means no window
  v_s := split_part(v, '-', 1)::time;
  v_e := split_part(v, '-', 2)::time;
  if v_s = v_e then return null; end if;
  if not ((v_s < v_e and v_t >= v_s and v_t < v_e) or (v_s > v_e and (v_t >= v_s or v_t < v_e))) then return null; end if;
  v_end := date_trunc('day', v_l) + v_e;
  if v_end <= v_l then v_end := v_end + interval '1 day'; end if;
  return v_end at time zone 'Asia/Kolkata';
end $$;

create or replace function notify.channel_plan(p_user_id uuid, p_category text, p_rule_chain text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pref  text[];
  v_chain text[];
  v_run   timestamptz;
begin
  select p.channel_order into v_pref from notify.preference p where p.user_id = p_user_id;
  if v_pref is null then
    v_chain := p_rule_chain;
  else
    v_chain := array(select t.c from unnest(v_pref) with ordinality t(c, o) where t.c = any (p_rule_chain) order by t.o);
    if cardinality(v_chain) = 0 then
      if p_category = 'marketing' then
        return jsonb_build_object('chain', '[]'::jsonb, 'suppress', 'channel_not_chosen', 'run_after', null);
      end if;
      v_chain := p_rule_chain;                    -- transactional and legal messages must stay reachable
    end if;
  end if;

  if p_category = 'marketing' then
    if platform.flag_on('notify.marketing_off') then
      return jsonb_build_object('chain', '[]'::jsonb, 'suppress', 'marketing_off', 'run_after', null);
    end if;
    v_chain := array(select c from unnest(v_chain) c
                      where exists (select 1 from compliance.consent_current cc
                                     where cc.user_id = p_user_id and cc.purpose = 'marketing_' || c and cc.status = 'granted'));
    if cardinality(v_chain) = 0 then
      return jsonb_build_object('chain', '[]'::jsonb, 'suppress', 'opted_out', 'run_after', null);
    end if;
    v_run := notify.quiet_hours_end(now());
  end if;
  return jsonb_build_object('chain', to_jsonb(v_chain), 'suppress', null, 'run_after', v_run);
end $$;

-- ===== the person's own settings =====
create function api.my_notification_prefs() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := compliance.require_user();
  v_ch  text[];
  v_ver int;
begin
  select p.channel_order, p.version into v_ch, v_ver from notify.preference p where p.user_id = v_uid;
  return jsonb_build_object(
    'channels', to_jsonb(coalesce(v_ch, array['whatsapp', 'sms'])),
    'available', jsonb_build_array('whatsapp', 'sms', 'email'),
    'has_phone', exists (select 1 from auth.users u where u.id = v_uid and nullif(u.phone, '') is not null),
    'has_email', exists (select 1 from identity.user_profile u where u.user_id = v_uid and nullif(btrim(u.email), '') is not null),
    'version', coalesce(v_ver, 0));
end $$;

create function api.set_my_notification_prefs(p_channels text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := compliance.require_user();
  v_n   int;
begin
  if not notify.channels_ok(p_channels) then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'one to three distinct channels from whatsapp, sms, email';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('notify_pref:' || v_uid::text, 0));
  insert into notify.preference as p (user_id, channel_order, version) values (v_uid, p_channels, 1)
  on conflict (user_id) do update
     set channel_order = excluded.channel_order, updated_at = now(), version = p.version + 1
   where p.channel_order is distinct from excluded.channel_order;          -- the same list again changes nothing
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform compliance.audit(v_uid, 'notify.preference.change', 'notify.preference', v_uid::text, null, jsonb_build_object('channels', to_jsonb(p_channels)));
  end if;
  return api.my_notification_prefs();
end $$;

-- ===== privacy hooks =====
create function notify.export_json(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'channel_order', (select to_jsonb(p.channel_order) from notify.preference p where p.user_id = p_user),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('at', l.at, 'template', l.template_key, 'channel', l.channel, 'status', l.status,
                                                              'reason', l.failure_code) order by l.at desc, l.id desc)
                            from (select * from notify.notification_log x where x.user_id = p_user order by x.at desc, x.id desc limit 1000) l),
                         '[]'::jsonb))
$$;

create function notify.strip_personal_data(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from notify.preference where user_id = p_user;
  -- a message still waiting for this person is cancelled, not sent to nobody
  update notify.job set status = 'suppressed', suppressed_reason = 'user_erased', leased_until = null
   where user_id = p_user and status in ('queued', 'sending');
  update notify.job set user_id = null, recipient_ref = 'erased-' || id::text, vars = '{}'::jsonb, entity_id = null
   where user_id = p_user;
  update notify.notification_log set user_id = null, recipient_hash = null, entity_id = null where user_id = p_user;
end $$;

revoke all on function notify.channels_ok(text[]), notify.quiet_hours_end(timestamptz), notify.channel_plan(uuid, text, text[]),
  notify.export_json(uuid), notify.strip_personal_data(uuid) from public, anon, authenticated, service_role;
revoke all on function api.my_notification_prefs(), api.set_my_notification_prefs(text[]) from public, anon, authenticated, service_role;
grant execute on function api.my_notification_prefs(), api.set_my_notification_prefs(text[]) to authenticated;

-- ===== replaced from the LATEST text on origin/main: erase_user from 0121, build_export from 0135 =====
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
                    'totals', jsonb_build_object('items_paise', o.items_total_paise, 'delivery_fee_paise', o.delivery_fee_paise,
                                                 'cod_fee_paise', o.cod_fee_paise, 'round_off_paise', o.round_off_paise,
                                                 'grand_total_paise', o.grand_total_paise),
                    'items', (select coalesce(jsonb_agg(jsonb_build_object(
                                'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'), 'qty', i.qty,
                                'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise,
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
    'notifications', notify.export_json(v_r.user_id))
    into v_out;
  perform compliance.audit(v_r.user_id, 'compliance.export.build', 'compliance.data_export_request', v_r.id::text, null, null);
  return v_out;
end $$;
