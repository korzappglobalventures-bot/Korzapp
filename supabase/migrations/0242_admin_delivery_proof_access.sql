-- 0242_admin_delivery_proof_access
-- Source: docs/03-PRD.md 5.1 (delivery proof), docs/DBSCHEMA.md 15 (logistics.delivery_proof, photo_media_id), 29.1 (C-245), tools/ui-audit/WAVE3-BRIEF.md lane 3C item 3.
-- Depends on 0088 (delivery-proof bucket, photo recorded with the code check), 0107 (delivery exceptions desk, key delivery.exceptions).
--
-- WHAT THIS ADDS: api.access_delivery_proof(shipment_id). The one place that decides whether staff may open the delivery photo of a shipment. Called by the
-- Edge Function delivery-proof-url (written in this change, NOT deployed) with the CALLER's token; the path comes from here, never from the request.
-- Staff with delivery.exceptions at AAL2 only. A shipment with no photo, or none at all, gives not_found. Every successful call writes one audit row
-- logistics.delivery_proof.view (shipment id only; no path, no URL). Same shape as api.access_maker_evidence (0105). No table, no key, no seed.
-- Errors (SQLSTATE P0001): not_authenticated, forbidden, invalid_input, not_found.
set lock_timeout = '5s';

create function api.access_delivery_proof(p_shipment_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := (select auth.uid());
  v_path text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('delivery.exceptions')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_shipment_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select m.storage_path into v_path
    from logistics.delivery_proof dp join catalog.media m on m.id = dp.photo_media_id
   where dp.shipment_id = p_shipment_id and m.owner_type = 'shipment';
  if v_path is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  -- catalog.media keeps the path with the bucket in front ('delivery-proof/sellers/...'): the Edge Function wants the object name only
  v_path := regexp_replace(v_path, '^delivery-proof/', '');
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'logistics.delivery_proof.view', 'oms.shipment', p_shipment_id::text,
          nullif(current_setting('app.request_id', true), ''), null, null);
  return jsonb_build_object('bucket', 'delivery-proof', 'path', v_path);
end $$;
alter function api.access_delivery_proof(uuid) owner to postgres;
revoke all on function api.access_delivery_proof(uuid) from public, anon, authenticated, service_role;
grant execute on function api.access_delivery_proof(uuid) to authenticated;
