-- 0281_licences_view_permission: staff who are not listing moderators can READ a shop's licence checklist (and so see its FSSAI number).
-- docs/DBSCHEMA.md C-281 (owner request 2026-12-26). Depends on 0254 (api.admin_seller_licences, text copied from there, its only text).
--   * New permission key licences.view (a DRAFT mapping for the owner to confirm): super_admin and ops_admin. Not an entry key. AAL2 through has_permission.
--     catalog_moderator keeps its access through listings.moderate, so it is not granted the new key.
--   * api.admin_seller_licences (replaced from 0254): allowed with listings.moderate OR licences.view, and the answer gains ONE key, can_edit
--     (true only with listings.moderate). Nothing else changes. The WRITES (save, verify, remove) still need listings.moderate through parties.licence_guard
--     (and the maker-checker rule), so licences.view can read and can not change or verify anything.
--   * Why: ops_admin works the sellers directory (sellers.view) but holds no listings.moderate, so the licence panel on admin /sellers/$sellerId drew nothing
--     for them. They can now see which licences a shop needs, the numbers and their status, read only.
set lock_timeout = '5s';

insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'licences.view'),
  ('00000000-0000-7000-9000-000000000006', 'licences.view')
on conflict do nothing;

create or replace function api.admin_seller_licences(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_name text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('listings.moderate')) or (select api.has_permission('licences.view'))) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_seller_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select display_name into v_name from parties.seller where id = p_seller_id;
  if v_name is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  return jsonb_build_object('seller', jsonb_build_object('id', p_seller_id, 'display_name', v_name),
                            'checklist', parties.licence_checklist(p_seller_id, v_uid), 'codes', to_jsonb(catalog.licence_codes()),
                            'can_edit', (select api.has_permission('listings.moderate')));
end $$;

revoke all on function api.admin_seller_licences(uuid) from public, anon, service_role;
grant execute on function api.admin_seller_licences(uuid) to authenticated;
