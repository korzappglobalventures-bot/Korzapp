-- 0284_undo_product_status: a seller can take back a pause or an archive made a moment ago.
-- docs/DBSCHEMA.md C-284 (owner request 2026-12-26, "Undo" toasts). Depends on 0079 (api.seller_change_product_status, text copied from there, its latest text),
-- 0057 (catalog.lock_product, catalog.seller_product_json), 0002 (audit.audit_log).
--
-- Why a new function and not "resume": since 0079 a resume sends the product back to the moderation queue (closing the paused-edit bypass), so "resume" is not
-- an undo. This function puts the product exactly where it was, and only while NOTHING has happened in between:
--   api.seller_undo_product_status(p_product_id, p_expected_version, p_idempotency_key)  -> the whole product (as every seller product write)
--     * the newest audit row of the product is the caller's own catalog.product.pause or catalog.product.archive, made at most 120 seconds ago
--       (a technical limit chosen by the developer for the toast, NOT a business rule);
--     * the product version is p_expected_version (the version the pause or archive returned) and the product row was not touched since (updated_at not
--       later than that audit row: a title, photo or SKU edit in between refuses the undo, so it can never publish an edited product without review);
--     * pause -> back to published and the seller-paused listing back to live; archive -> back to the status it had (draft, rejected or paused) and the
--       listing back to the status and paused_reason it had (recorded in the audit row by this migration, so an archive made before it can not be undone);
--     * the version goes up by one and an audit row catalog.product.undo_pause or catalog.product.undo_archive is written; a second undo finds the undo row
--       as the newest and is refused.
--     Errors (SQLSTATE P0001): not_authenticated, invalid_input, not_found, stale_version, nothing_to_undo, undo_expired, changed_since, invalid_state.
--     Granted to authenticated only; the seller scope is checked by catalog.lock_product as for every product write.
--   api.seller_change_product_status is replaced from its 0079 text with ONE change: the audit row's "before" also carries the listing it touched
--   ({id, status, paused_reason}). Signature, behaviour, errors and grants are unchanged.
set lock_timeout = '5s';

create or replace function api.seller_change_product_status(p_product_id uuid, p_action text, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; v_to text; v_body jsonb; v_gaps text[]; v_listing jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_product_id is null or p_expected_version is null or p_expected_version < 1 or p_action is null
     or p_action not in ('pause', 'resume', 'archive') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'seller_change_product_status:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'a', p_action, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  p := catalog.lock_product(p_product_id);
  if p.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if p_action = 'pause' and p.status = 'published' then v_to := 'paused';
  elsif p_action = 'resume' and p.status = 'paused' then v_to := 'in_review';
  elsif p_action = 'archive' and p.status in ('draft', 'rejected', 'paused') then v_to := 'archived';
  else raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  -- a product the moderator paused for compliance cannot be resumed by the seller
  if p_action = 'resume' and exists (select 1 from catalog.listing l where l.product_id = p.id and l.status = 'paused'
                                      and l.paused_reason is distinct from 'seller') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if p_action = 'resume' then
    v_gaps := catalog.product_gaps(p.id);
    if cardinality(v_gaps) > 0 then
      raise exception 'incomplete' using errcode = 'P0001', detail = array_to_string(v_gaps, ',');
    end if;
  end if;

  -- the listing as it is BEFORE the change, so an undo (api.seller_undo_product_status) can put it back exactly
  select jsonb_build_object('id', l.id, 'status', l.status, 'paused_reason', l.paused_reason) into v_listing
    from catalog.listing l where l.product_id = p.id and l.status in ('live', 'draft', 'rejected', 'paused', 'in_review')
   order by l.created_at desc, l.id desc limit 1;
  update catalog.product set status = v_to, review_reason = case when p_action = 'resume' then null else review_reason end, version = version + 1, updated_at = now()
   where id = p.id;
  if p_action = 'pause' then
    update catalog.listing set status = 'paused', paused_reason = 'seller', updated_at = now(), version = version + 1
     where product_id = p.id and status = 'live';
  elsif p_action = 'resume' then
    update catalog.listing set status = 'in_review', paused_reason = null, updated_at = now(), version = version + 1
     where product_id = p.id and status = 'paused';
    perform platform.emit_outbox_event('product', p.id::text, 'product.submitted', jsonb_build_object('product_id', p.id, 'seller_id', p.seller_id), v_uid);
  else
    update catalog.listing set status = 'delisted', updated_at = now(), version = version + 1
     where product_id = p.id and status in ('draft', 'rejected', 'paused', 'in_review');
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.product.' || p_action, 'catalog.product', p.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', p.status, 'listing', v_listing), jsonb_build_object('status', v_to));
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

create function api.seller_undo_product_status(p_product_id uuid, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c_window constant interval := interval '120 seconds';
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; a audit.audit_log%rowtype;
  v_to text; v_listing_id uuid; v_listing_status text; v_listing_reason text; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_product_id is null or p_expected_version is null or p_expected_version < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_scope := 'seller_undo_product_status:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  p := catalog.lock_product(p_product_id);
  if p.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;

  -- the newest thing done to this product must be this person's pause or archive
  select * into a from audit.audit_log x where x.target_type = 'catalog.product' and x.target_id = p.id::text order by x.at desc, x.id desc limit 1;
  if not found or a.actor_id is distinct from v_uid or a.action not in ('catalog.product.pause', 'catalog.product.archive') then
    raise exception 'nothing_to_undo' using errcode = 'P0001';
  end if;
  if now() - a.at > c_window then raise exception 'undo_expired' using errcode = 'P0001'; end if;
  if p.updated_at > a.at then raise exception 'changed_since' using errcode = 'P0001'; end if;

  if a.action = 'catalog.product.pause' then
    if p.status <> 'paused' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    v_to := 'published';
    update catalog.listing set status = 'live', paused_reason = null, updated_at = now(), version = version + 1
     where product_id = p.id and status = 'paused' and paused_reason = 'seller';
  else
    if p.status <> 'archived' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    v_to := a.before ->> 'status';
    if v_to is null or v_to not in ('draft', 'rejected', 'paused') then
      raise exception 'nothing_to_undo' using errcode = 'P0001';
    end if;
    -- an archive made before 0284 did not record the listing: it can not be undone exactly, so it is refused
    if not (a.before ? 'listing') then raise exception 'nothing_to_undo' using errcode = 'P0001'; end if;
    if jsonb_typeof(a.before -> 'listing') = 'object' then
      v_listing_id := (a.before -> 'listing' ->> 'id')::uuid;
      v_listing_status := a.before -> 'listing' ->> 'status';
      v_listing_reason := a.before -> 'listing' ->> 'paused_reason';
      update catalog.listing set status = v_listing_status, paused_reason = v_listing_reason, updated_at = now(), version = version + 1
       where id = v_listing_id and product_id = p.id and status = 'delisted';
    end if;
  end if;

  update catalog.product set status = v_to, version = version + 1, updated_at = now() where id = p.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.product.undo_' || case when a.action = 'catalog.product.pause' then 'pause' else 'archive' end, 'catalog.product', p.id::text,
          nullif(current_setting('app.request_id', true), ''), jsonb_build_object('status', p.status), jsonb_build_object('status', v_to));
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.seller_undo_product_status(uuid, int, text) from public, anon, service_role;
grant execute on function api.seller_undo_product_status(uuid, int, text) to authenticated;
