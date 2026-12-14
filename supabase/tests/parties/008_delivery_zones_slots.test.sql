-- pgTAP: delivery zones, cut-off and slots (migration 0082, DBSCHEMA C-85): api.upsert_self_delivery_zone, api.delete_self_delivery_zone, set_delivery_settings keys cutoff_time and slots.
-- Users (hex uuids, rolled back): 01 owner of S1 (approved, warehouse), 02 owner of S2 (approved), 03 owner of S3 (applied: not active). Fixtures roll back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by) values
  ('5e820000-0000-7000-8000-000000000001', '0a820000-0000-7000-8000-000000000001', 'Zone One', 'pgt-zone-one', 'B', '08', 'approved', now(), '0a820000-0000-7000-8000-0000000000ff'),
  ('5e820000-0000-7000-8000-000000000002', '0a820000-0000-7000-8000-000000000002', 'Zone Two', 'pgt-zone-two', 'B', '08', 'approved', now(), '0a820000-0000-7000-8000-0000000000ff');
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status) values
  ('5e820000-0000-7000-8000-000000000003', '0a820000-0000-7000-8000-000000000003', 'Zone Three', 'pgt-zone-three', 'B', '08', 'applied');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('f8200000-0000-7000-8000-0000000000f1', '5e820000-0000-7000-8000-000000000001', 'Main', '{"line1":"1 Road"}'::jsonb, '302001');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a820000-0000-7000-8000-000000000001', '5e820000-0000-7000-8000-000000000001'), ('0a820000-0000-7000-8000-000000000002', '5e820000-0000-7000-8000-000000000002'),
               ('0a820000-0000-7000-8000-000000000003', '5e820000-0000-7000-8000-000000000003')) as u(uid, sid)
  join identity.role r on r.code = 'seller_owner';

select has_function('api', 'upsert_self_delivery_zone', array['uuid','uuid','text','text[]','bigint','boolean','text']::name[], 'upsert exists');
select has_function('api', 'delete_self_delivery_zone', array['uuid','uuid','text']::name[], 'delete exists');
select is(has_function_privilege(v.r, 'api.upsert_self_delivery_zone(uuid,uuid,text,text[],bigint,boolean,text)', 'EXECUTE'), v.e, v.r || ' EXECUTE upsert = ' || v.e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) as v(r, e);
select has_column('parties', 'self_delivery_zone', 'pincodes', 'zones carry pincodes');
select col_is_null('parties', 'self_delivery_zone', 'polygon', 'and the polygon is optional');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a820000-0000-7000-8000-000000000001","role":"authenticated"}', true);

-- ---------- zones ----------
select is(api.get_delivery_settings() -> 'zones', '[]'::jsonb, 'no zones to begin with');
select is(api.get_delivery_settings() -> 'fee_cap_is_tbd', 'true'::jsonb, 'the fee cap is [TBD]: no config row');
select is(jsonb_array_length(api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000001', null, 'Old city', array['302001', ' 302002 ', '302001'], 3000, true, 'k-zone-new-001') -> 'zones'), 1, 'a zone is created');
select is(api.get_delivery_settings() -> 'zones' -> 0 -> 'pincodes', '["302001", "302002"]'::jsonb, 'pincodes are trimmed, de-duplicated and sorted');
select is(api.get_delivery_settings() ->> 'zone_count', '1', 'the active zone is counted');
select is(jsonb_array_length(api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000001', null, 'Old city', array['302001', ' 302002 ', '302001'], 3000, true, 'k-zone-new-001') -> 'zones'), 1, 'the same key replays');
select set_config('t.z1', api.get_delivery_settings() -> 'zones' -> 0 ->> 'id', true);
select throws_ok($$select api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000001', null, 'old CITY', array['302010'], null, true, 'k-zone-dup-0001')$$, 'P0001', 'duplicate_zone', 'a zone name is unique per seller, ignoring case');
select throws_ok($$select api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000001', null, 'Overlap', array['302002', '302003'], null, true, 'k-zone-ovl-0001')$$, 'P0001', 'pincode_in_other_zone', 'a pincode belongs to one active zone');
select is(jsonb_array_length(api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000001', null, 'Paused overlap', array['302002'], null, false, 'k-zone-ovl-0002') -> 'zones'), 2, 'an inactive zone may repeat a pincode');
select throws_ok($$select api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000001', null, 'Bad pin', array['012345'], null, true, 'k-zone-bad-0001')$$, 'P0001', 'invalid_input', 'a pincode is six digits, not starting with 0');
select throws_ok($$select api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000001', null, 'No pins', array[]::text[], null, true, 'k-zone-bad-0002')$$, 'P0001', 'invalid_input', 'a zone needs at least one pincode');
select throws_ok($$select api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000001', null, 'x', array['302020'], null, true, 'k-zone-bad-0003')$$, 'P0001', 'invalid_input', 'a name of 2 to 60 characters');
select throws_ok($$select api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000001', null, 'Negative', array['302020'], -1, true, 'k-zone-bad-0004')$$, 'P0001', 'invalid_input', 'no negative fee');
select is(api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000001', current_setting('t.z1')::uuid, 'Old city', array['302001', '302002', '302005'], 4000, true, 'k-zone-upd-0001') -> 'zones' -> 0 ->> 'fee_paise', '4000', 'a zone is edited');
select throws_ok($$select api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000001', 'f0000000-0000-7000-8000-000000000000', 'Ghost', array['302030'], null, true, 'k-zone-gho-0001')$$, 'P0001', 'not_found', 'an unknown zone');
select set_config('request.jwt.claims', '{"sub":"0a820000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(format($$select api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000001', %L, 'Hijack', array['302099'], null, true, 'k-zone-oth-0001')$$, current_setting('t.z1')), 'P0001', 'not_found', 'another seller cannot edit it');
select throws_ok(format($$select api.delete_self_delivery_zone('5e820000-0000-7000-8000-000000000002', %L, 'k-zone-oth-0002')$$, current_setting('t.z1')), 'P0001', 'not_found', 'nor delete it through their own id');
select is(api.get_delivery_settings() -> 'zones', '[]'::jsonb, 'and sees none of it');
select set_config('request.jwt.claims', '{"sub":"0a820000-0000-7000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000003', null, 'Early', array['302040'], null, true, 'k-zone-act-0001')$$, 'P0001', 'seller_not_active', 'a seller who is not approved cannot add zones');
select set_config('request.jwt.claims', '{"sub":"0a820000-0000-7000-8000-000000000001","role":"authenticated"}', true);

-- the Korza cap, once the client sets one, applies to a zone fee
reset role;
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('delivery.self_fee_cap_paise', 'global', '5000'::jsonb, 'number', tstzrange(now() - interval '1 minute', null, '[)'), '0a820000-0000-7000-8000-0000000000fe', '0a820000-0000-7000-8000-0000000000ff', 'test cap');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a820000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.get_delivery_settings() -> 'fee_cap_is_tbd', 'false'::jsonb, 'the screen can see that a cap now exists');
select throws_ok($$select api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000001', null, 'Pricey', array['302050'], 5001, true, 'k-zone-cap-0001')$$, 'P0001', 'fee_above_cap', 'a zone fee above the cap is refused');
select is(jsonb_array_length(api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000001', null, 'At the cap', array['302050'], 5000, true, 'k-zone-cap-0002') -> 'zones'), 3, 'a fee at the cap is fine');
select is(jsonb_array_length(api.delete_self_delivery_zone('5e820000-0000-7000-8000-000000000001', current_setting('t.z1')::uuid, 'k-zone-del-0001') -> 'zones'), 2, 'a zone is deleted');
select is(jsonb_array_length(api.delete_self_delivery_zone('5e820000-0000-7000-8000-000000000001', current_setting('t.z1')::uuid, 'k-zone-del-0001') -> 'zones'), 2, 'the same key replays');
select throws_ok(format($$select api.delete_self_delivery_zone('5e820000-0000-7000-8000-000000000001', %L, 'k-zone-del-0002')$$, current_setting('t.z1')), 'P0001', 'not_found', 'deleting it again');
reset role;
select is((select count(*)::int from audit.audit_log where action like 'parties.delivery_zone.%' and (after ->> 'seller_id' = '5e820000-0000-7000-8000-000000000001' or before ->> 'seller_id' = '5e820000-0000-7000-8000-000000000001')), 5, 'every zone change is audited (3 creates, 1 update, 1 delete)');
-- the twenty-zone limit
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active)
select gen_random_uuid(), '5e820000-0000-7000-8000-000000000002', 'Z' || n, array[(600000 + n)::text], true from generate_series(1, 20) n;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a820000-0000-7000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select api.upsert_self_delivery_zone('5e820000-0000-7000-8000-000000000002', null, 'One too many', array['700001'], null, true, 'k-zone-max-0001')$$, 'P0001', 'too_many_zones', 'at most 20 zones');

-- ---------- cut-off and slots ----------
select set_config('request.jwt.claims', '{"sub":"0a820000-0000-7000-8000-000000000001","role":"authenticated"}', true);
select is(api.get_delivery_settings() -> 'cutoff_time', 'null'::jsonb, 'no cut-off by default');
select is(api.set_delivery_settings('5e820000-0000-7000-8000-000000000001', 0, '{"cutoff_time":"16:30"}', 'k-set-cut-00001') ->> 'cutoff_time', '16:30', 'a cut-off is saved');
select throws_ok($$select api.set_delivery_settings('5e820000-0000-7000-8000-000000000001', 1, '{"cutoff_time":"24:00"}', 'k-set-cut-00002')$$, 'P0001', 'invalid_input', 'not a time of day');
select throws_ok($$select api.set_delivery_settings('5e820000-0000-7000-8000-000000000001', 1, '{"cutoff_time":"4pm"}', 'k-set-cut-00003')$$, 'P0001', 'invalid_input', 'HH:MM only');
select is(api.set_delivery_settings('5e820000-0000-7000-8000-000000000001', 1, '{"slots":[{"label":"Morning","from":"09:00","to":"13:00"},{"label":"Evening","from":"16:00","to":"20:00"}]}', 'k-set-slot-0001') -> 'slots' -> 1 ->> 'label', 'Evening', 'slots are saved');
select is(api.get_delivery_settings() ->> 'cutoff_time', '16:30', 'and the cut-off is untouched');
select throws_ok($$select api.set_delivery_settings('5e820000-0000-7000-8000-000000000001', 2, '{"slots":[{"label":"A","from":"09:00","to":"13:00"},{"label":"B","from":"12:00","to":"15:00"}]}', 'k-set-slot-0002')$$, 'P0001', 'invalid_input', 'overlapping slots');
select throws_ok($$select api.set_delivery_settings('5e820000-0000-7000-8000-000000000001', 2, '{"slots":[{"label":"A","from":"13:00","to":"09:00"}]}', 'k-set-slot-0003')$$, 'P0001', 'invalid_input', 'a slot must end after it starts');
select throws_ok($$select api.set_delivery_settings('5e820000-0000-7000-8000-000000000001', 2, '{"slots":[{"label":"","from":"09:00","to":"10:00"}]}', 'k-set-slot-0004')$$, 'P0001', 'invalid_input', 'a slot needs a label');
select throws_ok($$select api.set_delivery_settings('5e820000-0000-7000-8000-000000000001', 2, '{"slots":[{"label":"A","from":"09:00","to":"10:00","extra":1}]}', 'k-set-slot-0005')$$, 'P0001', 'invalid_input', 'no unknown slot keys');
select throws_ok($$select api.set_delivery_settings('5e820000-0000-7000-8000-000000000001', 2, '{"slots":[]}', 'k-set-slot-0006')$$, 'P0001', 'invalid_input', 'an empty list is refused: send null to clear');
select is(api.set_delivery_settings('5e820000-0000-7000-8000-000000000001', 2, '{"slots":null,"cutoff_time":null}', 'k-set-slot-0007') -> 'slots', 'null'::jsonb, 'both can be cleared');
reset role;

select * from finish();
rollback;
