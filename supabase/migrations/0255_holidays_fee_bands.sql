-- 0255 (DBSCHEMA C-258): a holiday calendar and delivery fee bands, staff-entered DATA ONLY.
--   * NOTHING READS EITHER TABLE. No checkout, cut-off, slot, delivery fee or cap rule looks at them; a later change decides how they are used.
--     The self-delivery fee cap (config delivery.self_fee_cap_paise, 0061) is untouched.
--   * platform.holiday (on_date unique, name, note): up to 400 rows. platform.fee_band (name, min_paise, max_paise or open-ended, fee_paise, note): up to 50
--     rows; two bands may not overlap (error band_overlap). No row of either table is seeded, and no value is suggested.
--   * New permission key platform.lists.manage (super_admin and ops_admin, a DRAFT mapping; the owner decides). Not an entry key. AAL2 through has_permission.
--   * api.admin_holidays_list / _save / _delete and api.admin_fee_bands_list / _save / _delete. A save is one person with an audit row; a delete needs a reason.
-- Error codes (SQLSTATE P0001): not_authenticated, forbidden, invalid_input, not_found, date_taken, band_overlap, list_limit.
set lock_timeout = '5s';

insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'platform.lists.manage'),
  ('00000000-0000-7000-9000-000000000006', 'platform.lists.manage')
on conflict do nothing;

create table platform.holiday (
  id         uuid primary key default gen_random_uuid(),
  on_date    date not null,
  name       text not null check (char_length(name) between 2 and 80),
  note       text check (note is null or char_length(note) <= 200),
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create unique index holiday_on_date_key on platform.holiday (on_date);
alter table platform.holiday enable row level security;
alter table platform.holiday owner to r_platform;

create table platform.fee_band (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 2 and 60),
  min_paise  bigint not null check (min_paise >= 0),
  max_paise  bigint check (max_paise is null or max_paise > min_paise),
  fee_paise  bigint not null check (fee_paise >= 0),
  note       text check (note is null or char_length(note) <= 200),
  created_by uuid not null,
  created_at timestamptz not null default now()
);
alter table platform.fee_band enable row level security;
alter table platform.fee_band owner to r_platform;

create function platform.lists_guard() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('platform.lists.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return v_uid;
end $$;
revoke all on function platform.lists_guard() from public, anon, authenticated, service_role;

-- ===== holidays =====
create function api.admin_holidays_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := platform.lists_guard();
begin
  return jsonb_build_object('limit', 400, 'items', coalesce((
    select jsonb_agg(jsonb_build_object('id', h.id, 'on_date', h.on_date, 'name', h.name, 'note', h.note, 'by_you', h.created_by = v_uid) order by h.on_date)
      from platform.holiday h), '[]'::jsonb));
end $$;
revoke all on function api.admin_holidays_list() from public, anon, service_role;
grant execute on function api.admin_holidays_list() to authenticated;

create function api.admin_holiday_save(p_id uuid, p_on_date date, p_name text, p_note text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := platform.lists_guard(); v_name text := btrim(coalesce(p_name, '')); v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_id uuid;
begin
  if p_on_date is null or char_length(v_name) not between 2 and 80 or (v_note is not null and char_length(v_note) > 200)
     or p_on_date < date '2020-01-01' or p_on_date > date '2100-12-31' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_id is null then
    if (select count(*) from platform.holiday) >= 400 then raise exception 'list_limit' using errcode = 'P0001'; end if;
    begin
      insert into platform.holiday (on_date, name, note, created_by) values (p_on_date, v_name, v_note, v_uid) returning id into v_id;
    exception when unique_violation then raise exception 'date_taken' using errcode = 'P0001';
    end;
  else
    begin
      update platform.holiday set on_date = p_on_date, name = v_name, note = v_note where id = p_id returning id into v_id;
    exception when unique_violation then raise exception 'date_taken' using errcode = 'P0001';
    end;
    if v_id is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'platform_admin', 'platform.holiday.save', 'platform.holiday', v_id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('on_date', p_on_date, 'name', v_name, 'created', p_id is null));
  return jsonb_build_object('id', v_id, 'on_date', p_on_date, 'name', v_name, 'note', v_note);
end $$;
revoke all on function api.admin_holiday_save(uuid, date, text, text) from public, anon, service_role;
grant execute on function api.admin_holiday_save(uuid, date, text, text) to authenticated;

create function api.admin_holiday_delete(p_id uuid, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := platform.lists_guard(); v_reason text := btrim(coalesce(p_reason, '')); h platform.holiday%rowtype;
begin
  if p_id is null or char_length(v_reason) not between 5 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  delete from platform.holiday where id = p_id returning * into h;
  if h.id is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before)
  values (v_uid, 'platform_admin', 'platform.holiday.delete', 'platform.holiday', h.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('on_date', h.on_date, 'name', h.name));
  return jsonb_build_object('id', h.id, 'deleted', true);
end $$;
revoke all on function api.admin_holiday_delete(uuid, text) from public, anon, service_role;
grant execute on function api.admin_holiday_delete(uuid, text) to authenticated;

-- ===== fee bands =====
create function api.admin_fee_bands_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := platform.lists_guard();
begin
  return jsonb_build_object('limit', 50, 'items', coalesce((
    select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'min_paise', b.min_paise, 'max_paise', b.max_paise, 'fee_paise', b.fee_paise,
                                        'note', b.note, 'by_you', b.created_by = v_uid) order by b.min_paise, b.id)
      from platform.fee_band b), '[]'::jsonb));
end $$;
revoke all on function api.admin_fee_bands_list() from public, anon, service_role;
grant execute on function api.admin_fee_bands_list() to authenticated;

create function api.admin_fee_band_save(p_id uuid, p_name text, p_min_paise bigint, p_max_paise bigint, p_fee_paise bigint, p_note text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := platform.lists_guard(); v_name text := btrim(coalesce(p_name, '')); v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_id uuid;
begin
  if char_length(v_name) not between 2 and 60 or p_min_paise is null or p_min_paise < 0 or p_fee_paise is null or p_fee_paise < 0
     or (p_max_paise is not null and p_max_paise <= p_min_paise) or (v_note is not null and char_length(v_note) > 200)
     or p_min_paise > 100000000000 or coalesce(p_max_paise, 0) > 100000000000 or p_fee_paise > 100000000000 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_id is not null and not exists (select 1 from platform.fee_band where id = p_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  -- a band covers [min, max); an open-ended band has no max. Two bands may not share an amount.
  if exists (select 1 from platform.fee_band b
              where b.id is distinct from p_id
                and p_min_paise < coalesce(b.max_paise, 9223372036854775807)
                and b.min_paise < coalesce(p_max_paise, 9223372036854775807)) then
    raise exception 'band_overlap' using errcode = 'P0001';
  end if;
  if p_id is null then
    if (select count(*) from platform.fee_band) >= 50 then raise exception 'list_limit' using errcode = 'P0001'; end if;
    insert into platform.fee_band (name, min_paise, max_paise, fee_paise, note, created_by)
    values (v_name, p_min_paise, p_max_paise, p_fee_paise, v_note, v_uid) returning id into v_id;
  else
    update platform.fee_band set name = v_name, min_paise = p_min_paise, max_paise = p_max_paise, fee_paise = p_fee_paise, note = v_note
     where id = p_id returning id into v_id;
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'platform_admin', 'platform.fee_band.save', 'platform.fee_band', v_id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('name', v_name, 'min_paise', p_min_paise, 'max_paise', p_max_paise, 'fee_paise', p_fee_paise, 'created', p_id is null));
  return jsonb_build_object('id', v_id, 'name', v_name, 'min_paise', p_min_paise, 'max_paise', p_max_paise, 'fee_paise', p_fee_paise);
end $$;
revoke all on function api.admin_fee_band_save(uuid, text, bigint, bigint, bigint, text) from public, anon, service_role;
grant execute on function api.admin_fee_band_save(uuid, text, bigint, bigint, bigint, text) to authenticated;

create function api.admin_fee_band_delete(p_id uuid, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := platform.lists_guard(); v_reason text := btrim(coalesce(p_reason, '')); b platform.fee_band%rowtype;
begin
  if p_id is null or char_length(v_reason) not between 5 and 500 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  delete from platform.fee_band where id = p_id returning * into b;
  if b.id is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before)
  values (v_uid, 'platform_admin', 'platform.fee_band.delete', 'platform.fee_band', b.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('name', b.name, 'min_paise', b.min_paise, 'max_paise', b.max_paise, 'fee_paise', b.fee_paise));
  return jsonb_build_object('id', b.id, 'deleted', true);
end $$;
revoke all on function api.admin_fee_band_delete(uuid, text) from public, anon, service_role;
grant execute on function api.admin_fee_band_delete(uuid, text) to authenticated;
