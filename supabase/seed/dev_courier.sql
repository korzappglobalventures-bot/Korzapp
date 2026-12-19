-- DEV ONLY. Switches the MOCK courier on for the hosted DEV database so a tester can follow a parcel (docs/runbooks/delivery-test-journey.md).
-- NEVER run this in production. In production the config rows must be created by one real staff member and approved by a DIFFERENT real staff member
-- through the config screen (two-person rule), and the mock courier account cannot exist (the dev marker row is required, DBSCHEMA C-211).
--
-- What it does (idempotent: it skips whatever already exists):
--   1. one logistics.courier_account row: provider 'mock', status 'sandbox' (credentials_ref is only a secret NAME, the mock needs no secret);
--   2. the approved config rows (global, from now on, open ended), TEST VALUES chosen by the developer, NOT the client's business values:
--        courier.enabled      = true
--        courier.weight_bands = up to 500 g Rs 40, up to 1 kg Rs 60, up to 2 kg Rs 90, up to 5 kg Rs 150 (flat customer fee per band)
--        courier.ndr_max_attempts = 3, courier.ndr_reply_hours = 48, courier.mock_step_seconds = 60 (read by migration 0212)
--   3. COURIER added to the delivery modes of the two demo shops (Rangoli Home Studio, Annapurna Pantry) that dev_demo.sql creates.
-- The mock decides by the LAST DIGIT of the drop pincode: 1 = unserviceable at checkout; then 0 or 8 normal delivery, 2 pickup missed once, 3 first
-- delivery attempt fails and the second works, 4 two failed attempts and return to the seller, 5 delayed in transit, 6 lost, 7 damaged, 9 normal.
-- The two user ids are fixed fake ids with no auth user behind them. created_by differs from approved_by (table check).
do $$
declare
  v_key text;
  v_val jsonb;
  v_type text;
begin
  if not exists (
    select 1 from platform.config_value c
     where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
  ) then
    raise exception 'dev_courier.sql refused: this database has no env.name=dev marker (DEV ONLY seed)' using errcode = 'P0001';
  end if;

  insert into logistics.courier_account (provider, status, api_version, credentials_ref)
  select 'mock', 'sandbox', 'mock-1', 'MOCK_COURIER_SECRET'
   where not exists (select 1 from logistics.courier_account where provider = 'mock');

  for v_key, v_val, v_type in
    select * from (values
      ('courier.enabled', 'true'::jsonb, 'bool'),
      ('courier.weight_bands',
       '[{"code":"w500","max_g":500,"fee_paise":4000},{"code":"w1000","max_g":1000,"fee_paise":6000},{"code":"w2000","max_g":2000,"fee_paise":9000},{"code":"w5000","max_g":5000,"fee_paise":15000}]'::jsonb, 'json'),
      ('courier.ndr_max_attempts', '3'::jsonb, 'int'),
      ('courier.ndr_reply_hours', '48'::jsonb, 'int'),
      ('courier.mock_step_seconds', '60'::jsonb, 'int')
    ) k(key, val, typ)
  loop
    insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
    select v_key, 'global', v_val, v_type, tstzrange(now(), null, '[)'),
           'dede0004-0000-7000-8000-0000000000a1'::uuid, 'dede0004-0000-7000-8000-0000000000a2'::uuid, 'DEV seed: mock courier test value ' || v_key
     where not exists (select 1 from platform.config_value c where c.key = v_key and c.scope = 'global' and c.valid @> now());
  end loop;

  update parties.seller_delivery_settings d
     set modes = array_append(d.modes, 'COURIER')
   where not ('COURIER' = any (d.modes))
     and d.seller_id in (select s.id from parties.seller s where s.slug in ('demo-rangoli-home-studio', 'demo-annapurna-pantry'));
end
$$;
