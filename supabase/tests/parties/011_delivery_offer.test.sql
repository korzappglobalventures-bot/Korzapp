-- pgTAP: checkout serviceability helpers (migration 0109, DBSCHEMA C-114): IST helpers, parties.delivery_offer, parties.resolve_delivery_slot.
-- The rule under test (PRD 5.9, Part A): SELF needs the mode on AND (no zone row at all, or the pincode in an ACTIVE zone); PICKUP needs the mode on;
-- HYPERLOCAL and COURIER are never offered. A seller with zone rows but none active serves nothing by SELF.
-- Time is passed in (p_now), so every boundary is exact. IST = UTC+5:30, no daylight saving.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure: private helpers
-- ============================================================================
select has_function('parties', 'delivery_offer', array['uuid', 'text', 'timestamp with time zone']::name[], 'parties.delivery_offer exists');
select is(has_function_privilege(r, 'parties.delivery_offer(uuid,text,timestamptz)', 'EXECUTE'), false, r || ' cannot execute parties.delivery_offer')
  from unnest(array['anon', 'authenticated', 'service_role']) r;
select is(has_function_privilege(r, 'parties.ist_range(date,time,time)', 'EXECUTE'), false, r || ' cannot execute parties.ist_range')
  from unnest(array['anon', 'authenticated', 'service_role']) r;

-- ============================================================================
-- B. IST helpers: cut-off boundary (the minute before, at, after) and midnight; the session time zone does not matter
-- ============================================================================
select is(parties.earliest_slot_day('2026-12-14 11:29:00+00', '17:00'), '2026-12-14'::date, 'B. 16:59 IST, cut-off 17:00: today');
select is(parties.earliest_slot_day('2026-12-14 11:29:59+00', '17:00'), '2026-12-14'::date, 'B. 16:59:59 IST, cut-off 17:00: still today');
select is(parties.earliest_slot_day('2026-12-14 11:30:00+00', '17:00'), '2026-12-15'::date, 'B. 17:00:00 IST (at the cut-off): from the next day');
select is(parties.earliest_slot_day('2026-12-14 11:31:00+00', '17:00'), '2026-12-15'::date, 'B. 17:01 IST (after the cut-off): from the next day');
select is(parties.earliest_slot_day('2026-12-14 11:31:00+00', null), '2026-12-14'::date, 'B. no cut-off: today, whatever the time');
-- midnight: 2026-12-14 18:29:59 UTC is 23:59:59 IST on the 14th; 18:30:00 UTC is 00:00:00 IST on the 15th
select is(parties.ist_date('2026-12-14 18:29:59+00'), '2026-12-14'::date, 'B. 23:59:59 IST is still the 14th');
select is(parties.ist_date('2026-12-14 18:30:00+00'), '2026-12-15'::date, 'B. 00:00:00 IST is the 15th');
select is(parties.earliest_slot_day('2026-12-14 18:29:59+00', '17:00'), '2026-12-15'::date, 'B. 23:59:59 IST, cut-off 17:00: the 15th');
select is(parties.earliest_slot_day('2026-12-14 18:30:00+00', '17:00'), '2026-12-15'::date, 'B. 00:00:00 IST on the 15th, cut-off 17:00: the 15th itself (new day, cut-off not reached)');
select is(parties.earliest_slot_day('2026-12-14 18:29:59+00', null), '2026-12-14'::date, 'B. 23:59:59 IST, no cut-off: the 14th');
select is(parties.ist_range('2026-12-14', '10:00', '12:00'), tstzrange('2026-12-14 04:30:00+00', '2026-12-14 06:30:00+00', '[)'), 'B. 10:00-12:00 IST is 04:30-06:30 UTC');
select is(parties.ist_range('2026-12-14', '00:00', '01:00'), tstzrange('2026-12-13 18:30:00+00', '2026-12-13 19:30:00+00', '[)'), 'B. a slot just after midnight IST starts on the previous UTC day');
select is(parties.slot_json(parties.ist_range('2026-12-14', '23:00', '23:59'), 'Late') ->> 'day', '2026-12-14', 'B. a late slot is shown on its IST day (17:30 UTC)');
select is(parties.slot_json(parties.ist_range('2026-12-14', '00:00', '01:00'), 'Early') ->> 'day', '2026-12-14', 'B. an early slot is shown on its IST day (previous UTC day)');
select is(parties.slot_json(parties.ist_range('2026-12-14', '10:00', '12:00'), 'Morning'),
          '{"day":"2026-12-14","label":"Morning","from":"10:00","to":"12:00"}'::jsonb, 'B. slot_json shape');
select is(parties.slot_json(null, null), null::jsonb, 'B. no slot is null');
set local timezone to 'America/Los_Angeles';
select is(parties.earliest_slot_day('2026-12-14 11:30:00+00', '17:00'), '2026-12-15'::date, 'B. the session time zone does not change the cut-off answer');
select is(parties.ist_date('2026-12-14 18:30:00+00'), '2026-12-15'::date, 'B. nor the IST date');
select is(parties.ist_range('2026-12-14', '10:00', '12:00'), tstzrange('2026-12-14 04:30:00+00', '2026-12-14 06:30:00+00', '[)'), 'B. nor the slot instants');
reset timezone;

-- ============================================================================
-- C. Fixtures: ten sellers with different delivery set-ups
-- ============================================================================
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, home_state_code, status, approved_at, approved_by)
select ('5e104000-0000-7000-8000-0000000000' || lpad(to_hex(n), 2, '0'))::uuid, '0a104000-0000-7000-8000-0000000000a1', 'Offer ' || n, 'pgt-offer-' || n, 'B', '08', 'approved', now(),
       '0a104000-0000-7000-8000-0000000000ff'
  from generate_series(1, 10) n;
-- 01 SELF, no zone row at all                      -> serves every pincode (zones_not_set)
-- 02 SELF, one active zone [302001]                -> inside / outside
-- 03 SELF, one zone, inactive                      -> serves nothing by SELF (has zone rows, none active)
-- 04 PICKUP only
-- 05 SELF + PICKUP, active zone [302001]           -> outside the zone: PICKUP only
-- 06 empty modes
-- 07 no settings row
-- 08 HYPERLOCAL only
-- 09 SELF, active zone [302001] + inactive zone [110001]
-- 10 SELF, active zone [302001], cut-off 17:00, two slots
insert into parties.seller_delivery_settings (seller_id, modes, cutoff_time, slots) values
  ('5e104000-0000-7000-8000-000000000001', '{SELF}', null, null),
  ('5e104000-0000-7000-8000-000000000002', '{SELF}', null, null),
  ('5e104000-0000-7000-8000-000000000003', '{SELF}', null, null),
  ('5e104000-0000-7000-8000-000000000004', '{PICKUP}', null, null),
  ('5e104000-0000-7000-8000-000000000005', '{SELF,PICKUP}', null, null),
  ('5e104000-0000-7000-8000-000000000006', '{}', null, null),
  ('5e104000-0000-7000-8000-000000000008', '{HYPERLOCAL}', null, null),
  ('5e104000-0000-7000-8000-000000000009', '{SELF}', null, null),
  ('5e104000-0000-7000-8000-00000000000a', '{SELF}', '17:00',
   '[{"label":"Morning","from":"10:00","to":"12:00"},{"label":"Evening","from":"17:30","to":"19:30"}]'::jsonb);
insert into parties.self_delivery_zone (id, seller_id, name, pincodes, active) values
  ('2e104000-0000-7000-8000-000000000002', '5e104000-0000-7000-8000-000000000002', 'Zone 2', '{302001}', true),
  ('2e104000-0000-7000-8000-000000000003', '5e104000-0000-7000-8000-000000000003', 'Zone 3', '{302001}', false),
  ('2e104000-0000-7000-8000-000000000005', '5e104000-0000-7000-8000-000000000005', 'Zone 5', '{302001}', true),
  ('2e104000-0000-7000-8000-000000000009', '5e104000-0000-7000-8000-000000000009', 'Zone 9 on', '{302001}', true),
  ('2e104000-0000-7000-8000-00000000009a', '5e104000-0000-7000-8000-000000000009', 'Zone 9 off', '{110001}', false),
  ('2e104000-0000-7000-8000-00000000000a', '5e104000-0000-7000-8000-00000000000a', 'Zone 10', '{302001}', true);

create function pg_temp.o(p_n text, p_pin text, p_now timestamptz default '2026-12-14 11:29:00+00') returns jsonb
language sql as $$ select parties.delivery_offer(('5e104000-0000-7000-8000-0000000000' || p_n)::uuid, p_pin, p_now) $$;

-- ============================================================================
-- D. delivery_offer: the modes
-- ============================================================================
select is(pg_temp.o('01', '302001') -> 'offered', '["SELF"]'::jsonb, 'D. SELF on and no zone row at all: offered');
select is(pg_temp.o('01', '999999') -> 'offered', '["SELF"]'::jsonb, 'D. ... for any pincode');
select is(pg_temp.o('01', '302001') -> 'zones_not_set', 'true'::jsonb, 'D. ... and it says zones_not_set');
select is(pg_temp.o('01', '302001') ->> 'recommended', 'SELF', 'D. recommended SELF');
select is(pg_temp.o('02', '302001') -> 'offered', '["SELF"]'::jsonb, 'D. pincode inside an active zone: SELF offered');
select is(pg_temp.o('02', '302001') -> 'zones_not_set', 'false'::jsonb, 'D. ... zones_not_set is false');
select is(pg_temp.o('02', '110001') -> 'offered', '[]'::jsonb, 'D. pincode outside every zone, no PICKUP: nothing offered');
select is(pg_temp.o('02', '110001') ->> 'reason', 'outside_zone', 'D. ... reason outside_zone');
select is(pg_temp.o('02', '110001') ->> 'recommended', null, 'D. ... nothing recommended');
select is(pg_temp.o('02', null) ->> 'reason', 'outside_zone', 'D. a null pincode matches no zone');
select is(pg_temp.o('03', '302001') -> 'offered', '[]'::jsonb, 'D. zone rows exist but none active: SELF is not offered (a deliberate act)');
select is(pg_temp.o('03', '302001') ->> 'reason', 'all_zones_inactive', 'D. ... reason all_zones_inactive');
select is(pg_temp.o('03', '302001') -> 'zones_not_set', 'false'::jsonb, 'D. ... and it is not zones_not_set');
select is(pg_temp.o('04', '110001') -> 'offered', '["PICKUP"]'::jsonb, 'D. PICKUP only: PICKUP offered at any pincode');
select is(pg_temp.o('04', '110001') ->> 'recommended', 'PICKUP', 'D. ... and recommended');
select is(pg_temp.o('05', '302001') -> 'offered', '["SELF","PICKUP"]'::jsonb, 'D. SELF and PICKUP inside the zone: both offered');
select is(pg_temp.o('05', '302001') ->> 'recommended', 'SELF', 'D. ... SELF is recommended');
select is(pg_temp.o('05', '110001') -> 'offered', '["PICKUP"]'::jsonb, 'D. outside the zone: PICKUP only');
select is(pg_temp.o('05', '110001') ->> 'recommended', 'PICKUP', 'D. ... recommended PICKUP');
select is(pg_temp.o('05', '110001') ->> 'self_reason', 'outside_zone', 'D. ... and says why SELF is missing');
select is(pg_temp.o('06', '302001') ->> 'reason', 'no_delivery_set_up', 'D. empty modes: nothing offered');
select is(pg_temp.o('07', '302001') ->> 'reason', 'no_delivery_set_up', 'D. no settings row: nothing offered');
select is(pg_temp.o('08', '302001') -> 'offered', '[]'::jsonb, 'D. HYPERLOCAL only: nothing offered (not built)');
select is(pg_temp.o('08', '302001') ->> 'reason', 'hyperlocal_only', 'D. ... reason hyperlocal_only');
select is(pg_temp.o('09', '302001') -> 'offered', '["SELF"]'::jsonb, 'D. an inactive zone does not hide an active one');
select is(pg_temp.o('09', '110001') -> 'offered', '[]'::jsonb, 'D. a pincode that is only in an INACTIVE zone is not served');
select is(pg_temp.o('09', '110001') ->> 'reason', 'outside_zone', 'D. ... reason outside_zone (some zone is active)');
select is(pg_temp.o('0a', '110001') -> 'slots', '[]'::jsonb, 'D. slots are shown only when SELF is offered');
select is(parties.delivery_offer('5e104000-0000-7000-8000-0000000000ee', '302001') ->> 'reason', 'no_delivery_set_up', 'D. an unknown seller id: nothing offered');

-- ============================================================================
-- E. Slots and the cut-off in the offer (seller 10: cut-off 17:00, window default 3 days)
-- ============================================================================
select is(pg_temp.o('0a', '302001', '2026-12-14 11:29:00+00') ->> 'earliest_day', '2026-12-14', 'E. 16:59 IST: earliest day is today');
select is(pg_temp.o('0a', '302001', '2026-12-14 11:30:00+00') ->> 'earliest_day', '2026-12-15', 'E. 17:00 IST: earliest day is tomorrow');
select is(pg_temp.o('0a', '302001', '2026-12-14 11:29:00+00') ->> 'last_day', '2026-12-17', 'E. the window is 3 days after the earliest day by default');
select is(pg_temp.o('0a', '302001') ->> 'cutoff_time', '17:00', 'E. the cut-off is echoed');
select is(pg_temp.o('0a', '302001') -> 'slots' -> 1 ->> 'label', 'Evening', 'E. slots carry label');
select is((pg_temp.o('0a', '302001') -> 'slots' -> 1 ->> 'index')::int, 2, 'E. and a 1-based index');
select is(pg_temp.o('02', '302001') -> 'slots', '[]'::jsonb, 'E. a seller without slots has an empty list');

-- ============================================================================
-- F. resolve_delivery_slot (now = 16:59 IST on 2026-12-14; Morning 10:00-12:00 is index 1, Evening 17:30-19:30 is index 2)
-- ============================================================================
set local timezone to 'UTC';
create function pg_temp.r(p_day text, p_idx int, p_now timestamptz default '2026-12-14 11:29:00+00') returns jsonb
language sql as $$ select parties.resolve_delivery_slot(pg_temp.o('0a', '302001', p_now), p_day, p_idx, p_now) $$;

select is(pg_temp.r('2026-12-14', 2) ->> 'label', 'Evening', 'F. the evening slot today is still ahead');
select is(pg_temp.r('2026-12-14', 2) ->> 'range', '["2026-12-14 12:00:00+00","2026-12-14 14:00:00+00")', 'F. 17:30-19:30 IST is 12:00-14:00 UTC');
select is(pg_temp.r('2026-12-14', 1), null::jsonb, 'F. the morning slot today has already started: refused');
select is(pg_temp.r('2026-12-15', 1) ->> 'label', 'Morning', 'F. tomorrow morning is bookable');
select is(pg_temp.r('2026-12-17', 1) ->> 'label', 'Morning', 'F. the last day of the window is bookable');
select is(pg_temp.r('2026-12-18', 1), null::jsonb, 'F. one day past the window is refused');
select is(pg_temp.r('2026-12-13', 2), null::jsonb, 'F. a past day is refused');
select is(pg_temp.r('2026-12-14', 3), null::jsonb, 'F. an index that is not in the seller''s list is refused');
select is(pg_temp.r('2026-12-14', 0), null::jsonb, 'F. index 0 is refused');
select is(pg_temp.r('2026-12-14', null), null::jsonb, 'F. a null index is refused');
select is(pg_temp.r(null, 1), null::jsonb, 'F. a null day is refused');
select is(pg_temp.r('2026-02-30', 1), null::jsonb, 'F. an impossible date is refused');
select is(pg_temp.r('14-12-2026', 1), null::jsonb, 'F. a date in another format is refused');
select is(pg_temp.r('2026-12-15x', 1), null::jsonb, 'F. trailing text is refused');
-- the cut-off decides the earliest day: at 17:00 IST today is closed, even for the evening slot
select is(pg_temp.r('2026-12-14', 2, '2026-12-14 11:29:00+00') ->> 'label', 'Evening', 'F. one minute before the cut-off, today is open');
select is(pg_temp.r('2026-12-14', 2, '2026-12-14 11:30:00+00'), null::jsonb, 'F. at the cut-off, today is closed (earlier than the cut-off allows)');
select is(pg_temp.r('2026-12-14', 2, '2026-12-14 11:31:00+00'), null::jsonb, 'F. after the cut-off, today is closed');
select is(pg_temp.r('2026-12-15', 2, '2026-12-14 11:30:00+00') ->> 'label', 'Evening', 'F. at the cut-off, tomorrow is open');
-- midnight: 23:59:59 IST on the 14th (cut-off passed) vs 00:00:00 IST on the 15th (new day, cut-off not reached)
select is(pg_temp.r('2026-12-15', 1, '2026-12-14 18:29:59+00') ->> 'label', 'Morning', 'F. 23:59:59 IST: the 15th is the earliest day and is open');
select is(pg_temp.r('2026-12-14', 2, '2026-12-14 18:29:59+00'), null::jsonb, 'F. 23:59:59 IST: the 14th is closed');
select is(pg_temp.r('2026-12-15', 1, '2026-12-14 18:30:00+00') ->> 'label', 'Morning', 'F. 00:00:00 IST on the 15th: the morning slot is still ahead');
select is(pg_temp.r('2026-12-15', 1, '2026-12-15 04:30:00+00'), null::jsonb, 'F. a slot that starts exactly now is refused (10:00:00 IST)');
select is(pg_temp.r('2026-12-15', 1, '2026-12-15 04:29:59+00') ->> 'label', 'Morning', 'F. one second before it starts, it is open');

select * from finish();
rollback;
