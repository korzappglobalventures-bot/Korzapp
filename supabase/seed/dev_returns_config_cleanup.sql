-- DEV ONLY. Removes what dev_returns_config.sql wrote (only rows created by the fixed dev seed user), which turns returns OFF again.
-- Orders placed while it was on keep their return window; with returns off nothing new can be requested.
do $$
begin
  if not exists (
    select 1 from platform.config_value c
     where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
  ) then
    raise exception 'dev_returns_config_cleanup.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
      using errcode = 'P0001';
  end if;
  delete from platform.config_value
   where created_by = 'dede0005-0000-7000-8000-0000000000a1'::uuid
     and key in ('returns.enabled', 'returns.reason_codes', 'returns.window_days.default', 'returns.refund_trigger', 'returns.refund_sla_hours');
end
$$;
