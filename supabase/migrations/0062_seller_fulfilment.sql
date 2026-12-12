-- 0062_seller_fulfilment
-- Source: docs/03-PRD.md 5.1 (shipment states: seller_accepted -> [in_production -> ready] -> packed -> mode path), 4.2 (Orders: pack-proof photo before
-- handover, invoices without a printer), 5.9 (packaging rules), docs/DBSCHEMA.md 11 (oms), 25.4 (seeded edges), 29.1 (C-61).
-- Depends on 0011 (oms), 0013 (tax.invoice), 0014 (edges), 0035 (invoice at confirmation), 0036 (get_seller_order), 0038 (accept/reject).
--
-- The seller's fulfilment steps after accepting. Same conventions as 0038: schema api, SECURITY DEFINER, empty search_path, caller identified only by
-- auth.uid(), the shipment must belong to one of the caller's sellers (else not_found), row lock, version + 1, one shipment_event, an outbox event,
-- replay = same body and nothing written. Error codes (P0001): not_authenticated, invalid_input, not_found, invalid_state, pack_proof_required,
-- mode_not_supported.
--   api.seller_shipment_actions(shipment_id)            read: status, mode, made-to-order flag, pack proof, the next steps allowed, timeline
--   api.seller_start_production(shipment_id)            seller_accepted -> in_production   (made-to-order shipments only)
--   api.seller_mark_ready(shipment_id)                  in_production -> ready
--   api.seller_add_pack_proof(shipment_id, storage_path) records the photo (private bucket pack-proof) as the shipment's pack proof
--   api.seller_mark_packed(shipment_id)                 seller_accepted (ready stock) or ready -> packed; needs a pack proof
--   api.seller_dispatch(shipment_id)                    packed -> out_for_delivery (SELF) or ready_for_pickup (PICKUP)
--   api.seller_get_invoice(shipment_id)                 the sale invoice issued for this shipment, with lines, for viewing and printing
-- Two edges are SEEDED here because PRD 5.1 prints the path but 0014 did not seed them: seller_accepted -> packed (ready stock) and ready -> packed.
-- HYPERLOCAL (partner booking) and COURIER need the logistics module and are refused with mode_not_supported. Delivering (OTP, GPS, proof) is the
-- delivery-mode feature and is not here. Pack-proof quality rules (a value threshold, who may view) are [TBD]; the photo is private to the seller and admin.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- Schema: media may belong to a shipment; edges; private bucket
-- ---------------------------------------------------------------------------------------------------------------------
alter table catalog.media drop constraint media_owner_type_check;
alter table catalog.media add constraint media_owner_type_check check (owner_type in ('product','sku','category','brand','shipment'));

insert into oms.transition (machine, from_state, to_state, delivery_mode, required_permission, requires_reason, guard) values
  ('shipment', 'seller_accepted', 'packed', '*', null, false, 'is_not_made_to_order'),
  ('shipment', 'ready',           'packed', '*', null, false, 'has_pack_proof')
on conflict do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pack-proof', 'pack-proof', false, 1048576, array['image/webp'])
on conflict (id) do nothing;

create policy pack_proof_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'pack-proof'
    and case when name ~ '^sellers/[0-9a-f-]{36}/shipments/[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))
             else false end);
create policy pack_proof_select on storage.objects for select to authenticated
  using (
    bucket_id = 'pack-proof'
    and case when name ~ '^sellers/[0-9a-f-]{36}/shipments/[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))
             else false end);

-- ---------------------------------------------------------------------------------------------------------------------
-- Helpers (not callable by clients). They live in schema parties, not oms: a test pins every oms function to owner r_oms, and these read catalog, tax and platform.
-- ---------------------------------------------------------------------------------------------------------------------
create function parties.lock_seller_shipment(p_shipment_id uuid) returns oms.shipment
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_shipment_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into s from oms.shipment x
   where x.id = p_shipment_id and x.seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])) for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  return s;
end $$;

create function parties.is_made_to_order(p_shipment_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(bool_or(i.stock_type = 'made_to_order'), false)
    from oms.shipment_item si join oms.order_item i on i.id = si.order_item_id where si.shipment_id = p_shipment_id
$$;

-- One step: the seeded edge is read, the row is moved, one event and one outbox event are written.
create function parties.seller_step(s oms.shipment, p_to text, p_event text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from oms.transition t where t.machine = 'shipment' and t.from_state = s.status and t.to_state = p_to
                    and t.delivery_mode in (s.delivery_mode, '*')) then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'no ' || s.status || ' -> ' || p_to || ' transition';
  end if;
  update oms.shipment set status = p_to, version = version + 1 where id = s.id;
  insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
  values (s.id, s.status, p_to, (select auth.uid()), 'seller', null, 'rpc', jsonb_build_object('seller_id', s.seller_id));
  perform platform.emit_outbox_event('shipment', s.id::text, p_event,
    jsonb_build_object('shipment_id', s.id, 'order_id', s.order_id, 'seller_id', s.seller_id, 'status', p_to, 'delivery_mode', s.delivery_mode),
    (select auth.uid()));
end $$;

create function parties.seller_shipment_json(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s oms.shipment%rowtype; v_mto boolean; v_proof text; v_next text[] := '{}';
begin
  select * into s from oms.shipment where id = p_shipment_id;
  if not found then return null; end if;
  v_mto := parties.is_made_to_order(s.id);
  select m.storage_path into v_proof from catalog.media m where m.id = s.pack_proof_media_id;
  if s.status = 'seller_accepted' and v_mto then v_next := array_append(v_next, 'start_production'); end if;
  if s.status = 'in_production' then v_next := array_append(v_next, 'mark_ready'); end if;
  if s.status in ('seller_accepted', 'ready', 'packed') then v_next := array_append(v_next, 'add_pack_proof'); end if;
  if (s.status = 'seller_accepted' and not v_mto) or s.status = 'ready' then v_next := array_append(v_next, 'mark_packed'); end if;
  if s.status = 'packed' and s.delivery_mode in ('SELF', 'PICKUP') then v_next := array_append(v_next, 'dispatch'); end if;
  return jsonb_build_object(
    'shipment_id', s.id, 'status', s.status, 'delivery_mode', s.delivery_mode, 'is_made_to_order', v_mto,
    'has_pack_proof', s.pack_proof_media_id is not null, 'pack_proof_path', v_proof,
    'next', to_jsonb(v_next),
    'dispatch_supported', s.delivery_mode in ('SELF', 'PICKUP'),
    'has_invoice', exists (select 1 from tax.invoice v where v.shipment_id = s.id and v.doc_type in ('INV', 'BOS', 'SIM')),
    'timeline', coalesce((select jsonb_agg(jsonb_build_object('status', e.to_status, 'at', e.occurred_at) order by e.occurred_at, e.id)
                            from oms.shipment_event e where e.shipment_id = s.id), '[]'::jsonb));
end $$;

revoke all on function parties.lock_seller_shipment(uuid), parties.is_made_to_order(uuid), parties.seller_step(oms.shipment, text, text),
  parties.seller_shipment_json(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- api.seller_shipment_actions
-- ---------------------------------------------------------------------------------------------------------------------
create function api.seller_shipment_actions(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_shipment_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not exists (select 1 from oms.shipment s where s.id = p_shipment_id
                  and s.seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return parties.seller_shipment_json(p_shipment_id);
end $$;

create function api.seller_start_production(p_shipment_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype;
begin
  s := parties.lock_seller_shipment(p_shipment_id);
  if s.status = 'in_production' then return parties.seller_shipment_json(s.id); end if;
  if s.status <> 'seller_accepted' or not parties.is_made_to_order(s.id) then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status;
  end if;
  perform parties.seller_step(s, 'in_production', 'shipment.in_production');
  return parties.seller_shipment_json(s.id);
end $$;

create function api.seller_mark_ready(p_shipment_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype;
begin
  s := parties.lock_seller_shipment(p_shipment_id);
  if s.status = 'ready' then return parties.seller_shipment_json(s.id); end if;
  if s.status <> 'in_production' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status; end if;
  perform parties.seller_step(s, 'ready', 'shipment.ready');
  return parties.seller_shipment_json(s.id);
end $$;

-- The photo must already be in the private bucket under this seller and this shipment. Each photo becomes a media row (kept as evidence);
-- the newest one is the shipment's pack proof.
create function api.seller_add_pack_proof(p_shipment_id uuid, p_storage_path text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype; v_media uuid; v_full text;
begin
  if p_storage_path is null or p_storage_path !~ '^sellers/[0-9a-f-]{36}/shipments/[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  s := parties.lock_seller_shipment(p_shipment_id);
  if split_part(p_storage_path, '/', 2) <> s.seller_id::text or split_part(p_storage_path, '/', 4) <> s.id::text
     or not exists (select 1 from storage.objects o where o.bucket_id = 'pack-proof' and o.name = p_storage_path) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_full := 'pack-proof/' || p_storage_path;
  select id into v_media from catalog.media where storage_path = v_full and owner_type = 'shipment';
  if found then return parties.seller_shipment_json(s.id); end if;       -- replay
  if s.status not in ('seller_accepted', 'ready', 'packed') then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status;
  end if;
  v_media := gen_random_uuid();
  insert into catalog.media (id, owner_type, owner_id, kind, storage_path, status) values (v_media, 'shipment', s.id, 'image', v_full, 'ready');
  update oms.shipment set pack_proof_media_id = v_media, version = version + 1 where id = s.id;
  insert into oms.shipment_event (shipment_id, from_status, to_status, actor_id, actor_role, reason, source, payload)
  values (s.id, s.status, s.status, (select auth.uid()), 'seller', 'pack_proof_added', 'rpc', jsonb_build_object('media_id', v_media));
  return parties.seller_shipment_json(s.id);
end $$;

create function api.seller_mark_packed(p_shipment_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype;
begin
  s := parties.lock_seller_shipment(p_shipment_id);
  if s.status = 'packed' then return parties.seller_shipment_json(s.id); end if;
  if s.status = 'seller_accepted' and parties.is_made_to_order(s.id) then
    raise exception 'invalid_state' using errcode = 'P0001', detail = 'made-to-order shipments go through in_production and ready first';
  end if;
  if s.status not in ('seller_accepted', 'ready') then raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status; end if;
  if s.pack_proof_media_id is null then raise exception 'pack_proof_required' using errcode = 'P0001'; end if;
  perform parties.seller_step(s, 'packed', 'shipment.packed');
  return parties.seller_shipment_json(s.id);
end $$;

create function api.seller_dispatch(p_shipment_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s oms.shipment%rowtype; v_to text;
begin
  s := parties.lock_seller_shipment(p_shipment_id);
  v_to := case s.delivery_mode when 'SELF' then 'out_for_delivery' when 'PICKUP' then 'ready_for_pickup' else null end;
  if v_to is null then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  if s.status = v_to then return parties.seller_shipment_json(s.id); end if;
  if s.status <> 'packed' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status; end if;
  if s.pack_proof_media_id is null then raise exception 'pack_proof_required' using errcode = 'P0001'; end if;
  perform parties.seller_step(s, v_to, 'shipment.' || v_to);
  return parties.seller_shipment_json(s.id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- api.seller_get_invoice: the sale invoice of this shipment (issued at COD confirmation, 0035). Seller identity from the order snapshot.
-- ---------------------------------------------------------------------------------------------------------------------
create function api.seller_get_invoice(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[]; s oms.shipment%rowtype; v tax.invoice%rowtype; v_seller record; v_wh record;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_shipment_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_ids := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
  select * into s from oms.shipment x where x.id = p_shipment_id and x.seller_id = any (v_ids);
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into v from tax.invoice i where i.shipment_id = s.id and i.doc_type in ('INV', 'BOS', 'SIM') order by i.issued_at desc limit 1;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select i.seller_legal_name, i.seller_tax_id, i.tax_segment into v_seller from oms.order_item i
   where i.order_id = s.order_id and i.seller_id = s.seller_id order by i.line_no limit 1;
  select w.label, w.address, w.pincode into v_wh from parties.seller_warehouse w where w.seller_id = s.seller_id and w.active order by w.is_pickup desc, w.id limit 1;
  return jsonb_build_object(
    'invoice_id', v.id, 'number', v.number, 'doc_type', v.doc_type, 'status', v.status, 'issued_at', v.issued_at, 'fy', v.fy,
    'seller', jsonb_build_object('legal_name', v_seller.seller_legal_name, 'tax_id', v_seller.seller_tax_id, 'tax_segment', v_seller.tax_segment,
                                 'address', v_wh.address, 'pincode', v_wh.pincode),
    'customer', v.customer_snapshot, 'place_of_supply_state', v.place_of_supply_state,
    'taxable_paise', v.taxable_paise, 'cgst_paise', v.cgst_paise, 'sgst_paise', v.sgst_paise, 'igst_paise', v.igst_paise,
    'round_off_paise', v.round_off_paise, 'total_paise', v.total_paise, 'irn', v.irn,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('description', l.description, 'hsn', l.hsn, 'qty', l.qty, 'taxable_paise', l.taxable_paise,
                                                           'gst_rate_bps', l.gst_rate_bps, 'cgst_paise', l.cgst_paise, 'sgst_paise', l.sgst_paise,
                                                           'igst_paise', l.igst_paise) order by l.id)
                         from tax.invoice_line l where l.invoice_id = v.id), '[]'::jsonb));
end $$;

revoke all on function api.seller_shipment_actions(uuid), api.seller_start_production(uuid), api.seller_mark_ready(uuid),
  api.seller_add_pack_proof(uuid, text), api.seller_mark_packed(uuid), api.seller_dispatch(uuid), api.seller_get_invoice(uuid)
  from public, anon, service_role;
grant execute on function api.seller_shipment_actions(uuid), api.seller_start_production(uuid), api.seller_mark_ready(uuid),
  api.seller_add_pack_proof(uuid, text), api.seller_mark_packed(uuid), api.seller_dispatch(uuid), api.seller_get_invoice(uuid) to authenticated;
