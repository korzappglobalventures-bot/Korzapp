-- 0079_resume_needs_review
-- Source: docs/03-PRD.md 4.2 (listings pass moderation), docs/DBSCHEMA.md 7 (catalog.product / listing statuses), 29.1 (C-81). Depends on 0057, 0070.
--
-- Closes a moderation bypass found in the seller module audit: a seller could pause a published product, edit it (title, description, category,
-- HSN, photos: all allowed while paused) and press "resume", which put it straight back to published with no review.
-- Now api.seller_change_product_status('resume') sends the product back to the moderation queue:
--   product paused -> in_review, listing paused -> in_review (paused_reason cleared), outbox product.submitted, audit catalog.product.resume.
--   The same completeness rule as a first submission applies (catalog.product_gaps must be empty: incomplete otherwise).
--   A product the moderator paused for compliance still cannot be resumed by the seller (invalid_state), as before.
--   While in review it is not for sale and not editable, like any product in review; a moderator approves it (live again) or rejects it (the seller
--   fixes it and sends it again).
-- pause and archive are unchanged. Signature, owner and grants are unchanged (create or replace).
-- notify.on_product_status (0070) also treats paused -> in_review as "sent for review", so the seller gets the usual inbox line.
-- A pause by itself is not re-reviewed: the product leaves sale at once. Only coming back needs a reviewer.
set lock_timeout = '5s';

create or replace function api.seller_change_product_status(p_product_id uuid, p_action text, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; v_to text; v_body jsonb; v_gaps text[];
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
          jsonb_build_object('status', p.status), jsonb_build_object('status', v_to));
  v_body := catalog.seller_product_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- the inbox line for "sent for review" also covers a resume
create or replace function notify.on_product_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status is not distinct from old.status then return null; end if;
  if old.status = 'in_review' and new.status = 'published' then
    perform notify.add_seller_notification(new.seller_id, 'product_approved', 'product', new.id,
      jsonb_build_object('title', new.title), 'product:' || new.id::text || ':approved:' || new.version::text);
  elsif old.status = 'in_review' and new.status = 'rejected' then
    perform notify.add_seller_notification(new.seller_id, 'product_rejected', 'product', new.id,
      jsonb_build_object('title', new.title, 'reason', new.review_reason), 'product:' || new.id::text || ':rejected:' || new.version::text);
  elsif old.status in ('draft', 'rejected', 'paused') and new.status = 'in_review' then
    perform notify.add_seller_notification(new.seller_id, 'product_in_review', 'product', new.id,
      jsonb_build_object('title', new.title, 'resubmission', old.status in ('rejected', 'paused')), 'product:' || new.id::text || ':in_review:' || new.version::text);
  end if;
  return null;
exception when others then
  raise warning 'product notification skipped: %', sqlerrm;
  return null;
end $$;
