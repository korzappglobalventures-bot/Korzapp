-- 0274_admin_finance_seller_picker.sql (C-274, owner decision 20 of 2026-12-26, class B): a shop picker for the admin Finance desk that does not need
-- `sellers.view`. Finance roles (finance_maker, finance_checker) do not hold that key (it opens the whole seller directory), so until now their picker listed only
-- the shops already shown on the desk (queue rows, COD and deposit lists). This is a search over the shops past KYC with the least data that lets a person pick one.
--   api.admin_finance_sellers(p_query, p_limit)  {items: [{seller_id, display_name, city}]} ; gate: any existing finance read key (settlement.prepare,
--                                                settlement.approve, deposits.manage, deposits.refund.approve; AAL2 through has_permission). A search of at least 2
--                                                characters matches the shop name or city (substring, case-insensitive; % and _ are literal); no query lists the first
--                                                shops by name. At most 20 (default 10). No tax identifier, no bank value, no owner, no phone, no status.
-- The six statuses a shop can hold money in (the same set the field-visit and directory lists use): approved, live, warned, on_hold, suspended, closed.
-- Errors (SQLSTATE P0001): not_authenticated, forbidden, invalid_input.
set lock_timeout = '5s';

create function api.admin_finance_sellers(p_query text default null, p_limit int default 10) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := nullif(btrim(coalesce(p_query, '')), ''); v_like text; v_limit int;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('settlement.prepare')) or (select api.has_permission('settlement.approve'))
          or (select api.has_permission('deposits.manage')) or (select api.has_permission('deposits.refund.approve'))) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_limit is null or p_limit < 1 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_limit := least(p_limit, 20);
  if v_q is not null then
    if char_length(v_q) < 2 or char_length(v_q) > 80 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object('seller_id', x.id, 'display_name', x.display_name, 'city', x.city) order by lower(x.display_name), x.id)
      from (select s.id, s.display_name, parties.seller_home_city(s.id) as city
              from parties.seller s
             where s.status in ('approved', 'live', 'warned', 'on_hold', 'suspended', 'closed')
               and (v_like is null or s.display_name ilike v_like escape '\' or coalesce(parties.seller_home_city(s.id), '') ilike v_like escape '\')
             order by lower(s.display_name), s.id limit v_limit) x), '[]'::jsonb));
end $$;

alter function api.admin_finance_sellers(text, int) owner to postgres;
revoke all on function api.admin_finance_sellers(text, int) from public, anon, authenticated, service_role;
grant execute on function api.admin_finance_sellers(text, int) to authenticated;
