-- 0105_maker_verification
-- Source: docs/03-PRD.md 4.1 / 4.2 "Verified Maker", line 119 (the claim must be backed by the badge), line 166 (permissions), line 238 (Verified Maker queue);
-- docs/04 (workshop visit, geo-tagged photos, making video); docs/DBSCHEMA.md parties.seller_maker_verification, C-33 (AAL2), C-42 / C-53 (maker-checker),
-- C-105 (shop pages read the badge), 29.1 (C-109). Depends on 0005 (sellers.verify_maker), 0006, 0040, 0043 (has_seller_permission), 0053 (idem helpers),
-- 0070 (seller notifications), 0089 (seller_ids_full), 0091 (privacy centre hooks), 0100 (get_shop reads status passed + badge_valid_to).
--
-- What this adds: the workflow that makes the Verified Maker badge possible. Until now nothing wrote parties.seller_maker_verification, so the badge was dark.
--   Seller (owner only, approved seller):  api.request_maker_verification, api.my_maker_verification
--   Staff (sellers.verify_maker, AAL2):    api.maker_verification_queue / _detail, api.access_maker_evidence, api.review_maker_verification,
--                                          api.revoke_maker_badge, api.seller_maker_status
--   Edge Function maker-evidence-url signs a 60 s URL for one evidence photo, after api.access_maker_evidence agreed.
--
-- Rules (owner decisions 2026-12-14):
--   * Any of the three methods may be chosen as a PREFERENCE; staff arrange visits and calls outside the system. Photos are required for sample_review only.
--   * One open (pending) request per seller. No cooling-off after a rejection or a revocation. A seller with a valid badge may request again at any time
--     (renewal); the old badge keeps working until a new one passes.
--   * Decision: approve or reject (reason required to reject). Maker-checker: the reviewer is not the seller's owner, not sellers.created_by (the person who
--     onboarded the seller) and not the person who made the request. A field agent therefore can never approve a seller they created.
--   * Badge length: config 'maker.badge_validity_months' (approved, global, 1 to 60). NO ROW = approving is refused with config_missing. Not a code default.
--   * 'maker.renewal_window_days' (optional): the seller screen shows "expiring" this many days before the end. No row = never shown.
--   * Revoke: a staff member with the permission withdraws a valid badge with a reason; the status becomes 'revoked'. The person who approved it cannot revoke it.
--   * The reason of a rejection or revocation IS SHOWN TO THE SELLER.
--   * Evidence: photos (private bucket maker-evidence, WebP, 1 MiB, up to 6), an optional https video LINK (no upload in v1), an optional workshop location the
--     browser reported at request time. The location is self-reported by the seller's device, not proof the photos were taken there. It is shown only to staff
--     (detail RPC, which writes an audit row), is never in a public read, and is in the privacy export and erasure hooks. Retention is [TBD, client] (PHASES 15 #36).
--
-- Errors (SQLSTATE P0001, message = code): not_authenticated, forbidden, not_found, invalid_input, seller_selection_required, not_approved, request_open, evidence_missing,
--   reason_required, maker_checker, not_reviewable, not_revocable, stale_version, config_missing, idempotency_conflict, request_in_progress.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Table: columns the workflow needs (the 0006 table had no version, request time, requester, note or reason), 'revoked', one open request.
-- ---------------------------------------------------------------------------------------------------------------------
alter table parties.seller_maker_verification
  add column version      int         not null default 1,
  add column requested_at timestamptz not null default now(),
  add column requested_by uuid,
  add column note         text        check (note is null or char_length(note) <= 500),
  add column reason       text        check (reason is null or char_length(reason) <= 2000),
  add column revoked_by   uuid,
  add column revoked_at   timestamptz;

do $$
declare v_name text;
begin
  select c.conname into v_name from pg_constraint c
   where c.conrelid = 'parties.seller_maker_verification'::regclass and c.contype = 'c'
     and pg_get_constraintdef(c.oid) like '%pending%' and pg_get_constraintdef(c.oid) like '%passed%';
  if v_name is not null then
    execute format('alter table parties.seller_maker_verification drop constraint %I', v_name);
  end if;
end $$;
alter table parties.seller_maker_verification
  add constraint seller_maker_verification_status_check check (status in ('pending', 'passed', 'failed', 'revoked'));

create unique index seller_maker_verification_one_open on parties.seller_maker_verification (seller_id) where status = 'pending';
create index seller_maker_verification_queue on parties.seller_maker_verification (status, requested_at, id);

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Notification kinds. The CHECK is rebuilt from what it allows TODAY plus the three new kinds, so another migration's kinds are never lost
--    (the reviews work adds one too). If a later migration replaces this CHECK with a fixed list, it must start from the list in force.
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare v_name text; v_def text; v_kinds text[];
begin
  select c.conname, pg_get_constraintdef(c.oid) into v_name, v_def from pg_constraint c
   where c.conrelid = 'notify.seller_notification'::regclass and c.contype = 'c'
     and pg_get_constraintdef(c.oid) like '%kind%' and pg_get_constraintdef(c.oid) like '%order_new%';
  if v_name is null then raise exception 'seller_notification kind check not found'; end if;
  select array_agg(distinct m[1] order by m[1]) into v_kinds from regexp_matches(v_def, '''([a-z_]+)''::text', 'g') m;
  v_kinds := (select array_agg(distinct k order by k) from unnest(v_kinds || array['maker_verified', 'maker_rejected', 'maker_revoked']) k);
  execute format('alter table notify.seller_notification drop constraint %I', v_name);
  execute format('alter table notify.seller_notification add constraint seller_notification_kind_check check (kind = any (%L::text[]))', v_kinds);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Storage: private bucket for evidence photos. Insert only, by the owner, under their own seller id. No read policy: staff and the owner view
--    through api.access_maker_evidence + the Edge Function. NOT on the orphan-sweep allowlist (0097): it needs a reference rule first.
-- ---------------------------------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('maker-evidence', 'maker-evidence', false, 1048576, array['image/webp'])
on conflict (id) do nothing;

create policy maker_evidence_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'maker-evidence'
    and case when name ~ '^sellers/[0-9a-f-]{36}/maker/[0-9a-f-]{36}\.webp$'
             then (select api.has_seller_permission(split_part(name, '/', 2)::uuid, 'maker.request'))
             else false end);

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Helpers (clients cannot call them)
-- ---------------------------------------------------------------------------------------------------------------------
-- An approved global config row in force, as an integer in range; null when absent or out of range (never a made-up value).
create function parties.maker_config_int(p_key text, p_min int, p_max int) returns int
language sql stable security definer set search_path = '' as $$
  select (c.value #>> '{}')::int
    from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
     and jsonb_typeof(c.value) = 'number' and (c.value #>> '{}') ~ '^[0-9]{1,6}$'
     and (c.value #>> '{}')::int between p_min and p_max
   order by c.id desc limit 1
$$;
revoke all on function parties.maker_config_int(text, int, int) from public, anon, authenticated, service_role;

-- The seller the caller means: the given one (must be one they work for with full access), or their only one.
create function parties.maker_pick_seller(p_seller_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[] := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
begin
  if p_seller_id is not null then
    if p_seller_id = any (v_ids) then return p_seller_id; end if;
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if cardinality(v_ids) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  if cardinality(v_ids) > 1 then raise exception 'seller_selection_required' using errcode = 'P0001'; end if;
  return v_ids[1];
end $$;
revoke all on function parties.maker_pick_seller(uuid) from public, anon, authenticated, service_role;

-- True when the caller is one of the people who must not decide on this seller's request.
create function parties.maker_is_conflicted(p_seller_id uuid, p_requested_by uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from parties.seller s
                  where s.id = p_seller_id and (select auth.uid()) in (s.owner_user_id, s.created_by))
      or (select auth.uid()) = p_requested_by
$$;
revoke all on function parties.maker_is_conflicted(uuid, uuid) from public, anon, authenticated, service_role;

-- What the seller sees. state: not_requested | pending | verified | expired | rejected | revoked. A pending request beside a valid badge is a renewal:
-- state stays 'verified' and open_request is set.
create function parties.maker_status_json(p_seller_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_valid parties.seller_maker_verification%rowtype; v_open parties.seller_maker_verification%rowtype; v_last parties.seller_maker_verification%rowtype;
  v_win int := parties.maker_config_int('maker.renewal_window_days', 1, 365);
  v_state text; v_expiring boolean := false; v_owner boolean; v_status text;
begin
  select * into v_valid from parties.seller_maker_verification v
   where v.seller_id = p_seller_id and v.status = 'passed' and v.badge_valid_to is not null and v.badge_valid_to >= v_today
   order by v.badge_valid_to desc, v.id limit 1;
  select * into v_open from parties.seller_maker_verification v where v.seller_id = p_seller_id and v.status = 'pending' limit 1;
  select * into v_last from parties.seller_maker_verification v
   where v.seller_id = p_seller_id and v.status in ('passed', 'failed', 'revoked')
   order by coalesce(v.revoked_at, v.verified_at, v.requested_at) desc, v.id desc limit 1;
  if v_valid.id is not null then
    v_state := 'verified';
    v_expiring := v_win is not null and (v_valid.badge_valid_to - v_today) <= v_win;
  elsif v_open.id is not null then v_state := 'pending';
  elsif v_last.id is null then v_state := 'not_requested';
  elsif v_last.status = 'passed' then v_state := 'expired';
  elsif v_last.status = 'failed' then v_state := 'rejected';
  else v_state := 'revoked';
  end if;
  select s.status, api.has_seller_permission(s.id, 'maker.request') into v_status, v_owner from parties.seller s where s.id = p_seller_id;
  return jsonb_build_object(
    'seller_id', p_seller_id, 'state', v_state, 'expiring', v_expiring, 'badge_valid_to', v_valid.badge_valid_to,
    'renewal_window_days', v_win,
    'open_request', case when v_open.id is null then null
                         else jsonb_build_object('id', v_open.id, 'method', v_open.method, 'requested_at', v_open.requested_at) end,
    'last_decision', case when v_last.id is null then null
                          else jsonb_build_object('status', v_last.status, 'reason', v_last.reason, 'badge_valid_to', v_last.badge_valid_to,
                                                  'decided_at', coalesce(v_last.revoked_at, v_last.verified_at)) end,
    'can_request', coalesce(v_owner, false) and v_status = 'approved' and v_open.id is null);
end $$;
revoke all on function parties.maker_status_json(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Seller: request and read
-- ---------------------------------------------------------------------------------------------------------------------
create function api.my_maker_verification(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_sid uuid;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_sid := parties.maker_pick_seller(p_seller_id);
  return parties.maker_status_json(v_sid);
end $$;
revoke all on function api.my_maker_verification(uuid) from public, anon, service_role;
grant execute on function api.my_maker_verification(uuid) to authenticated;

create function api.request_maker_verification(
  p_seller_id uuid, p_method text, p_note text, p_files text[], p_geo jsonb, p_video_url text, p_idempotency_key text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_sid uuid; v_scope text; v_hash bytea; v_replay jsonb; v_s parties.seller%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_url text := nullif(btrim(coalesce(p_video_url, '')), '');
  v_files text[] := coalesce(p_files, '{}'::text[]); v_f text; v_geo jsonb; v_evidence jsonb; v_id uuid := gen_random_uuid(); v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_sid := parties.maker_pick_seller(p_seller_id);
  if not (select api.has_seller_permission(v_sid, 'maker.request')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_method is null or p_method not in ('field_visit', 'video_call', 'sample_review')
     or (v_note is not null and char_length(v_note) > 500)
     or cardinality(v_files) > 6 or (select count(distinct f) from unnest(v_files) f) <> cardinality(v_files)
     or (v_url is not null and (char_length(v_url) > 300 or v_url !~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[^[:space:]]*)?$')) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_method = 'sample_review' and cardinality(v_files) = 0 then raise exception 'evidence_missing' using errcode = 'P0001'; end if;
  if p_geo is not null then
    if jsonb_typeof(p_geo) <> 'object'
       or jsonb_typeof(p_geo -> 'lat') is distinct from 'number' or jsonb_typeof(p_geo -> 'lng') is distinct from 'number'
       or (p_geo ->> 'lat')::numeric not between -90 and 90 or (p_geo ->> 'lng')::numeric not between -180 and 180
       or (p_geo ? 'accuracy_m' and (jsonb_typeof(p_geo -> 'accuracy_m') is distinct from 'number'
                                      or (p_geo ->> 'accuracy_m')::numeric not between 0 and 100000)) then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    v_geo := jsonb_build_object('lat', (p_geo ->> 'lat')::numeric, 'lng', (p_geo ->> 'lng')::numeric,
                                'accuracy_m', (p_geo ->> 'accuracy_m')::numeric, 'captured_at', now(), 'source', 'browser');
  end if;

  v_scope := 'request_maker:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', v_sid, 'm', p_method, 'n', v_note, 'f', v_files, 'g', p_geo, 'u', v_url)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  foreach v_f in array v_files loop
    if v_f is null or v_f !~ ('^sellers/' || v_sid::text || '/maker/[0-9a-f-]{36}\.webp$') then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'maker-evidence' and o.name = v_f) then
      raise exception 'evidence_missing' using errcode = 'P0001';
    end if;
    if exists (select 1 from parties.seller_maker_verification x where (x.evidence -> 'files') ? v_f) then
      raise exception 'invalid_input' using errcode = 'P0001', detail = 'a photo can be used for one request only';
    end if;
  end loop;

  select * into v_s from parties.seller where id = v_sid for update;
  if v_s.status <> 'approved' then raise exception 'not_approved' using errcode = 'P0001'; end if;
  v_evidence := jsonb_strip_nulls(jsonb_build_object('files', to_jsonb(v_files), 'geo', v_geo, 'video_url', v_url));
  begin
    insert into parties.seller_maker_verification (id, seller_id, method, status, evidence, requested_by, note)
    values (v_id, v_sid, p_method, 'pending', v_evidence, v_uid, v_note);
  exception when unique_violation then raise exception 'request_open' using errcode = 'P0001';
  end;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'parties.maker_verification.request', 'parties.seller_maker_verification', v_id::text,
          nullif(current_setting('app.request_id', true), ''), null,
          jsonb_build_object('seller_id', v_sid, 'method', p_method, 'photos', cardinality(v_files), 'has_location', v_geo is not null, 'has_video_link', v_url is not null));
  perform platform.emit_outbox_event('seller', v_sid::text, 'maker.verification_requested',
                                     jsonb_build_object('seller_id', v_sid, 'verification_id', v_id, 'method', p_method), v_uid);
  v_body := parties.maker_status_json(v_sid);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.request_maker_verification(uuid, text, text, text[], jsonb, text, text) from public, anon, service_role;
grant execute on function api.request_maker_verification(uuid, text, text, text[], jsonb, text, text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Staff: queue, detail, evidence access
-- ---------------------------------------------------------------------------------------------------------------------
create function api.maker_verification_queue(p_status text default 'pending', p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_limit int := coalesce(p_limit, 25); v_at timestamptz; v_aid uuid; v_rows jsonb; v_n int; v_next jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.verify_maker')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_status is null or p_status not in ('pending', 'passed', 'failed', 'revoked') or v_limit not between 1 and 50 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_after is not null then
    begin
      v_at := (p_after ->> 'at')::timestamptz; v_aid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001';
    end;
    if v_at is null or v_aid is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  end if;
  -- oldest first for the work queue (pending), newest first for the decided tabs; one extra row tells whether there is a next page
  if p_status = 'pending' then
    select coalesce(jsonb_agg(r.item order by r.requested_at, r.id), '[]'::jsonb) into v_rows from (
      select v.id, v.requested_at, jsonb_build_object(
               'id', v.id, 'seller_id', v.seller_id, 'shop', s.display_name, 'method', v.method, 'status', v.status, 'requested_at', v.requested_at,
               'photos', coalesce(jsonb_array_length(v.evidence -> 'files'), 0), 'has_location', v.evidence ? 'geo', 'has_video_link', v.evidence ? 'video_url',
               'badge_valid_to', v.badge_valid_to, 'version', v.version,
               'can_decide', v.status = 'pending' and not parties.maker_is_conflicted(v.seller_id, v.requested_by)) as item
        from parties.seller_maker_verification v join parties.seller s on s.id = v.seller_id
       where v.status = 'pending' and (p_after is null or (v.requested_at, v.id) > (v_at, v_aid))
       order by v.requested_at, v.id limit v_limit + 1) r;
  else
    select coalesce(jsonb_agg(r.item order by r.requested_at desc, r.id desc), '[]'::jsonb) into v_rows from (
      select v.id, v.requested_at, jsonb_build_object(
               'id', v.id, 'seller_id', v.seller_id, 'shop', s.display_name, 'method', v.method, 'status', v.status, 'requested_at', v.requested_at,
               'photos', coalesce(jsonb_array_length(v.evidence -> 'files'), 0), 'has_location', v.evidence ? 'geo', 'has_video_link', v.evidence ? 'video_url',
               'badge_valid_to', v.badge_valid_to, 'version', v.version, 'can_decide', false) as item
        from parties.seller_maker_verification v join parties.seller s on s.id = v.seller_id
       where v.status = p_status and (p_after is null or (v.requested_at, v.id) < (v_at, v_aid))
       order by v.requested_at desc, v.id desc limit v_limit + 1) r;
  end if;
  v_n := jsonb_array_length(v_rows);
  if v_n > v_limit then
    v_next := jsonb_build_object('at', v_rows -> (v_limit - 1) ->> 'requested_at', 'id', v_rows -> (v_limit - 1) ->> 'id');
  end if;
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(e.item order by e.n) from jsonb_array_elements(v_rows) with ordinality e(item, n) where e.n <= v_limit), '[]'::jsonb),
    'next', v_next);
end $$;
revoke all on function api.maker_verification_queue(text, int, jsonb) from public, anon, service_role;
grant execute on function api.maker_verification_queue(text, int, jsonb) to authenticated;

-- One request, as the reviewer sees it. It shows the workshop location, so opening it writes an audit row.
create function api.maker_verification_detail(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v parties.seller_maker_verification%rowtype; v_s parties.seller%rowtype; v_valid boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.verify_maker')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select * into v from parties.seller_maker_verification where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into v_s from parties.seller where id = v.seller_id;
  v_valid := v.status = 'passed' and v.badge_valid_to is not null and v.badge_valid_to >= (now() at time zone 'Asia/Kolkata')::date;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'maker_reviewer', 'parties.maker_verification.view', 'parties.seller_maker_verification', v.id::text,
          nullif(current_setting('app.request_id', true), ''), null, jsonb_build_object('seller_id', v.seller_id));
  return jsonb_build_object(
    'id', v.id, 'version', v.version, 'status', v.status, 'method', v.method, 'note', v.note, 'reason', v.reason,
    'requested_at', v.requested_at, 'decided_at', coalesce(v.revoked_at, v.verified_at), 'badge_valid_to', v.badge_valid_to,
    'seller', jsonb_build_object('id', v_s.id, 'shop', v_s.display_name, 'slug', v_s.slug, 'status', v_s.status),
    'photos', coalesce(jsonb_array_length(v.evidence -> 'files'), 0),
    'location', v.evidence -> 'geo',
    'video_link', case when v.evidence ? 'video_url'
                       then jsonb_build_object('url', v.evidence ->> 'video_url', 'host', substring(v.evidence ->> 'video_url' from '^https://([^/:]+)')) end,
    'can_decide', v.status = 'pending' and not parties.maker_is_conflicted(v.seller_id, v.requested_by),
    'can_revoke', v_valid and v.verified_by is distinct from v_uid and not parties.maker_is_conflicted(v.seller_id, v.requested_by),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'status', h.status, 'method', h.method, 'requested_at', h.requested_at,
                          'decided_at', coalesce(h.revoked_at, h.verified_at), 'reason', h.reason, 'badge_valid_to', h.badge_valid_to)
                          order by h.requested_at desc, h.id desc)
                           from parties.seller_maker_verification h where h.seller_id = v.seller_id and h.id <> v.id), '[]'::jsonb));
end $$;
revoke all on function api.maker_verification_detail(uuid) from public, anon, service_role;
grant execute on function api.maker_verification_detail(uuid) to authenticated;

-- The one place that decides who may open an evidence photo. Called by the Edge Function maker-evidence-url with the CALLER's token; the path comes
-- from here, never from the request. Staff with the permission (AAL2) or the seller's own owner. Anyone else gets not_found.
create function api.access_maker_evidence(p_verification_id uuid, p_index int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v parties.seller_maker_verification%rowtype; v_path text; v_staff boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_verification_id is null or p_index is null or p_index < 0 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into v from parties.seller_maker_verification where id = p_verification_id;
  v_staff := (select api.has_permission('sellers.verify_maker'));
  if not found or not (v_staff or (select api.has_seller_permission(v.seller_id, 'maker.request'))) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  v_path := (v.evidence -> 'files') ->> p_index;
  if v_path is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, case when v_staff then 'maker_reviewer' else 'seller' end,
          'parties.maker_evidence.view', 'parties.seller_maker_verification', v.id::text, nullif(current_setting('app.request_id', true), ''),
          null, jsonb_build_object('index', p_index));
  return jsonb_build_object('bucket', 'maker-evidence', 'path', v_path);
end $$;
revoke all on function api.access_maker_evidence(uuid, int) from public, anon, service_role;
grant execute on function api.access_maker_evidence(uuid, int) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Staff: decide, revoke
-- ---------------------------------------------------------------------------------------------------------------------
create function api.review_maker_verification(p_id uuid, p_decision text, p_reason text, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; v parties.seller_maker_verification%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_months int; v_to date; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.verify_maker')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_id is null or p_expected_version is null or p_expected_version < 1 or p_decision is null or p_decision not in ('approve', 'reject')
     or (v_reason is not null and char_length(v_reason) > 2000) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_decision = 'reject' and v_reason is null then raise exception 'reason_required' using errcode = 'P0001'; end if;
  v_scope := 'review_maker:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('id', p_id, 'x', p_decision, 'r', v_reason, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  select * into v from parties.seller_maker_verification where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if parties.maker_is_conflicted(v.seller_id, v.requested_by) then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  if v.status <> 'pending' then raise exception 'not_reviewable' using errcode = 'P0001'; end if;
  if v.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if p_decision = 'approve' then
    v_months := parties.maker_config_int('maker.badge_validity_months', 1, 60);
    if v_months is null then raise exception 'config_missing' using errcode = 'P0001'; end if;
    v_to := ((now() at time zone 'Asia/Kolkata')::date + make_interval(months => v_months))::date;
    update parties.seller_maker_verification
       set status = 'passed', verified_by = v_uid, verified_at = clock_timestamp(), badge_valid_to = v_to, reason = v_reason, version = version + 1
     where id = v.id;
  else
    update parties.seller_maker_verification
       set status = 'failed', verified_by = v_uid, verified_at = clock_timestamp(), reason = v_reason, version = version + 1
     where id = v.id;
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'maker_reviewer', 'parties.maker_verification.review', 'parties.seller_maker_verification', v.id::text,
          nullif(current_setting('app.request_id', true), ''), v_reason,
          jsonb_build_object('status', 'pending'),
          jsonb_build_object('status', case when p_decision = 'approve' then 'passed' else 'failed' end, 'badge_valid_to', v_to));
  perform platform.emit_outbox_event('seller', v.seller_id::text,
            case when p_decision = 'approve' then 'maker.verification_approved' else 'maker.verification_rejected' end,
            jsonb_build_object('seller_id', v.seller_id, 'verification_id', v.id, 'badge_valid_to', v_to), v_uid);
  perform notify.add_seller_notification(v.seller_id, case when p_decision = 'approve' then 'maker_verified' else 'maker_rejected' end, 'seller', v.seller_id,
            jsonb_strip_nulls(jsonb_build_object('badge_valid_to', v_to, 'reason', case when p_decision = 'reject' then v_reason end)),
            'maker:' || v.id::text || ':' || case when p_decision = 'approve' then 'passed' else 'failed' end);
  v_body := jsonb_build_object('id', v.id, 'status', case when p_decision = 'approve' then 'passed' else 'failed' end,
                               'badge_valid_to', v_to, 'version', v.version + 1);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.review_maker_verification(uuid, text, text, int, text) from public, anon, service_role;
grant execute on function api.review_maker_verification(uuid, text, text, int, text) to authenticated;

-- Withdraw a badge that is in force. Every passed row of the seller that is still valid becomes 'revoked' (so no stray older badge keeps the shop verified).
-- The person who approved ANY of them, the seller's owner / onboarder, and the requester cannot revoke.
create function api.revoke_maker_badge(p_id uuid, p_reason text, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; v parties.seller_maker_verification%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_today date := (now() at time zone 'Asia/Kolkata')::date; v_body jsonb; v_n int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.verify_maker')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_id is null or p_expected_version is null or p_expected_version < 1 or v_reason is null or char_length(v_reason) > 2000 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'revoke_maker:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('id', p_id, 'r', v_reason, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  select * into v from parties.seller_maker_verification where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if parties.maker_is_conflicted(v.seller_id, v.requested_by) then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  if v.status <> 'passed' or v.badge_valid_to is null or v.badge_valid_to < v_today then raise exception 'not_revocable' using errcode = 'P0001'; end if;
  if v.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if exists (select 1 from parties.seller_maker_verification x
              where x.seller_id = v.seller_id and x.status = 'passed' and x.badge_valid_to >= v_today and x.verified_by = v_uid) then
    raise exception 'maker_checker' using errcode = 'P0001';
  end if;
  update parties.seller_maker_verification
     set status = 'revoked', revoked_by = v_uid, revoked_at = clock_timestamp(), reason = v_reason, version = version + 1
   where seller_id = v.seller_id and status = 'passed' and badge_valid_to >= v_today;
  get diagnostics v_n = row_count;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'maker_reviewer', 'parties.maker_verification.revoke', 'parties.seller_maker_verification', v.id::text,
          nullif(current_setting('app.request_id', true), ''), v_reason,
          jsonb_build_object('status', 'passed', 'badge_valid_to', v.badge_valid_to), jsonb_build_object('status', 'revoked', 'rows', v_n));
  perform platform.emit_outbox_event('seller', v.seller_id::text, 'maker.verification_revoked',
                                     jsonb_build_object('seller_id', v.seller_id, 'verification_id', v.id), v_uid);
  perform notify.add_seller_notification(v.seller_id, 'maker_revoked', 'seller', v.seller_id, jsonb_build_object('reason', v_reason), 'maker:' || v.id::text || ':revoked');
  v_body := jsonb_build_object('id', v.id, 'status', 'revoked', 'version', v.version + 1);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.revoke_maker_badge(uuid, text, int, text) from public, anon, service_role;
grant execute on function api.revoke_maker_badge(uuid, text, int, text) to authenticated;

-- The staff view of one seller's badge, for the sellers screen: state plus the id and version a revoke needs.
create function api.seller_maker_status(p_seller_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date; v_cur parties.seller_maker_verification%rowtype; v_open uuid;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.verify_maker')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if not exists (select 1 from parties.seller where id = p_seller_id) then raise exception 'not_found' using errcode = 'P0001'; end if;
  select * into v_cur from parties.seller_maker_verification v
   where v.seller_id = p_seller_id and v.status = 'passed' and v.badge_valid_to >= v_today order by v.badge_valid_to desc, v.id limit 1;
  select v.id into v_open from parties.seller_maker_verification v where v.seller_id = p_seller_id and v.status = 'pending';
  return jsonb_build_object(
    'verified', v_cur.id is not null, 'badge_valid_to', v_cur.badge_valid_to, 'badge_request_id', v_cur.id, 'badge_version', v_cur.version,
    'open_request_id', v_open,
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'status', h.status, 'method', h.method, 'requested_at', h.requested_at,
                          'decided_at', coalesce(h.revoked_at, h.verified_at), 'reason', h.reason, 'badge_valid_to', h.badge_valid_to)
                          order by h.requested_at desc, h.id desc)
                           from (select * from parties.seller_maker_verification x where x.seller_id = p_seller_id order by x.requested_at desc, x.id desc limit 20) h), '[]'::jsonb));
end $$;
revoke all on function api.seller_maker_status(uuid) from public, anon, service_role;
grant execute on function api.seller_maker_status(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Privacy centre hooks. Same signature, owner and grants; each function is the 0091 text with the maker section added.
--    Any later change to either function must start from THIS text (0105), not from 0091 or older.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function compliance.build_export(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_r     compliance.data_export_request%rowtype;
  v_phone text;
  v_out   jsonb;
begin
  select * into v_r from compliance.data_export_request e where e.id = p_request_id and e.status = 'building';
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select u.phone into v_phone from auth.users u where u.id = v_r.user_id;
  select jsonb_build_object(
    'generated_at', now(),
    'profile', (select jsonb_build_object('display_name', p.display_name, 'email', p.email, 'status', p.status, 'created_at', p.created_at)
                  from identity.user_profile p where p.user_id = v_r.user_id),
    'phone_e164', case when v_phone is null then null else '+' || ltrim(v_phone, '+') end,
    'addresses', coalesce((select jsonb_agg(jsonb_build_object(
                    'name', a.name, 'phone_e164', a.phone_e164, 'line1', a.line1, 'line2', a.line2, 'landmark', a.landmark,
                    'city', a.city, 'state_code', a.state_code::text, 'pincode', a.pincode::text,
                    'is_default', a.id = cp.default_address_id,
                    'delivery_pin', case when a.geo is null then null else jsonb_build_object(
                       'lat', extensions.st_y(a.geo::extensions.geometry), 'lng', extensions.st_x(a.geo::extensions.geometry),
                       'accuracy_m', a.geo_accuracy_m, 'captured_at', a.geo_captured_at, 'source', a.geo_source) end) order by a.name, a.id)
                  from parties.customer_address a
                  left join parties.customer_profile cp on cp.user_id = a.user_id
                 where a.user_id = v_r.user_id and a.deleted_at is null), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
                    'order_no', o.order_no, 'status', o.status, 'payment_method', o.payment_method, 'placed_at', o.placed_at,
                    'ship_to', o.ship_to - 'address_id',
                    'delivery_pin', (select jsonb_build_object('lat', extensions.st_y(d.geo::extensions.geometry), 'lng', extensions.st_x(d.geo::extensions.geometry),
                                'accuracy_m', d.accuracy_m, 'captured_at', d.captured_at, 'source', d.source)
                                from oms.order_dropoff_point d where d.order_id = o.id),
                    'totals', jsonb_build_object('items_paise', o.items_total_paise, 'delivery_fee_paise', o.delivery_fee_paise,
                                                 'cod_fee_paise', o.cod_fee_paise, 'round_off_paise', o.round_off_paise,
                                                 'grand_total_paise', o.grand_total_paise),
                    'items', (select coalesce(jsonb_agg(jsonb_build_object(
                                'title', coalesce(i.title_snapshot ->> 'en', i.title_snapshot ->> 'hi'), 'qty', i.qty,
                                'unit_price_paise', i.unit_price_paise, 'line_total_paise', i.line_total_paise,
                                'seller_legal_name', i.seller_legal_name) order by i.line_no), '[]'::jsonb)
                                from oms.order_item i where i.order_id = o.id),
                    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('number', v.number, 'status', v.status, 'issued_at', v.issued_at,
                                'total_paise', v.total_paise) order by v.issued_at), '[]'::jsonb)
                                from tax.invoice v where v.order_id = o.id and v.doc_type in ('INV', 'BOS', 'SIM')),
                    'refunds', (select coalesce(jsonb_agg(jsonb_build_object('amount_paise', r.amount_paise, 'status', r.status,
                                'reason', r.reason, 'initiated_at', r.initiated_at, 'processed_at', r.processed_at) order by r.initiated_at), '[]'::jsonb)
                                from payments.refund r join payments.payment_intent pi on pi.id = r.intent_id where pi.order_id = o.id))
                  order by o.placed_at desc)
                  from oms."order" o where o.customer_id = v_r.user_id), '[]'::jsonb),
    'wishlist', coalesce((select jsonb_agg(jsonb_build_object('title', p.title, 'saved_at', w.created_at) order by w.created_at desc, w.product_id)
                  from growth.wishlist_item w join catalog.product p on p.id = w.product_id where w.user_id = v_r.user_id), '[]'::jsonb),
    'recently_viewed', coalesce((select jsonb_agg(jsonb_build_object('title', p.title, 'viewed_at', rv0.viewed_at) order by rv0.viewed_at desc, rv0.product_id)
                  from growth.recently_viewed_item rv0 join catalog.product p on p.id = rv0.product_id where rv0.user_id = v_r.user_id), '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'rating', rv.rating, 'title', rv.title, 'body', rv.body,
                    'language', rv.language, 'status', rv.status, 'seller_reply', rv.seller_reply, 'created_at', rv.created_at)
                    order by rv.created_at desc, rv.id)
                  from reviews.review rv join catalog.product p on p.id = rv.product_id where rv.customer_id = v_r.user_id), '[]'::jsonb),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('product', p.title, 'body', q.body, 'status', q.status, 'created_at', q.created_at)
                    order by q.created_at desc, q.id)
                  from reviews.question q join catalog.product p on p.id = q.product_id where q.customer_id = v_r.user_id), '[]'::jsonb),
    'answers', coalesce((select jsonb_agg(jsonb_build_object('type', a.answerer_type, 'body', a.body, 'status', a.status, 'created_at', a.created_at)
                    order by a.created_at desc, a.id)
                  from reviews.answer a where a.answered_by = v_r.user_id), '[]'::jsonb),
    'maker_verifications', coalesce((select jsonb_agg(jsonb_build_object('method', m.method, 'status', m.status, 'note', m.note, 'reason', m.reason,
                    'requested_at', m.requested_at, 'decided_at', coalesce(m.revoked_at, m.verified_at), 'badge_valid_to', m.badge_valid_to,
                    'workshop_location', m.evidence -> 'geo', 'video_link', m.evidence ->> 'video_url',
                    'photos', coalesce(jsonb_array_length(m.evidence -> 'files'), 0)) order by m.requested_at desc, m.id)
                  from parties.seller_maker_verification m join parties.seller s on s.id = m.seller_id where s.owner_user_id = v_r.user_id), '[]'::jsonb),
    'consents', coalesce((select jsonb_agg(jsonb_build_object('purpose', c.purpose, 'status', c.status, 'recorded_at', c.recorded_at,
                    'source', c.source, 'channel', c.channel) order by c.id)
                  from compliance.consent_record c where c.user_id = v_r.user_id), '[]'::jsonb))
    into v_out;
  perform compliance.audit(v_r.user_id, 'compliance.export.build', 'compliance.data_export_request', v_r.id::text, null, null);
  return v_out;
end $$;

create or replace function compliance.erase_user(p_request_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_r   compliance.erasure_request%rowtype;
  v_why text[];
  v_p   text;
begin
  select * into v_r from compliance.erasure_request e where e.id = p_request_id and e.status in ('pending', 'processing') for update;
  if not found then
    return false;                                                  -- cancelled, completed or unknown: nothing to do
  end if;
  v_why := compliance.erasure_blockers(v_r.user_id);
  if cardinality(v_why) > 0 then
    update compliance.erasure_request set last_block_reasons = v_why, attempts = attempts + 1 where id = v_r.id;
    return false;
  end if;
  update compliance.erasure_request set status = 'processing', last_block_reasons = null, attempts = attempts + 1 where id = v_r.id;

  -- 0. the drop-off pin of every order (the order and its ship_to snapshot stay; the precise point goes)
  delete from oms.order_dropoff_point where order_id in (select o.id from oms."order" o where o.customer_id = v_r.user_id);
  -- 1. saved addresses (and with them their pins) and the default pointer (orders keep their own ship_to snapshot)
  delete from parties.customer_address where user_id = v_r.user_id;
  update parties.customer_profile set default_address_id = null, marketing_opt_in = false where user_id = v_r.user_id;
  -- 2. marketing and other consents: a withdrawal row for every purpose still granted (the ledger itself is kept)
  insert into compliance.consent_record (user_id, purpose, status, channel, source, proof)
  select c.user_id, c.purpose, 'withdrawn', 'erasure', 'system', jsonb_build_object('erasure_request', v_r.id)
    from compliance.consent_current c where c.user_id = v_r.user_id and c.status = 'granted';
  -- 2b. the saved list (wishlist)
  delete from growth.wishlist_item where user_id = v_r.user_id;
  -- 2b2. browsing history (recently viewed)
  delete from growth.recently_viewed_item where user_id = v_r.user_id;
  -- 2b3. Verified Maker requests of a seller this user owns: the workshop location, the video link and the note go (the decision, reason and dates stay as
  --      the record; the photos stay in the private bucket, which has no sweep rule yet: see STOREFRONT-BACKLOG). A seller owner is blocked from this flow by
  --      erasure_blockers today, so this is a safeguard for when that rule changes.
  update parties.seller_maker_verification m set evidence = m.evidence - 'geo' - 'video_url', note = null
    from parties.seller s where s.id = m.seller_id and s.owner_user_id = v_r.user_id
     and (m.evidence ? 'geo' or m.evidence ? 'video_url' or m.note is not null);
  -- 2c. reviews, questions, answers: the words go, the rating stays (anonymised: the profile below becomes a tombstone).
  --     Rows are updated, not deleted, so the product's published aggregate is unchanged and a seller reply stays attached to
  --     a rating. A placeholder keeps the length checks of the question and answer tables satisfied.
  update reviews.review set title = null, body = null, media_ids = '{}', version = version + 1
   where customer_id = v_r.user_id and (title is not null or body is not null or cardinality(media_ids) > 0);
  update reviews.question set body = '[removed]', version = version + 1 where customer_id = v_r.user_id and body <> '[removed]';
  update reviews.answer set body = '[removed]', version = version + 1 where answered_by = v_r.user_id and body <> '[removed]';
  -- 3. open carts (the customer's own, not orders)
  delete from cart.cart_item where cart_id in (select id from cart.cart where user_id = v_r.user_id);
  delete from cart.cart where user_id = v_r.user_id;
  -- 4. profile fields; the row stays as a tombstone with status erased
  insert into identity.user_profile (user_id, status) values (v_r.user_id, 'erased')
  on conflict (user_id) do update
     set display_name = null, email = null, phone_e164 = null, status = 'erased', version = identity.user_profile.version + 1, updated_at = now();
  -- 5. data exports: a ready file expires now (the worker deletes the file), a queued one fails
  update compliance.data_export_request set expires_at = now() where user_id = v_r.user_id and status = 'ready' and expires_at > now();
  update compliance.data_export_request set status = 'failed', error_code = 'user_erased' where user_id = v_r.user_id and status in ('requested', 'building');
  -- 6. the login: the old identity can no longer sign in, and the phone is free for a fresh account
  update auth.users
     set phone = null, email = null, banned_until = now() + interval '100 years', raw_user_meta_data = '{}'::jsonb, raw_app_meta_data = '{}'::jsonb,
         phone_change = '', email_change = '', confirmation_token = '', recovery_token = '', email_change_token_new = '',
         email_change_token_current = '', phone_change_token = '', reauthentication_token = '',
         phone_confirmed_at = null, email_confirmed_at = null, last_sign_in_at = null, updated_at = now()
   where id = v_r.user_id;
  delete from auth.one_time_tokens where user_id = v_r.user_id;
  -- search history: the free-text query may hold what the person typed (P3); unlink and blank it
  update search.query_log set user_id = null, session_hash = null, query = '' where user_id = v_r.user_id;
  delete from auth.sessions where user_id = v_r.user_id;            -- refresh tokens cascade
  delete from auth.refresh_tokens where user_id = v_r.user_id::text;
  delete from auth.identities where user_id = v_r.user_id;
  delete from auth.mfa_factors where user_id = v_r.user_id;

  update compliance.erasure_request set status = 'completed', completed_at = now(), last_error = null where id = v_r.id;
  perform compliance.audit(v_r.user_id, 'compliance.erasure.complete', 'compliance.erasure_request', v_r.id::text, null, null);
  perform platform.emit_outbox_event('user', v_r.user_id::text, 'user.erased', jsonb_build_object('user_id', v_r.user_id, 'request_id', v_r.id), null);
  return true;
end $$;
