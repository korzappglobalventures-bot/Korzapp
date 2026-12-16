-- 0176_admin_close_delete_seller
-- Source: docs/03-PRD.md 5 (seller states: ... -> closed), docs/PHASES.md 15 #40 #41, docs/DBSCHEMA.md 29.1 (C-171). Owner decision (2026-12-16):
-- only Delete and Close are built; no warn, hold, suspend or admin edit of seller details. Depends on 0002, 0004, 0005, 0006, 0014, 0046.
--
--   api.admin_close_seller(seller, reason, key)   approved / live / warned / on_hold / suspended -> closed. The shop and listings disappear (every
--                                                 buyer read shows approved sellers only), product writes are refused, orders already placed can
--                                                 still be finished, the records stay. There is no reopen.
--   api.admin_delete_seller(seller, reason, key)  removes a seller that has NO history: no product, no order or shipment, no money row, no review,
--                                                 ticket, grievance or maker request. Anything else raises has_history (use close). FAILS CLOSED:
--                                                 any table with a seller_id column that is not in the short disposable list below counts as history.
-- Both: permission sellers.suspend (ops_admin, super_admin; AAL2), a reason of 3..500 characters, not your own shop, idempotent, one audit row.
-- NOT here: two-person approval, a payout block or settlement / deposit refund on close (finance does these by hand), removal of the KYC files in
-- the private bucket after a delete (their retention is [VERIFY - counsel]; the orphan sweep leaves that bucket alone).
set lock_timeout = '5s';

insert into oms.transition (machine, from_state, to_state, delivery_mode, required_permission, requires_reason, guard) values
  ('seller', 'approved',  'closed', '*', 'sellers.suspend', true, null),
  ('seller', 'live',      'closed', '*', 'sellers.suspend', true, null),
  ('seller', 'warned',    'closed', '*', 'sellers.suspend', true, null),
  ('seller', 'on_hold',   'closed', '*', 'sellers.suspend', true, null),
  ('seller', 'suspended', 'closed', '*', 'sellers.suspend', true, null)
on conflict do nothing;

-- The application history stays append-only. The one exception: deleting the whole seller, flagged for that seller id inside admin_delete_seller.
create or replace function parties.tg_application_event_append_only() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('app.deleting_seller', true) = old.seller_id::text then
    return old;
  end if;
  raise exception 'append_only: % on %.%', tg_op, tg_table_schema, tg_table_name using errcode = 'P0001';
end $$;

-- Shared checks: who may act, and on whom. Returns the locked row.
create function parties.lock_seller_for_removal(p_seller_id uuid, p_reason text) returns parties.seller
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); s parties.seller%rowtype;
begin
  if p_seller_id is null or char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then
    raise exception 'reason_required' using errcode = 'P0001';
  end if;
  select * into s from parties.seller where id = p_seller_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if v_uid in (s.owner_user_id, s.created_by) then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  return s;
end $$;
revoke all on function parties.lock_seller_for_removal(uuid, text) from public, anon, authenticated, service_role;

create function api.admin_close_seller(p_seller_id uuid, p_reason text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_replay jsonb; s parties.seller%rowtype; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.suspend')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  v_scope := 'admin_close_seller:' || v_uid::text;
  v_replay := parties.idem_claim(v_scope, p_idempotency_key,
                sha256(convert_to(jsonb_build_object('s', p_seller_id, 'r', p_reason)::text, 'UTF8')));
  if v_replay is not null then return v_replay; end if;

  s := parties.lock_seller_for_removal(p_seller_id, p_reason);
  if s.status not in ('approved', 'live', 'warned', 'on_hold', 'suspended') then raise exception 'invalid_state' using errcode = 'P0001'; end if;

  update parties.seller set status = 'closed', version = version + 1, updated_at = now() where id = s.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'parties.seller.close', 'parties.seller', s.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', s.status), jsonb_build_object('status', 'closed', 'reason', btrim(p_reason)));
  perform platform.emit_outbox_event('seller', s.id::text, 'seller.closed', jsonb_build_object('seller_id', s.id), v_uid);
  v_body := jsonb_build_object('seller_id', s.id, 'status', 'closed');
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

create function api.admin_delete_seller(p_seller_id uuid, p_reason text, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_replay jsonb; s parties.seller%rowtype; v_body jsonb; v_docs int; t record; v_found boolean;
  -- rows that are only the seller's own setup, deleted with it
  c_disposable constant text[] := array['parties.seller_application_event', 'parties.seller_bank_account', 'parties.seller_delivery_settings',
    'parties.seller_document', 'parties.seller_profile', 'parties.seller_warehouse', 'parties.self_delivery_zone', 'notify.seller_notification',
    'identity.user_role', 'identity.staff_membership', 'platform.seller_switch'];
  v_name text;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('sellers.suspend')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  v_scope := 'admin_delete_seller:' || v_uid::text;
  v_replay := parties.idem_claim(v_scope, p_idempotency_key,
                sha256(convert_to(jsonb_build_object('s', p_seller_id, 'r', p_reason)::text, 'UTF8')));
  if v_replay is not null then return v_replay; end if;

  s := parties.lock_seller_for_removal(p_seller_id, p_reason);

  -- history check: every table that carries a seller_id and is not disposable
  for t in
    select n.nspname as sch, c.relname as tbl
      from pg_catalog.pg_attribute a
      join pg_catalog.pg_class c on c.oid = a.attrelid and c.relkind in ('r', 'p') and not c.relispartition
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
     where a.attname = 'seller_id' and not a.attisdropped and a.atttypid = 'uuid'::regtype
       and not (n.nspname || '.' || c.relname = any (c_disposable))
  loop
    execute format('select exists (select 1 from %I.%I where seller_id = $1)', t.sch, t.tbl) into v_found using s.id;
    if v_found then raise exception 'has_history' using errcode = 'P0001', detail = t.sch || '.' || t.tbl; end if;
  end loop;
  if exists (select 1 from ledger.account a where a.owner_type = 'seller' and a.owner_id = s.id) then
    raise exception 'has_history' using errcode = 'P0001', detail = 'ledger.account';
  end if;

  select count(*) into v_docs from parties.seller_document where seller_id = s.id;
  perform set_config('app.deleting_seller', s.id::text, true);
  begin
    foreach v_name in array c_disposable loop
      execute format('delete from %I.%I where seller_id = $1', split_part(v_name, '.', 1), split_part(v_name, '.', 2)) using s.id;
    end loop;
    delete from parties.seller where id = s.id;
  exception when foreign_key_violation then
    raise exception 'has_history' using errcode = 'P0001';
  end;
  perform set_config('app.deleting_seller', '', true);

  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'staff', 'parties.seller.delete', 'parties.seller', s.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', s.status, 'display_name', s.display_name, 'tax_segment', s.tax_segment, 'documents', v_docs),
          jsonb_build_object('reason', btrim(p_reason)));
  v_body := jsonb_build_object('seller_id', s.id, 'deleted', true);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

revoke all on function api.admin_close_seller(uuid, text, text), api.admin_delete_seller(uuid, text, text) from public, anon, service_role;
grant execute on function api.admin_close_seller(uuid, text, text), api.admin_delete_seller(uuid, text, text) to authenticated;
