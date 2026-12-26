-- 0271_field_agent_seller_list.sql (C-271, owner decision 3 of 2026-12-26): a field agent gets their OWN list of the sellers they may visit.
-- field_agent holds `sellers.field_visit` (0244) but not `sellers.view` (that key opens the whole seller directory, with GST and PAN last four, so it is
-- NOT granted). The visit log RPCs (api.admin_field_visits, api.admin_field_visit_add, 0244) already accept `sellers.field_visit` alone, so no change there.
--
--   api.field_agent_sellers(p_limit, p_after, p_query)  the sellers past KYC (the six statuses a visit may be logged for), by name; id, display name, city,
--                                                       status ONLY: no tax identifier, no phone, no owner, no counts. Gate `sellers.field_visit` (AAL2 through
--                                                       has_permission). Keyset paging on (lower(display_name), id); an optional name or city search.
--   api.field_agent_seller(p_seller_id)                 the same four fields for one seller (the header of the visit page); `not_found` for a seller outside
--                                                       those six statuses, the same answer as an unknown id.
-- Errors (SQLSTATE P0001): not_authenticated, forbidden, invalid_input, not_found.
set lock_timeout = '5s';

create function api.field_agent_sellers(p_limit int default 25, p_after jsonb default null, p_query text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_limit int; v_name text; v_id uuid; v_q text := nullif(btrim(coalesce(p_query, '')), ''); v_like text;
  v_items jsonb; v_n int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.field_visit')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 50);
  if v_q is not null then
    if char_length(v_q) > 80 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  if p_after is not null then
    begin v_name := p_after ->> 'name'; v_id := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
    if v_name is null or v_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  with page as (
    select s.id, s.display_name, s.status, parties.seller_home_city(s.id) as city, lower(s.display_name) as sort_name
      from parties.seller s
     where s.status in ('approved', 'live', 'warned', 'on_hold', 'suspended', 'closed')
       and (v_like is null or s.display_name ilike v_like escape '\' or coalesce(parties.seller_home_city(s.id), '') ilike v_like escape '\')
       and (p_after is null or (lower(s.display_name), s.id) > (v_name, v_id))
     order by lower(s.display_name), s.id limit v_limit + 1
  ), shown as (select * from page order by sort_name, id limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object('seller_id', s.id, 'display_name', s.display_name, 'city', s.city, 'status', s.status)
                            order by s.sort_name, s.id), '[]'::jsonb),
         (select count(*) from page)
    into v_items, v_n from shown s;
  return jsonb_build_object('items', v_items,
    'next', case when v_n > v_limit then jsonb_build_object('name', lower(v_items -> (v_limit - 1) ->> 'display_name'), 'id', v_items -> (v_limit - 1) ->> 'seller_id') end);
end $$;

create function api.field_agent_seller(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s parties.seller%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.field_visit')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_seller_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into s from parties.seller where id = p_seller_id;
  if not found or s.status not in ('approved', 'live', 'warned', 'on_hold', 'suspended', 'closed') then raise exception 'not_found' using errcode = 'P0001'; end if;
  return jsonb_build_object('seller_id', s.id, 'display_name', s.display_name, 'city', parties.seller_home_city(s.id), 'status', s.status);
end $$;

alter function api.field_agent_sellers(int, jsonb, text) owner to postgres;
alter function api.field_agent_seller(uuid) owner to postgres;
revoke all on function api.field_agent_sellers(int, jsonb, text), api.field_agent_seller(uuid) from public, anon, authenticated, service_role;
grant execute on function api.field_agent_sellers(int, jsonb, text), api.field_agent_seller(uuid) to authenticated;
