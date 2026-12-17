-- 0191_hyperlocal_readiness (DBSCHEMA C-191). HYPERLOCAL slice T6: a read-only switch-on checklist for staff (docs/runbooks/hyperlocal-switch-on.md).
-- api.admin_hl_readiness() answers "what is still missing before a customer can be offered a rider?" from the same helpers checkout uses, so it can never disagree
-- with checkout: hyperlocal_on() parts and fee_model_ok() are read one by one, never re-derived. It changes nothing and invents no value.
-- Required checks (all must hold): a provider account (active or sandbox); the approved row hyperlocal.enabled; the kill switch off; the approved fee model;
-- at least one shop that has HYPERLOCAL AND an active pickup point; online payment is open (COD is refused for HYPERLOCAL, so prepaid.disabled must be off).
-- Advice (never blocks): a retention row for raw partner events, a fee cap row, a fee buffer row. The webhook secret lives in the Edge Function environment and
-- cannot be seen from the database, so it is listed as a manual step ('manual': true), never as passed.
-- Gate: delivery.exceptions (AAL2 through has_permission), same as the rest of the Rider delivery desk. Error codes (P0001): not_authenticated, forbidden.
set lock_timeout = '5s';

create function api.admin_hl_readiness() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_accounts int;
  v_modes    int;
  v_ready_sh int;
  v_checks   jsonb;
  v_rows     boolean;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('delivery.exceptions')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select count(*)::int into v_accounts from logistics.provider_account a where a.status in ('active', 'sandbox');
  select count(*)::int into v_modes from parties.seller_delivery_settings d where 'HYPERLOCAL' = any (d.modes);
  select count(*)::int into v_ready_sh from parties.seller_delivery_settings d
   where 'HYPERLOCAL' = any (d.modes)
     and exists (select 1 from parties.seller_warehouse w where w.seller_id = d.seller_id and w.active and w.is_pickup);
  v_rows := exists (select 1 from platform.config_value c where c.key = 'hyperlocal.raw_event_retention_days' and c.scope = 'global'
                      and c.approved_by is not null and c.valid @> now() and jsonb_typeof(c.value) = 'number');
  v_checks := jsonb_build_array(
    jsonb_build_object('key', 'provider_account', 'level', 'required', 'ok', v_accounts > 0, 'count', v_accounts),
    jsonb_build_object('key', 'enabled_row', 'level', 'required', 'ok', logistics.config_bool('hyperlocal.enabled')),
    jsonb_build_object('key', 'kill_switch_off', 'level', 'required', 'ok', not platform.flag_on('hyperlocal.disabled')),
    jsonb_build_object('key', 'fee_model', 'level', 'required', 'ok', logistics.fee_model_ok()),
    jsonb_build_object('key', 'shop_with_mode', 'level', 'required', 'ok', v_modes > 0, 'count', v_modes),
    jsonb_build_object('key', 'shop_ready', 'level', 'required', 'ok', v_ready_sh > 0, 'count', v_ready_sh),
    jsonb_build_object('key', 'prepaid_open', 'level', 'required', 'ok', not platform.flag_on('prepaid.disabled')),
    jsonb_build_object('key', 'retention_row', 'level', 'advice', 'ok', v_rows),
    jsonb_build_object('key', 'fee_cap_row', 'level', 'advice', 'ok', exists (select 1 from platform.config_value c where c.key = 'hyperlocal.fee_cap_paise' and c.scope = 'global'
                                                                                  and c.approved_by is not null and c.valid @> now())),
    jsonb_build_object('key', 'fee_buffer_row', 'level', 'advice', 'ok', exists (select 1 from platform.config_value c where c.key in ('hyperlocal.fee_buffer_paise', 'hyperlocal.fee_buffer_bps')
                                                                                    and c.scope = 'global' and c.approved_by is not null and c.valid @> now())),
    jsonb_build_object('key', 'webhook_secret', 'level', 'manual', 'ok', null, 'manual', true));
  return jsonb_build_object(
    'ready', not exists (select 1 from jsonb_array_elements(v_checks) e where e ->> 'level' = 'required' and (e ->> 'ok') <> 'true'),
    'offered_now', logistics.hyperlocal_on() and logistics.fee_model_ok(),
    'checks', v_checks);
end $$;
alter function api.admin_hl_readiness() owner to postgres;
revoke all on function api.admin_hl_readiness() from public, anon, service_role;
grant execute on function api.admin_hl_readiness() to authenticated;
