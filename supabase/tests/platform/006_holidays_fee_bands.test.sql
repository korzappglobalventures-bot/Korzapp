-- pgTAP: holiday calendar and delivery fee bands, data only (migration 0255, DBSCHEMA C-258). Rolled back.
--   Staff: a1 ops_admin, a2 catalog_moderator (no key), a3 super_admin.
begin;
set local search_path to extensions, public;
select no_plan();

select has_function('api'::name, f, 'api.' || f || ' exists')
  from unnest(array['admin_holidays_list', 'admin_holiday_save', 'admin_holiday_delete', 'admin_fee_bands_list', 'admin_fee_band_save', 'admin_fee_band_delete']) f;
select is(has_function_privilege(r.rname, f.sig, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.sig)
  from (values ('anon', false), ('authenticated', true), ('service_role', false)) r(rname, expected),
       (values ('api.admin_holidays_list()'), ('api.admin_holiday_save(uuid, date, text, text)'), ('api.admin_holiday_delete(uuid, text)'),
               ('api.admin_fee_bands_list()'), ('api.admin_fee_band_save(uuid, text, bigint, bigint, bigint, text)'), ('api.admin_fee_band_delete(uuid, text)')) f(sig);
select is(has_function_privilege('authenticated', 'platform.lists_guard()', 'EXECUTE'), false, 'the guard is internal');
select is(has_table_privilege('authenticated', 'platform.holiday', 'SELECT'), false, 'holidays: no client grant');
select is(has_table_privilege('authenticated', 'platform.fee_band', 'SELECT'), false, 'bands: no client grant');
select is((select count(*)::int from platform.holiday), 0, 'no holiday is seeded');
select is((select count(*)::int from platform.fee_band), 0, 'no fee band is seeded');
select is((select array_agg(r.code order by r.code) from identity.permission p join identity.role r on r.id = p.role_id where p.code = 'platform.lists.manage'),
          array['ops_admin', 'super_admin'], 'the draft key mapping');

insert into auth.users (id, email)
select u.id::uuid, 'pgt-0255-' || right(u.id, 2) || '@korza.internal'
  from (values ('c0255000-0000-7000-8000-0000000000a1'), ('c0255000-0000-7000-8000-0000000000a2'), ('c0255000-0000-7000-8000-0000000000a3')) u(id);
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), u.uid::uuid, 'platform', r.id, 'active', '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('c0255000-0000-7000-8000-0000000000a1', 'ops_admin'), ('c0255000-0000-7000-8000-0000000000a2', 'catalog_moderator'),
               ('c0255000-0000-7000-8000-0000000000a3', 'super_admin')) as u(uid, code)
  join identity.role r on r.code = u.code;
grant usage on schema audit to authenticated;
grant select on audit.audit_log to authenticated;
create policy t0255_read on audit.audit_log for select to authenticated using (true);

set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.admin_holidays_list()$$, 'P0001', 'not_authenticated', 'holidays: no token');
select throws_ok($$select api.admin_fee_bands_list()$$, 'P0001', 'not_authenticated', 'bands: no token');
select set_config('request.jwt.claims', '{"sub":"c0255000-0000-7000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$select api.admin_holidays_list()$$, 'P0001', 'forbidden', 'holidays: moderator');
select throws_ok($$select api.admin_holiday_save(null, date '2027-01-26', 'Republic Day', null)$$, 'P0001', 'forbidden', 'holiday save: moderator');
select throws_ok($$select api.admin_fee_band_save(null, 'Small', 0, 50000, 4000, null)$$, 'P0001', 'forbidden', 'band save: moderator');
select set_config('request.jwt.claims', '{"sub":"c0255000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$select api.admin_holidays_list()$$, 'P0001', 'forbidden', 'holidays: aal1');
select throws_ok($$select api.admin_fee_band_delete('c0255000-0000-7000-8000-0000000000d1', 'no longer needed')$$, 'P0001', 'forbidden', 'band delete: aal1');
select set_config('request.jwt.claims', '{"sub":"c0255000-0000-7000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);

-- holidays
select is(api.admin_holidays_list(), jsonb_build_object('limit', 400, 'items', '[]'::jsonb), 'empty list, with the limit');
select throws_ok($$select api.admin_holiday_save(null, null, 'Republic Day', null)$$, 'P0001', 'invalid_input', 'no date');
select throws_ok($$select api.admin_holiday_save(null, date '2027-01-26', 'x', null)$$, 'P0001', 'invalid_input', 'short name');
select throws_ok($$select api.admin_holiday_save(null, date '1999-01-26', 'Republic Day', null)$$, 'P0001', 'invalid_input', 'date out of range');
select is(api.admin_holiday_save(null, date '2027-01-26', 'Republic Day', 'national')->>'name', 'Republic Day', 'holiday created');
select throws_ok($$select api.admin_holiday_save(null, date '2027-01-26', 'Again', null)$$, 'P0001', 'date_taken', 'one holiday per date');
select lives_ok($$select api.admin_holiday_save(null, date '2027-08-15', 'Independence Day', null)$$, 'second holiday');
select is((select array_agg(i->>'on_date' order by i->>'on_date') from jsonb_array_elements(api.admin_holidays_list()->'items') i), array['2027-01-26', '2027-08-15'], 'listed by date');
select is((select array_agg(k order by k) from jsonb_object_keys(api.admin_holidays_list()->'items'->0) k), array['by_you', 'id', 'name', 'note', 'on_date'], 'key set of a holiday');
select throws_ok($$select api.admin_holiday_save('00000000-0000-7000-8000-00000000dead', date '2027-03-01', 'Holi', null)$$, 'P0001', 'not_found', 'edit of an unknown row');
select throws_ok(format($f$select api.admin_holiday_save(%L, date '2027-08-15', 'Moved', null)$f$, (api.admin_holidays_list()->'items'->0->>'id')), 'P0001', 'date_taken', 'edit onto a taken date');
select is(api.admin_holiday_save((api.admin_holidays_list()->'items'->0->>'id')::uuid, date '2027-01-27', 'Republic Day (observed)', null)->>'name', 'Republic Day (observed)', 'edit');
select throws_ok(format($f$select api.admin_holiday_delete(%L, 'no')$f$, (api.admin_holidays_list()->'items'->0->>'id')), 'P0001', 'invalid_input', 'delete needs a reason');
select lives_ok(format($f$select api.admin_holiday_delete(%L, 'entered by mistake')$f$, (api.admin_holidays_list()->'items'->0->>'id')), 'delete');
select is(jsonb_array_length(api.admin_holidays_list()->'items'), 1, 'one left');
select is((select count(*)::int from audit.audit_log where action = 'platform.holiday.save'), 3, 'three save audit rows');
select is((select count(*)::int from audit.audit_log where action = 'platform.holiday.delete' and reason = 'entered by mistake'), 1, 'delete audit row with reason');

-- fee bands
select is(api.admin_fee_bands_list(), jsonb_build_object('limit', 50, 'items', '[]'::jsonb), 'no bands');
select throws_ok($$select api.admin_fee_band_save(null, 'Small', -1, 50000, 4000, null)$$, 'P0001', 'invalid_input', 'negative minimum');
select throws_ok($$select api.admin_fee_band_save(null, 'Small', 50000, 50000, 4000, null)$$, 'P0001', 'invalid_input', 'max must exceed min');
select throws_ok($$select api.admin_fee_band_save(null, 'Small', 0, 50000, -1, null)$$, 'P0001', 'invalid_input', 'negative fee');
select throws_ok($$select api.admin_fee_band_save('00000000-0000-7000-8000-00000000dead', 'Small', 0, 50000, 4000, null)$$, 'P0001', 'not_found', 'unknown band');
select lives_ok($$select api.admin_fee_band_save(null, 'Small', 0, 50000, 4000, null)$$, 'band one [0, 50000)');
select lives_ok($$select api.admin_fee_band_save(null, 'Medium', 50000, 150000, 2500, 'test values')$$, 'band two touches the first without overlapping');
select throws_ok($$select api.admin_fee_band_save(null, 'Overlap', 40000, 60000, 1, null)$$, 'P0001', 'band_overlap', 'overlap refused');
select lives_ok($$select api.admin_fee_band_save(null, 'Large', 150000, null, 0, null)$$, 'open-ended band');
select throws_ok($$select api.admin_fee_band_save(null, 'Any', 999999, null, 1, null)$$, 'P0001', 'band_overlap', 'inside the open-ended band');
select is((select array_agg(i->>'name' order by (i->>'min_paise')::bigint) from jsonb_array_elements(api.admin_fee_bands_list()->'items') i), array['Small', 'Medium', 'Large'], 'ordered by minimum');
select is((select array_agg(k order by k) from jsonb_object_keys(api.admin_fee_bands_list()->'items'->0) k), array['by_you', 'fee_paise', 'id', 'max_paise', 'min_paise', 'name', 'note'], 'key set of a band');
select lives_ok(format($f$select api.admin_fee_band_save(%L, 'Small', 0, 40000, 4000, null)$f$, (api.admin_fee_bands_list()->'items'->0->>'id')), 'a band may be edited without clashing with itself');
select throws_ok(format($f$select api.admin_fee_band_delete(%L, 'no')$f$, (api.admin_fee_bands_list()->'items'->0->>'id')), 'P0001', 'invalid_input', 'band delete needs a reason');
select lives_ok(format($f$select api.admin_fee_band_delete(%L, 'values were wrong')$f$, (api.admin_fee_bands_list()->'items'->0->>'id')), 'band delete');
select is(jsonb_array_length(api.admin_fee_bands_list()->'items'), 2, 'two left');
select throws_ok($$select api.admin_fee_band_delete('00000000-0000-7000-8000-00000000dead', 'values were wrong')$$, 'P0001', 'not_found', 'delete of an unknown band');
select is((select count(*)::int from audit.audit_log where action like 'platform.fee_band.%'), 5, 'every band change is audited (four saves, one delete)');

select * from finish();
rollback;
