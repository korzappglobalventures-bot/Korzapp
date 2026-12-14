-- 0088_delivery_photo_proof
-- Source: docs/03-PRD.md 5.1 (delivery proof), docs/DBSCHEMA.md 15 (logistics.delivery_proof.photo_media_id, method photo / otp_photo), 29.1 (C-86).
-- Depends on 0062 (pack-proof pattern, catalog.media owner 'shipment'), 0071 (delivery_proof, seller_confirm_delivery, seller_shipment_json).
--
-- The seller may attach ONE photo to the confirmation of a SELF or PICKUP handover (the parcel at the door, the customer's signature, a shop counter).
-- The photo goes to a private bucket first, under this seller and this shipment, then api.seller_confirm_delivery(..., p_photo_path) records it in the SAME
-- transaction as the code check, so a proof row and its photo are never apart. delivery_proof stays insert-only. The method becomes 'otp_photo'.
-- The photo is OPTIONAL: whether it must be required is a client decision, [TBD, client] (no config row, no invented rule). A wrong code writes nothing,
-- so a photo uploaded before a wrong code is reused by the next try (the screen keeps the path).
-- NOT here: the GPS-within-radius guard (checkout stores no drop-off coordinates; see 0071), photo quality checks. Photos whose
-- confirmation never went through are removed by the storage orphan sweep (0097, C-100).
set lock_timeout = '5s';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('delivery-proof', 'delivery-proof', false, 1048576, array['image/webp'])
on conflict (id) do nothing;

create policy delivery_proof_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'delivery-proof'
    and case when name ~ '^sellers/[0-9a-f-]{36}/shipments/[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))
             else false end);
create policy delivery_proof_select on storage.objects for select to authenticated
  using (
    bucket_id = 'delivery-proof'
    and case when name ~ '^sellers/[0-9a-f-]{36}/shipments/[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$'
             then split_part(name, '/', 2)::uuid = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))
             else false end);

create or replace function parties.seller_shipment_json(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s oms.shipment%rowtype; v_mto boolean; v_proof text; v_next text[] := '{}'; c logistics.delivery_code%rowtype; v_dp logistics.delivery_proof%rowtype;
        v_max int := logistics.config_int('delivery.code_max_attempts', 1, 10, 5); v_delivery jsonb := null;
begin
  select * into s from oms.shipment where id = p_shipment_id;
  if not found then return null; end if;
  v_mto := parties.is_made_to_order(s.id);
  select m.storage_path into v_proof from catalog.media m where m.id = s.pack_proof_media_id;
  select * into c from logistics.delivery_code where shipment_id = s.id;
  select * into v_dp from logistics.delivery_proof where shipment_id = s.id;
  if s.status = 'seller_accepted' and v_mto then v_next := array_append(v_next, 'start_production'); end if;
  if s.status = 'in_production' then v_next := array_append(v_next, 'mark_ready'); end if;
  if s.status in ('seller_accepted', 'ready', 'packed') then v_next := array_append(v_next, 'add_pack_proof'); end if;
  if (s.status = 'seller_accepted' and not v_mto) or s.status = 'ready' then v_next := array_append(v_next, 'mark_packed'); end if;
  if s.status = 'packed' and s.delivery_mode in ('SELF', 'PICKUP') then v_next := array_append(v_next, 'dispatch'); end if;
  if (s.delivery_mode = 'SELF' and s.status = 'out_for_delivery') or (s.delivery_mode = 'PICKUP' and s.status = 'ready_for_pickup') then
    v_next := array_append(v_next, 'confirm_delivery');
  end if;
  if s.delivery_mode = 'SELF' and s.status = 'out_for_delivery' then v_next := array_append(v_next, 'report_delivery_failed'); end if;
  if s.delivery_mode = 'SELF' and s.status = 'delivery_failed' then v_next := array_append(v_next, 'retry_delivery'); end if;
  if c.shipment_id is not null or v_dp.id is not null then
    v_delivery := jsonb_build_object(
      'code_kind', coalesce(c.kind, v_dp.code_kind),
      'attempts_left', case when c.shipment_id is not null and c.verified_at is null then greatest(v_max - c.attempts, 0) end,
      'locked_until', case when c.locked_until > now() then c.locked_until end,
      'confirmed_at', v_dp.captured_at,
      'confirmed_received_at', v_dp.received_at,
      'handed_to', v_dp.handed_to,
      'gps_recorded', v_dp.gps_point is not null,
      'gps_accuracy_m', v_dp.gps_accuracy_m,
      'has_photo', v_dp.photo_media_id is not null,
      'photo_path', (select m.storage_path from catalog.media m where m.id = v_dp.photo_media_id));
  end if;
  return jsonb_build_object(
    'shipment_id', s.id, 'status', s.status, 'delivery_mode', s.delivery_mode, 'is_made_to_order', v_mto,
    'has_pack_proof', s.pack_proof_media_id is not null, 'pack_proof_path', v_proof,
    'next', to_jsonb(v_next),
    'dispatch_supported', s.delivery_mode in ('SELF', 'PICKUP'),
    'has_invoice', exists (select 1 from tax.invoice v where v.shipment_id = s.id and v.doc_type in ('INV', 'BOS', 'SIM')),
    'delivery', v_delivery,
    'timeline', coalesce((select jsonb_agg(jsonb_build_object('status', e.to_status, 'at', e.occurred_at) order by e.occurred_at, e.id)
                            from oms.shipment_event e where e.shipment_id = s.id), '[]'::jsonb));
end $$;

-- The old five-argument function goes; the new one has a sixth argument with a default, so every existing call still works.
drop function api.seller_confirm_delivery(uuid, text, jsonb, text, timestamptz);

create function api.seller_confirm_delivery(p_shipment_id uuid, p_code text, p_gps jsonb default null, p_handed_to text default null,
                                            p_captured_at timestamptz default null, p_photo_path text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); s oms.shipment%rowtype; c logistics.delivery_code%rowtype; v_from text; v_to text;
  v_max int := logistics.config_int('delivery.code_max_attempts', 1, 10, 5);
  v_lock int := logistics.config_int('delivery.code_lock_minutes', 1, 1440, 30);
  v_lat numeric; v_lng numeric; v_acc int; v_point extensions.geography := null; v_who text := nullif(btrim(coalesce(p_handed_to, '')), '');
  v_at timestamptz := coalesce(p_captured_at, now()); v_media uuid := null; v_full text;
begin
  s := parties.lock_seller_shipment(p_shipment_id);
  if s.delivery_mode not in ('SELF', 'PICKUP') then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  v_from := case s.delivery_mode when 'SELF' then 'out_for_delivery' else 'ready_for_pickup' end;
  v_to   := case s.delivery_mode when 'SELF' then 'delivered' else 'picked_up_by_customer' end;
  select * into c from logistics.delivery_code where shipment_id = s.id for update;

  -- a retry of a confirmation that already went through answers the same way and writes nothing
  if s.status = v_to and found and c.verified_at is not null then
    return jsonb_build_object('ok', true, 'shipment', parties.seller_shipment_json(s.id));
  end if;
  if s.status <> v_from then raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status; end if;
  if not found then raise exception 'code_not_issued' using errcode = 'P0001'; end if;
  if p_code is null or p_code !~ '^[0-9]{6}$' or (v_who is not null and char_length(v_who) > 100) or v_at > now() + interval '5 minutes' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_photo_path is not null then
    if p_photo_path !~ '^sellers/[0-9a-f-]{36}/shipments/[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$'
       or split_part(p_photo_path, '/', 2) <> s.seller_id::text or split_part(p_photo_path, '/', 4) <> s.id::text
       or not exists (select 1 from storage.objects o where o.bucket_id = 'delivery-proof' and o.name = p_photo_path) then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
  end if;
  if p_gps is not null then
    if jsonb_typeof(p_gps) <> 'object' or coalesce(jsonb_typeof(p_gps -> 'lat'), '') <> 'number' or coalesce(jsonb_typeof(p_gps -> 'lng'), '') <> 'number'
       or (p_gps ? 'accuracy_m' and jsonb_typeof(p_gps -> 'accuracy_m') <> 'number') then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    v_lat := (p_gps ->> 'lat')::numeric; v_lng := (p_gps ->> 'lng')::numeric;
    v_acc := case when p_gps ? 'accuracy_m' then least(round((p_gps ->> 'accuracy_m')::numeric), 100000)::int end;
    if v_lat not between -90 and 90 or v_lng not between -180 and 180 or coalesce(v_acc, 0) < 0 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_point := extensions.st_setsrid(extensions.st_makepoint(v_lng::float8, v_lat::float8), 4326)::extensions.geography;
  end if;

  if c.locked_until is not null and c.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'code_locked', 'attempts_left', 0, 'locked_until', c.locked_until);
  end if;
  if c.code <> p_code then
    if c.attempts + 1 >= v_max then
      update logistics.delivery_code set attempts = 0, locked_until = now() + make_interval(mins => v_lock) where shipment_id = s.id;
    else
      update logistics.delivery_code set attempts = attempts + 1 where shipment_id = s.id;
    end if;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
    values (v_uid, 'seller', 'logistics.delivery_code.wrong', 'oms.shipment', s.id::text, nullif(current_setting('app.request_id', true), ''),
            null, jsonb_build_object('attempt', c.attempts + 1, 'locked', c.attempts + 1 >= v_max));
    if c.attempts + 1 >= v_max then
      return jsonb_build_object('ok', false, 'error', 'code_locked', 'attempts_left', 0, 'locked_until', now() + make_interval(mins => v_lock));
    end if;
    return jsonb_build_object('ok', false, 'error', 'code_invalid', 'attempts_left', v_max - (c.attempts + 1), 'locked_until', null);
  end if;

  if p_photo_path is not null then
    v_full := 'delivery-proof/' || p_photo_path;
    select id into v_media from catalog.media where storage_path = v_full and owner_type = 'shipment';
    if not found then
      v_media := gen_random_uuid();
      insert into catalog.media (id, owner_type, owner_id, kind, storage_path, status) values (v_media, 'shipment', s.id, 'image', v_full, 'ready');
    end if;
  end if;
  insert into logistics.delivery_proof (shipment_id, method, otp_verified, code_kind, gps_point, gps_accuracy_m, handed_to, confirmed_by, captured_at, photo_media_id)
  values (s.id, case when v_media is null then 'otp' else 'otp_photo' end, true, c.kind, v_point, v_acc, v_who, v_uid, v_at, v_media);
  update logistics.delivery_code set verified_at = now(), attempts = 0, locked_until = null where shipment_id = s.id;
  perform parties.seller_step(s, v_to, 'shipment.' || v_to);
  update oms.shipment set delivered_at = now() where id = s.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'logistics.delivery.confirmed', 'oms.shipment', s.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', s.status), jsonb_build_object('status', v_to, 'gps_recorded', v_point is not null, 'photo_recorded', v_media is not null));
  return jsonb_build_object('ok', true, 'shipment', parties.seller_shipment_json(s.id));
end $$;

revoke all on function api.seller_confirm_delivery(uuid, text, jsonb, text, timestamptz, text) from public, anon, service_role;
grant execute on function api.seller_confirm_delivery(uuid, text, jsonb, text, timestamptz, text) to authenticated;
