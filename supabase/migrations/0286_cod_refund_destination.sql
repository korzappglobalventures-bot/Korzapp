-- 0286_cod_refund_destination
-- Numbered 0286, not 0136 of the returns lane: it replaces compliance.build_export from its 0260 text, so it must run AFTER 0260 on a fresh database too.
-- Source: docs/RETURNS-COD-PLAN.md section 1 (slice R4a), docs/RULES.md (personal data), DBSCHEMA C-286.
-- Where a customer wants the money for a CASH ON DELIVERY return. Nothing here moves or posts money: it only keeps the customer's UPI id or bank
-- account, as ciphertext, so that a later slice (the finance queue, a later slice) has somewhere to send it. A prepaid return never needs this (the refund goes
-- back to where it came from).
--   * returns.refund_destination: one row per return. kind upi or bank; the value as an envelope (base64, written by the Edge Function
--     encrypt-refund-field, the same envelope as the seller bank account, bound to the field and the RETURN id); last four in clear; for a bank the IFSC
--     and the account holder's name. No client grant. RLS on. After erasure the ciphertext, last four, IFSC and name are blanked and erased_at is set.
--   * returns.refund_destination_event: insert-only, one row per save (set or changed), with the kind and the time only (no value, no last four).
--   * api.get_return_refund_destination(id): the customer's read AND the gate the Edge Function asks (can_set). Does not touch api.get_my_return.
--   * api.set_return_refund_destination(...): takes ciphertext and last four only, never the plain value (as 0053 does for the seller's bank account).
--   * returns.strip_personal_data and compliance.build_export: replaced from their LATEST text (0121 and 0260) with one added step / key each.
-- When the customer may enter it: the order is COD AND the return is accepted. By default only after the quality check passed (status qc_passed or
-- qc_failed_claim); the approved config row returns.cod_destination_when = "accepted" opens it from the moment the request is accepted. No row = qc_passed.
-- Changes: allowed until the return is closed (the lock "payout started" arrives with the finance queue, a later slice). The cap per return is
-- returns.cod_destination_change_max (a technical default of 5 if no row; one save is not a change).
-- Real UPI ids and bank numbers stay forbidden until KMS exists (docs/runbooks/kms-setup.md): the Edge Function refuses a prod run without KMS.
-- Error codes (P0001): not_authenticated, invalid_input, not_found, invalid_state, too_many_changes.
set lock_timeout = '5s';

create table returns.refund_destination (
  return_id   uuid        primary key references returns.return_request(id),
  kind        text        not null check (kind in ('upi', 'bank')),
  value_enc   text        check (value_enc is null or char_length(value_enc) between 40 and 1024),
  key_id      text        check (key_id is null or key_id ~ '^[A-Za-z0-9._:/-]{1,128}$'),
  last4       text        not null check (char_length(last4) = 4),
  ifsc        text        check (ifsc is null or ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  holder_name text        check (holder_name is null or char_length(holder_name) between 2 and 80),
  changes     int         not null default 0 check (changes >= 0),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  erased_at   timestamptz,
  check ((erased_at is null) = (value_enc is not null and key_id is not null)),
  check (kind = 'bank' or (ifsc is null and holder_name is null))
);

create table returns.refund_destination_event (
  id          bigint      generated always as identity primary key,
  return_id   uuid        not null references returns.return_request(id),
  action      text        not null check (action in ('set', 'changed')),
  kind        text        not null check (kind in ('upi', 'bank')),
  occurred_at timestamptz not null default clock_timestamp()
);
create index refund_destination_event_return_idx on returns.refund_destination_event (return_id, id);
create trigger refund_destination_event_append_only before update or delete on returns.refund_destination_event
  for each row execute function returns.freeze();

alter table returns.refund_destination       enable row level security;
alter table returns.refund_destination_event enable row level security;
alter table returns.refund_destination       owner to r_returns;
alter table returns.refund_destination_event owner to r_returns;
revoke all on all tables in schema returns from public, anon, authenticated, service_role;

-- =====================================================================================================================
-- Customer read (also the gate for the Edge Function)
-- =====================================================================================================================
create function returns.destination_can_set(p_status text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when coalesce(returns.cfg_json('returns.cod_destination_when') #>> '{}', 'qc_passed') = 'accepted'
              then p_status in ('pickup_scheduled', 'dropoff_pending', 'return_picked_up', 'qc_passed', 'qc_failed_claim')
              else p_status in ('qc_passed', 'qc_failed_claim') end
$$;

create function api.get_return_refund_destination(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r returns.return_request%rowtype; d returns.refund_destination%rowtype;
        v_cod boolean; v_max int := returns.cfg_int('returns.cod_destination_change_max', 0, 50, 5); v_can boolean; v_state text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into r from returns.return_request x where x.id = p_id and x.customer_id = v_uid;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select (o.payment_method = 'cod') into v_cod from oms."order" o where o.id = r.order_id;
  if not coalesce(v_cod, false) then return jsonb_build_object('return_id', r.id, 'applies', false); end if;
  select * into d from returns.refund_destination x where x.return_id = r.id;
  v_can := returns.destination_can_set(r.status) and (d.return_id is null or d.changes < v_max);
  v_state := case when d.return_id is not null and d.erased_at is null then 'saved'
                  when returns.destination_can_set(r.status) then 'needed'
                  when r.status in ('refunded', 'refund_denied', 'return_cancelled', 'pickup_rejected', 'not_returnable') then 'closed'
                  else 'not_yet' end;
  return jsonb_strip_nulls(jsonb_build_object(
    'return_id', r.id, 'applies', true, 'state', v_state, 'can_set', v_can,
    'kind', d.kind, 'last4', case when d.erased_at is null then d.last4 end, 'ifsc', d.ifsc, 'holder_name', d.holder_name,
    'changes_left', case when d.return_id is null then v_max else greatest(v_max - d.changes, 0) end,
    'updated_at', d.updated_at));
end $$;

create function api.set_return_refund_destination(p_id uuid, p_kind text, p_enc text, p_key_id text, p_last4 text,
                                                  p_ifsc text default null, p_holder_name text default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := (select auth.uid()); r returns.return_request%rowtype; d returns.refund_destination%rowtype; v_cod boolean;
        v_max int := returns.cfg_int('returns.cod_destination_change_max', 0, 50, 5);
        v_ifsc text := nullif(upper(btrim(p_ifsc)), ''); v_name text := nullif(btrim(p_holder_name), ''); v_had boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_id is null or p_kind is null or p_kind not in ('upi', 'bank')
     or p_enc is null or p_enc !~ '^[A-Za-z0-9+/]+={0,2}$' or char_length(p_enc) not between 40 and 1024
     or p_key_id is null or p_key_id !~ '^[A-Za-z0-9._:/-]{1,128}$'
     or p_last4 is null or p_last4 !~ '^[A-Za-z0-9@._-]{4}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_kind = 'bank' then
    if v_ifsc is null or v_ifsc !~ '^[A-Z]{4}0[A-Z0-9]{6}$' or v_name is null or char_length(v_name) not between 2 and 80 then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
  else
    v_ifsc := null; v_name := null;
  end if;
  select * into r from returns.return_request x where x.id = p_id and x.customer_id = v_uid for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select (o.payment_method = 'cod') into v_cod from oms."order" o where o.id = r.order_id;
  if not coalesce(v_cod, false) then raise exception 'invalid_state' using errcode = 'P0001', detail = 'not a cash on delivery order'; end if;
  if not returns.destination_can_set(r.status) then raise exception 'invalid_state' using errcode = 'P0001', detail = 'return is ' || r.status; end if;
  select * into d from returns.refund_destination x where x.return_id = r.id for update;
  v_had := found and d.erased_at is null;
  if v_had and d.changes >= v_max then raise exception 'too_many_changes' using errcode = 'P0001'; end if;
  insert into returns.refund_destination (return_id, kind, value_enc, key_id, last4, ifsc, holder_name)
  values (r.id, p_kind, p_enc, p_key_id, p_last4, v_ifsc, v_name)
  on conflict (return_id) do update
     set kind = excluded.kind, value_enc = excluded.value_enc, key_id = excluded.key_id, last4 = excluded.last4, ifsc = excluded.ifsc,
         holder_name = excluded.holder_name, changes = returns.refund_destination.changes + 1, updated_at = now(), erased_at = null;
  insert into returns.refund_destination_event (return_id, action, kind) values (r.id, case when v_had then 'changed' else 'set' end, p_kind);
  return api.get_return_refund_destination(r.id);
end $$;

revoke all on function returns.destination_can_set(text) from public, anon, authenticated, service_role;
revoke all on function api.get_return_refund_destination(uuid), api.set_return_refund_destination(uuid, text, text, text, text, text, text)
  from public, anon, service_role;
grant execute on function api.get_return_refund_destination(uuid), api.set_return_refund_destination(uuid, text, text, text, text, text, text)
  to authenticated;

-- =====================================================================================================================
-- Privacy: erasure blanks the value; export lists kind, last four, IFSC and dates (never the ciphertext)
-- =====================================================================================================================
-- returns.strip_personal_data: the 0121 text (the only one) plus step 4 (the refund destination)
create or replace function returns.strip_personal_data(p_user uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_n int := 0; v_c int;
begin
  perform set_config('returns.stripping', 'on', true);
  update returns.return_request set customer_note = null where customer_id = p_user and customer_note is not null;
  get diagnostics v_c = row_count; v_n := v_n + v_c;
  update returns.return_event e set reason = null
   where e.reason is not null and e.actor_kind = 'customer' and e.return_id in (select r.id from returns.return_request r where r.customer_id = p_user);
  get diagnostics v_c = row_count; v_n := v_n + v_c;
  update returns.return_evidence ev set storage_path = 'erased/' || ev.id::text
   where ev.storage_path not like 'erased/%' and ev.return_id in (select r.id from returns.return_request r where r.customer_id = p_user);
  get diagnostics v_c = row_count; v_n := v_n + v_c;
  -- 0286: the customer's refund destination (ciphertext, last four, IFSC, holder name); the row and its kind stay as evidence that one was given
  update returns.refund_destination d
     set value_enc = null, key_id = null, last4 = '****', ifsc = null, holder_name = null, erased_at = now(), updated_at = now()
   where d.erased_at is null and d.return_id in (select r.id from returns.return_request r where r.customer_id = p_user);
  get diagnostics v_c = row_count; v_n := v_n + v_c;
  perform set_config('returns.stripping', 'off', true);
  return v_n;
end $$;

create function returns.destination_export_json(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('return', returns.short_code(d.return_id), 'kind', d.kind,
           'last4', case when d.erased_at is null then d.last4 end, 'ifsc', d.ifsc, 'saved_at', d.created_at, 'changed_at', d.updated_at,
           'changes', d.changes, 'erased_at', d.erased_at) order by d.created_at, d.return_id), '[]'::jsonb)
    from returns.refund_destination d join returns.return_request r on r.id = d.return_id where r.customer_id = p_user
$$;
revoke all on function returns.destination_export_json(uuid) from public, anon, authenticated, service_role;

-- ===== export: the 0260 text of compliance.build_export with ONE added key (return_refund_destinations) =====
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
    'ticket_attachments', support.ticket_attachments_export_json(v_r.user_id),
    'private_cost_prices', compliance.export_sku_costs(v_r.user_id),
    'field_visits', compliance.export_field_visits(v_r.user_id),
    'return_refund_destinations', returns.destination_export_json(v_r.user_id))
    into v_out;
  perform compliance.audit(v_r.user_id, 'compliance.export.build', 'compliance.data_export_request', v_r.id::text, null, null);
  return v_out;
end $$;
