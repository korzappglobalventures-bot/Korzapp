-- 0280_licence_entered_by: staff can see whether a licence number was written by the shop's owner or by Korza staff.
-- docs/DBSCHEMA.md C-280. Depends on 0254 (parties.licence_checklist and api.seller_my_licences, text copied from there, their only text) and 0279
-- (the owner can now record the FSSAI number, so the two kinds of entry exist).
--   * parties.licence_checklist (replaced from 0254) gains ONE key per row, entered_by_shop: true when the number was entered by the shop's owner
--     (parties.seller_licence.entered_by = the shop's owner_user_id), false when a staff member entered it, null when no number is recorded.
--     It is a yes or no; no staff identity is returned. Used by api.admin_seller_licences (staff).
--   * api.seller_my_licences (replaced from 0254) strips that key, so the shop's own view is exactly what it was.
-- Why: a number the shop typed has not been checked by anyone; the reviewer compares it with the certificate before pressing "Mark as verified".
set lock_timeout = '5s';

create or replace function parties.licence_checklist(p_seller_id uuid, p_viewer uuid) returns jsonb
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
      'verified_by_you', case when p_viewer is null or verified_by is null then null else verified_by = p_viewer end,
      'entered_by_shop', case when number_text is null then null
                              else entered_by = (select s.owner_user_id from parties.seller s where s.id = p_seller_id) end)
    order by (required_count is null), code), '[]'::jsonb) from rr
$$;
revoke all on function parties.licence_checklist(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function api.seller_my_licences(p_seller_id uuid default null) returns jsonb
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
  return jsonb_build_object('checklist', coalesce((select jsonb_agg(e - 'verified_by_you' - 'note' - 'entered_by_shop')
                                            from jsonb_array_elements(parties.licence_checklist(v_id, null)) e), '[]'::jsonb));
end $$;
revoke all on function api.seller_my_licences(uuid) from public, anon, service_role;
grant execute on function api.seller_my_licences(uuid) to authenticated;
