-- 0108_pickup_address_edit
-- Source: owner request 2026-12-14 ("Audit & Implement Seller Store Address Management"). Audit finding: a seller's
-- postal/business address is not a separate concept anywhere in this schema (not on parties.seller, not on
-- parties.seller_profile / 0043, not in docs/03-PRD.md or docs/DBSCHEMA.md) - only the pickup/warehouse address
-- (parties.seller_warehouse, 0006) exists. That address can only be written by api.update_seller_application's
-- 'warehouse' patch key (0053), which refuses once seller.status leaves ('applied','kyc_info_needed') - i.e. the
-- moment a seller is submitted for review, there is no RPC and no screen anywhere that can add or edit it again.
-- This is why apps/seller's Products screen can tell a seller "Add a pickup address in your store settings first"
-- (catalog.product_gaps / 0057, 0061) while Settings has nothing that lets them do it.
--
-- Depends on 0006 (parties.seller_warehouse), 0004 (api.current_seller_ids), 0053 (parties.idem_claim), 0089
-- (catalog.guard_seller / parties.seller_ids_full - approved, live, warned; a delivery-agent-only caller gets
-- not_found, same as every other seller-settings write).
--
-- WHAT THIS ADDS
--   parties.seller_warehouse gains updated_at, updated_by (0006 had neither; every other per-seller settings table
--   that can now be hand-edited after onboarding - seller_profile 0043, seller_delivery_settings 0061 - has them).
--   api.get_pickup_address(p_seller_id default null)   any non-agent member may read (same resolution as
--                                                       api.get_delivery_settings): default-seller shortcut, or
--                                                       seller_selection_required for staff at more than one seller
--                                                       (0067's convention, not invalid_input).
--   api.set_pickup_address(seller_id, expected_version, label, address, pincode, idempotency_key)
--                                                       add or replace the seller's one active pickup address.
--                                                       Gate: catalog.guard_seller (approved, live, warned) - the
--                                                       same rule as products and delivery settings, not the
--                                                       owner-only store.settings key, because this is a fulfilment
--                                                       detail, not store branding. Validation is copied verbatim
--                                                       from 0053's 'warehouse' patch key: label 1-80, address
--                                                       {line1 3-120, line2? <=120, city 2-60, state_code a GST
--                                                       code, state}, pincode 6 digits. geo / is_pickup / active are
--                                                       left untouched (not in scope here).
--
-- NOT a business decision: no new field, no new limit invented. The shape, limits and gate already existed
-- (0053, 0089); this only adds a second door to the same table for the window 0053 never covered. DBSCHEMA 29.1 C-112.
--
-- Privacy: the audit row logs only that the address changed, never the street address itself (the same choice 0053
-- made for this exact column - its own audit row logs 'keys', not values). audit.mask_pii only matches top-level
-- keys (audit.masked_key has 'address_line', not 'address'), so a nested address object would not be masked; rather
-- than add a new masked_key row (a judgement call left to the owner) this just never logs the value.
--
-- Errors (SQLSTATE P0001, message = code): not_authenticated, invalid_input, not_found, seller_not_active,
-- seller_selection_required, stale_version, idempotency_conflict, request_in_progress.
set lock_timeout = '5s';

alter table parties.seller_warehouse add column updated_at timestamptz;
alter table parties.seller_warehouse add column updated_by uuid;   -- ref: identity.user_profile

-- =====================================================================================================================
-- parties.pickup_address_json: the one shape both RPCs return. Not callable by clients.
-- Resolution matches 0057/0062's warehouse lookup exactly: seller's active row, preferring is_pickup.
-- =====================================================================================================================
create function parties.pickup_address_json(p_seller_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'seller_id', p_seller_id,
    'label', w.label,
    'address', w.address,
    'pincode', w.pincode,
    'version', coalesce(w.version, 0),
    'has_address', w.id is not null,
    'can_edit', exists (select 1 from parties.seller s where s.id = p_seller_id and s.status in ('approved', 'live', 'warned')),
    'updated_at', w.updated_at)
  from (select p_seller_id as id) sel
  left join lateral (
    select * from parties.seller_warehouse w where w.seller_id = sel.id and w.active order by w.is_pickup desc, w.id limit 1
  ) w on true
$$;
revoke all on function parties.pickup_address_json(uuid) from public, anon, authenticated;

-- =====================================================================================================================
-- api.get_pickup_address
-- =====================================================================================================================
create function api.get_pickup_address(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_ids uuid[];
  v_id  uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  if p_seller_id is null then
    if cardinality(v_ids) = 0 then
      raise exception 'not_found' using errcode = 'P0001';
    elsif cardinality(v_ids) > 1 then
      raise exception 'seller_selection_required' using errcode = 'P0001', detail = array_to_string(v_ids, ',');
    end if;
    v_id := v_ids[1];
  else
    if not (p_seller_id = any (v_ids)) then
      raise exception 'not_found' using errcode = 'P0001';
    end if;
    v_id := p_seller_id;
  end if;
  return parties.pickup_address_json(v_id);
end $$;
revoke all on function api.get_pickup_address(uuid) from public, anon;
grant execute on function api.get_pickup_address(uuid) to authenticated;

-- =====================================================================================================================
-- api.set_pickup_address
-- =====================================================================================================================
create function api.set_pickup_address(
  p_seller_id        uuid,
  p_expected_version int,
  p_label            text,
  p_address          jsonb,
  p_pincode          text,
  p_idempotency_key  text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_scope     text;
  v_hash      bytea;
  v_replay    jsonb;
  v_w         parties.seller_warehouse%rowtype;
  v_existed   boolean;
  v_label     text;
  v_line1     text;
  v_line2     text;
  v_city      text;
  v_state_code text;
  v_state     text;
  v_pincode   text;
  v_address   jsonb;
  v_body      jsonb;
begin
  perform catalog.guard_seller(p_seller_id);
  if p_expected_version is null or p_expected_version < 0 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 1 and 128 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'idempotency key must be 1-128 characters';
  end if;

  v_scope := 'set_pickup_address:' || v_uid::text;
  v_hash  := sha256(convert_to(
               jsonb_build_object('s', p_seller_id, 'v', p_expected_version, 'l', p_label, 'a', p_address, 'p', p_pincode)::text,
               'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  -- ---------- validate (copied verbatim from 0053's 'warehouse' patch key) ----------
  v_label := nullif(btrim(p_label), '');
  if v_label is null or char_length(v_label) not between 1 and 80 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'label must be 1-80 characters';
  end if;
  if p_address is null or jsonb_typeof(p_address) <> 'object' then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'address must be an object';
  end if;
  v_line1 := nullif(btrim(p_address ->> 'line1'), '');
  v_line2 := nullif(btrim(p_address ->> 'line2'), '');
  v_city := nullif(btrim(p_address ->> 'city'), '');
  v_state_code := nullif(btrim(p_address ->> 'state_code'), '');
  v_state := nullif(btrim(p_address ->> 'state'), '');
  if v_line1 is null or char_length(v_line1) not between 3 and 120 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'line1 must be 3-120 characters';
  end if;
  if v_line2 is not null and char_length(v_line2) > 120 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'line2 is at most 120 characters';
  end if;
  if v_city is null or char_length(v_city) not between 2 and 60 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'city must be 2-60 characters';
  end if;
  if v_state_code is null or v_state_code !~ '^(0[1-9]|1[0-9]|2[0-4]|26|27|29|3[0-8])$' then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'state_code must be a GST state code';
  end if;
  if v_state is null or char_length(v_state) > 60 then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'state is required';
  end if;
  v_pincode := nullif(btrim(p_pincode), '');
  if v_pincode is null or v_pincode !~ '^[1-9][0-9]{5}$' then
    raise exception 'invalid_input' using errcode = 'P0001', detail = 'pincode must be 6 digits';
  end if;
  v_address := jsonb_build_object('line1', v_line1, 'city', v_city, 'state_code', v_state_code, 'state', v_state)
               || case when v_line2 is not null then jsonb_build_object('line2', v_line2) else '{}'::jsonb end;

  -- ---------- lock the seller's one active row (created fresh if none), then the version check ----------
  select * into v_w from parties.seller_warehouse
   where seller_id = p_seller_id and active
   order by is_pickup desc, id
   limit 1
     for update;
  v_existed := found;
  if (case when v_existed then v_w.version else 0 end) <> p_expected_version then
    raise exception 'stale_version' using errcode = 'P0001';
  end if;

  if v_existed then
    update parties.seller_warehouse
       set label = v_label, address = v_address, pincode = v_pincode,
           version = version + 1, updated_at = now(), updated_by = v_uid
     where id = v_w.id;
  else
    insert into parties.seller_warehouse (id, seller_id, label, address, pincode, version, updated_at, updated_by)
    values (gen_random_uuid(), p_seller_id, v_label, v_address, v_pincode, 1, now(), v_uid);
  end if;

  -- audit the fact of the change, never the street address itself (0053's own choice for this column; see header)
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'parties.pickup_address.update', 'parties.seller_warehouse', p_seller_id::text,
          nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('existed', v_existed), jsonb_build_object('existed', true));

  v_body := parties.pickup_address_json(p_seller_id);
  update platform.idempotency_key set status = 'completed', response_code = 200, response_body = v_body
   where scope = v_scope and key = p_idempotency_key;
  return v_body;
end $$;
revoke all on function api.set_pickup_address(uuid, int, text, jsonb, text, text) from public, anon;
grant execute on function api.set_pickup_address(uuid, int, text, jsonb, text, text) to authenticated;
