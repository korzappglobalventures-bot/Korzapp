-- 0203_payments_go_live_checks
-- Source: docs/RAZORPAY-PLAN.md J "S8" (production cutover checklist), I (security and operations), B6; docs/runbooks/razorpay-cutover.md; docs/DBSCHEMA.md 29.1 (C-203).
-- Depends on 0184 (approved_cfg, cfg_int, provider_in_force, model_approved), 0119 (platform.flag_on), 0175 (payout mode, invariant_break, release switch reader),
-- 0192 (dispute), 0193 (recon_run, recon_break, recon_require_reader), 0197 (linked_account), 0201 (transfer), 0170 (provider_action), 0180 (kyc burst event).
--
-- NO RAZORPAY CALL EXISTS HERE and nothing in this file can make one. Two parts.
--
-- 1. THE MOCK PROVIDER CANNOT RETURN IN PRODUCTION (plan S8 item 8; checked while writing this slice and found NOT enforced by the database).
--    What was enforced before: api.dev_simulate_payment (0041) refuses without the dev marker, the storefront needs PAYMENTS_MOCK_ENABLED, the worker refuses the
--    mock webhook secret in production. What was NOT: payments.provider_in_force() answers 'mock' whenever no approved payments.pa_provider row is in force,
--    so a lapsed or superseded row silently re-opened the mock path on a live database. The new guard is a LATCH: once any approved payments.model row has
--    ever existed (valid or superseded) on a database WITHOUT the dev marker (platform.config_value env.name = "dev"), a payment_intent with pa_provider 'mock'
--    cannot be inserted or switched to ('mock_provider_dev_only'). A fresh database and every dev database (marker present) behave as before. The failure is
--    closed: prepaid checkout is refused until a provider row is approved again; COD is untouched (prepaid.disabled is the planned fallback, see the runbook).
-- 2. api.admin_payments_go_live_checks(): ONE read that lists the gates of the cutover checklist that the DATABASE can know, each pass | fail | not_checkable
--    with a plain reason and the runbook step to do by hand. Gate: the finance read keys already used by the reconciliation desk (settlement.prepare or
--    settlement.approve) through api.has_permission, so AAL2 is enforced there; no new permission key (identity/001 key count unchanged).
--    Read only (stable), returns counts, config VALUES that are not secrets (model name, provider name), kill-switch names and plain sentences. It never returns
--    a key, secret, account or payment id, number, contact or any personal data, so it writes NO audit row (nothing personal is shown; the desk opening it is
--    not an access to personal data). Fail closed: each gate runs in its own exception block; an error in one gate makes THAT gate 'fail' with a fixed sentence
--    and never an error for the caller. Only the permission gate raises (not_authenticated, forbidden).
--
-- Config keys READ here (nothing seeded, nothing invented): payments.pa_provider, payments.model, payments.release.enabled, returns.window_days.default,
-- payments.refund.speed, payments.hold_alert_days, payments.transfer.min_paise, payments.recon.stale_hours (developer default 36),
-- tax.tcs_bps, tax.tds_bps, tax.gst_on_commission_bps (the tax rows the CA decision must create; the names are proposed here, PHASES 15 / RAZORPAY-PLAN H:
-- until approved rows exist the placeholders are still 0 and the gate FAILS with that sentence). Kill switches read: prepaid.disabled, checkout.disabled,
-- cod.disabled, payments.release.disabled, coupons.disabled.
-- "Seven clean reconciliation days" = each of the 7 IST days before today has a COMPLETED daily run that saw at least one row (a no-data day is a finding in
-- 0193, never a clean day) and no warning or critical break first seen in that day's run.
-- Error codes (P0001): not_authenticated, forbidden.
set lock_timeout = '5s';

-- ===== 1. the dev marker in one place, and the mock latch =====
create function payments.is_dev_database() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from platform.config_value c
                  where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now())
$$;

create function payments.tg_mock_intent_latch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.pa_provider = 'mock'
     and not payments.is_dev_database()
     and exists (select 1 from platform.config_value c where c.key = 'payments.model' and c.scope = 'global' and c.approved_by is not null) then
    raise exception 'mock_provider_dev_only' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger payment_intent_mock_latch before insert or update of pa_provider on payments.payment_intent
  for each row execute function payments.tg_mock_intent_latch();

-- ===== 2. one gate row =====
create function payments.golive_gate(p_key text, p_state text, p_reason text, p_step text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('key', p_key, 'state', p_state, 'reason', p_reason, 'step', p_step)
$$;

-- an approved global row in force: its value, and whether two different people made it (created_by <> approved_by is also a table check)
create function payments.golive_row(p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('value', c.value, 'two_people', c.created_by is distinct from c.approved_by)
    from platform.config_value c
   where c.key = p_key and c.scope = 'global' and c.approved_by is not null and c.valid @> now()
   order by lower(c.valid) desc, c.id desc limit 1
$$;

create function api.admin_payments_go_live_checks() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_g jsonb := '[]'::jsonb;
  v_state text; v_reason text;
  v_row jsonb; v_model jsonb; v_prov jsonb; v_dev boolean; v_n bigint; v_m bigint; v_list text;
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
  v_stale int;
  v_fail text := 'The check could not run. Treat it as not ready and ask the developer.';
  v_model_ok boolean := false; v_route boolean := false;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not ((select api.has_permission('settlement.prepare')) or (select api.has_permission('settlement.approve'))) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  begin v_dev := payments.is_dev_database(); exception when others then v_dev := null; end;
  begin v_model := payments.golive_row('payments.model'); exception when others then v_model := null; end;
  begin
    v_model_ok := payments.model_approved();
    v_route := coalesce(v_model ->> 'value' = 'route', false);
  exception when others then v_model_ok := false; v_route := false; end;

  -- C01 paper answers
  v_g := v_g || payments.golive_gate('paper_answers', 'not_checkable',
    'Written Razorpay answers (K1), the counsel opinion and the CA answers live on paper. Do runbook step C01 by hand and keep the files.', 'C01');
  -- C02 secrets
  v_g := v_g || payments.golive_gate('secrets_present', 'not_checkable',
    'Live keys and webhook secrets live only in Supabase function secrets and the worker environment; the database cannot see them. Do runbook step C02 by hand.', 'C02');
  -- C03 webhook
  v_g := v_g || payments.golive_gate('webhook_registered', 'not_checkable',
    'Whether the live webhook is registered at Razorpay with its secret cannot be seen from here. Do runbook step C03 by hand and send a test event.', 'C03');
  -- C04 env flags
  v_g := v_g || payments.golive_gate('mock_flag_env', 'not_checkable',
    'PAYMENTS_MOCK_ENABLED and the mock webhook secret must be unset in production; environment variables are not visible to the database. Do runbook step C04 by hand.', 'C04');
  v_g := v_g || payments.golive_gate('kms_ready', 'not_checkable',
    'The KMS key and the encryption setup are outside the database. Do runbook step C04 (kms-setup.md) by hand before any real PAN or bank number is stored.', 'C04');

  -- C04 the mock latch itself, and the dev marker
  begin
    if v_dev is null then v_state := 'fail'; v_reason := v_fail;
    elsif v_dev then v_state := 'fail'; v_reason := 'This database carries the dev marker (env.name = dev), so the mock provider is allowed here. A production database must not.';
    elsif not exists (select 1 from pg_trigger t where t.tgrelid = 'payments.payment_intent'::regclass and t.tgname = 'payment_intent_mock_latch' and not t.tgisinternal) then
      v_state := 'fail'; v_reason := 'The mock-provider guard (migration 0203) is not installed.';
    elsif not v_model_ok then v_state := 'fail'; v_reason := 'The guard is installed but sleeps until the payment model row is approved (runbook step C07).';
    else v_state := 'pass'; v_reason := 'No dev marker, the guard is installed and a payment model row exists: a mock payment cannot be created.'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('mock_closed', v_state, v_reason, 'C04');

  -- C05 tax rows
  begin
    select string_agg(k, ', ' order by k) into v_list
      from unnest(array['tax.gst_on_commission_bps', 'tax.tcs_bps', 'tax.tds_bps']) k
     where payments.golive_row(k) is null;
    if v_list is null then v_state := 'pass'; v_reason := 'Approved rows exist for GST on commission, TCS and TDS.';
    else v_state := 'fail'; v_reason := 'No approved row for: ' || v_list || '. The placeholder 0 is still in force; the CA must decide first (runbook step C05).'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('tax_rows', v_state, v_reason, 'C05');

  -- C06 config rows
  begin
    select string_agg(x.k, ', ' order by x.k) into v_list
      from (values ('payments.release.enabled'), ('returns.window_days.default'), ('payments.refund.speed')) x(k)
     where payments.golive_row(x.k) is null;
    if v_list is null and (payments.golive_row('payments.release.enabled') ->> 'value') is distinct from 'true' then
      v_list := 'payments.release.enabled (must be true)';
    end if;
    if v_list is null then v_state := 'pass'; v_reason := 'Release is enabled, the return window and the refund speed have approved rows.';
    else v_state := 'fail'; v_reason := 'Missing or not true: ' || v_list || ' (runbook step C06).'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('release_config', v_state, v_reason, 'C06');

  begin
    select string_agg(x.k, ', ' order by x.k) into v_list
      from (values ('payments.hold_alert_days'), ('payments.transfer.min_paise')) x(k) where payments.golive_row(x.k) is null;
    if v_list is null then v_state := 'pass'; v_reason := 'The hold alert and the minimum transfer have approved rows.';
    elsif v_route then v_state := 'fail'; v_reason := 'No approved row for: ' || v_list || '. A developer default applies; approve a row so the number is a recorded decision (runbook step C06).';
    else v_state := 'pass'; v_reason := 'Not needed unless the route model is used; developer defaults apply.'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('hold_transfer_config', v_state, v_reason, 'C06');

  -- C07 the payment model
  begin
    if v_model is null then v_state := 'fail'; v_reason := 'No approved payments.model row: no live payment can be created (runbook step C07).';
    elsif (v_model ->> 'value') not in ('route', 'two_step') then v_state := 'fail'; v_reason := 'The payments.model row has an unknown value.';
    elsif not (v_model ->> 'two_people')::boolean then v_state := 'fail'; v_reason := 'The payments.model row was created and approved by the same person.';
    else v_state := 'pass'; v_reason := 'The payments.model row is approved by two different people; value ' || (v_model ->> 'value') || '.'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('model_row', v_state, v_reason, 'C07');

  -- C10 the provider row
  begin
    v_prov := payments.golive_row('payments.pa_provider');
    if v_prov is null then v_state := 'fail'; v_reason := 'No approved payments.pa_provider row: the provider in force is mock (runbook step C10).';
    elsif (v_prov ->> 'value') <> 'razorpay' then v_state := 'fail'; v_reason := 'The provider row says ' || (v_prov ->> 'value') || ', not razorpay.';
    elsif not (v_prov ->> 'two_people')::boolean then v_state := 'fail'; v_reason := 'The provider row was created and approved by the same person.';
    else v_state := 'pass'; v_reason := 'The provider in force is razorpay, approved by two different people.'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('provider_row', v_state, v_reason, 'C10');

  -- C09 kill switches
  begin
    select string_agg(k, ', ' order by k) into v_list
      from unnest(array['prepaid.disabled', 'checkout.disabled', 'cod.disabled', 'payments.release.disabled', 'coupons.disabled']) k
     where platform.flag_on(k) or not exists (select 1 from platform.feature_flag f where f.key = k);
    if v_list is null then v_state := 'pass'; v_reason := 'All five switches exist and are off.';
    else v_state := 'fail'; v_reason := 'On, or missing: ' || v_list || '. Turn them off for go-live, or record why a switch stays on (runbook step C09).'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('kill_switches', v_state, v_reason, 'C09');

  -- payout modes and linked accounts
  begin
    select count(*) filter (where m.mode = 'route'), count(*) filter (where m.mode = 'manual') into v_n, v_m from payments.seller_payout_mode m;
    select count(*) into v_list from parties.seller s where s.status = 'approved' and not exists (select 1 from payments.seller_payout_mode m where m.seller_id = s.id);
    v_state := 'pass'; v_reason := v_n || ' shop(s) on route, ' || v_m || ' set to manual and ' || v_list || ' approved shop(s) with no row (manual).';
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('payout_modes', v_state, v_reason, 'C08');

  begin
    select count(*) filter (where state = 'activated'), count(*) into v_n, v_m from payments.linked_account;
    select count(*) into v_list from payments.seller_payout_mode m
     where m.mode = 'route' and not exists (select 1 from payments.linked_account a where a.seller_id = m.seller_id and a.state = 'activated');
    if v_list::bigint > 0 then v_state := 'fail'; v_reason := v_list || ' shop(s) are on route without an activated linked account.';
    elsif v_route and v_n = 0 then v_state := 'fail'; v_reason := 'The route model is approved but no linked account is activated; the Rs 1 test seller needs one (runbook step C08).';
    elsif v_route then v_state := 'pass'; v_reason := v_n || ' of ' || v_m || ' linked account(s) are activated.';
    else v_state := 'pass'; v_reason := 'The route model is not approved; ' || v_n || ' of ' || v_m || ' linked account(s) activated.'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('linked_accounts', v_state, v_reason, 'C08');

  -- C13 reconciliation
  begin
    v_stale := payments.cfg_int('payments.recon.stale_hours', 36, 1, 720);
    select count(*) into v_n from payments.recon_run x
     where x.provider = 'razorpay' and x.status in ('completed', 'no_data') and x.finished_at > now() - make_interval(hours => v_stale);
    if v_n > 0 then v_state := 'pass'; v_reason := 'A reconciliation finished within the last ' || v_stale || ' hours.';
    else v_state := 'fail'; v_reason := 'No reconciliation has finished within ' || v_stale || ' hours (runbook step C13).'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('recon_fresh', v_state, v_reason, 'C13');

  begin
    select count(*) filter (where severity = 'critical'), count(*) filter (where severity = 'warning') into v_n, v_m from payments.recon_break where status = 'open';
    select count(*) into v_list from payments.recon_break where status = 'open' and severity = 'info';
    if v_n + v_m > 0 then v_state := 'fail'; v_reason := v_n || ' critical and ' || v_m || ' warning reconciliation break(s) are open (' || v_list || ' info).';
    else v_state := 'pass'; v_reason := 'No critical or warning break is open (' || v_list || ' info).'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('recon_breaks', v_state, v_reason, 'C13');

  begin
    select count(*) into v_n from generate_series(1, 7) i
     where exists (select 1 from payments.recon_run r where r.provider = 'razorpay' and r.kind = 'daily' and r.recon_date = v_day - i and r.status = 'completed' and r.rows_seen > 0)
       and not exists (select 1 from payments.recon_break b join payments.recon_run r on r.id = b.first_run_id
                        where b.provider = 'razorpay' and b.severity <> 'info' and r.recon_date = v_day - i);
    if v_n = 7 then v_state := 'pass'; v_reason := 'The last 7 days each had a completed run with rows and no break.';
    else v_state := 'fail'; v_reason := v_n || ' of the last 7 days are clean (a run with rows and no warning or critical break). Seven are needed (runbook step C13).'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('recon_clean_days', v_state, v_reason, 'C13');

  -- disputes, held and unmatched items
  begin
    select count(*) filter (where status in ('open', 'under_review')), count(*) filter (where needs_review) into v_n, v_m from payments.dispute;
    if v_n + v_m > 0 then v_state := 'fail'; v_reason := v_n || ' dispute(s) open and ' || v_m || ' needing review.';
    else v_state := 'pass'; v_reason := 'No dispute is open or needs review.'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('disputes', v_state, v_reason, 'C13');

  begin
    select count(*) into v_n from payments.transfer t where t.attention is not null and t.state not in ('settled', 'reversed', 'cancelled');
    select count(*) into v_m from payments.recon_break where status = 'open' and type = 'unmatched_transfer';
    if v_n + v_m > 0 then v_state := 'fail'; v_reason := v_n || ' transfer(s) need attention and ' || v_m || ' unmatched transfer break(s) are open.';
    else v_state := 'pass'; v_reason := 'No transfer needs attention and none is unmatched.'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('held_unmatched', v_state, v_reason, 'C13');

  begin
    select count(*) into v_n from payments.provider_action a where a.status = 'unknown' or (a.status = 'intended' and a.created_at < now() - interval '1 hour');
    if v_n > 0 then v_state := 'fail'; v_reason := v_n || ' provider call(s) have an unknown outcome or have been waiting over an hour; resolve them first.';
    else v_state := 'pass'; v_reason := 'No provider call is waiting with an unknown outcome.'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('provider_actions', v_state, v_reason, 'C13');

  begin
    select count(*) into v_n from payments.invariant_break b where b.check_date >= v_day - 2;
    select count(*) into v_m from payments.recon_break b where b.status = 'open' and b.severity = 'critical';
    if v_n + v_m > 0 then v_state := 'fail'; v_reason := v_n || ' payout invariant break(s) in the last 3 days and ' || v_m || ' open critical reconciliation break(s). The platform balance equation is checked inside the reconciliation.';
    else v_state := 'pass'; v_reason := 'No payout invariant break in the last 3 days and no critical reconciliation break.'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('platform_invariant', v_state, v_reason, 'C13');

  -- KYC decrypt bursts
  begin
    select count(*) into v_n from platform.outbox_event e where e.event_type = 'payments.kyc_decrypt_burst' and e.occurred_at > now() - interval '30 days';
    if v_n > 0 then v_state := 'fail'; v_reason := v_n || ' KYC decrypt burst alert(s) in the last 30 days; read them before go-live (runbook step C04).';
    else v_state := 'pass'; v_reason := 'No KYC decrypt burst alert in the last 30 days.'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('kyc_decrypt_bursts', v_state, v_reason, 'C04');

  -- C11 and C12 live evidence (test mode never counts: the key mode is stored on the intent)
  begin
    select count(*) into v_n from payments.payment_intent i join payments.payment_attempt a on a.intent_id = i.id
     where i.pa_provider = 'razorpay' and i.pa_key_mode = 'live' and a.status = 'captured';
    if v_n > 0 then v_state := 'pass'; v_reason := v_n || ' live payment(s) captured.';
    else v_state := 'fail'; v_reason := 'No live payment has been captured yet: do the Rs 1 order (runbook step C11).'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('live_payment', v_state, v_reason, 'C11');

  begin
    select count(*) into v_n from payments.refund r join payments.payment_intent i on i.id = r.intent_id
     where i.pa_provider = 'razorpay' and i.pa_key_mode = 'live' and r.status = 'processed';
    if v_n > 0 then v_state := 'pass'; v_reason := v_n || ' live refund(s) processed.';
    else v_state := 'fail'; v_reason := 'No live refund has been processed yet: do the Rs 1 refund (runbook step C11).'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('live_refund', v_state, v_reason, 'C11');

  begin
    select count(*) into v_n from payments.transfer t join payments.payment_intent i on i.id = t.intent_id
     where i.pa_key_mode = 'live' and t.state = 'settled';
    if v_n > 0 then v_state := 'pass'; v_reason := v_n || ' live transfer(s) settled.';
    else v_state := 'fail'; v_reason := 'No live transfer has settled yet: release and settle the Rs 1 order of the linked test seller and note the UTR (runbook step C12).'; end if;
  exception when others then v_state := 'fail'; v_reason := v_fail; end;
  v_g := v_g || payments.golive_gate('live_transfer', v_state, v_reason, 'C12');

  -- paper steps
  v_g := v_g || payments.golive_gate('card_upi_by_hand', 'not_checkable',
    'The test with a real card and a real UPI app is a person doing it. Record it in runbook step C11.', 'C11');
  v_g := v_g || payments.golive_gate('alerts_and_runbooks', 'not_checkable',
    'Alerts live and one rehearsed runbook for each of incidents I.1 to I.7 are paper facts. Do runbook step C14 by hand.', 'C14');
  v_g := v_g || payments.golive_gate('rollback_rehearsed', 'not_checkable',
    'The rollback rehearsal (prepaid.disabled on means COD only) is done by a person on a copy. Do runbook step C15 by hand.', 'C15');

  return jsonb_build_object(
    'generated_at', now(),
    'summary', jsonb_build_object(
      'pass', (select count(*) from jsonb_array_elements(v_g) e where e ->> 'state' = 'pass'),
      'fail', (select count(*) from jsonb_array_elements(v_g) e where e ->> 'state' = 'fail'),
      'not_checkable', (select count(*) from jsonb_array_elements(v_g) e where e ->> 'state' = 'not_checkable')),
    'gates', v_g);
end $$;

-- ===== ownership and grants =====
alter function payments.is_dev_database()                    owner to postgres;
alter function payments.tg_mock_intent_latch()               owner to postgres;
alter function payments.golive_gate(text, text, text, text)  owner to postgres;
alter function payments.golive_row(text)                     owner to postgres;
alter function api.admin_payments_go_live_checks()           owner to postgres;
revoke all on function payments.is_dev_database(), payments.tg_mock_intent_latch(), payments.golive_gate(text, text, text, text), payments.golive_row(text)
  from public, anon, authenticated, service_role;
revoke all on function api.admin_payments_go_live_checks() from public, anon, service_role;
grant execute on function api.admin_payments_go_live_checks() to authenticated;
