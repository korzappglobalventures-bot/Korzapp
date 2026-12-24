-- 0243_kyc_precheck_ticks
-- Source: docs/03-PRD.md 11 (KYC review), docs/DBSCHEMA.md 29.1 (C-246), tools/ui-audit/WAVE3-BRIEF.md lane 3C item 4.
-- Depends on 0046 (parties.seller statuses, application events), 0053 (api.kyc_application, review_seller), 0004 (api.has_permission, AAL2).
--
-- WHAT THIS ADDS: a fixed pre-check list for every KYC application, ticked by the reviewer while reading the file. ADVISORY: nothing here blocks
-- approve, reject or ask-for-information, and approve does not read it. The list is six developer-chosen reading aids (not business rules), kept in
-- parties.kyc_precheck_items(); the screen shows who ticked each one and when.
--   parties.kyc_precheck        one row per (application, item) that is ticked; unticking deletes the row (the audit log keeps the history)
--   parties.kyc_precheck_items  the static list of item codes
--   api.kyc_precheck_get(seller_id)                   -> {items:[{code, ticked, ticked_by_name, ticked_at, mine}], editable}
--   api.kyc_precheck_set(seller_id, item, ticked)     -> the same shape; one audit row per change (parties.kyc_precheck.tick | untick)
-- Gate: sellers.kyc.review (AAL2). The reviewer cannot tick on their own application (maker_checker), and ticks change only while the application is
-- kyc_pending (invalid_state otherwise; the ticks stay readable). The staff id is never returned, only the display name and a `mine` flag.
-- The ticking column is named kyc_subject_id and NOT seller_id on purpose: api.admin_delete_seller (0176) refuses a seller that has rows in any table
-- with a seller_id column that is not on its disposable list, and an advisory tick must not block deleting a rejected application. The FK cascades.
-- Errors (SQLSTATE P0001): not_authenticated, forbidden, invalid_input, not_found, invalid_state, maker_checker.
set lock_timeout = '5s';

create function parties.kyc_precheck_items() returns text[]
language sql immutable parallel safe set search_path = '' as $$
  select array['name_matches', 'pan_readable', 'documents_clear', 'bank_name_matches', 'pickup_address_complete', 'no_duplicate_shop']
$$;
alter function parties.kyc_precheck_items() owner to postgres;
revoke all on function parties.kyc_precheck_items() from public, anon, authenticated, service_role;

create table parties.kyc_precheck (
  kyc_subject_id uuid        not null references parties.seller(id) on delete cascade,
  item_code      text        not null check (item_code = any (parties.kyc_precheck_items())),
  ticked_by      uuid        not null,
  ticked_at      timestamptz not null default now(),
  primary key (kyc_subject_id, item_code)
);
alter table parties.kyc_precheck enable row level security;     -- no policy and no grant: the RPCs below only
alter table parties.kyc_precheck owner to r_parties;
revoke all on parties.kyc_precheck from public, anon, authenticated, service_role;

create function parties.kyc_precheck_json(p_seller_id uuid, p_uid uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'editable', (select s.status = 'kyc_pending' and p_uid not in (s.owner_user_id, s.created_by) from parties.seller s where s.id = p_seller_id),
    'items', (select jsonb_agg(jsonb_build_object(
        'code', i.code, 'ticked', t.item_code is not null,
        'ticked_by_name', case when t.item_code is null then null
                               else coalesce((select nullif(btrim(u.display_name), '') from identity.user_profile u where u.user_id = t.ticked_by), 'Staff') end,
        'ticked_at', t.ticked_at, 'mine', t.ticked_by = p_uid) order by i.ord)
      from unnest(parties.kyc_precheck_items()) with ordinality i(code, ord)
      left join parties.kyc_precheck t on t.kyc_subject_id = p_seller_id and t.item_code = i.code))
$$;
alter function parties.kyc_precheck_json(uuid, uuid) owner to postgres;
revoke all on function parties.kyc_precheck_json(uuid, uuid) from public, anon, authenticated, service_role;

create function api.kyc_precheck_get(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.kyc.review')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_seller_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not exists (select 1 from parties.seller where id = p_seller_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  return parties.kyc_precheck_json(p_seller_id, v_uid);
end $$;

create function api.kyc_precheck_set(p_seller_id uuid, p_item text, p_ticked boolean) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid uuid := (select auth.uid());
  s     parties.seller%rowtype;
  v_had boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.kyc.review')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_seller_id is null or p_ticked is null or p_item is null or not (p_item = any (parties.kyc_precheck_items())) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into s from parties.seller where id = p_seller_id for share;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_uid in (s.owner_user_id, s.created_by) then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  if s.status <> 'kyc_pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;

  select exists (select 1 from parties.kyc_precheck where kyc_subject_id = s.id and item_code = p_item) into v_had;
  if p_ticked and not v_had then
    insert into parties.kyc_precheck (kyc_subject_id, item_code, ticked_by) values (s.id, p_item, v_uid);
  elsif not p_ticked and v_had then
    delete from parties.kyc_precheck where kyc_subject_id = s.id and item_code = p_item;
  else
    return parties.kyc_precheck_json(s.id, v_uid);                 -- no change, no audit row
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', case when p_ticked then 'parties.kyc_precheck.tick' else 'parties.kyc_precheck.untick' end, 'parties.seller', s.id::text,
          nullif(current_setting('app.request_id', true), ''), null, jsonb_build_object('item', p_item));
  return parties.kyc_precheck_json(s.id, v_uid);
end $$;

alter function api.kyc_precheck_get(uuid) owner to postgres;
alter function api.kyc_precheck_set(uuid, text, boolean) owner to postgres;
revoke all on function api.kyc_precheck_get(uuid), api.kyc_precheck_set(uuid, text, boolean) from public, anon, authenticated, service_role;
grant execute on function api.kyc_precheck_get(uuid), api.kyc_precheck_set(uuid, text, boolean) to authenticated;
