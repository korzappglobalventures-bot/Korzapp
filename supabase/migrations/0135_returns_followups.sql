-- 0135_returns_followups
-- Source: docs/RETURNS-PLAN.md (R2 follow-ups), docs/RULES.md (personal data export), DBSCHEMA C-139.
--   * compliance.build_export: starts from the LATEST text (0121); adds ONE key, 'credit_notes' (number, reason, date, total, the invoice number, the
--     return it belongs to by its short code, and the refund's amount and status). Nothing about another person, no staff text. Refunds of an order were
--     already under orders[].refunds, and the returns key already lists the customer's requests. Credit notes carry no personal text, so erasure has
--     nothing more to strip (checked: tax rows stay for the statutory retention, as the invoices do).
--   * api.admin_returns_queue: one new argument p_overdue (default false) and two new fields per row, refund_overdue and refund_due_at, plus a top-level
--     overdue_count. A refund is overdue when it has a due time (set only while the approved config row returns.refund_sla_hours exists, no row = no timer),
--     that time has passed and the refund is not processed. It is read live, so it does not wait for the 5-minute sweeper. With no timer configured
--     overdue_count is null and no row is flagged. The old five-argument signature is dropped (the admin app calls by name).
set lock_timeout = '5s';

drop function api.admin_returns_queue(text, text, int, timestamptz, uuid);

create function api.admin_returns_queue(p_group text default 'needs_answer', p_search text default null, p_limit int default 25,
                                        p_after_at timestamptz default null, p_after_id uuid default null, p_overdue boolean default false)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_lim int := least(greatest(coalesce(p_limit, 25), 1), 100); v_q text := nullif(btrim(p_search), ''); v_rows jsonb; v_counts jsonb; v_overdue int; v_timer boolean := returns.cfg_int('returns.refund_sla_hours', 1, 720, null) is not null;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('returns.view')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_group is not null and p_group not in ('needs_answer', 'in_progress', 'rejected', 'closed', 'all') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if v_q is not null and char_length(v_q) > 40 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select coalesce(jsonb_object_agg(g, n), '{}'::jsonb) into v_counts
    from (select returns.status_group(r.status) g, count(*) n from returns.return_request r group by 1) c;
  select count(*)::int into v_overdue from returns.return_request q2 where (v_timer and q2.refund_due_at is not null and now() >= q2.refund_due_at and not exists (select 1 from payments.refund f2 where f2.id = q2.refund_id and f2.status = 'processed'));
  select coalesce(jsonb_agg(q.j order by q.created_at desc, q.id desc), '[]'::jsonb) into v_rows
    from (select r.id, r.created_at, jsonb_build_object(
                   'return_id', r.id, 'short_code', returns.short_code(r.id), 'status', r.status, 'group', returns.status_group(r.status),
                   'created_at', r.created_at, 'order_no', o.order_no,
                   'seller_name', (select sl.display_name from parties.seller sl where sl.id = r.seller_id),
                   'item_count', (select coalesce(sum(l.qty), 0) from returns.return_line l where l.return_id = r.id),
                   'has_fault', exists (select 1 from returns.return_line l where l.return_id = r.id and l.reason_kind = 'fault'),
                   'refund_overdue', (v_timer and r.refund_due_at is not null and now() >= r.refund_due_at and not exists (select 1 from payments.refund f2 where f2.id = r.refund_id and f2.status = 'processed')),
                   'refund_due_at', r.refund_due_at,
                   'rejected_fault', r.status = 'pickup_rejected' and exists (select 1 from returns.return_line l where l.return_id = r.id and l.reason_kind = 'fault')) j
            from returns.return_request r join oms."order" o on o.id = r.order_id
           where (coalesce(p_group, 'needs_answer') = 'all' or returns.status_group(r.status) = coalesce(p_group, 'needs_answer'))
             and (not coalesce(p_overdue, false) or (v_timer and r.refund_due_at is not null and now() >= r.refund_due_at and not exists (select 1 from payments.refund f2 where f2.id = r.refund_id and f2.status = 'processed')))
             and (v_q is null or o.order_no ilike replace(replace(v_q, '%', ''), '_', '') || '%'
                              or returns.short_code(r.id) = upper(v_q))
             and (p_after_at is null or (r.created_at, r.id) < (p_after_at, coalesce(p_after_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
           order by r.created_at desc, r.id desc limit v_lim) q;
  return jsonb_build_object('items', v_rows, 'counts', v_counts, 'overdue_count', case when v_timer then v_overdue end,
    'next', case when jsonb_array_length(v_rows) = v_lim then jsonb_build_object('at', (v_rows -> (v_lim - 1)) -> 'created_at', 'id', (v_rows -> (v_lim - 1)) -> 'return_id') end);
end $$;

revoke all on function api.admin_returns_queue(text, text, int, timestamptz, uuid, boolean) from public, anon, service_role;
grant execute on function api.admin_returns_queue(text, text, int, timestamptz, uuid, boolean) to authenticated;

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
                  from compliance.consent_record c where c.user_id = v_r.user_id), '[]'::jsonb))
    into v_out;
  perform compliance.audit(v_r.user_id, 'compliance.export.build', 'compliance.data_export_request', v_r.id::text, null, null);
  return v_out;
end $$;
