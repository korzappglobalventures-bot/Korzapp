-- DEV ONLY. Gives the hosted DEV database the Verified Maker config rows so a dev can approve a request.
-- NEVER run this in production. In production the row must be created by one real staff member and approved by a
-- DIFFERENT real staff member through the config screen (two-person rule); a migration or a seed cannot do that.
--
-- Rows (both approved, global, from now on, open ended):
--   maker.badge_validity_months = 12   (the client's decision of 2026-12-14; PHASES section 15)
--   maker.renewal_window_days   = 30   (dev value only: the seller banner says "ends soon" this many days before the end;
--                                       in production no row = never shown, so this one is optional)
-- The two user ids are fixed fake ids with no auth user behind them. created_by differs from approved_by (table check).
-- Idempotent: it does nothing for a key that already has a row valid now.
do $$
begin
  if not exists (
    select 1 from platform.config_value c
     where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
  ) then
    raise exception 'dev_maker_config.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
      using errcode = 'P0001';
  end if;

  insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
  select k.key, 'global', k.val, 'int', tstzrange(now(), null, '[)'),
         'dede0003-0000-7000-8000-0000000000a1'::uuid, 'dede0003-0000-7000-8000-0000000000a2'::uuid,
         'DEV seed: Verified Maker ' || k.key
    from (values ('maker.badge_validity_months', '12'::jsonb), ('maker.renewal_window_days', '30'::jsonb)) as k(key, val)
   where not exists (
     select 1 from platform.config_value c where c.key = k.key and c.scope = 'global' and c.valid @> now()
   );
end
$$;
