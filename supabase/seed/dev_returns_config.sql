-- DEV ONLY. Switches the returns feature ON in the hosted DEV database so the whole flow can be clicked through (docs/runbooks/returns-live-check.md).
-- NEVER run this in production. In production every one of these values is a client decision (PHASES section 15 #61 to #69, CLIENT-DECISIONS A 34 to 40)
-- and must be created by one real staff member and approved by a DIFFERENT real staff member through the config screen (two-person rule).
-- All numbers and wording below are DEV VALUES chosen only to make the flow testable. They are not business rules.
--
-- Rows (approved, global, from now on, open ended):
--   returns.enabled              true      the switch (no row = returns are off)
--   returns.reason_codes         3 reasons: one change of mind, two faults (en and hi), DEV wording
--   returns.window_days.default  7         DEV value. Read by place_order when an ORDER IS PLACED: orders placed before this seed have no window.
--   returns.refund_trigger       'qc'      refund after the seller's quality check (this is also what "no row" means)
--   returns.refund_sla_hours     24        DEV value; the PRD mentions 24 hours but it is not approved. With this row the staff queue can flag overdue refunds.
-- Not written, on purpose (the safe default applies and the flow can be tried with it): returns.photos_required (no row = faults need photos),
--   returns.fault_ignores_window (no row = the window applies to every reason), returns.request_rate_per_hour, delivery.code_max_attempts, delivery.code_lock_minutes.
-- The two user ids are fixed fake ids with no auth user behind them. created_by differs from approved_by (table check).
-- Idempotent: it does nothing for a key that already has a row valid now. Undo with dev_returns_config_cleanup.sql.
do $$
begin
  if not exists (
    select 1 from platform.config_value c
     where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
  ) then
    raise exception 'dev_returns_config.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
      using errcode = 'P0001';
  end if;

  insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
  select k.key, 'global', k.val, k.vt, tstzrange(now(), null, '[)'),
         'dede0005-0000-7000-8000-0000000000a1'::uuid, 'dede0005-0000-7000-8000-0000000000a2'::uuid,
         'DEV seed: returns ' || k.key
    from (values
      ('returns.enabled', 'true'::jsonb, 'bool'),
      ('returns.reason_codes', '[{"code":"dev_changed_mind","kind":"change_of_mind","en":"I changed my mind (dev)","hi":"मन बदल गया (डेव)"},{"code":"dev_broken","kind":"fault","en":"It arrived broken (dev)","hi":"टूटा हुआ आया (डेव)"},{"code":"dev_wrong_item","kind":"fault","en":"Wrong item sent (dev)","hi":"गलत सामान आया (डेव)"}]'::jsonb, 'json'),
      ('returns.window_days.default', '7'::jsonb, 'int'),
      ('returns.refund_trigger', '"qc"'::jsonb, 'text'),
      ('returns.refund_sla_hours', '24'::jsonb, 'int')
    ) as k(key, val, vt)
   where not exists (
     select 1 from platform.config_value c where c.key = k.key and c.scope = 'global' and c.valid @> now()
   );
end
$$;
