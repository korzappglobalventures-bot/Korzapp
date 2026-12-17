-- pgTAP: the stuck return-pickup alert (migration 0198, DBSCHEMA C-198). One rule, three readers; limits are developer defaults replaceable by approved config rows.
-- Fixtures are inserted directly. Ids are hex uuids prefixed 97. Fake low-entropy values. Rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
select 'env.name', 'global', '"dev"'::jsonb, 'text', tstzrange(now() - interval '1 day', null, '[)'), '0a970000-0000-7000-8000-0000000000a2', 'test dev marker'
 where not exists (select 1 from platform.config_value where key = 'env.name');
insert into logistics.provider_account (id, provider, status, priority, api_version, credentials_ref)
values ('a1970000-0000-7000-8000-000000000001', 'mock', 'sandbox', 1, 'mock-1', 'MOCK_HYPERLOCAL_SECRET');
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('57970000-0000-7000-8000-000000000001', '0a970000-0000-7000-8000-0000000000a1', 'Stuck Shop', 'Stuck Shop Pvt Ltd', 'stuck-shop', 'A', '08AAAAA9701A1Z5', '08', 'approved', 'enabled', now(), '0a970000-0000-7000-8000-0000000000a9');
insert into auth.users (id, email) values ('f1970000-0000-7000-8000-000000000001', 'pgt-stk-ops@korza.internal'), ('f1970000-0000-7000-8000-000000000002', 'pgt-stk-sup@korza.internal');
insert into identity.user_profile (user_id, display_name) values ('f1970000-0000-7000-8000-000000000001', 'Ops'), ('f1970000-0000-7000-8000-000000000002', 'Support');
insert into identity.user_role (user_id, role_id, granted_by)
select u.id, r.id, '00000000-0000-7000-8000-000000000001'::uuid from (values ('f1970000-0000-7000-8000-000000000001'::uuid, 'ops_admin'), ('f1970000-0000-7000-8000-000000000002'::uuid, 'support_agent')) u(id, code)
  join identity.role r on r.code = u.code;
create function pg_temp.as_user(p_sub text, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.as_user(text, text) to public;

create function pg_temp.mk(n int, p_rstatus text default 'pickup_scheduled') returns uuid language plpgsql as $$
declare v_o uuid := ('07970000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid; v_s uuid := ('b5970000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
        v_r uuid := ('e1970000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to, items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values (v_o, 'STK-T' || n, 'c7970000-0000-7000-8000-000000000001', 'confirmed', 'prepaid', '08', '{"name":"Asha","phone_e164":"+919999900001","line1":"1 Main Road","city":"Jaipur","pincode":"302002"}'::jsonb,
          10000, 10000, '{}'::jsonb, 'place:stk-t' || n, now() + interval '1 hour');
  insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method) values (v_s, v_o, '57970000-0000-7000-8000-000000000001', 'HYPERLOCAL', 'delivered', 'prepaid');
  insert into returns.return_request (id, order_id, shipment_id, customer_id, seller_id, status, customer_choice, request_key)
  values (v_r, v_o, v_s, 'c7970000-0000-7000-8000-000000000001', '57970000-0000-7000-8000-000000000001', p_rstatus, 'pickup', 'stk-key-' || n || '-xxxx');
  return v_r;
end $$;
create function pg_temp.rid(n int) returns uuid language sql as $$ select ('e1970000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.pk(n int, p_attempt int, p_status text, p_age_min int, p_cancel_min int default null) returns void language plpgsql as $$
begin
  insert into logistics.return_pickup (return_id, shipment_id, provider_account_id, status, attempt, idempotency_key, created_at, updated_at, status_changed_at, cancel_requested_at)
  values (pg_temp.rid(n), ('b5970000-0000-7000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'a1970000-0000-7000-8000-000000000001', p_status, p_attempt,
          'retpick:' || pg_temp.rid(n)::text || ':' || p_attempt, now() - make_interval(mins => p_age_min), now() - make_interval(mins => p_age_min), now() - make_interval(mins => p_age_min),
          case when p_cancel_min is not null then now() - make_interval(mins => p_cancel_min) end);
end $$;
select pg_temp.mk(1), pg_temp.mk(2), pg_temp.mk(3), pg_temp.mk(4), pg_temp.mk(5), pg_temp.mk(6), pg_temp.mk(7), pg_temp.mk(8, 'return_requested'), pg_temp.mk(9), pg_temp.mk(10), pg_temp.mk(11), pg_temp.mk(12);
select pg_temp.pk(1, 1, 'requested', 30);                 -- not_booked (limit 10)
select pg_temp.pk(2, 1, 'booked', 10);                    -- fresh: not stuck (limit 30)
select pg_temp.pk(3, 1, 'booked', 45);                    -- no_rider
select pg_temp.pk(4, 1, 'assigned', 100);                 -- not_picked_up (limit 90)
select pg_temp.pk(5, 1, 'picked_up', 200);                -- not_delivered (limit 180)
select pg_temp.pk(6, 1, 'delivered', 300);                -- awaiting_code (limit 240)
select pg_temp.pk(7, 1, 'assigned', 5, 15);               -- cancel_pending (cancel asked 15 min ago, limit 10)
select pg_temp.pk(8, 1, 'assigned', 500);                 -- the return moved on: not stuck
select pg_temp.pk(9, 1, 'failed', 600), pg_temp.pk(9, 2, 'failed', 20);   -- rider_failed (latest attempt)
select pg_temp.pk(10, 1, 'failed', 600), pg_temp.pk(10, 2, 'assigned', 5); -- an older failed attempt is history: not stuck
select pg_temp.pk(11, 1, 'delivered', 100);               -- fresh delivered: not stuck (limit 240)
select pg_temp.pk(12, 1, 'cancelled', 50);                -- rider_failed

-- the rule
select is(logistics.return_pickup_stuck_minutes('not_booked'), 10, 'default: not_booked 10');
select is(logistics.return_pickup_stuck_minutes('awaiting_code'), 240, 'default: awaiting_code 240');
select is(logistics.return_pickup_stuck_minutes('nonsense'), null, 'an unknown reason has no limit');
select is(logistics.return_pickup_stuck('requested', now() - interval '30 minutes', now(), null, 'pickup_scheduled', true) ->> 'reason', 'not_booked', 'rule: requested for 30 minutes');
select is(logistics.return_pickup_stuck('requested', now() - interval '30 minutes', now(), null, 'pickup_scheduled', false), null, 'rule: an older attempt is never stuck');
select is(logistics.return_pickup_stuck('requested', now() - interval '30 minutes', now(), null, 'return_requested', true), null, 'rule: a return that moved on is never stuck');
select is(logistics.return_pickup_stuck(null, now(), now(), null, 'pickup_scheduled', true), null, 'rule: a null status is not stuck');

-- permissions
select is(has_function_privilege(r, 'api.admin_return_pickup_stuck(int)', 'EXECUTE'), e, r || ' EXECUTE admin_return_pickup_stuck = ' || e)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) v(r, e);
select is(has_function_privilege(r, 'logistics.return_pickup_stuck(text, timestamptz, timestamptz, timestamptz, text, boolean)', 'EXECUTE'), false, r || ' cannot call the rule')
  from (values ('anon'), ('authenticated'), ('service_role')) v(r);
select throws_ok($$select api.admin_return_pickup_stuck()$$, 'P0001', 'not_authenticated', 'signed out is refused');
select pg_temp.as_user('f1970000-0000-7000-8000-000000000002');
select throws_ok($$select api.admin_return_pickup_stuck()$$, 'P0001', 'forbidden', 'support (no delivery.exceptions) is refused');
reset role;
select pg_temp.as_user('f1970000-0000-7000-8000-000000000001', 'aal1');
select throws_ok($$select api.admin_return_pickup_stuck()$$, 'P0001', 'forbidden', 'ops at aal1 is refused');
reset role;

-- the three readers, with the default limits
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
select pg_temp.as_user('f1970000-0000-7000-8000-000000000001');
insert into res select 'stuck', api.admin_return_pickup_stuck();
insert into res select 'one', api.admin_return_pickup_stuck(1);
insert into res select 'list', api.admin_return_pickups();
insert into res select 'd1', api.admin_return_pickup_detail(pg_temp.rid(1));
insert into res select 'd2', api.admin_return_pickup_detail(pg_temp.rid(2));
insert into res select 'd10', api.admin_return_pickup_detail(pg_temp.rid(10));
reset role;
create function pg_temp.reason(p_n int) returns text language sql as $$
  select i ->> 'reason' from res, jsonb_array_elements(r -> 'items') i where tag = 'stuck' and i ->> 'return_id' = pg_temp.rid(p_n)::text $$;
select is((select (r ->> 'count')::int from res where tag = 'stuck'), 8, 'eight stuck pickups in all');
select is(pg_temp.reason(1), 'not_booked', 'return 1: not_booked');
select is(pg_temp.reason(2), null, 'return 2: fresh booked is not stuck');
select is(pg_temp.reason(3), 'no_rider', 'return 3: no_rider');
select is(pg_temp.reason(4), 'not_picked_up', 'return 4: not_picked_up');
select is(pg_temp.reason(5), 'not_delivered', 'return 5: not_delivered');
select is(pg_temp.reason(6), 'awaiting_code', 'return 6: awaiting_code');
select is(pg_temp.reason(7), 'cancel_pending', 'return 7: cancel_pending');
select is(pg_temp.reason(8), null, 'return 8: the return moved on');
select is(pg_temp.reason(9), 'rider_failed', 'return 9: rider_failed (latest attempt)');
select is(pg_temp.reason(10), null, 'return 10: an older failed attempt is history');
select is(pg_temp.reason(11), null, 'return 11: fresh delivered is not stuck');
select is(pg_temp.reason(12), 'rider_failed', 'return 12: a cancelled attempt with nothing after it');
select is((select r -> 'items' -> 0 ->> 'reason' from res where tag = 'stuck'), 'awaiting_code', 'longest wait first');
select is((select jsonb_array_length(r -> 'items') from res where tag = 'one'), 1, 'the limit caps the items');
select is((select (r ->> 'count')::int from res where tag = 'one'), 8, 'but not the count');
select is((select i ->> 'stuck_reason' from res, jsonb_array_elements(r) i where tag = 'list' and i ->> 'return_id' = pg_temp.rid(3)::text), 'no_rider', 'the list rows carry the same reason');
select is((select i ->> 'stuck_reason' from res, jsonb_array_elements(r) i where tag = 'list' and i ->> 'return_id' = pg_temp.rid(2)::text), null, 'and null when fine');
select is((select r #>> '{stuck,reason}' from res where tag = 'd1'), 'not_booked', 'the return page carries the same reason');
select is((select r -> 'stuck' from res where tag = 'd2'), 'null'::jsonb, 'and null when fine');
select is((select r -> 'stuck' from res where tag = 'd10'), 'null'::jsonb, 'and null for an older attempt');
select ok(not ((select r::text from res where tag = 'stuck') ~* '(Asha|9999900001|Main Road|302002|fare|ext-|MOCK_)'), 'no customer data, fare or partner id in the alert');

-- an approved config row replaces a default; a bad one is ignored
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.return_pickup_stuck.not_booked_minutes', 'global', '60'::jsonb, 'int', tstzrange(now() - interval '1 day', null, '[)'), '0a970000-0000-7000-8000-0000000000a2', '0a970000-0000-7000-8000-0000000000a1', 'test');
select is(logistics.return_pickup_stuck_minutes('not_booked'), 60, 'an approved row replaces the default');
select pg_temp.as_user('f1970000-0000-7000-8000-000000000001');
insert into res select 'after', api.admin_return_pickup_stuck();
reset role;
select is((select (r ->> 'count')::int from res where tag = 'after'), 7, 'return 1 (30 min) is no longer stuck with a 60 minute limit');
update platform.config_value set valid = tstzrange(now() - interval '1 day', now() - interval '1 hour', '[)') where key = 'hyperlocal.return_pickup_stuck.not_booked_minutes';
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('hyperlocal.return_pickup_stuck.not_booked_minutes', 'global', '0'::jsonb, 'int', tstzrange(now() - interval '30 minutes', null, '[)'), '0a970000-0000-7000-8000-0000000000a2', '0a970000-0000-7000-8000-0000000000a1', 'test bad');
select is(logistics.return_pickup_stuck_minutes('not_booked'), 10, 'an out-of-range row is ignored and the default stands');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, reason)
values ('hyperlocal.return_pickup_stuck.no_rider_minutes', 'global', '5'::jsonb, 'int', tstzrange(now() - interval '1 day', null, '[)'), '0a970000-0000-7000-8000-0000000000a2', 'unapproved');
select is(logistics.return_pickup_stuck_minutes('no_rider'), 30, 'an unapproved row is ignored');

-- 0199: the age counts from the last STATUS change, not from the last touch of the row
select pg_temp.mk(13);
insert into logistics.return_pickup (return_id, shipment_id, provider_account_id, status, attempt, idempotency_key, created_at, updated_at, status_changed_at)
values (pg_temp.rid(13), 'b5970000-0000-7000-8000-000000000013', 'a1970000-0000-7000-8000-000000000001', 'booked', 1, 'retpick:' || pg_temp.rid(13)::text || ':1',
        now() - interval '60 minutes', now(), now() - interval '45 minutes');
select is(logistics.return_pickup_stuck('booked', now() - interval '60 minutes', now() - interval '45 minutes', null, 'pickup_scheduled', true) ->> 'reason', 'no_rider', 'the helper ages from the time it is given');
select pg_temp.as_user('f1970000-0000-7000-8000-000000000001');
insert into res select 'clock', api.admin_return_pickup_stuck();
reset role;
select is((select i ->> 'reason' from res, jsonb_array_elements(r -> 'items') i where tag = 'clock' and i ->> 'return_id' = pg_temp.rid(13)::text), 'no_rider', 'a fresh updated_at does not hide a pickup that has sat in one status');
update logistics.return_pickup set status_changed_at = now() - interval '1 day' where return_id = pg_temp.rid(2);
update logistics.return_pickup set updated_at = now(), tracking_url = 'https://example.test/x' where return_id = pg_temp.rid(2);
select is((select status_changed_at from logistics.return_pickup where return_id = pg_temp.rid(2)), now() - interval '1 day', 'touching the row without a status change leaves the status clock alone');
update logistics.return_pickup set status = 'assigned', status_rank = logistics.status_rank('assigned') where return_id = pg_temp.rid(2);
select is((select status_changed_at from logistics.return_pickup where return_id = pg_temp.rid(2)), now(), 'a status change moves the status clock');
select ok(not has_function_privilege('authenticated', 'logistics.return_pickup_status_clock()', 'execute'), 'the trigger function has no client grant');

select * from finish();
rollback;
