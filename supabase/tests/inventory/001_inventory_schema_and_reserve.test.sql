-- pgTAP: inventory schema, stock invariants and the reserve/commit/release/sweep functions (migration 0009).
-- docs/DBSCHEMA.md section 9, docs/05-system-design.md section 21.
--
-- CONCURRENCY NOTE: a single pgTAP session is one transaction on one connection, so it cannot run 500 concurrent
-- reserves. The oversell guarantee under concurrency (DBSCHEMA 9 "500 concurrent reserves on on_hand=10 succeed exactly
-- 10 times", property test P2) belongs to the Testcontainers/fast-check suite. What IS proven here: sequential
-- invariants (conditional UPDATE + CHECK never let available go below 0, exact-fit succeeds, one-over fails), idempotent
-- replay, and the sweeper/commit/release state machine.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- fixtures (as the migrating role) ----------
-- sku A: 10 on hand. sku B: 3 on hand. Both at one location. Ids are fixed so ordering is predictable (A < B).
select is(inventory.receive_stock('a0000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-0000000000c1',
                                  '50000000-0000-7000-8000-000000000001', 10, '00000000-0000-7000-8000-000000000001'),
          10, 'receive_stock creates the stock row and returns on_hand');
select is(inventory.receive_stock('b0000000-0000-7000-8000-00000000000b', 'c0000000-0000-7000-8000-0000000000c1',
                                  '50000000-0000-7000-8000-000000000001', 3, '00000000-0000-7000-8000-000000000001'),
          3, 'second sku received');

-- ---------- structure ----------
select has_schema('inventory', 'schema inventory exists');
select has_table('inventory', t, 'inventory.' || t || ' exists')
  from unnest(array['stock','reservation','stock_movement','capacity_plan','capacity_slot']) as t;

select ok(c.relrowsecurity, c.oid::regclass::text || ' has row level security enabled')
  from pg_class c
 where c.oid in ('inventory.stock'::regclass, 'inventory.reservation'::regclass, 'inventory.stock_movement'::regclass,
                 'inventory.capacity_plan'::regclass, 'inventory.capacity_slot'::regclass);

select col_is_pk('inventory', 'stock', array['sku_id','location_id']::name[], 'stock is keyed by (sku_id, location_id)');
select col_is_unique('inventory', 'reservation', 'idempotency_key', 'reservation.idempotency_key is unique');
select ok(exists (select 1 from pg_indexes where schemaname = 'inventory' and tablename = 'reservation' and indexname = 'reservation_expiry'),
          'the sweeper has its partial index');

-- seller read policies exist on exactly the three tables the spec names; reservation and stock_movement have none
select is((select array_agg(tablename::text order by tablename) from pg_policies
            where schemaname = 'inventory' and policyname = 'seller_reads_own'),
          array['capacity_plan','capacity_slot','stock']::text[], 'seller read policies on stock, capacity_plan, capacity_slot');
select is((select count(*)::int from pg_policies where schemaname = 'inventory' and tablename in ('reservation','stock_movement')),
          0, 'reservation and stock_movement are deny-all for clients');

-- ---------- ownership ----------
select is((select pg_get_userbyid(nspowner)::text from pg_namespace where nspname = 'inventory'), 'r_inventory',
          'schema inventory is owned by r_inventory');
select is((select array_agg(tableowner::text order by tablename) from pg_tables where schemaname = 'inventory'),
          array_fill('r_inventory'::text, array[5]), 'all five inventory tables are owned by r_inventory');
select is((select array_agg(distinct pg_get_userbyid(proowner)::text) from pg_proc
            where pronamespace = 'inventory'::regnamespace),
          array['r_inventory']::text[], 'every inventory function is owned by r_inventory');
select is((select count(*)::int from pg_proc p where pronamespace = 'inventory'::regnamespace and prosecdef
              and not coalesce(p.proconfig @> array['search_path=""'], false)),
          0, 'every SECURITY DEFINER inventory function pins search_path to empty');

-- ---------- function privileges: internal only ----------
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), false, r.rname || ' cannot EXECUTE ' || f.fn)
  from (values ('anon'), ('authenticated'), ('service_role')) r(rname)
 cross join (values
    ('inventory.reserve(text, uuid, jsonb, int)'),
    ('inventory.commit(uuid, uuid)'),
    ('inventory.release(uuid)'),
    ('inventory.sweep_expired_reservations(int)'),
    ('inventory.receive_stock(uuid, uuid, uuid, int, uuid, text, uuid)'),
    ('inventory.adjust_stock(uuid, uuid, int, text, uuid, text, uuid)')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'inventory'::regnamespace and p.prokind = 'f' and a.grantee = 0
              and p.proname <> 'tg_forbid_stock_movement_mutation'),
          0, 'no inventory function is executable by PUBLIC');

-- ---------- clients cannot touch the tables or schema ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-7000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$select 1 from inventory.stock$$, '42501', null, 'authenticated cannot read stock directly');
select throws_ok($$update inventory.stock set on_hand = 999$$, '42501', null, 'authenticated cannot update stock directly');
select throws_ok($$select inventory.reserve('k', null, '[]'::jsonb, 15)$$, '42501', null, 'authenticated cannot call reserve');
reset role;
set local role anon;
select throws_ok($$select 1 from inventory.reservation$$, '42501', null, 'anon cannot read reservations');
reset role;

-- ---------- constraints ----------
select throws_ok($$update inventory.stock set reserved = on_hand + 1 where sku_id = 'b0000000-0000-7000-8000-00000000000b'$$,
                  '23514', null, 'CHECK: reserved cannot exceed on_hand (stock cannot go negative)');
select throws_ok($$update inventory.stock set on_hand = -1 where sku_id = 'b0000000-0000-7000-8000-00000000000b'$$,
                  '23514', null, 'CHECK: on_hand cannot go negative');
select throws_ok($$update inventory.stock set reserved = -1 where sku_id = 'b0000000-0000-7000-8000-00000000000b'$$,
                  '23514', null, 'CHECK: reserved cannot go negative');
select throws_ok($$insert into inventory.reservation (id, sku_id, location_id, qty, status, expires_at, idempotency_key)
                   values (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-0000000000c1',
                           0, 'held', now(), 'bad-qty')$$,
                  '23514', null, 'reservation qty must be > 0');
select throws_ok($$insert into inventory.reservation (id, sku_id, location_id, qty, status, expires_at, idempotency_key)
                   values (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-0000000000c1',
                           1, 'bogus', now(), 'bad-status')$$,
                  '23514', null, 'reservation status is restricted');
select throws_ok($$insert into inventory.reservation (id, sku_id, location_id, qty, status, expires_at, idempotency_key)
                   values (gen_random_uuid(), 'a0000000-0000-7000-8000-00000000000a', 'ffffffff-0000-7000-8000-0000000000ff',
                           1, 'held', now(), 'no-stock-row')$$,
                  '23503', null, 'a reservation must point at an existing stock row');
select throws_ok($$insert into inventory.capacity_slot (seller_id, sku_group, day, capacity, used)
                   values (gen_random_uuid(), 'g', current_date, 5, 6)$$,
                  '23514', null, 'capacity_slot used cannot exceed capacity');
select throws_ok($$insert into inventory.capacity_plan (seller_id, sku_group, default_daily_capacity, horizon_days)
                   values (gen_random_uuid(), 'g', 5, 22)$$,
                  '23514', null, 'capacity_plan horizon is at most 21 days');

-- ---------- reserve: decrements available, creates a held reservation ----------
create temp table _r1 as
  select inventory.reserve('order-1',
    null,
    '[{"sku_id":"b0000000-0000-7000-8000-00000000000b","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":2},
      {"sku_id":"a0000000-0000-7000-8000-00000000000a","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":4}]'::jsonb,
    15) as res;

select is(jsonb_array_length((select res from _r1)), 2, 'reserve returns one reservation per line');
select is((select (res -> 0 ->> 'sku_id') from _r1), 'a0000000-0000-7000-8000-00000000000a',
          'lines are processed in ascending sku_id order regardless of input order');
select is((select reserved from inventory.stock where sku_id = 'a0000000-0000-7000-8000-00000000000a'), 4, 'sku A reserved = 4');
select is((select on_hand - reserved from inventory.stock where sku_id = 'a0000000-0000-7000-8000-00000000000a'), 6, 'sku A available = 6');
select is((select on_hand - reserved from inventory.stock where sku_id = 'b0000000-0000-7000-8000-00000000000b'), 1, 'sku B available = 1');
select is((select count(*)::int from inventory.reservation where idempotency_key like 'order-1:%' and status = 'held'),
          2, 'two held reservations were created');
select ok((select bool_and(expires_at = now() + interval '15 minutes') from inventory.reservation where idempotency_key like 'order-1:%'),
          'hold expires p_hold_minutes after the call (15 passed explicitly; the TTL comes from the caller)');

-- idempotent replay: same key, same lines -> same reservations, stock untouched
select is(inventory.reserve('order-1', null,
    '[{"sku_id":"a0000000-0000-7000-8000-00000000000a","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":4},
      {"sku_id":"b0000000-0000-7000-8000-00000000000b","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":2}]'::jsonb, 15),
  (select res from _r1), 'replaying the same idempotency key returns the same reservations');
select is((select reserved from inventory.stock where sku_id = 'a0000000-0000-7000-8000-00000000000a'), 4, 'replay does not reserve again');
select throws_ok($$select inventory.reserve('order-1', null,
    '[{"sku_id":"a0000000-0000-7000-8000-00000000000a","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":5}]'::jsonb, 15)$$,
  'P0001', 'idempotency_conflict', 'same key with a different qty is rejected');

-- ---------- never below zero ----------
select throws_ok($$select inventory.reserve('order-2', null,
    '[{"sku_id":"b0000000-0000-7000-8000-00000000000b","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":2}]'::jsonb, 15)$$,
  'P0001', 'out_of_stock', 'over-reserving (2 requested, 1 available) raises out_of_stock');
select is((select reserved from inventory.stock where sku_id = 'b0000000-0000-7000-8000-00000000000b'), 2,
          'a failed reserve leaves reserved unchanged');
select throws_ok($$select inventory.reserve('order-3', null,
    '[{"sku_id":"a0000000-0000-7000-8000-00000000000a","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":1},
      {"sku_id":"b0000000-0000-7000-8000-00000000000b","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":9}]'::jsonb, 15)$$,
  'P0001', 'out_of_stock', 'a multi-line reserve with one short line fails as a whole');
select is((select reserved from inventory.stock where sku_id = 'a0000000-0000-7000-8000-00000000000a'), 4,
          'the earlier line of a failed multi-line reserve is rolled back (atomic)');
select lives_ok($$select inventory.reserve('order-4', null,
    '[{"sku_id":"b0000000-0000-7000-8000-00000000000b","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":1}]'::jsonb, 15)$$,
  'reserving exactly the remaining available stock succeeds');
select is((select on_hand - reserved from inventory.stock where sku_id = 'b0000000-0000-7000-8000-00000000000b'), 0, 'available hits exactly 0');
select throws_ok($$select inventory.reserve('order-5', null,
    '[{"sku_id":"b0000000-0000-7000-8000-00000000000b","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":1}]'::jsonb, 15)$$,
  'P0001', 'out_of_stock', 'one more unit than available fails');
select throws_ok($$select inventory.reserve('order-6', null,
    '[{"sku_id":"d0000000-0000-7000-8000-00000000000d","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":1}]'::jsonb, 15)$$,
  'P0001', 'out_of_stock', 'a SKU with no stock row is out_of_stock');

-- input validation
select throws_ok($$select inventory.reserve('', null, '[{"sku_id":"a0000000-0000-7000-8000-00000000000a","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":1}]'::jsonb, 15)$$,
  'P0001', 'invalid_input', 'empty idempotency key rejected');
select throws_ok($$select inventory.reserve('k', null, '[]'::jsonb, 15)$$, 'P0001', 'invalid_input', 'empty item list rejected');
select throws_ok($$select inventory.reserve('k', null, '[{"sku_id":"a0000000-0000-7000-8000-00000000000a","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":1}]'::jsonb, 0)$$,
  'P0001', 'invalid_input', 'a non-positive hold TTL is rejected');
select throws_ok($$select inventory.reserve('k', null, '[{"sku_id":"a0000000-0000-7000-8000-00000000000a","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":0}]'::jsonb, 15)$$,
  'P0001', 'invalid_input', 'qty 0 rejected');
select throws_ok($$select inventory.reserve('k', null,
    '[{"sku_id":"a0000000-0000-7000-8000-00000000000a","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":1},
      {"sku_id":"a0000000-0000-7000-8000-00000000000a","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":1}]'::jsonb, 15)$$,
  'P0001', 'invalid_input', 'duplicate (sku, location) lines rejected');

-- ---------- release restores; double release is an idempotent no-op ----------
create temp table _ids as
  select (e ->> 'sku_id')::uuid as sku_id, (e ->> 'reservation_id')::uuid as rid
    from _r1, jsonb_array_elements(res) e;

select is(inventory.release((select rid from _ids where sku_id = 'a0000000-0000-7000-8000-00000000000a')), true,
          'release of a held reservation returns true');
select is((select reserved from inventory.stock where sku_id = 'a0000000-0000-7000-8000-00000000000a'), 0, 'release restores reserved (A back to 0)');
select is((select status from inventory.reservation where id = (select rid from _ids where sku_id = 'a0000000-0000-7000-8000-00000000000a')),
          'released', 'status = released');
select is(inventory.release((select rid from _ids where sku_id = 'a0000000-0000-7000-8000-00000000000a')), false,
          'double release is an idempotent no-op (false)');
select is((select reserved from inventory.stock where sku_id = 'a0000000-0000-7000-8000-00000000000a'), 0, 'double release does not restore twice');
select throws_ok($$select inventory.release(gen_random_uuid())$$, 'P0001', 'not_found', 'releasing an unknown reservation raises not_found');
select throws_ok($$select inventory.commit((select rid from _ids where sku_id = 'a0000000-0000-7000-8000-00000000000a'))$$,
  'P0001', 'reservation_not_active', 'a released hold cannot be committed');
select throws_ok($$select inventory.reserve('order-1', null,
    '[{"sku_id":"a0000000-0000-7000-8000-00000000000a","location_id":"c0000000-0000-7000-8000-0000000000c1","qty":4}]'::jsonb, 15)$$,
  'P0001', 'reservation_not_active', 'replaying the key of a released reservation is rejected, not silently revived');

-- ---------- commit finalises; double commit is idempotent ----------
select is(inventory.commit((select rid from _ids where sku_id = 'b0000000-0000-7000-8000-00000000000b'),
                           '0d000000-0000-7000-8000-000000000001'), true, 'commit of a held reservation returns true');
select is((select status from inventory.reservation where id = (select rid from _ids where sku_id = 'b0000000-0000-7000-8000-00000000000b')),
          'committed', 'status = committed');
select is((select order_id from inventory.reservation where id = (select rid from _ids where sku_id = 'b0000000-0000-7000-8000-00000000000b')),
          '0d000000-0000-7000-8000-000000000001'::uuid, 'commit attaches the order id when it was null');
select is(inventory.commit((select rid from _ids where sku_id = 'b0000000-0000-7000-8000-00000000000b')), false,
          'double commit is an idempotent no-op (false)');
select throws_ok($$select inventory.commit((select rid from _ids where sku_id = 'b0000000-0000-7000-8000-00000000000b'),
                                           '0d000000-0000-7000-8000-000000000002')$$,
  'P0001', 'idempotency_conflict', 'committing for a different order than the one attached is rejected');
select is((select reserved from inventory.stock where sku_id = 'b0000000-0000-7000-8000-00000000000b'), 3,
          'commit keeps the stock reserved (deduction happens at dispatch)');
select is(inventory.release((select rid from _ids where sku_id = 'b0000000-0000-7000-8000-00000000000b')), true,
          'a committed reservation can still be released (cancel before dispatch)');
select is((select reserved from inventory.stock where sku_id = 'b0000000-0000-7000-8000-00000000000b'), 1,
          'released committed qty (2) is restored: reserved 3 -> 1');

-- ---------- sweeper ----------
-- Fresh stock: sku E, 5 on hand. Two holds: one will be backdated past expiry, one stays live.
do $$
declare v_loc text := 'c0000000-0000-7000-8000-0000000000c1'; v_sku text := 'e0000000-0000-7000-8000-00000000000e';
begin
  perform inventory.receive_stock(v_sku::uuid, v_loc::uuid, '50000000-0000-7000-8000-000000000001', 5,
                                  '00000000-0000-7000-8000-000000000001');
  perform inventory.reserve('sweep-old', null,
    jsonb_build_array(jsonb_build_object('sku_id', v_sku, 'location_id', v_loc, 'qty', 2)), 15);
  perform inventory.reserve('sweep-live', null,
    jsonb_build_array(jsonb_build_object('sku_id', v_sku, 'location_id', v_loc, 'qty', 1)), 15);
  perform inventory.reserve('sweep-committed', null,
    jsonb_build_array(jsonb_build_object('sku_id', v_sku, 'location_id', v_loc, 'qty', 1)), 15);
  perform inventory.commit(id) from inventory.reservation where idempotency_key like 'sweep-committed:%';
end $$;
update inventory.reservation set expires_at = now() - interval '1 minute' where idempotency_key like 'sweep-old:%';
update inventory.reservation set expires_at = now() - interval '1 minute' where idempotency_key like 'sweep-committed:%';

select is((select reserved from inventory.stock where sku_id = 'e0000000-0000-7000-8000-00000000000e'), 4, 'before sweep: 2 + 1 + 1 reserved');
select is(inventory.sweep_expired_reservations(), 1, 'the sweeper expires exactly the one expired HELD reservation');
select is((select status from inventory.reservation where idempotency_key like 'sweep-old:%'), 'expired', 'expired hold is marked expired');
select is((select status from inventory.reservation where idempotency_key like 'sweep-live:%'), 'held', 'an unexpired hold is untouched');
select is((select status from inventory.reservation where idempotency_key like 'sweep-committed:%'), 'committed',
          'a committed reservation past expires_at is never swept');
select is((select reserved from inventory.stock where sku_id = 'e0000000-0000-7000-8000-00000000000e'), 2, 'swept qty (2) returned to available');
select is(inventory.sweep_expired_reservations(), 0, 'the sweeper is idempotent: a second run expires nothing');
select is((select reserved from inventory.stock where sku_id = 'e0000000-0000-7000-8000-00000000000e'), 2, 'second run does not double-restore');
select throws_ok($$select inventory.commit((select id from inventory.reservation where idempotency_key like 'sweep-old:%'))$$,
  'P0001', 'reservation_not_active', 'an expired hold cannot be committed');
select is(inventory.release((select id from inventory.reservation where idempotency_key like 'sweep-old:%')), false,
          'releasing an already-expired hold is a no-op');
select is((select reserved from inventory.stock where sku_id = 'e0000000-0000-7000-8000-00000000000e'), 2, 'release after expiry does not restore twice');

select is((select count(*)::int from cron.job where jobname = 'sweep-expired-reservations' and schedule = '* * * * *'), 1,
          'the sweeper is scheduled every minute');

-- ---------- adjust_stock and the movement ledger ----------
select is(inventory.adjust_stock('a0000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-0000000000c1', -3, 'damage',
                                 '00000000-0000-7000-8000-000000000001'), 7, 'adjust_stock applies a negative delta (10 - 3)');
select throws_ok($$select inventory.adjust_stock('a0000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-0000000000c1', -8, 'adjust_out',
                                 '00000000-0000-7000-8000-000000000001')$$,
  'P0001', 'out_of_stock', 'adjust_stock cannot take on_hand below reserved/zero');
select throws_ok($$select inventory.adjust_stock('a0000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-0000000000c1', 2, 'damage',
                                 '00000000-0000-7000-8000-000000000001')$$,
  'P0001', 'invalid_input', 'a damage adjustment must be negative');
select throws_ok($$select inventory.adjust_stock('a0000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-0000000000c1', 1, 'sale_dispatch',
                                 '00000000-0000-7000-8000-000000000001')$$,
  'P0001', 'invalid_input', 'adjust_stock cannot write sale_dispatch movements');
select throws_ok($$select inventory.adjust_stock('d0000000-0000-7000-8000-00000000000d', 'c0000000-0000-7000-8000-0000000000c1', 1, 'adjust_in',
                                 '00000000-0000-7000-8000-000000000001')$$,
  'P0001', 'not_found', 'adjusting a SKU with no stock row raises not_found');
select throws_ok($$select inventory.receive_stock('a0000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-0000000000c1',
                                 '50000000-0000-7000-8000-0000000000ff', 1, '00000000-0000-7000-8000-000000000001')$$,
  'P0001', 'invalid_input', 'receive_stock for another seller''s existing stock row is rejected');

-- ledger reconciliation: on_hand == sum(delta) for every (sku, location) touched here
select is((select count(*)::int
             from inventory.stock s
             left join (select sku_id, location_id, sum(delta) d from inventory.stock_movement group by 1, 2) m
               using (sku_id, location_id)
            where s.on_hand <> coalesce(m.d, 0)),
          0, 'on_hand equals the sum of stock_movement.delta for every stock row');

-- ---------- stock_movement is append-only ----------
select throws_ok($$update inventory.stock_movement set delta = 99$$, 'P0001', null, 'UPDATE on stock_movement is rejected');
select throws_ok($$delete from inventory.stock_movement$$, 'P0001', null, 'DELETE on stock_movement is rejected');
select throws_ok($$truncate inventory.stock_movement$$, 'P0001', null, 'TRUNCATE on stock_movement is rejected');
select throws_ok($$insert into inventory.stock_movement (sku_id, location_id, delta, reason)
                   values ('a0000000-0000-7000-8000-00000000000a', 'c0000000-0000-7000-8000-0000000000c1', 0, 'correction')$$,
                  '23514', null, 'a zero-delta movement is rejected');

select * from finish();
rollback;
