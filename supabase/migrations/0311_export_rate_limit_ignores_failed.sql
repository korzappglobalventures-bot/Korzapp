-- 0311_export_rate_limit_ignores_failed (DBSCHEMA C-311). Owner QA report, /account/privacy "Download your data".
-- Problem: api.request_data_export counted EVERY earlier request (also a failed one) in its "once every N hours" limit, while the
-- storefront tells the customer "We could not prepare this file. Please ask again." A customer whose file failed was refused for up
-- to 24 hours with `rate_limited`. The limit exists to stop repeated heavy builds; a request that produced no file has cost nothing
-- the customer should wait for, so `failed` no longer counts. (A request that is still requested or building is handled earlier by
-- the "one active request" branch; ready and expired ones still count.) Nothing else changes: same signature, same grants,
-- replaced from the only earlier text (0064, no later file replaces it).
create or replace function api.request_data_export() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := compliance.require_user();
  v_interval int := compliance.config_int('compliance.export_min_interval_hours', 24, 1, 720);
  v_r        compliance.data_export_request%rowtype;
  v_id       uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('export:' || v_uid::text, 0));
  select * into v_r from compliance.data_export_request e where e.user_id = v_uid and e.status in ('requested', 'building');
  if found then
    return jsonb_build_object('request_id', v_r.id, 'status', v_r.status, 'already_active', true);
  end if;
  select * into v_r from compliance.data_export_request e
   where e.user_id = v_uid and e.status <> 'failed' and e.requested_at > now() - make_interval(hours => v_interval)
   order by e.requested_at desc limit 1;
  if found then
    raise exception 'rate_limited' using errcode = 'P0001', detail = to_char(v_r.requested_at + make_interval(hours => v_interval), 'YYYY-MM-DD"T"HH24:MI:SSOF');
  end if;
  insert into compliance.data_export_request (user_id) values (v_uid) returning id into v_id;
  perform compliance.audit(v_uid, 'compliance.export.request', 'compliance.data_export_request', v_id::text, null, null);
  perform platform.emit_outbox_event('user', v_uid::text, 'privacy.export_requested',
                                     jsonb_build_object('request_id', v_id, 'user_id', v_uid), v_uid);
  return jsonb_build_object('request_id', v_id, 'status', 'requested', 'already_active', false);
end $$;
