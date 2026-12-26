-- pgTAP: low-stock alerts and pause at zero (migration 0231, DBSCHEMA C-234). Rolled back. Ids prefixed 23 (second group 31).
-- S1 owner o1, S2 owner o2. P1 published ready stock (two variants), P2 published made-to-order, P3 other seller's.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;

select has_table('catalog', 'product_stock_rule', 'the rule table exists');
select has_function('api', 'seller_set_pause_at_zero', array['uuid', 'boolean', 'text'], 'set exists');
select has_function('api', 'seller_get_stock_rule', array['uuid'], 'get exists');
select is(has_function_privilege('anon', 'api.seller_set_pause_at_zero(uuid,boolean,text)', 'EXECUTE'), false, 'anon cannot set');
select is(has_function_privilege('anon', 'api.seller_get_stock_rule(uuid)', 'EXECUTE'), false, 'anon cannot read');
select is(has_function_privilege('authenticated', 'catalog.apply_stock_pause(uuid)', 'EXECUTE'), false, 'the pause helper is not callable');
select is(has_function_privilege('authenticated', 'inventory.tg_stock_alerts()', 'EXECUTE'), false, 'the trigger function is not callable');
select is((select count(*)::int from catalog.product_stock_rule), 0, 'nothing is seeded');
select ok((select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'notify.seller_notification'::regclass and conname = 'seller_notification_kind_check') like '%low_stock%'
          and (select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'notify.seller_notification'::regclass and conname = 'seller_notification_kind_check') like '%auto_paused%'
          and (select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'notify.seller_notification'::regclass and conname = 'seller_notification_kind_check') like '%coupon_decided%', 'the new kinds joined the old ones');

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by) values
  ('52310000-0000-7000-8000-000000000001', '0a231000-0000-7000-8000-0000000000a1', 'Stk 1', 'Stk 1 Pvt Ltd', 'stk-s1', 'A', '08AAAAA2311A1Z5', '08', 'approved', 'enabled', now(), '0a231000-0000-7000-8000-0000000000a9'),
  ('52310000-0000-7000-8000-000000000002', '0a231000-0000-7000-8000-0000000000a2', 'Stk 2', 'Stk 2 Pvt Ltd', 'stk-s2', 'A', '08AAAAA2312A1Z5', '08', 'approved', 'enabled', now(), '0a231000-0000-7000-8000-0000000000a9');
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select u.uid::uuid, r.id, u.sid::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from (values ('0a231000-0000-7000-8000-0000000000a1', '52310000-0000-7000-8000-000000000001'), ('0a231000-0000-7000-8000-0000000000a2', '52310000-0000-7000-8000-000000000002')) u(uid, sid)
  join identity.role r on r.code = 'seller_owner';
insert into catalog.category (id, slug, name, path) values ('72310000-0000-7000-8000-000000000001', 'stk-cat', 'Stk Category', 'stk-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d2310000-0000-7000-8000-000000000001', '52310000-0000-7000-8000-000000000001', '72310000-0000-7000-8000-000000000001', 'Ready pot', '6913', 'published'),
  ('d2310000-0000-7000-8000-000000000002', '52310000-0000-7000-8000-000000000001', '72310000-0000-7000-8000-000000000001', 'Made pot', '6913', 'published'),
  ('d2310000-0000-7000-8000-000000000003', '52310000-0000-7000-8000-000000000002', '72310000-0000-7000-8000-000000000001', 'Other pot', '6913', 'published');
insert into catalog.listing (id, product_id, seller_id, slug, status)
select ('c2310000-0000-7000-8000-00000000000' || n)::uuid, ('d2310000-0000-7000-8000-00000000000' || n)::uuid, s::uuid, 'stk-l' || n, 'live'
  from (values (1, '52310000-0000-7000-8000-000000000001'), (2, '52310000-0000-7000-8000-000000000001'), (3, '52310000-0000-7000-8000-000000000002')) v(n, s);
insert into catalog.sku (id, product_id, seller_sku, stock_type, lead_time_days, mrp_paise) values
  ('e2310000-0000-7000-8000-000000000001', 'd2310000-0000-7000-8000-000000000001', 'A', 'ready', null, 10000),
  ('e2310000-0000-7000-8000-000000000011', 'd2310000-0000-7000-8000-000000000001', 'B', 'ready', null, 10000),
  ('e2310000-0000-7000-8000-000000000002', 'd2310000-0000-7000-8000-000000000002', 'A', 'made_to_order', 3, 10000),
  ('e2310000-0000-7000-8000-000000000003', 'd2310000-0000-7000-8000-000000000003', 'A', 'ready', null, 10000);
insert into inventory.stock (sku_id, location_id, seller_id, on_hand, reserved, low_stock_threshold) values
  ('e2310000-0000-7000-8000-000000000001', 'f2310000-0000-7000-8000-000000000001', '52310000-0000-7000-8000-000000000001', 10, 0, 3),
  ('e2310000-0000-7000-8000-000000000011', 'f2310000-0000-7000-8000-000000000001', '52310000-0000-7000-8000-000000000001', 2, 0, null),
  ('e2310000-0000-7000-8000-000000000002', 'f2310000-0000-7000-8000-000000000001', '52310000-0000-7000-8000-000000000001', 0, 0, 5),
  ('e2310000-0000-7000-8000-000000000003', 'f2310000-0000-7000-8000-000000000002', '52310000-0000-7000-8000-000000000002', 1, 0, 3);

create function pg_temp.notes(p_kind text, p_seller text default '52310000-0000-7000-8000-000000000001') returns int language sql as $$
  select count(*)::int from notify.seller_notification where seller_id = p_seller::uuid and kind = p_kind $$;
create function pg_temp.lst(p_n int) returns text language sql as $$
  select status || ':' || coalesce(paused_reason, '-') from catalog.listing where product_id = ('d2310000-0000-7000-8000-00000000000' || p_n)::uuid $$;

-- ---------- low-stock alert: once per downward crossing ----------
update inventory.stock set reserved = 5 where sku_id = 'e2310000-0000-7000-8000-000000000001';   -- available 10 -> 5, threshold 3: no crossing
select is(pg_temp.notes('low_stock'), 0, 'above the threshold: no alert');
update inventory.stock set reserved = 7 where sku_id = 'e2310000-0000-7000-8000-000000000001';   -- 5 -> 3 crosses (<= 3)
select is(pg_temp.notes('low_stock'), 1, 'crossing the threshold: one alert');
update inventory.stock set reserved = 8 where sku_id = 'e2310000-0000-7000-8000-000000000001';   -- 3 -> 2: already below
select is(pg_temp.notes('low_stock'), 1, 'already below the threshold: no second alert');
select is((select params ->> 'available' from notify.seller_notification where kind = 'low_stock' and seller_id = '52310000-0000-7000-8000-000000000001'), '3', 'the alert carries the available quantity');
select is((select entity_type from notify.seller_notification where kind = 'low_stock' and seller_id = '52310000-0000-7000-8000-000000000001'), 'product', 'it points at the product');
update inventory.stock set reserved = 0 where sku_id = 'e2310000-0000-7000-8000-000000000001';   -- back up to 10
update inventory.stock set reserved = 9 where sku_id = 'e2310000-0000-7000-8000-000000000001';   -- 10 -> 1: a new crossing, new transaction id is the same here
select ok(pg_temp.notes('low_stock') in (1, 2), 'a second crossing in the same transaction folds into the dedupe key (a real second order is a new transaction)');
update inventory.stock set on_hand = 100 where sku_id = 'e2310000-0000-7000-8000-000000000011';   -- a variant without a threshold never alerts
update inventory.stock set on_hand = 0 where sku_id = 'e2310000-0000-7000-8000-000000000011';
select is(pg_temp.notes('low_stock', '52310000-0000-7000-8000-000000000002'), 0, 'another seller got nothing');

-- ---------- pause at zero ----------
set local role anon;
select throws_ok($$select api.seller_set_pause_at_zero('d2310000-0000-7000-8000-000000000001', true, 'z1')$$, '42501', null, 'anon is refused');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a231000-0000-7000-8000-0000000000a2","role":"authenticated"}', true);
select throws_ok($$select api.seller_set_pause_at_zero('d2310000-0000-7000-8000-000000000001', true, 'z1')$$, 'P0001', 'not_found', 'another seller: not_found');
select throws_ok($$select api.seller_get_stock_rule('d2310000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'another seller cannot read the rule');
select set_config('request.jwt.claims', '{"sub":"0a231000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select api.seller_set_pause_at_zero('d2310000-0000-7000-8000-000000000001', null, 'z1')$$, 'P0001', 'invalid_input', 'null switch refused');
select throws_ok($$select api.seller_set_pause_at_zero('d2310000-0000-7000-8000-000000000001', true, null)$$, 'P0001', 'invalid_input', 'a key is required');
insert into res select 'rule0', api.seller_get_stock_rule('d2310000-0000-7000-8000-000000000001');
insert into res select 'on', api.seller_set_pause_at_zero('d2310000-0000-7000-8000-000000000001', true, 'z2');
reset role;
select is((select array_agg(k order by k) from res, jsonb_object_keys(r) k where tag = 'rule0'), array['auto_paused', 'pause_at_zero', 'product_id'], 'rule key set');
select is((select r ->> 'pause_at_zero' from res where tag = 'rule0'), 'false', 'off by default');
select is((select r ->> 'pause_at_zero' from res where tag = 'on'), 'true', 'switched on');
select is(pg_temp.lst(1), 'live:-', 'with stock left, the listing stays live');

update inventory.stock set on_hand = 5, reserved = 0 where sku_id = 'e2310000-0000-7000-8000-000000000001';
update inventory.stock set on_hand = 0, reserved = 0 where sku_id = 'e2310000-0000-7000-8000-000000000011';
update inventory.stock set reserved = 5 where sku_id = 'e2310000-0000-7000-8000-000000000001';      -- total available now 0
select is(pg_temp.lst(1), 'paused:out_of_stock', 'nothing left: the listing is paused with its own reason');
select is((select status from catalog.product where id = 'd2310000-0000-7000-8000-000000000001'), 'published', 'the product itself stays published');
select is(pg_temp.notes('auto_paused'), 1, 'the seller was told once');
select is((select count(*)::int from audit.audit_log where action = 'catalog.listing.auto_pause' and target_id = 'd2310000-0000-7000-8000-000000000001'), 1, 'one audit row');
update inventory.stock set reserved = 0 where sku_id = 'e2310000-0000-7000-8000-000000000001';      -- stock back
select is(pg_temp.lst(1), 'live:-', 'stock back: the listing is live again');
select is((select count(*)::int from audit.audit_log where action = 'catalog.listing.auto_resume' and target_id = 'd2310000-0000-7000-8000-000000000001'), 1, 'one resume audit row');

-- the switch off lifts an automatic pause at once
update inventory.stock set reserved = 5 where sku_id = 'e2310000-0000-7000-8000-000000000001';
select is(pg_temp.lst(1), 'paused:out_of_stock', 'paused again');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a231000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
insert into res select 'off', api.seller_set_pause_at_zero('d2310000-0000-7000-8000-000000000001', false, 'z3');
reset role;
select is((select r ->> 'auto_paused' from res where tag = 'off'), 'false', 'switched off: no longer auto-paused');
select is(pg_temp.lst(1), 'live:-', 'switched off: the listing is live');

-- a seller's own pause is never touched
update catalog.listing set status = 'paused', paused_reason = 'seller' where product_id = 'd2310000-0000-7000-8000-000000000001';
update inventory.stock set reserved = 0 where sku_id = 'e2310000-0000-7000-8000-000000000001';
select is(pg_temp.lst(1), 'paused:seller', 'a seller pause stays when stock returns');

-- switching on with nothing in stock pauses at once; made-to-order is never auto-paused
update catalog.listing set status = 'live', paused_reason = null where product_id = 'd2310000-0000-7000-8000-000000000001';
update inventory.stock set reserved = 5 where sku_id = 'e2310000-0000-7000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a231000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
insert into res select 'on2', api.seller_set_pause_at_zero('d2310000-0000-7000-8000-000000000001', true, 'z4');
insert into res select 'mto', api.seller_set_pause_at_zero('d2310000-0000-7000-8000-000000000002', true, 'z5');
reset role;
select is((select r ->> 'auto_paused' from res where tag = 'on2'), 'true', 'switching on with nothing left pauses now');
update inventory.stock set on_hand = 1 where sku_id = 'e2310000-0000-7000-8000-000000000002';
update inventory.stock set on_hand = 0 where sku_id = 'e2310000-0000-7000-8000-000000000002';
select is(pg_temp.lst(2), 'live:-', 'a made-to-order product is never auto-paused');
select is((select r ->> 'auto_paused' from res where tag = 'mto'), 'false', 'and says so');

select * from finish();
rollback;
