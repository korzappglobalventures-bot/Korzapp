-- 0204_payments_desks
-- Source: docs/RAZORPAY-PLAN.md J "S6" and "S7" (the break desk and the dispute response desk were listed as not built); docs/DBSCHEMA.md C-204.
-- Depends on 0192 (payments.dispute), 0193 (payments.recon_break, parties.recon_require_reader), 0091 (delivery_proof.radius_check), 0013 (tax.invoice).
--
-- NO RAZORPAY CALL EXISTS HERE. Nothing is sent to Razorpay. A person answers a dispute in the Razorpay dashboard and RECORDS that here.
--
-- 1. payments.recon_break_note   insert-only notes on a break: kind 'note' (free text) or 'ack' ("I am looking at it", one per person per break).
--                                A note never clears a break and never changes a number: a break clears only when a later run no longer finds it
--                                (the 0193 rule). A fix that moves money stays a posted adjustment with maker-checker (not built, PHASES 15).
-- 2. payments.dispute_note       insert-only notes on a dispute: 'note', 'evidence' (what was gathered), 'responded' (a person answered in the
--                                provider dashboard; the reference is the provider's case or response id, free text), 'decision'.
-- 3. RPCs (finance keys settlement.prepare or settlement.approve, AAL2 through has_permission; the same gate as the 0193 reads):
--      api.admin_recon_break_detail(id), admin_recon_break_note(id, kind, body), admin_recon_break_marks(ids)
--      api.admin_dispute_list(status), admin_dispute_detail(id) (with the evidence pack), admin_dispute_note(id, kind, body, reference),
--      api.admin_dispute_review_done(id, note)  (a person looked at a dispute flagged needs_review; clears the flag, one audit row, never touches money)
-- 4. EVIDENCE PACK  facts read from our own tables, nothing invented: order, items, payment capture, each shipment's delivery state, the delivery
--      proof (code verified, photo attached, the GPS verdict as recorded, never the coordinates), the invoice number, refunds already made.
--      Personal data returned: the ship-to CITY and PINCODE only. No name, phone, street, email, coordinates, delivery code or file path.
--      A `checklist` of yes/no lines says what evidence exists; staff attach the documents themselves in the provider dashboard.
-- Technical limits (developer choice, not business rules): note body 3 to 1000 (break) or 2000 (dispute) characters, at most 50 notes on a break and 100 on a dispute.
set lock_timeout = '5s';

-- ===== 1 and 2. tables =====
create table payments.recon_break_note (
  id         bigint generated always as identity primary key,
  break_id   bigint not null references payments.recon_break(id) on delete restrict,
  kind       text not null check (kind in ('note', 'ack')),
  body       text not null check (length(body) between 3 and 1000),
  actor_id   uuid not null,                                         -- ref: identity.user_profile(user_id); no FK (3.2)
  created_at timestamptz not null default now()
);
create index recon_break_note_break_idx on payments.recon_break_note (break_id, id);
create unique index recon_break_note_one_ack on payments.recon_break_note (break_id, actor_id) where kind = 'ack';

create table payments.dispute_note (
  id         bigint generated always as identity primary key,
  dispute_id uuid not null references payments.dispute(id) on delete restrict,
  kind       text not null check (kind in ('note', 'evidence', 'responded', 'decision')),
  body       text not null check (length(body) between 3 and 2000),
  reference  text check (reference is null or length(reference) between 1 and 200),
  actor_id   uuid not null,
  created_at timestamptz not null default now()
);
create index dispute_note_dispute_idx on payments.dispute_note (dispute_id, id);

create function parties.tg_payments_note_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'append_only: % is insert-only', tg_table_name using errcode = 'P0001';
end $$;
create trigger recon_break_note_append_only before update or delete on payments.recon_break_note
  for each row execute function parties.tg_payments_note_guard();
create trigger dispute_note_append_only before update or delete on payments.dispute_note
  for each row execute function parties.tg_payments_note_guard();

alter table payments.recon_break_note enable row level security;   -- no policy: deny-all; read and written only through the functions below
alter table payments.dispute_note     enable row level security;
alter table payments.recon_break_note owner to r_payments;
alter table payments.dispute_note     owner to r_payments;
revoke all on payments.recon_break_note, payments.dispute_note from public, anon, authenticated, service_role;

-- ===== 3a. break desk =====
create function api.admin_recon_break_detail(p_break_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid; b payments.recon_break%rowtype;
begin
  v_uid := parties.recon_require_reader();
  if p_break_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into b from payments.recon_break x where x.id = p_break_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'id', b.id, 'type', b.type, 'severity', b.severity, 'status', b.status, 'amount_paise', b.amount_paise, 'expected_paise', b.expected_paise,
    'actual_paise', b.actual_paise, 'subject_type', b.subject_type, 'subject_id', b.subject_id, 'detail', b.detail, 'suggested_fix', b.suggested_fix,
    'first_seen_at', b.first_seen_at, 'last_seen_at', b.last_seen_at, 'seen_count', b.seen_count, 'cleared_at', b.cleared_at,
    'acked_by_me', exists (select 1 from payments.recon_break_note n where n.break_id = b.id and n.kind = 'ack' and n.actor_id = v_uid),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'body', n.body, 'created_at', n.created_at,
                                                           'by', coalesce(up.display_name, 'Staff'), 'mine', n.actor_id = v_uid) order by n.id)
                         from payments.recon_break_note n left join identity.user_profile up on up.user_id = n.actor_id
                        where n.break_id = b.id), '[]'::jsonb));
end $$;

create function api.admin_recon_break_note(p_break_id bigint, p_kind text, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid; b payments.recon_break%rowtype; v_body text := btrim(coalesce(p_body, '')); v_id bigint; v_n int;
begin
  v_uid := parties.recon_require_reader();
  if p_break_id is null or p_kind is null or p_kind not in ('note', 'ack') or length(v_body) not between 3 and 1000 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into b from payments.recon_break x where x.id = p_break_id for share;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_kind = 'ack' and b.status <> 'open' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'break_not_open'; end if;
  -- one per person: asking twice answers with the first row, nothing is added
  if p_kind = 'ack' then
    select n.id into v_id from payments.recon_break_note n where n.break_id = b.id and n.kind = 'ack' and n.actor_id = v_uid;
    if found then return jsonb_build_object('id', v_id, 'duplicate', true); end if;
  end if;
  select count(*)::int into v_n from payments.recon_break_note n where n.break_id = b.id;
  if v_n >= 50 then raise exception 'invalid_state' using errcode = 'P0001', detail = 'too_many_notes'; end if;
  insert into payments.recon_break_note (break_id, kind, body, actor_id) values (b.id, p_kind, v_body, v_uid) returning id into v_id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'staff', 'payments.recon_break_' || p_kind, 'payments.recon_break', b.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('note_id', v_id, 'type', b.type, 'status', b.status));
  return jsonb_build_object('id', v_id, 'duplicate', false);
end $$;

create function api.admin_recon_break_marks(p_ids bigint[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform parties.recon_require_reader();
  if p_ids is null or cardinality(p_ids) > 100 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('break_id', t.break_id, 'notes', t.notes, 'acks', t.acks, 'last_note_at', t.last_at) order by t.break_id)
                     from (select n.break_id, count(*) filter (where n.kind = 'note')::int as notes, count(*) filter (where n.kind = 'ack')::int as acks,
                                  max(n.created_at) as last_at
                             from payments.recon_break_note n where n.break_id = any (p_ids) group by n.break_id) t), '[]'::jsonb);
end $$;

-- ===== 3b. dispute desk =====
create function api.admin_dispute_list(p_status text default 'action') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform parties.recon_require_reader();
  if p_status is null or p_status not in ('action', 'all', 'open', 'under_review', 'won', 'lost', 'closed', 'review') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(q) order by q.sort_at nulls last, q.raised_at desc)
                     from (select d.id, d.status, d.phase, d.reason_code, d.amount_paise, d.respond_by, d.raised_at, d.needs_review, d.last_event_at,
                                  d.respond_by as sort_at, o.order_no,
                                  (select count(*)::int from payments.dispute_note n where n.dispute_id = d.id) as note_count,
                                  exists (select 1 from payments.dispute_note n where n.dispute_id = d.id and n.kind = 'responded') as responded,
                                  (d.respond_by is not null and d.respond_by < now() and d.status = 'open') as overdue
                             from payments.dispute d left join oms."order" o on o.id = d.order_id
                            where case p_status when 'action' then d.status in ('open', 'under_review') when 'all' then true
                                                when 'review' then d.needs_review else d.status = p_status end
                            order by d.respond_by nulls last, d.raised_at desc limit 100) q), '[]'::jsonb);
end $$;

create function api.admin_dispute_detail(p_dispute_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid; d payments.dispute%rowtype; o oms."order"%rowtype; v_pay jsonb; v_items jsonb; v_ships jsonb; v_refunds jsonb; v_notes jsonb; v_check jsonb;
  v_captured boolean; v_delivered boolean; v_code boolean; v_photo boolean; v_within boolean; v_invoice boolean; v_refunded bigint;
begin
  v_uid := parties.recon_require_reader();
  if p_dispute_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into d from payments.dispute x where x.id = p_dispute_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'body', n.body, 'reference', n.reference, 'created_at', n.created_at,
                                               'by', coalesce(up.display_name, 'Staff'), 'mine', n.actor_id = v_uid) order by n.id), '[]'::jsonb)
    into v_notes from payments.dispute_note n left join identity.user_profile up on up.user_id = n.actor_id where n.dispute_id = d.id;

  if d.order_id is null then
    return jsonb_build_object('dispute', to_jsonb(d) - 'intent_id' - 'order_id', 'notes', v_notes, 'evidence', null,
                              'checklist', jsonb_build_array(jsonb_build_object('code', 'order_matched', 'present', false)));
  end if;
  select * into o from oms."order" x where x.id = d.order_id;

  select jsonb_build_object('captured_at', a.captured_at, 'instrument', a.instrument, 'amount_paise', a.amount_paise)
    into v_pay
    from payments.payment_attempt a join payments.payment_intent i on i.id = a.intent_id
   where i.order_id = o.id and a.status = 'captured' limit 1;
  v_captured := v_pay is not null;

  select coalesce(jsonb_agg(jsonb_build_object('title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'), 'qty', i.qty,
                                               'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise, 'seller_name', sl.display_name)
                            order by i.id), '[]'::jsonb)
    into v_items from oms.order_item i left join parties.seller sl on sl.id = i.seller_id where i.order_id = o.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'shipment_id', s.id, 'seller_name', sl.display_name, 'delivery_mode', s.delivery_mode, 'status', s.status, 'delivered_at', s.delivered_at,
           'proof', (select jsonb_build_object('method', p.method, 'code_verified', p.otp_verified, 'photo_attached', p.photo_media_id is not null,
                                               'gps_verdict', p.radius_check, 'captured_at', p.captured_at)
                       from logistics.delivery_proof p where p.shipment_id = s.id),
           'invoice_number', (select v.number from tax.invoice v where v.shipment_id = s.id and v.doc_type in ('INV', 'BOS', 'SIM') limit 1)
         ) order by s.created_at, s.id), '[]'::jsonb)
    into v_ships from oms.shipment s left join parties.seller sl on sl.id = s.seller_id where s.order_id = o.id;

  select coalesce(jsonb_agg(jsonb_build_object('amount_paise', f.amount_paise, 'status', f.status, 'reason', f.reason, 'initiated_at', f.initiated_at)
                            order by f.initiated_at), '[]'::jsonb),
         coalesce(sum(f.amount_paise) filter (where f.status in ('initiated', 'pending', 'processed', 'manual')), 0)
    into v_refunds, v_refunded
    from payments.refund f join payments.payment_intent i on i.id = f.intent_id where i.order_id = o.id;

  v_delivered := exists (select 1 from oms.shipment s where s.order_id = o.id and s.status in ('delivered', 'picked_up_by_customer', 'settlement_eligible', 'delivered_disputed'));
  v_code      := exists (select 1 from logistics.delivery_proof p join oms.shipment s on s.id = p.shipment_id where s.order_id = o.id and p.otp_verified);
  v_photo     := exists (select 1 from logistics.delivery_proof p join oms.shipment s on s.id = p.shipment_id where s.order_id = o.id and p.photo_media_id is not null);
  v_within    := exists (select 1 from logistics.delivery_proof p join oms.shipment s on s.id = p.shipment_id where s.order_id = o.id and p.radius_check = 'within');
  v_invoice   := exists (select 1 from tax.invoice v where v.order_id = o.id and v.doc_type in ('INV', 'BOS', 'SIM'));
  v_check := jsonb_build_array(
    jsonb_build_object('code', 'order_matched', 'present', true),
    jsonb_build_object('code', 'payment_captured', 'present', v_captured),
    jsonb_build_object('code', 'shipment_delivered', 'present', v_delivered),
    jsonb_build_object('code', 'delivery_code_verified', 'present', v_code),
    jsonb_build_object('code', 'delivery_photo', 'present', v_photo),
    jsonb_build_object('code', 'delivery_inside_radius', 'present', v_within),
    jsonb_build_object('code', 'invoice_issued', 'present', v_invoice),
    jsonb_build_object('code', 'no_refund_made', 'present', v_refunded = 0));

  return jsonb_build_object(
    'dispute', to_jsonb(d) - 'intent_id' - 'order_id',
    'notes', v_notes,
    'checklist', v_check,
    'evidence', jsonb_build_object(
      'order', jsonb_build_object('order_id', o.id, 'order_no', o.order_no, 'status', o.status, 'placed_at', o.placed_at, 'payment_method', o.payment_method,
                                  'grand_total_paise', o.grand_total_paise, 'ship_to_city', o.ship_to ->> 'city', 'ship_to_pincode', o.ship_to ->> 'pincode'),
      'payment', v_pay, 'items', v_items, 'shipments', v_ships, 'refunds', v_refunds));
end $$;

create function api.admin_dispute_note(p_dispute_id uuid, p_kind text, p_body text, p_reference text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid; d payments.dispute%rowtype; v_body text := btrim(coalesce(p_body, '')); v_ref text := nullif(btrim(coalesce(p_reference, '')), ''); v_id bigint; v_n int;
begin
  v_uid := parties.recon_require_reader();
  if p_dispute_id is null or p_kind is null or p_kind not in ('note', 'evidence', 'responded', 'decision')
     or length(v_body) not between 3 and 2000 or (v_ref is not null and length(v_ref) > 200) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into d from payments.dispute x where x.id = p_dispute_id for share;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select count(*)::int into v_n from payments.dispute_note n where n.dispute_id = d.id;
  if v_n >= 100 then raise exception 'invalid_state' using errcode = 'P0001', detail = 'too_many_notes'; end if;
  insert into payments.dispute_note (dispute_id, kind, body, reference, actor_id) values (d.id, p_kind, v_body, v_ref, v_uid) returning id into v_id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'staff', 'payments.dispute_' || p_kind, 'payments.dispute', d.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('note_id', v_id, 'status', d.status, 'has_reference', v_ref is not null));
  return jsonb_build_object('id', v_id);
end $$;

create function api.admin_dispute_review_done(p_dispute_id uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid; d payments.dispute%rowtype; v_note text := btrim(coalesce(p_note, '')); v_id bigint;
begin
  v_uid := parties.recon_require_reader();
  if p_dispute_id is null or length(v_note) not between 5 and 2000 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into d from payments.dispute x where x.id = p_dispute_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if not d.needs_review then raise exception 'invalid_state' using errcode = 'P0001', detail = 'not_flagged'; end if;
  update payments.dispute set needs_review = false, version = version + 1 where id = d.id;
  insert into payments.dispute_note (dispute_id, kind, body, actor_id) values (d.id, 'decision', v_note, v_uid) returning id into v_id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'staff', 'payments.dispute_review_done', 'payments.dispute', d.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('note_id', v_id, 'status', d.status));
  return jsonb_build_object('id', v_id);
end $$;

-- ===== privileges =====
alter function parties.tg_payments_note_guard() owner to postgres;
revoke all on function parties.tg_payments_note_guard() from public, anon, authenticated, service_role;

alter function api.admin_recon_break_detail(bigint)                  owner to postgres;
alter function api.admin_recon_break_note(bigint, text, text)        owner to postgres;
alter function api.admin_recon_break_marks(bigint[])                 owner to postgres;
alter function api.admin_dispute_list(text)                          owner to postgres;
alter function api.admin_dispute_detail(uuid)                        owner to postgres;
alter function api.admin_dispute_note(uuid, text, text, text)        owner to postgres;
alter function api.admin_dispute_review_done(uuid, text)             owner to postgres;
revoke all on function api.admin_recon_break_detail(bigint), api.admin_recon_break_note(bigint, text, text), api.admin_recon_break_marks(bigint[]),
  api.admin_dispute_list(text), api.admin_dispute_detail(uuid), api.admin_dispute_note(uuid, text, text, text), api.admin_dispute_review_done(uuid, text)
  from public, anon, service_role;
grant execute on function api.admin_recon_break_detail(bigint), api.admin_recon_break_note(bigint, text, text), api.admin_recon_break_marks(bigint[]),
  api.admin_dispute_list(text), api.admin_dispute_detail(uuid), api.admin_dispute_note(uuid, text, text, text), api.admin_dispute_review_done(uuid, text)
  to authenticated;
