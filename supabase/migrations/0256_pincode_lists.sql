-- 0256 (DBSCHEMA C-259): staff-entered pincode lists, DATA ONLY: "served" pincodes and "COD" pincodes.
--   * NOTHING READS THESE LISTS. parties.delivery_offer (checkout and search delivery labels), the COD rules and the delivery zones of a shop are
--     unchanged; a later change decides how the lists are used. No pincode is seeded and nothing is suggested.
--   * platform.pincode_list (kind 'served' or 'cod', pincode six digits not starting with 0, staff note, created by and at), primary key (kind, pincode).
--     RLS, no client grant. At most 30000 pincodes per list (a developer-chosen technical cap, error list_limit).
--   * api.admin_pincodes_list(kind, prefix, after, limit) keyset paging with the total; api.admin_pincodes_add(kind, pincodes[], note) up to 500 per call,
--     reports added, already_there and the invalid values (first 20); api.admin_pincode_remove(kind, pincode, reason).
--   * Same key as 0255, platform.lists.manage (AAL2). One person; every add and remove writes an audit row (an add records the counts and the first 20 pincodes).
-- Error codes (SQLSTATE P0001): not_authenticated, forbidden, invalid_input, not_found, list_limit.
set lock_timeout = '5s';

create table platform.pincode_list (
  kind       text not null check (kind in ('served', 'cod')),
  pincode    text not null check (pincode ~ '^[1-9][0-9]{5}$'),
  note       text check (note is null or char_length(note) <= 200),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (kind, pincode)
);
alter table platform.pincode_list enable row level security;
alter table platform.pincode_list owner to r_platform;

create function api.admin_pincodes_list(p_kind text, p_prefix text default null, p_after text default null, p_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := platform.lists_guard(); v_prefix text := btrim(coalesce(p_prefix, '')); v_limit int; v_items jsonb; v_next text; v_total int;
begin
  if p_kind is null or p_kind not in ('served', 'cod') or v_prefix !~ '^[0-9]{0,6}$' or (p_after is not null and p_after !~ '^[1-9][0-9]{5}$')
     or p_limit is null or p_limit < 1 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_limit := least(p_limit, 200);
  select count(*)::int into v_total from platform.pincode_list where kind = p_kind and (v_prefix = '' or pincode like v_prefix || '%');
  select coalesce(jsonb_agg(jsonb_build_object('pincode', x.pincode, 'note', x.note, 'added_at', x.created_at, 'by_you', x.created_by = v_uid) order by x.pincode), '[]'::jsonb),
         case when count(*) > v_limit then (array_agg(x.pincode order by x.pincode))[v_limit] end
    into v_items, v_next
    from (select * from platform.pincode_list
           where kind = p_kind and (v_prefix = '' or pincode like v_prefix || '%') and (p_after is null or pincode > p_after)
           order by pincode limit v_limit + 1) x;
  -- the extra row only tells us there is a next page; drop it from the items
  if v_next is not null then
    v_items := (select jsonb_agg(e order by e->>'pincode') from (select e from jsonb_array_elements(v_items) e order by e->>'pincode' limit v_limit) y(e));
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next, 'total', v_total, 'limit', 30000);
end $$;
revoke all on function api.admin_pincodes_list(text, text, text, int) from public, anon, service_role;
grant execute on function api.admin_pincodes_list(text, text, text, int) to authenticated;

create function api.admin_pincodes_add(p_kind text, p_pincodes text[], p_note text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := platform.lists_guard(); v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_all text[]; v_ok text[]; v_bad text[]; v_new text[]; v_count int; v_total int;
begin
  if p_kind is null or p_kind not in ('served', 'cod') or p_pincodes is null or cardinality(p_pincodes) not between 1 and 500
     or (v_note is not null and char_length(v_note) > 200) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select array_agg(distinct btrim(x)) into v_all from unnest(p_pincodes) x where x is not null and btrim(x) <> '';
  if v_all is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select array_agg(x order by x) filter (where x ~ '^[1-9][0-9]{5}$'), array_agg(x order by x) filter (where x !~ '^[1-9][0-9]{5}$')
    into v_ok, v_bad from unnest(v_all) x;
  v_ok := coalesce(v_ok, '{}');
  select array_agg(x order by x) into v_new from unnest(v_ok) x
   where not exists (select 1 from platform.pincode_list l where l.kind = p_kind and l.pincode = x);
  v_new := coalesce(v_new, '{}');
  select count(*)::int into v_total from platform.pincode_list where kind = p_kind;
  if v_total + cardinality(v_new) > 30000 then raise exception 'list_limit' using errcode = 'P0001'; end if;
  insert into platform.pincode_list (kind, pincode, note, created_by)
  select p_kind, x, v_note, v_uid from unnest(v_new) x on conflict do nothing;
  get diagnostics v_count = row_count;
  if v_count > 0 then
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
    values (v_uid, 'platform_admin', 'platform.pincode_list.add', 'platform.pincode_list', p_kind, nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('added', v_count, 'first', to_jsonb(v_new[1:20])));
  end if;
  return jsonb_build_object('added', v_count, 'already_there', cardinality(v_ok) - v_count, 'invalid', to_jsonb(coalesce(v_bad[1:20], '{}'::text[])),
                            'invalid_count', coalesce(cardinality(v_bad), 0));
end $$;
revoke all on function api.admin_pincodes_add(text, text[], text) from public, anon, service_role;
grant execute on function api.admin_pincodes_add(text, text[], text) to authenticated;

create function api.admin_pincode_remove(p_kind text, p_pincode text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := platform.lists_guard(); v_reason text := btrim(coalesce(p_reason, '')); v_n int;
begin
  if p_kind is null or p_kind not in ('served', 'cod') or p_pincode is null or p_pincode !~ '^[1-9][0-9]{5}$' or char_length(v_reason) not between 5 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  delete from platform.pincode_list where kind = p_kind and pincode = p_pincode;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before)
  values (v_uid, 'platform_admin', 'platform.pincode_list.remove', 'platform.pincode_list', p_kind, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('pincode', p_pincode));
  return jsonb_build_object('kind', p_kind, 'pincode', p_pincode, 'removed', true);
end $$;
revoke all on function api.admin_pincode_remove(text, text, text) from public, anon, service_role;
grant execute on function api.admin_pincode_remove(text, text, text) to authenticated;
