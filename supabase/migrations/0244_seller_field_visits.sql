-- 0244_seller_field_visits
-- Source: docs/03-PRD.md 3.5 (field_agent), 11 (field visits for maker and onboarding), docs/DBSCHEMA.md 29.1 (C-247), tools/ui-audit/WAVE3-BRIEF.md lane 3C item 5.
-- Depends on 0111 (admin seller directory: sellers.view, parties.seller statuses), 0105 (maker evidence: the privacy pattern copied here), 0004 (api.has_permission, AAL2).
--
-- WHAT THIS ADDS: a log of field visits to a seller (a staff member went to the workshop or shop). Insert-only, one row per visit:
--   parties.seller_field_visit   seller, date visited, outcome from a small list, a short plain-text note, who logged it, when
--   api.admin_field_visits(seller_id)                      the last 50 visits (read: sellers.view or sellers.field_visit)
--   api.admin_field_visit_add(seller, date, outcome, note) one visit (write: sellers.field_visit, AAL2)
--   compliance.export_field_visits(user) / compliance.strip_field_visit_personal_data(user)   privacy hooks, same shape as the maker evidence ones
-- NEW KEY sellers.field_visit (draft: super_admin, ops_admin, field_agent; AAL2 through has_permission; not an entry key; CLIENT-DECISIONS to record).
-- Rules: outcomes are ok, follow_up, not_present, address_not_found, refused (a reading aid, not a score; no cohorts, no rating). The date cannot be in
-- the future (IST) or more than 366 days back. The note is 3 to 1000 plain characters. Only sellers past KYC (approved, live, warned, on_hold, suspended,
-- closed, the same six the directory shows) can be logged. One audit row per visit (parties.field_visit.add; the outcome and date, never the note).
-- The staff id is never returned, only the display name. A visit cannot be edited or deleted by any screen; erasure of a seller owner blanks the note.
-- Row text never leaves the staff and the owner's own data export. THE TABLE KEEPS ITS seller_id COLUMN: a visited seller has history, so
-- api.admin_delete_seller (0176) refuses to hard-delete it and the screen offers Close instead.
-- Errors (SQLSTATE P0001): not_authenticated, forbidden, invalid_input, not_found, invalid_state.
-- SHARED FUNCTIONS: compliance.build_export (latest text 0196) and compliance.erase_user (latest text 0206) are replaced below with ONE added line each
-- (key 'field_visits' and step 2b9). Another lane that replaces them must keep both lines.
set lock_timeout = '5s';

insert into identity.permission (role_id, code)
select r.id, 'sellers.field_visit' from identity.role r where r.code in ('super_admin', 'ops_admin', 'field_agent') and r.scope = 'platform'
on conflict do nothing;

create table parties.seller_field_visit (
  id         uuid        primary key default gen_random_uuid(),
  seller_id  uuid        not null references parties.seller(id),
  visited_on date        not null,
  outcome    text        not null check (outcome in ('ok', 'follow_up', 'not_present', 'address_not_found', 'refused')),
  note       text        not null check (char_length(note) between 3 and 1000),
  visited_by uuid        not null,
  created_at timestamptz not null default now()
);
create index seller_field_visit_seller on parties.seller_field_visit (seller_id, visited_on desc, created_at desc);
alter table parties.seller_field_visit enable row level security;      -- no policy and no grant: the RPCs below only
alter table parties.seller_field_visit owner to r_parties;
revoke all on parties.seller_field_visit from public, anon, authenticated, service_role;

create function api.admin_field_visits(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_can boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_can := (select api.has_permission('sellers.field_visit'));
  if not (v_can or (select api.has_permission('sellers.view'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_seller_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not exists (select 1 from parties.seller where id = p_seller_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'can_add', v_can,
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', f.id, 'visited_on', f.visited_on, 'outcome', f.outcome, 'note', f.note, 'created_at', f.created_at,
        'by_name', coalesce((select nullif(btrim(u.display_name), '') from identity.user_profile u where u.user_id = f.visited_by), 'Staff'),
        'by_me', f.visited_by = v_uid) order by f.visited_on desc, f.created_at desc, f.id)
      from (select * from parties.seller_field_visit x where x.seller_id = p_seller_id order by x.visited_on desc, x.created_at desc, x.id limit 50) f), '[]'::jsonb));
end $$;

create function api.admin_field_visit_add(p_seller_id uuid, p_visited_on date, p_outcome text, p_note text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid  uuid := (select auth.uid());
  v_note text := btrim(coalesce(p_note, ''));
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  s      parties.seller%rowtype;
  v_id   uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.field_visit')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_seller_id is null or p_visited_on is null or p_visited_on > v_today or p_visited_on < v_today - 366
     or p_outcome is null or p_outcome not in ('ok', 'follow_up', 'not_present', 'address_not_found', 'refused')
     or char_length(v_note) not between 3 and 1000 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into s from parties.seller where id = p_seller_id for share;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.status not in ('approved', 'live', 'warned', 'on_hold', 'suspended', 'closed') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  insert into parties.seller_field_visit (seller_id, visited_on, outcome, note, visited_by)
  values (s.id, p_visited_on, p_outcome, v_note, v_uid) returning id into v_id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'parties.field_visit.add', 'parties.seller', s.id::text, nullif(current_setting('app.request_id', true), ''),
          null, jsonb_build_object('visited_on', p_visited_on, 'outcome', p_outcome));
  return jsonb_build_object('id', v_id);
end $$;

alter function api.admin_field_visits(uuid) owner to postgres;
alter function api.admin_field_visit_add(uuid, date, text, text) owner to postgres;
revoke all on function api.admin_field_visits(uuid), api.admin_field_visit_add(uuid, date, text, text) from public, anon, authenticated, service_role;
grant execute on function api.admin_field_visits(uuid), api.admin_field_visit_add(uuid, date, text, text) to authenticated;

-- ===== privacy hooks (own functions; the shared ones only call them) =====
-- Export: the visits to a seller this person OWNS (their own business). Date, outcome and the note; never who logged it.
create function compliance.export_field_visits(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('visited_on', f.visited_on, 'outcome', f.outcome, 'note', f.note, 'logged_at', f.created_at)
                            order by f.visited_on desc, f.created_at desc, f.id), '[]'::jsonb)
    from parties.seller_field_visit f join parties.seller s on s.id = f.seller_id
   where s.owner_user_id = p_user
$$;
-- Erasure: the free-text note of a visit to a seller this person owns goes; the date, outcome and times stay so the trail still reads.
create function compliance.strip_field_visit_personal_data(p_user uuid) returns void
language sql security definer set search_path = '' as $$
  update parties.seller_field_visit f set note = '[removed]'
   from parties.seller s
   where s.id = f.seller_id and s.owner_user_id = p_user and f.note <> '[removed]'
$$;
alter function compliance.export_field_visits(uuid) owner to postgres;
alter function compliance.strip_field_visit_personal_data(uuid) owner to postgres;
revoke all on function compliance.export_field_visits(uuid), compliance.strip_field_visit_personal_data(uuid) from public, anon, authenticated, service_role;

-- ===== compliance.build_export: the 0196 text with ONE added key ('field_visits') =====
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
    'field_visits', compliance.export_field_visits(v_r.user_id))
    into v_out;
  perform compliance.audit(v_r.user_id, 'compliance.export.build', 'compliance.data_export_request', v_r.id::text, null, null);
  return v_out;
end $$;

-- ===== compliance.erase_user: the 0206 text with ONE added step (2b9) =====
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
  -- 2b9. field-visit notes (0244): the free text of visits to a seller this person owns; date, outcome and times stay. Own function, own test.
  perform compliance.strip_field_visit_personal_data(v_r.user_id);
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
