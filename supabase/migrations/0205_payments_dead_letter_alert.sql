-- 0205_payments_dead_letter_alert
-- Source: docs/RAZORPAY-PLAN.md S7 (the dispute webhook shape is [UNVERIFIED]); docs/DBSCHEMA.md C-205. Depends on 0003 (pgmq queue payments_dlq), 0193 (parties.recon_require_reader).
--
-- WHY: a verified webhook the parser cannot read is moved to the queue payments_dlq (worker, WebhookParseError). For a dispute that is the dangerous case:
--   the dispute row is never created, so no alert, no release block and no respond_by deadline exists. Until a real test-mode dispute proves the payload
--   shape, a person must SEE that something was set aside. This adds one read-only count; it parses nothing and invents no field name.
-- WHAT: api.admin_payments_dead_letters() returns {count, oldest_at}. Finance keys (settlement.prepare or settlement.approve, AAL2) through
--   parties.recon_require_reader. It returns NO message text, no raw body, no header: only how many and how old. The queue content stays with the developer.
-- The admin Finance Alerts tab shows a warning when count > 0 (no new key, no write; clearing the queue stays a developer action).
set lock_timeout = '5s';

create function api.admin_payments_dead_letters() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_n bigint := 0; v_at timestamptz;
begin
  perform parties.recon_require_reader();
  if to_regclass('pgmq.q_payments_dlq') is not null then
    execute 'select count(*), min(enqueued_at) from pgmq.q_payments_dlq' into v_n, v_at;
  end if;
  return jsonb_build_object('count', v_n, 'oldest_at', v_at);
end $$;

alter function api.admin_payments_dead_letters() owner to postgres;
revoke all on function api.admin_payments_dead_letters() from public, anon, service_role;
grant execute on function api.admin_payments_dead_letters() to authenticated;
