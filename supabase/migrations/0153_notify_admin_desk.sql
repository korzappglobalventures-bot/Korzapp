-- 0153_notify_admin_desk
-- Source: docs/03-PRD.md 312 (notifications), docs/05-system-design.md 30 (cost and delivery per message), docs/DBSCHEMA.md 25.3 (permissions),
-- 29.1 (C-153, this entry). Depends on 0150 (notify.job, notification_log), 0116 (compliance.require_desk), 0004 / 0040 (api.has_permission, AAL2).
--
-- WHAT THIS ADDS: a READ-ONLY admin desk over the send pipeline. New permission key notifications.view (draft: super_admin, ops_admin,
-- compliance_officer; CLIENT-DECISIONS A 41), AAL2 through the unchanged has_permission.
--   api.admin_notify_overview(p_window)   queue depth and age, dead jobs, suppressions by reason, per-template counts, and the send gates (is sending
--                                          on, is the kill switch on, which provider each channel has). Counts only.
--   api.admin_notify_jobs(status, template, limit, after)   a keyset list of jobs for one status, newest first.
-- NEVER returned: a message body, a variable value, a phone, an email, a recipient hash, a full user id. A recipient shows as its kind plus the last
-- four characters of its reference (enough to tell two apart, not enough to find a person). No audit row is written on open: nothing personal is shown.
-- NOT built: retry or cancel of a job from the desk, template editing, per-recipient search.
set lock_timeout = '5s';

insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'notifications.view'),
  ('00000000-0000-7000-9000-000000000006', 'notifications.view'),
  ('00000000-0000-7000-9000-00000000000c', 'notifications.view')
on conflict do nothing;

create function api.admin_notify_overview(p_window text default '24h') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_since timestamptz;
  v_q     jsonb;
begin
  perform compliance.require_desk('notifications.view');
  v_since := case p_window when '24h' then now() - interval '24 hours' when '7d' then now() - interval '7 days'
                            when '30d' then now() - interval '30 days' else null end;
  if v_since is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;

  select jsonb_build_object(
    'queued', count(*) filter (where status = 'queued'),
    'sending', count(*) filter (where status = 'sending'),
    'overdue', count(*) filter (where status in ('queued', 'sending') and run_after < now() - interval '5 minutes'),
    'oldest_wait_seconds', coalesce(extract(epoch from now() - min(run_after) filter (where status in ('queued', 'sending')))::bigint, 0))
    into v_q from notify.job where status in ('queued', 'sending');

  return jsonb_build_object(
    'window', p_window,
    'queue', v_q,
    'gates', jsonb_build_object(
      'send_enabled', notify.cfg_bool('notify.send_enabled', false),
      'kill_switch_on', platform.flag_on('notify.disabled'),
      'marketing_off', platform.flag_on('notify.marketing_off'),
      'providers', jsonb_build_object('sms', notify.channel_state('sms'), 'whatsapp', notify.channel_state('whatsapp'), 'email', notify.channel_state('email'))),
    'jobs', (select coalesce(jsonb_object_agg(s, n), '{}'::jsonb)
               from (select status as s, count(*) as n from notify.job where created_at >= v_since group by status) x),
    'dead', (select jsonb_build_object('count', count(*)) from notify.job where status = 'dead' and created_at >= v_since),
    'suppressed_by_reason', (select coalesce(jsonb_agg(jsonb_build_object('reason', r, 'count', n) order by n desc, r), '[]'::jsonb)
                               from (select suppressed_reason as r, count(*) as n from notify.job
                                      where status = 'suppressed' and created_at >= v_since group by suppressed_reason) x),
    'by_template', (select coalesce(jsonb_agg(jsonb_build_object('template', t, 'channel', c, 'sent', sent, 'failed', failed, 'suppressed', supp)
                                              order by t, c), '[]'::jsonb)
                      from (select template_key as t, channel as c,
                                   count(*) filter (where status in ('sent', 'delivered', 'read')) as sent,
                                   count(*) filter (where status = 'failed') as failed,
                                   count(*) filter (where status = 'suppressed') as supp
                              from notify.notification_log where at >= v_since group by template_key, channel) x));
end $$;

create function api.admin_notify_jobs(p_status text default 'dead', p_template text default null, p_limit int default 50, p_after bigint default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_lim  int := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_rows jsonb;
begin
  perform compliance.require_desk('notifications.view');
  if p_status is null or p_status not in ('queued', 'sending', 'sent', 'dead', 'suppressed')
     or (p_template is not null and p_template !~ '^[a-z][a-z0-9_]{2,60}$') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', j.id, 'created_at', j.created_at, 'template', j.template_key, 'channel', j.channel, 'category', j.category, 'event_type', j.event_type,
           'status', j.status, 'attempts', j.attempts, 'failure_code', j.last_failure_code, 'reason', j.suppressed_reason, 'run_after', j.run_after,
           'fallback', j.fallback_of is not null,
           'recipient', j.recipient_kind || ' ...' || right(j.recipient_ref, 4)) order by j.id desc), '[]'::jsonb)
    into v_rows
    from (select * from notify.job x
           where x.status = p_status and (p_template is null or x.template_key = p_template) and (p_after is null or x.id < p_after)
           order by x.id desc limit v_lim) j;
  return jsonb_build_object('items', v_rows,
    'next', case when jsonb_array_length(v_rows) = v_lim then (v_rows -> (v_lim - 1)) -> 'id' end);
end $$;

revoke all on function api.admin_notify_overview(text), api.admin_notify_jobs(text, text, int, bigint) from public, anon, authenticated, service_role;
grant execute on function api.admin_notify_overview(text), api.admin_notify_jobs(text, text, int, bigint) to authenticated;
