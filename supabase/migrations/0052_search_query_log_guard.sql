-- 0052_search_query_log_guard.sql
-- Source: docs/DBSCHEMA.md 22.2 and C-51 (new). Search-phase-1 closing item: rate-limit the query log.
--
-- api.search_products is open to anon and writes one search.query_log row per first page, so anyone could fill the
-- table. A BEFORE INSERT row trigger drops the row (returns NULL; the search itself still answers) when either
--   * the same normalised query was already logged within `search.query_log.dedupe_seconds`  (default 10), or
--   * the table already holds `search.query_log.max_per_minute` rows from the last minute      (default 600).
-- Both limits are platform.config_value rows (scope global, approved_by not null, int). While no approved row exists
-- the defaults above apply (same pattern as reservation.hold_minutes in 0031). The defaults are dev values: [TBD] the
-- owner confirms. dedupe_seconds = 0 turns the dedupe off.
--
-- Soft limits: two concurrent requests can both pass the check (no lock on purpose, the hot path stays cheap).
-- A trigger on the partitioned parent is cloned onto every partition partman creates later. The lookups read only the
-- last minute through the BRIN index on "at".

create function search.tg_query_log_guard() returns trigger
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_dedupe int;
  v_cap    int;
begin
  select (c.value #>> '{}')::int into v_dedupe
    from platform.config_value c
   where c.key = 'search.query_log.dedupe_seconds' and c.scope = 'global' and c.approved_by is not null and c.valid @> new.at
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,4}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  v_dedupe := coalesce(v_dedupe, 10);

  select (c.value #>> '{}')::int into v_cap
    from platform.config_value c
   where c.key = 'search.query_log.max_per_minute' and c.scope = 'global' and c.approved_by is not null and c.valid @> new.at
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,6}$'
   order by lower(c.valid) desc, c.id desc limit 1;
  if v_cap is null or v_cap < 1 then v_cap := 600; end if;

  if v_dedupe > 0 and new.normalized is not null and exists (
       select 1 from search.query_log q
        where q.at >= new.at - make_interval(secs => v_dedupe) and q.normalized = new.normalized) then
    return null;
  end if;

  if (select count(*) from search.query_log q where q.at >= new.at - interval '1 minute') >= v_cap then
    return null;
  end if;
  return new;
end $$;

revoke all on function search.tg_query_log_guard() from public;
alter function search.tg_query_log_guard() owner to postgres;

create trigger query_log_guard before insert on search.query_log
  for each row execute function search.tg_query_log_guard();
