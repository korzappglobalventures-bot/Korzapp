-- 0129_hsn_rate_governance
-- Source: docs/03-PRD.md "Catalog governance and moderation" (effective-dated HSN/GST master), docs/DBSCHEMA.md section 4.5 and 23 (effective-dated
-- pattern, maker != checker), section 7 (catalog.hsn_rate), section 25.3 (permissions), section 29.1 C-133 (this entry).
-- Depends on 0007 (catalog.hsn_rate), 0040 (AAL2 rule in api.has_permission), 0005 (roles), 0128 (same desk).
--
-- The HSN tab of the admin "Catalog governance" screen. Rates are [VERIFY - CA]: NO rate is seeded, and NOTHING reads catalog.hsn_rate yet
-- (place_order writes GST 0 and hsn_rate_id null, 0031 / 0041). This migration only builds the tool that will hold the CA-approved master.
--
-- Why a proposal table: catalog.hsn_rate has an exclusion constraint (no overlap per code) and a maker != checker check, so a proposed rate
-- cannot sit in it unapproved while the live row is open-ended. A proposal lives in catalog.hsn_rate_change; an approval by a DIFFERENT person
-- closes the open row at the new start and inserts the approved row in one transaction (the section 4.5 pattern: never edit a live row's rate).
--   api.admin_hsn_rates(q, status, limit, after)       approved rows, keyset paging
--   api.admin_hsn_proposals(status)                    proposals (pending by default), with a `mine` flag, never a staff id
--   api.admin_hsn_propose(code, rate_bps, cess_bps, valid_from, source_ref)
--   api.admin_hsn_decide(proposal, decision, reason)   approve or reject (reason required to reject)
--   api.admin_hsn_withdraw(proposal)                   the proposer takes a pending proposal back
-- Permissions: NEW keys 'hsn.edit' (propose, withdraw; super_admin, finance_maker) and 'hsn.approve' (decide; super_admin, finance_checker), draft
-- mapping for the owner to review. Either key may read. Not admin entry keys. super_admin holds both, but the same person can never approve their own
-- proposal (checked in SQL and by the table CHECK).
-- Rules: valid_from must be in the future when proposed AND when approved (no retroactive rate; a rate that needs a past date is a [VERIFY - CA]
-- question, PHASES section 15 #63); it must start after the code's latest row and not overlap a row with a finite end; a rate identical to the open
-- row is refused; one pending proposal per code; source_ref (the notification or reference) is required. cess_bps is capped at 10000 as a sanity limit.
-- Error codes (SQLSTATE P0001): not_authenticated, forbidden, invalid_input, not_found, invalid_state, maker_checker, valid_from_passed,
-- overlaps_existing, proposal_pending, no_change, reason_required.
set lock_timeout = '5s';

insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'hsn.edit'),
  ('00000000-0000-7000-9000-000000000008', 'hsn.edit'),
  ('00000000-0000-7000-9000-000000000005', 'hsn.approve'),
  ('00000000-0000-7000-9000-000000000009', 'hsn.approve')
on conflict do nothing;

create table catalog.hsn_rate_change (
  id              bigint generated always as identity primary key,
  hsn_code        text not null check (hsn_code ~ '^[0-9]{4,8}$'),
  rate_bps        int  not null check (rate_bps between 0 and 2800),
  cess_bps        int  not null default 0 check (cess_bps between 0 and 10000),
  valid_from      timestamptz not null,
  source_ref      text not null check (char_length(btrim(source_ref)) between 3 and 300),
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  created_by      uuid not null,
  created_at      timestamptz not null default now(),
  decided_by      uuid,
  decided_at      timestamptz,
  decision_reason text,
  hsn_rate_id     bigint references catalog.hsn_rate(id) on delete restrict,
  check ((status = 'pending') = (decided_at is null)),
  check (status in ('pending', 'withdrawn') or decided_by is distinct from created_by)       -- maker != checker
);
create unique index hsn_rate_change_one_pending on catalog.hsn_rate_change (hsn_code) where status = 'pending';
create index hsn_rate_change_status on catalog.hsn_rate_change (status, created_at desc);
create index hsn_rate_change_rate on catalog.hsn_rate_change (hsn_rate_id) where hsn_rate_id is not null;
alter table catalog.hsn_rate_change enable row level security;       -- no policy, no client grant: read and written only by the functions below
alter table catalog.hsn_rate_change owner to r_catalog;

create function catalog.hsn_can_read() returns boolean
language sql stable security definer set search_path = '' as $$
  select (select api.has_permission('hsn.edit')) or (select api.has_permission('hsn.approve'))
$$;
revoke all on function catalog.hsn_can_read() from public, anon, authenticated, service_role;

-- ===== api.admin_hsn_rates =====
create function api.admin_hsn_rates(p_q text, p_status text, p_limit int, p_after jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := nullif(btrim(coalesce(p_q, '')), '');
  v_limit int := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_code text; v_from timestamptz; v_id bigint;
  v_items jsonb; v_next jsonb; v_rows int;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not catalog.hsn_can_read() then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if (v_q is not null and v_q !~ '^[0-9]{1,8}$') or (p_status is not null and p_status not in ('active', 'scheduled', 'expired')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_after is not null then
    if jsonb_typeof(p_after) <> 'object' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
    v_code := p_after ->> 'code'; v_from := (p_after ->> 'from')::timestamptz; v_id := (p_after ->> 'id')::bigint;
    if v_code is null or v_from is null or v_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  with page as (
    select r.id, r.hsn_code, r.rate_bps, r.cess_bps, lower(r.valid) as valid_from, upper(r.valid) as valid_to, r.source_ref, r.approved_by,
           case when r.valid @> now() then 'active' when lower(r.valid) > now() then 'scheduled' else 'expired' end as status
      from catalog.hsn_rate r
     where (v_q is null or r.hsn_code like v_q || '%')
       and (p_status is null or p_status = case when r.valid @> now() then 'active' when lower(r.valid) > now() then 'scheduled' else 'expired' end)
       and (v_code is null or r.hsn_code > v_code or (r.hsn_code = v_code and lower(r.valid) < v_from)
            or (r.hsn_code = v_code and lower(r.valid) = v_from and r.id < v_id))
     order by r.hsn_code, lower(r.valid) desc, r.id desc
     limit v_limit + 1)
  select count(*)::int,
         coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'hsn_code', p.hsn_code, 'rate_bps', p.rate_bps, 'cess_bps', p.cess_bps,
                  'valid_from', p.valid_from, 'valid_to', p.valid_to, 'status', p.status, 'source_ref', p.source_ref,
                  'approved', p.approved_by is not null) order by p.hsn_code, p.valid_from desc, p.id desc)
                  filter (where p.rn <= v_limit), '[]'::jsonb)
    into v_rows, v_items
    from (select q.*, row_number() over (order by q.hsn_code, q.valid_from desc, q.id desc) as rn from page q) p;
  if v_rows > v_limit then
    select jsonb_build_object('code', x ->> 'hsn_code', 'from', x ->> 'valid_from', 'id', (x ->> 'id')::bigint)
      into v_next from jsonb_array_elements(v_items) with ordinality t(x, o) where o = v_limit;
  end if;
  return jsonb_build_object('items', v_items, 'next', v_next);
end $$;
revoke all on function api.admin_hsn_rates(text, text, int, jsonb) from public, anon, service_role;
grant execute on function api.admin_hsn_rates(text, text, int, jsonb) to authenticated;

-- ===== api.admin_hsn_proposals =====
create function api.admin_hsn_proposals(p_status text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_status text := coalesce(p_status, 'pending');
  v_items jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not catalog.hsn_can_read() then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if v_status not in ('pending', 'approved', 'rejected', 'withdrawn', 'all') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'hsn_code', x.hsn_code, 'rate_bps', x.rate_bps, 'cess_bps', x.cess_bps, 'valid_from', x.valid_from,
           'source_ref', x.source_ref, 'status', x.status, 'created_at', x.created_at, 'decided_at', x.decided_at,
           'decision_reason', x.decision_reason, 'mine', x.created_by = v_uid) order by x.created_at desc, x.id desc), '[]'::jsonb)
    into v_items
    from (select * from catalog.hsn_rate_change c where v_status = 'all' or c.status = v_status order by c.created_at desc, c.id desc limit 100) x;
  return jsonb_build_object('items', v_items);
end $$;
revoke all on function api.admin_hsn_proposals(text) from public, anon, service_role;
grant execute on function api.admin_hsn_proposals(text) to authenticated;

-- ===== api.admin_hsn_propose =====
create function api.admin_hsn_propose(p_hsn_code text, p_rate_bps int, p_cess_bps int, p_valid_from timestamptz, p_source_ref text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_code text := btrim(coalesce(p_hsn_code, ''));
  v_cess int := coalesce(p_cess_bps, 0);
  v_src text := btrim(coalesce(p_source_ref, ''));
  l catalog.hsn_rate%rowtype;
  v_id bigint;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('hsn.edit')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if v_code !~ '^[0-9]{4,8}$' or p_rate_bps is null or p_rate_bps not between 0 and 2800 or v_cess not between 0 and 10000
     or p_valid_from is null or char_length(v_src) not between 3 and 300 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_valid_from <= now() then raise exception 'valid_from_passed' using errcode = 'P0001'; end if;
  if exists (select 1 from catalog.hsn_rate_change c where c.hsn_code = v_code and c.status = 'pending') then
    raise exception 'proposal_pending' using errcode = 'P0001';
  end if;
  select * into l from catalog.hsn_rate r where r.hsn_code = v_code order by lower(r.valid) desc, r.id desc limit 1;
  if found then
    if p_valid_from <= lower(l.valid) or (not upper_inf(l.valid) and upper(l.valid) > p_valid_from) then
      raise exception 'overlaps_existing' using errcode = 'P0001';
    end if;
    if upper_inf(l.valid) and l.rate_bps = p_rate_bps and l.cess_bps = v_cess then
      raise exception 'no_change' using errcode = 'P0001';
    end if;
  end if;
  insert into catalog.hsn_rate_change (hsn_code, rate_bps, cess_bps, valid_from, source_ref, created_by)
  values (v_code, p_rate_bps, v_cess, p_valid_from, v_src, v_uid) returning id into v_id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'staff', 'catalog.hsn.propose', 'catalog.hsn_rate_change', v_id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('hsn_code', v_code, 'rate_bps', p_rate_bps, 'cess_bps', v_cess, 'valid_from', p_valid_from, 'source_ref', v_src));
  return jsonb_build_object('id', v_id, 'status', 'pending');
end $$;
revoke all on function api.admin_hsn_propose(text, int, int, timestamptz, text) from public, anon, service_role;
grant execute on function api.admin_hsn_propose(text, int, int, timestamptz, text) to authenticated;

-- ===== api.admin_hsn_decide =====
create function api.admin_hsn_decide(p_proposal_id bigint, p_decision text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  p catalog.hsn_rate_change%rowtype;
  l catalog.hsn_rate%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_rate bigint;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('hsn.approve')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_proposal_id is null or p_decision is null or p_decision not in ('approve', 'reject') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into p from catalog.hsn_rate_change c where c.id = p_proposal_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if p.created_by = v_uid then raise exception 'maker_checker' using errcode = 'P0001'; end if;

  if p_decision = 'reject' then
    if v_reason is null or char_length(v_reason) < 3 then raise exception 'reason_required' using errcode = 'P0001'; end if;
    update catalog.hsn_rate_change set status = 'rejected', decided_by = v_uid, decided_at = now(), decision_reason = v_reason where id = p.id;
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, after)
    values (v_uid, 'staff', 'catalog.hsn.reject', 'catalog.hsn_rate_change', p.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
            jsonb_build_object('hsn_code', p.hsn_code, 'rate_bps', p.rate_bps, 'cess_bps', p.cess_bps, 'valid_from', p.valid_from));
    return jsonb_build_object('id', p.id, 'status', 'rejected');
  end if;

  if p.valid_from <= now() then raise exception 'valid_from_passed' using errcode = 'P0001'; end if;
  select * into l from catalog.hsn_rate r where r.hsn_code = p.hsn_code order by lower(r.valid) desc, r.id desc limit 1 for update;
  if found then
    if p.valid_from <= lower(l.valid) or (not upper_inf(l.valid) and upper(l.valid) > p.valid_from) then
      raise exception 'overlaps_existing' using errcode = 'P0001';
    end if;
    if upper_inf(l.valid) then
      update catalog.hsn_rate set valid = tstzrange(lower(l.valid), p.valid_from, '[)') where id = l.id;
    end if;
  end if;
  insert into catalog.hsn_rate (hsn_code, rate_bps, cess_bps, valid, source_ref, created_by, approved_by)
  values (p.hsn_code, p.rate_bps, p.cess_bps, tstzrange(p.valid_from, null, '[)'), p.source_ref, p.created_by, v_uid) returning id into v_rate;
  update catalog.hsn_rate_change set status = 'approved', decided_by = v_uid, decided_at = now(), decision_reason = v_reason, hsn_rate_id = v_rate
   where id = p.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'staff', 'catalog.hsn.approve', 'catalog.hsn_rate_change', p.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          case when l.id is null then null else jsonb_build_object('hsn_rate_id', l.id, 'rate_bps', l.rate_bps, 'cess_bps', l.cess_bps) end,
          jsonb_build_object('hsn_code', p.hsn_code, 'rate_bps', p.rate_bps, 'cess_bps', p.cess_bps, 'valid_from', p.valid_from, 'hsn_rate_id', v_rate));
  return jsonb_build_object('id', p.id, 'status', 'approved', 'hsn_rate_id', v_rate);
end $$;
revoke all on function api.admin_hsn_decide(bigint, text, text) from public, anon, service_role;
grant execute on function api.admin_hsn_decide(bigint, text, text) to authenticated;

-- ===== api.admin_hsn_withdraw =====
create function api.admin_hsn_withdraw(p_proposal_id bigint) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  p catalog.hsn_rate_change%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('hsn.edit')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_proposal_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into p from catalog.hsn_rate_change c where c.id = p_proposal_id for update;
  if not found or p.created_by <> v_uid then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  update catalog.hsn_rate_change set status = 'withdrawn', decided_by = v_uid, decided_at = now() where id = p.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'staff', 'catalog.hsn.withdraw', 'catalog.hsn_rate_change', p.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('hsn_code', p.hsn_code, 'rate_bps', p.rate_bps, 'valid_from', p.valid_from));
  return jsonb_build_object('id', p.id, 'status', 'withdrawn');
end $$;
revoke all on function api.admin_hsn_withdraw(bigint) from public, anon, service_role;
grant execute on function api.admin_hsn_withdraw(bigint) to authenticated;
