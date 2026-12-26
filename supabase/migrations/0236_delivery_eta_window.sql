-- 0236 expected delivery window for a SELF drop (DBSCHEMA C-239, wave 3 lane 3B item 7).
-- While a SELF shipment is out_for_delivery, whoever may dispatch it (shop owner side or delivery agent) can enter an expected time window.
-- It is the shop's own estimate: never a promise by Korza, never checked, never used for a late flag, a refund or a ranking.
--   * oms.shipment_eta (one row per shipment: from, to, who, when); no policy, no grant.
--   * api.seller_set_delivery_eta(shipment, from, to, key) / api.seller_clear_delivery_eta(shipment, key) / api.seller_get_delivery_eta(shipment).
--     Only SELF, only while the shipment is out_for_delivery (else invalid_state / mode_not_supported). Window rules are technical sanity limits:
--     from before to, at most 12 hours wide, to in the future, to at most 48 hours ahead, from not earlier than 1 hour ago.
--   * api.my_delivery_etas(order): the customer's own order only: the windows of its SELF shipments that are out_for_delivery right now.
--   * a trigger clears the row the moment the shipment leaves out_for_delivery for any reason (delivered, failed, cancelled), so a stale window is never shown;
--     the customer read also checks the status itself.
-- api.seller_dispatch and api.get_my_order are NOT replaced.
set lock_timeout = '5s';

create table oms.shipment_eta (
  shipment_id uuid primary key references oms.shipment(id) on delete cascade,
  window_from timestamptz not null,
  window_to   timestamptz not null,
  set_by      uuid,
  set_at      timestamptz not null default now(),
  check (window_to > window_from and window_to <= window_from + interval '12 hours')
);
alter table oms.shipment_eta enable row level security;      -- no policy, no grant
alter table oms.shipment_eta owner to r_oms;

create function oms.tg_clear_shipment_eta() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from 'out_for_delivery' then
    delete from oms.shipment_eta where shipment_id = new.id;
  end if;
  return null;
end $$;
create trigger shipment_eta_clear after update of status on oms.shipment
  for each row when (old.status = 'out_for_delivery' and new.status is distinct from old.status)
  execute function oms.tg_clear_shipment_eta();

create function parties.shipment_eta_json(p_shipment_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object('from', e.window_from, 'to', e.window_to)
                     from oms.shipment_eta e join oms.shipment s on s.id = e.shipment_id
                    where e.shipment_id = p_shipment_id and s.status = 'out_for_delivery'), 'null'::jsonb)
$$;

create function api.seller_get_delivery_eta(p_shipment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s oms.shipment%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select * into s from oms.shipment x
   where x.id = p_shipment_id and x.seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]));
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  return jsonb_build_object('shipment_id', s.id, 'eta', parties.shipment_eta_json(s.id));
end $$;

create function api.seller_set_delivery_eta(p_shipment_id uuid, p_from timestamptz, p_to timestamptz, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); s oms.shipment%rowtype; v_scope text; v_hash bytea; v_replay jsonb; v_body jsonb;
begin
  s := parties.lock_seller_shipment(p_shipment_id);
  if p_idempotency_key is null or p_from is null or p_to is null or p_to <= p_from or p_to > p_from + interval '12 hours'
     or p_to <= now() or p_to > now() + interval '48 hours' or p_from < now() - interval '1 hour' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if s.delivery_mode <> 'SELF' then raise exception 'mode_not_supported' using errcode = 'P0001'; end if;
  if s.status <> 'out_for_delivery' then raise exception 'invalid_state' using errcode = 'P0001', detail = 'shipment status is ' || s.status; end if;
  v_scope := 'seller_set_delivery_eta:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', s.id, 'f', p_from, 't', p_to)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  insert into oms.shipment_eta (shipment_id, window_from, window_to, set_by) values (s.id, p_from, p_to, v_uid)
  on conflict (shipment_id) do update set window_from = excluded.window_from, window_to = excluded.window_to, set_by = excluded.set_by, set_at = now();
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, after)
  values (v_uid, 'seller', 'oms.shipment.eta_set', 'oms.shipment', s.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('from', p_from, 'to', p_to));
  v_body := jsonb_build_object('shipment_id', s.id, 'eta', parties.shipment_eta_json(s.id));
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

create function api.seller_clear_delivery_eta(p_shipment_id uuid, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); s oms.shipment%rowtype; v_scope text; v_hash bytea; v_replay jsonb; v_body jsonb;
begin
  s := parties.lock_seller_shipment(p_shipment_id);
  if p_idempotency_key is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_scope := 'seller_clear_delivery_eta:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('s', s.id)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  delete from oms.shipment_eta where shipment_id = s.id;
  if found then
    insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id)
    values (v_uid, 'seller', 'oms.shipment.eta_clear', 'oms.shipment', s.id::text, nullif(current_setting('app.request_id', true), ''));
  end if;
  v_body := jsonb_build_object('shipment_id', s.id, 'eta', 'null'::jsonb);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

-- the customer: windows of their own order's SELF shipments that are out for delivery right now
create function api.my_delivery_etas(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not exists (select 1 from oms."order" o where o.id = p_order_id and o.customer_id = v_uid) then raise exception 'not_found' using errcode = 'P0001'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('shipment_id', s.id, 'from', e.window_from, 'to', e.window_to) order by s.id)
                     from oms.shipment s join oms.shipment_eta e on e.shipment_id = s.id
                    where s.order_id = p_order_id and s.delivery_mode = 'SELF' and s.status = 'out_for_delivery'), '[]'::jsonb);
end $$;

alter function oms.tg_clear_shipment_eta() owner to postgres;
alter function parties.shipment_eta_json(uuid) owner to postgres;
revoke all on function oms.tg_clear_shipment_eta(), parties.shipment_eta_json(uuid) from public, anon, authenticated, service_role;
revoke all on function api.seller_get_delivery_eta(uuid), api.seller_set_delivery_eta(uuid, timestamptz, timestamptz, text),
  api.seller_clear_delivery_eta(uuid, text), api.my_delivery_etas(uuid) from public, anon, authenticated, service_role;
grant execute on function api.seller_get_delivery_eta(uuid), api.seller_set_delivery_eta(uuid, timestamptz, timestamptz, text),
  api.seller_clear_delivery_eta(uuid, text), api.my_delivery_etas(uuid) to authenticated;
