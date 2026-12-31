-- DEV ONLY. Gives the hosted DEV database the approved config row commission.notice_days = 30
-- (the client's decision: a rate INCREASE on a live listing starts at least 30 days after it is proposed; PHASES section 15 #2).
-- NEVER run this in production. In production one real staff member proposes the row and a DIFFERENT real staff member
-- approves it on the admin config screen (two-person rule); a migration or a seed cannot do that.
-- Idempotent: it does nothing when a row for the key is already valid now. The two user ids are fixed fake ids (as dev_maker_config.sql).
do $$
begin
  if not exists (
    select 1 from platform.config_value c
     where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
  ) then
    raise exception 'dev_commission_notice.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
      using errcode = 'P0001';
  end if;

  insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
  select 'commission.notice_days', 'global', '30'::jsonb, 'int', tstzrange(now(), null, '[)'),
         'dede0003-0000-7000-8000-0000000000a1'::uuid, 'dede0003-0000-7000-8000-0000000000a2'::uuid,
         'DEV seed: client decision, 30 days notice for commission increases'
   where not exists (
     select 1 from platform.config_value c where c.key = 'commission.notice_days' and c.scope = 'global' and c.valid @> now()
   );
end
$$;
