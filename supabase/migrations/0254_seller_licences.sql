-- 0254 (DBSCHEMA C-257): licence checklist per seller. Staff define extra licence kinds, categories already name the kinds they need
-- (catalog.category.required_licences, 0128), staff record each shop's licence (number text, expiry), and a staff member marks it verified.
--   * catalog.licence_kind (code, name, note): kinds staff add to the six PRD words. NONE is seeded. catalog.licence_codes() (0128 text, replaced) returns the
--     six words plus these codes, so a category can require a staff-defined kind. A code that is a PRD word is reserved.
--   * parties.seller_licence (seller, code, number text, expires_on, note, entered by/at, verified by/at): one row per seller and kind.
--   * api.admin_licence_kinds / _save / _delete on catalog.govern (AAL2); a kind used by a category or a seller record cannot be deleted.
--   * api.admin_seller_licences(seller) (the checklist: licences the shop's categories require, status missing / unverified / verified / expired, and any
--     other record), admin_seller_licence_save / _verify / _remove on listings.moderate (AAL2). Not the shop's owner or creator (maker-checker, as takedown).
--     Changing the number or expiry clears an earlier verification. One person verifies; the verifier is recorded.
--   * api.seller_my_licences(seller) for the shop's owner and non-agent staff: the same checklist, read only, with no staff identity.
-- NOTHING READS THIS FOR A DECISION: the 'category_licence' gap at submit (0057, 0072) is unchanged, and an expired or unverified licence blocks nothing.
-- The categories a shop needs come from its non-archived products only. Personal data: a licence number is the business's, entered by staff; staff and
-- seller-owner accounts are refused by erase_user, so no export or erasure hook is added.
set lock_timeout = '5s';

create table catalog.licence_kind (
  code       text primary key check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  name       text not null check (char_length(name) between 2 and 80),
  note       text check (note is null or char_length(note) <= 200),
  created_by uuid not null,
  created_at timestamptz not null default now()
);
alter table catalog.licence_kind enable row level security;
alter table catalog.licence_kind owner to r_catalog;

create or replace function catalog.licence_codes() returns text[]
language sql stable set search_path = '' as $$
  select array(select c from (select unnest(array['bis', 'cosmetics', 'drug_licence', 'fssai', 'legal_metrology', 'toys']::text[]) c
                               union select code from catalog.licence_kind) x order by c)
$$;

create table parties.seller_licence (
  seller_id   uuid not null references parties.seller(id) on delete cascade,
  code        text not null check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  number_text text not null check (char_length(number_text) between 2 and 60),
  expires_on  date,
  note        text check (note is null or char_length(note) <= 200),
  entered_by  uuid not null,
  entered_at  timestamptz not null default now(),
  verified_by uuid,
  verified_at timestamptz,
  primary key (seller_id, code),
  check ((verified_by is null) = (verified_at is null))
);
alter table parties.seller_licence enable row level security;
alter table parties.seller_licence owner to r_parties;

-- ===== the checklist, one shape for staff and seller =====
create function parties.licence_checklist(p_seller_id uuid, p_viewer uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with req as (
    select code, count(distinct c.id)::int as n, (array_agg(distinct c.name order by c.name))[1:5] as names
      from catalog.product p
      join catalog.category c on c.id = p.category_id
      cross join lateral unnest(c.required_licences) code
     where p.seller_id = p_seller_id and p.status <> 'archived'
     group by code
  ), codes as (
    select code from req union select code from parties.seller_licence where seller_id = p_seller_id
  ), rr as (
    select k.code, coalesce(lk.name, k.code) as name, r.n as required_count, coalesce(r.names, '{}') as names,
           l.number_text, l.expires_on, l.note, l.entered_at, l.verified_at, l.verified_by, l.entered_by,
           case when l.number_text is null then 'missing'
                when l.expires_on is not null and l.expires_on < current_date then 'expired'
                when l.verified_at is null then 'unverified' else 'verified' end as status
      from codes k left join req r on r.code = k.code
      left join catalog.licence_kind lk on lk.code = k.code
      left join parties.seller_licence l on l.seller_id = p_seller_id and l.code = k.code
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'code', code, 'name', name, 'required', required_count is not null, 'required_count', coalesce(required_count, 0), 'categories', to_jsonb(names),
      'status', status, 'number', number_text, 'expires_on', expires_on, 'note', note, 'entered_at', entered_at, 'verified_at', verified_at,
      'verified_by_you', case when p_viewer is null or verified_by is null then null else verified_by = p_viewer end)
    order by (required_count is null), code), '[]'::jsonb) from rr
$$;
revoke all on function parties.licence_checklist(uuid, uuid) from public, anon, authenticated, service_role;

-- ===== kinds =====
create function api.admin_licence_kinds() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_kinds jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('code', k.code, 'name', k.name, 'note', k.note, 'created_at', k.created_at, 'by_you', k.created_by = v_uid,
           'categories', (select count(*)::int from catalog.category c where k.code = any (c.required_licences)),
           'shops', (select count(*)::int from parties.seller_licence l where l.code = k.code)) order by k.code), '[]'::jsonb)
    into v_kinds from catalog.licence_kind k;
  return jsonb_build_object('fixed', to_jsonb(array['bis', 'cosmetics', 'drug_licence', 'fssai', 'legal_metrology', 'toys']::text[]), 'kinds', v_kinds, 'limit', 100);
end $$;
revoke all on function api.admin_licence_kinds() from public, anon, service_role;
grant execute on function api.admin_licence_kinds() to authenticated;

create function api.admin_licence_kind_save(p_code text, p_name text, p_note text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_code text := lower(btrim(coalesce(p_code, ''))); v_name text := btrim(coalesce(p_name, ''));
  v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_new boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if v_code !~ '^[a-z][a-z0-9_]{1,39}$' or char_length(v_name) not between 2 and 80 or (v_note is not null and char_length(v_note) > 200) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if v_code = any (array['bis', 'cosmetics', 'drug_licence', 'fssai', 'legal_metrology', 'toys']) then raise exception 'code_reserved' using errcode = 'P0001'; end if;
  v_new := not exists (select 1 from catalog.licence_kind where code = v_code);
  if v_new and (select count(*) from catalog.licence_kind) >= 100 then raise exception 'kind_limit' using errcode = 'P0001'; end if;
  insert into catalog.licence_kind (code, name, note, created_by) values (v_code, v_name, v_note, v_uid)
  on conflict (code) do update set name = excluded.name, note = excluded.note;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'catalog_admin', 'catalog.licence_kind.save', 'catalog.licence_kind', v_code, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('name', v_name, 'new', v_new));
  return jsonb_build_object('code', v_code, 'name', v_name, 'note', v_note);
end $$;
revoke all on function api.admin_licence_kind_save(text, text, text) from public, anon, service_role;
grant execute on function api.admin_licence_kind_save(text, text, text) to authenticated;

create function api.admin_licence_kind_delete(p_code text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('catalog.govern')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if char_length(v_reason) not between 5 and 500 or p_code is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if not exists (select 1 from catalog.licence_kind where code = p_code) then raise exception 'not_found' using errcode = 'P0001'; end if;
  if exists (select 1 from catalog.category c where p_code = any (c.required_licences)) or exists (select 1 from parties.seller_licence l where l.code = p_code) then
    raise exception 'kind_in_use' using errcode = 'P0001';
  end if;
  delete from catalog.licence_kind where code = p_code;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id)
  values (v_uid, 'catalog_admin', 'catalog.licence_kind.delete', 'catalog.licence_kind', p_code, v_reason, nullif(current_setting('app.request_id', true), ''));
  return jsonb_build_object('code', p_code, 'deleted', true);
end $$;
revoke all on function api.admin_licence_kind_delete(text, text) from public, anon, service_role;
grant execute on function api.admin_licence_kind_delete(text, text) to authenticated;

-- ===== the shop's checklist, staff side =====
create function api.admin_seller_licences(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_name text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_seller_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select display_name into v_name from parties.seller where id = p_seller_id;
  if v_name is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  return jsonb_build_object('seller', jsonb_build_object('id', p_seller_id, 'display_name', v_name),
                            'checklist', parties.licence_checklist(p_seller_id, v_uid), 'codes', to_jsonb(catalog.licence_codes()));
end $$;
revoke all on function api.admin_seller_licences(uuid) from public, anon, service_role;
grant execute on function api.admin_seller_licences(uuid) to authenticated;

create function parties.licence_guard(p_seller_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_owner uuid; v_creator uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_seller_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select owner_user_id, created_by into v_owner, v_creator from parties.seller where id = p_seller_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_uid in (v_owner, v_creator) then raise exception 'maker_checker' using errcode = 'P0001'; end if;
end $$;
revoke all on function parties.licence_guard(uuid) from public, anon, authenticated, service_role;

create function api.admin_seller_licence_save(p_seller_id uuid, p_code text, p_number text, p_expires_on date, p_note text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_number text := btrim(coalesce(p_number, '')); v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_old parties.seller_licence%rowtype; v_changed boolean;
begin
  perform parties.licence_guard(p_seller_id);
  if p_code is null or not (p_code = any (catalog.licence_codes())) or char_length(v_number) not between 2 and 60
     or (v_note is not null and char_length(v_note) > 200) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into v_old from parties.seller_licence where seller_id = p_seller_id and code = p_code for update;
  v_changed := not found or v_old.number_text <> v_number or v_old.expires_on is distinct from p_expires_on;
  insert into parties.seller_licence (seller_id, code, number_text, expires_on, note, entered_by)
  values (p_seller_id, p_code, v_number, p_expires_on, v_note, v_uid)
  on conflict (seller_id, code) do update
    set number_text = excluded.number_text, expires_on = excluded.expires_on, note = excluded.note,
        entered_by = case when v_changed then v_uid else parties.seller_licence.entered_by end,
        entered_at = case when v_changed then now() else parties.seller_licence.entered_at end,
        verified_by = case when v_changed then null else parties.seller_licence.verified_by end,
        verified_at = case when v_changed then null else parties.seller_licence.verified_at end;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'moderator', 'parties.seller_licence.save', 'parties.seller', p_seller_id::text, nullif(current_setting('app.request_id', true), ''),
          case when v_old.seller_id is null then null else jsonb_build_object('code', p_code, 'expires_on', v_old.expires_on, 'verified', v_old.verified_at is not null) end,
          jsonb_build_object('code', p_code, 'expires_on', p_expires_on, 'verification_cleared', v_changed and v_old.verified_at is not null));
  return jsonb_build_object('code', p_code, 'status', case when p_expires_on is not null and p_expires_on < current_date then 'expired'
                                                           when not v_changed and v_old.verified_at is not null then 'verified' else 'unverified' end);
end $$;
revoke all on function api.admin_seller_licence_save(uuid, text, text, date, text) from public, anon, service_role;
grant execute on function api.admin_seller_licence_save(uuid, text, text, date, text) to authenticated;

create function api.admin_seller_licence_verify(p_seller_id uuid, p_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); l parties.seller_licence%rowtype;
begin
  perform parties.licence_guard(p_seller_id);
  if p_code is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into l from parties.seller_licence where seller_id = p_seller_id and code = p_code for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if l.verified_at is not null then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if l.expires_on is not null and l.expires_on < current_date then raise exception 'licence_expired' using errcode = 'P0001'; end if;
  update parties.seller_licence set verified_by = v_uid, verified_at = now() where seller_id = p_seller_id and code = p_code;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'moderator', 'parties.seller_licence.verify', 'parties.seller', p_seller_id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('code', p_code));
  return jsonb_build_object('code', p_code, 'status', 'verified');
end $$;
revoke all on function api.admin_seller_licence_verify(uuid, text) from public, anon, service_role;
grant execute on function api.admin_seller_licence_verify(uuid, text) to authenticated;

create function api.admin_seller_licence_remove(p_seller_id uuid, p_code text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform parties.licence_guard(p_seller_id);
  if p_code is null or char_length(v_reason) not between 5 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  delete from parties.seller_licence where seller_id = p_seller_id and code = p_code;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, after)
  values (v_uid, 'moderator', 'parties.seller_licence.remove', 'parties.seller', p_seller_id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('code', p_code));
  return jsonb_build_object('code', p_code, 'removed', true);
end $$;
revoke all on function api.admin_seller_licence_remove(uuid, text, text) from public, anon, service_role;
grant execute on function api.admin_seller_licence_remove(uuid, text, text) to authenticated;

-- ===== the shop's own read-only view =====
create function api.seller_my_licences(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[]; v_id uuid;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_ids := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  if cardinality(v_ids) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_seller_id is null then
    if cardinality(v_ids) > 1 then raise exception 'seller_selection_required' using errcode = 'P0001', detail = array_to_string(v_ids, ','); end if;
    v_id := v_ids[1];
  elsif p_seller_id = any (v_ids) then v_id := p_seller_id;
  else raise exception 'not_found' using errcode = 'P0001';
  end if;
  return jsonb_build_object('checklist', coalesce((select jsonb_agg(e - 'verified_by_you' - 'note')
                                            from jsonb_array_elements(parties.licence_checklist(v_id, null)) e), '[]'::jsonb));
end $$;
revoke all on function api.seller_my_licences(uuid) from public, anon, service_role;
grant execute on function api.seller_my_licences(uuid) to authenticated;
