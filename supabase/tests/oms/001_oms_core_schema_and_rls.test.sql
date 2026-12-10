-- pgTAP: oms core (migration 0011): order / order_item snapshot, shipment family, partitioned shipment_event,
-- cancellation, transition table (DDL only), saga bookkeeping, ownership, RLS and privileges.
-- Spec: docs/DBSCHEMA.md 11.1-11.3, 11.5, 11.6 and the 11 invariants that apply to these tables.
-- Fixtures are inserted inside the test transaction and rolled back. The transition table is created EMPTY by 0011
-- (seeded by 0014), so this test neither asserts it is empty nor depends on its contents.
--
-- Not covered here (later migrations): oms.transition seed, guards (11.4), owner RPCs (illegal_transition, stale_version,
-- place_order intra-state lock, discount allocation sum), api.can_see_shipment.
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure, partitioning, ownership, RLS, privileges
-- ============================================================================
select has_schema('oms', 'schema oms exists');
select has_table('oms', t, 'oms.' || t || ' exists')
  from unnest(array['transition','order','order_item','shipment','shipment_item','shipment_event',
                    'cancellation','saga','saga_step_log']) as t;

select is_partitioned('oms', 'shipment_event', 'shipment_event is partitioned');
select cmp_ok((select count(*)::int from pg_inherits where inhparent = 'oms.shipment_event'::regclass), '>=', 2,
              'shipment_event has a default plus at least one dated partition');
select is((select count(*)::int from partman.part_config
            where parent_table = 'oms.shipment_event'
              and retention_keep_table and retention is null and premake = 3
              and partition_interval::interval = interval '1 month'), 1,
          'shipment_event is managed by pg_partman: monthly, premake 3, partitions never dropped');
select ok(exists (
  select 1 from pg_inherits i join pg_class c on c.oid = i.inhrelid
   where i.inhparent = 'oms.shipment_event'::regclass
     and pg_get_expr(c.relpartbound, c.oid) <> 'DEFAULT'
     and pg_get_expr(c.relpartbound, c.oid) ~ 'FOR VALUES FROM'
     and now() >= (regexp_match(pg_get_expr(c.relpartbound, c.oid), 'FROM \(''([^'']+)''\)'))[1]::timestamptz
     and now() <  (regexp_match(pg_get_expr(c.relpartbound, c.oid), 'TO \(''([^'']+)''\)'))[1]::timestamptz),
  'a shipment_event partition covers the current month');
select is((select count(*)::int from pg_inherits i join pg_class c on c.oid = i.inhrelid
            where i.inhparent = 'oms.shipment_event'::regclass and pg_get_userbyid(c.relowner) <> 'r_oms'), 0,
          'every shipment_event partition is owned by r_oms');
select is((select pg_get_partkeydef('oms.shipment_event'::regclass)), 'RANGE (occurred_at)', 'shipment_event is range-partitioned on occurred_at');

-- RLS on every table (partitioned parent included)
select ok(c.relrowsecurity, c.oid::regclass::text || ' has row level security enabled')
  from pg_class c
 where c.oid in ('oms.transition'::regclass, 'oms."order"'::regclass, 'oms.order_item'::regclass, 'oms.shipment'::regclass,
                 'oms.shipment_item'::regclass, 'oms.shipment_event'::regclass, 'oms.cancellation'::regclass,
                 'oms.saga'::regclass, 'oms.saga_step_log'::regclass);

-- the policies the spec defines, and nothing more
select policies_are('oms', 'order', array['customer_reads_own_order']::name[], 'order: only the customer-owner policy');
select policies_are('oms', 'shipment', array['seller_reads_own_shipment','staff_reads_shipment']::name[], 'shipment: seller + staff read policies');
select policies_are('oms', 'order_item', array['seller_reads_own_order_item','staff_reads_order_item']::name[], 'order_item: seller + staff read policies');
select policies_are('oms', 'shipment_item', array['staff_reads_shipment_item']::name[], 'shipment_item: staff read policy only (seller path waits for api.can_see_shipment)');
select policies_are('oms', 'shipment_event', array['staff_reads_shipment_event']::name[], 'shipment_event: staff read policy only (seller path waits for api.can_see_shipment)');
select policies_are('oms', 'cancellation', array[]::name[], 'cancellation: no client policy');
select policies_are('oms', 'transition', array[]::name[], 'transition: no client policy');
select policies_are('oms', 'saga', array[]::name[], 'saga: no client policy');
select policies_are('oms', 'saga_step_log', array[]::name[], 'saga_step_log: no client policy');
select is((select count(*)::int from pg_policies where schemaname = 'oms' and cmd <> 'SELECT'), 0, 'every oms policy is SELECT only');
select is((select count(*)::int from pg_policies where schemaname = 'oms' and 'authenticated' <> all (roles::text[])), 0,
          'every oms policy is for authenticated only (never anon)');
-- the corrected seller policy form (conflict C-18) and the auth.uid() initplan form
select ok((select qual from pg_policies where schemaname = 'oms' and tablename = 'shipment' and policyname = 'seller_reads_own_shipment')
          like '%COALESCE%current_seller_ids%', 'seller policy uses the coalesce(...) array form');
select ok((select qual from pg_policies where schemaname = 'oms' and tablename = 'order' and policyname = 'customer_reads_own_order')
          like '%SELECT auth.uid()%', 'customer policy uses (select auth.uid())');

-- ownership
select is(pg_get_userbyid(nspowner), 'r_oms'::name, 'schema oms is owned by r_oms') from pg_namespace where nspname = 'oms';
select is(pg_get_userbyid(c.relowner), 'r_oms'::name, c.oid::regclass::text || ' is owned by r_oms')
  from pg_class c
 where c.oid in ('oms.transition'::regclass, 'oms."order"'::regclass, 'oms.order_item'::regclass, 'oms.shipment'::regclass,
                 'oms.shipment_item'::regclass, 'oms.shipment_event'::regclass, 'oms.cancellation'::regclass,
                 'oms.saga'::regclass, 'oms.saga_step_log'::regclass);
select is(pg_get_userbyid(p.proowner), 'r_oms'::name, p.oid::regprocedure::text || ' is owned by r_oms')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'oms' and p.prokind = 'f';
select ok(exists (select 1 from unnest(p.proconfig) cfg where cfg like 'search_path=%'), p.oid::regprocedure::text || ' pins search_path')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'oms' and p.prokind = 'f';
select ok(p.proacl is not null and not exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0),
          p.oid::regprocedure::text || ' is not executable by PUBLIC')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'oms' and p.prokind = 'f';

-- module isolation (rule 3.2): r_oms owns oms and cannot reach other modules' schemas
select is(has_schema_privilege('r_oms', s, 'USAGE'), false, 'r_oms has no USAGE on schema ' || s)
  from unnest(array['ledger', 'catalog', 'auth']) as s;

-- clients: no schema usage, no table privileges (parent and every partition), no sequence privileges
select is(has_schema_privilege(r, 'oms', 'USAGE'), false, r || ' has no USAGE on schema oms')
  from unnest(array['anon', 'authenticated', 'service_role']) as r;
select is(has_table_privilege(r, t, p), false, r || ' cannot ' || p || ' ' || t)
  from unnest(array['anon', 'authenticated', 'service_role']) as r,
       unnest(array['oms.transition','oms."order"','oms.order_item','oms.shipment','oms.shipment_item','oms.shipment_event',
                    'oms.cancellation','oms.saga','oms.saga_step_log']) as t,
       unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) as p;
select is((select count(*)::int
             from pg_inherits i
            where i.inhparent = 'oms.shipment_event'::regclass
              and (has_table_privilege('anon', i.inhrelid, 'SELECT') or has_table_privilege('authenticated', i.inhrelid, 'SELECT')
                   or has_table_privilege('service_role', i.inhrelid, 'SELECT')
                   or has_table_privilege('anon', i.inhrelid, 'INSERT') or has_table_privilege('authenticated', i.inhrelid, 'INSERT'))),
          0, 'no client privilege on any shipment_event partition');
select is(has_sequence_privilege(r, 'oms.shipment_event_id_seq', 'USAGE'), false, r || ' cannot use the shipment_event id sequence')
  from unnest(array['anon', 'authenticated', 'service_role']) as r;
select is(has_function_privilege(r, 'oms.tg_forbid_mutation()', 'EXECUTE'), false, r || ' cannot execute oms.tg_forbid_mutation')
  from unnest(array['anon', 'authenticated', 'service_role']) as r;

-- triggers: order_item guards, and the shipment_event row trigger exists on the parent AND on every partition
select ok(exists (select 1 from pg_trigger t where t.tgrelid = ('oms.' || v.t)::regclass and t.tgname = v.n and not t.tgisinternal), v.d)
  from (values
    ('order_item', 'order_item_immutable', 'order_item has its immutability trigger'),
    ('order_item', 'order_item_no_truncate', 'order_item has its no-truncate trigger'),
    ('shipment_event', 'shipment_event_append_only', 'shipment_event has its append-only trigger'),
    ('shipment_event', 'shipment_event_no_truncate', 'shipment_event has its no-truncate trigger')
  ) as v(t, n, d);
select is((select count(*)::int from pg_inherits i
            where i.inhparent = 'oms.shipment_event'::regclass
              and not exists (select 1 from pg_trigger t where t.tgrelid = i.inhrelid and t.tgname = 'shipment_event_append_only')),
          0, 'append-only trigger is present on every shipment_event partition');

-- indexes the spec asks for (unique business keys, partial hot lists, RLS and FK columns)
select ok(exists (select 1 from pg_index x join pg_class t on t.oid = x.indrelid
                   where t.oid = 'oms."order"'::regclass and x.indisunique
                     and (select array_agg(a.attname::text) from pg_attribute a where a.attrelid = t.oid and a.attnum = any (x.indkey)) = array['order_no']),
          'order_no is UNIQUE');
select ok(exists (select 1 from pg_index x join pg_class t on t.oid = x.indrelid
                   where t.oid = 'oms."order"'::regclass and x.indisunique
                     and (select array_agg(a.attname::text) from pg_attribute a where a.attrelid = t.oid and a.attnum = any (x.indkey)) = array['placed_idem_key']),
          'placed_idem_key is UNIQUE');
select ok(exists (select 1 from pg_indexes i where i.schemaname = 'oms' and i.tablename = v.t and i.indexname = v.n), v.d)
  from (values
    ('order', 'order_customer_idx', 'order has the (customer_id, placed_at desc) index'),
    ('order', 'order_pending_expiry_idx', 'order has the pending-expiry partial index'),
    ('order_item', 'order_item_seller_idx', 'order_item has the seller index (RLS column)'),
    ('shipment', 'shipment_seller_idx', 'shipment has the seller index (RLS column)'),
    ('shipment', 'shipment_seller_open_idx', 'shipment has the seller open-list partial index'),
    ('shipment', 'shipment_order_idx', 'shipment has the order_id FK index'),
    ('shipment', 'shipment_eligibility_idx', 'shipment has the eligibility partial index'),
    ('shipment', 'shipment_cod_open_idx', 'shipment has the COD exposure partial index'),
    ('shipment_item', 'shipment_item_order_item_idx', 'shipment_item has the order_item_id FK index'),
    ('shipment_event', 'shipment_event_shipment_idx', 'shipment_event has the (shipment_id, occurred_at desc) index'),
    ('shipment_event', 'shipment_event_brin', 'shipment_event has the BRIN index on occurred_at'),
    ('saga', 'saga_due_idx', 'saga has the due partial index'),
    ('saga', 'saga_deadline_idx', 'saga has the deadline partial index'),
    ('saga_step_log', 'saga_step_log_saga_idx', 'saga_step_log has the (saga_id, id) index')
  ) as v(t, n, d);
select ok((select pg_get_indexdef(indexrelid) from pg_index where indexrelid = 'oms.order_pending_expiry_idx'::regclass) like '%WHERE%pending_payment%',
          'the expiry index is partial on pending_payment');

-- no cross-schema FK (rule 3.2): every FK from an oms table points at an oms table
select is((select count(*)::int from pg_constraint c join pg_class t on t.oid = c.conrelid join pg_namespace n on n.oid = t.relnamespace
             join pg_class rt on rt.oid = c.confrelid join pg_namespace rn on rn.oid = rt.relnamespace
            where c.contype = 'f' and n.nspname = 'oms' and rn.nspname <> 'oms'), 0, 'no oms foreign key leaves the oms schema');
select is((select count(*)::int from pg_constraint c join pg_class t on t.oid = c.conrelid join pg_namespace n on n.oid = t.relnamespace
            where c.contype = 'f' and n.nspname = 'oms' and c.confdeltype <> 'r'), 0, 'every oms foreign key is ON DELETE RESTRICT');

-- ============================================================================
-- B. Fixture helpers (temp functions, rolled back with the transaction)
-- ============================================================================
create function pg_temp.ins_order(
  p_id uuid, p_no text, p_cust uuid, p_status text, p_pm text,
  p_items bigint, p_disc bigint, p_del bigint, p_cod bigint, p_round bigint, p_grand bigint, p_key text
) returns void language sql as $$
  insert into oms."order" (id, order_no, customer_id, status, payment_method, place_of_supply_state, ship_to,
                           items_total_paise, discount_paise, delivery_fee_paise, cod_fee_paise, round_off_paise, grand_total_paise,
                           fee_config_snapshot, placed_idem_key, expires_at)
  values (p_id, p_no, p_cust, p_status, p_pm, '07', '{"line1":"pgtap"}', p_items, p_disc, p_del, p_cod, p_round, p_grand,
          '{}', p_key, now() + interval '15 minutes')
$$;

create function pg_temp.ins_item(
  p_id uuid, p_order uuid, p_line int, p_seller uuid,
  p_qty int default 1, p_segment text default 'A', p_gst int default 1800,
  p_cgst bigint default 0, p_sgst bigint default 0, p_igst bigint default 0,
  p_comm int default 800, p_stock text default 'ready', p_mode text default 'SELF', p_unit bigint default 1000
) returns void language sql as $$
  insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot,
                              seller_legal_name, seller_tax_id, tax_segment, hsn, gst_rate_bps, place_of_supply_state,
                              mrp_paise, unit_price_paise, taxable_value_paise, cgst_paise, sgst_paise, igst_paise,
                              line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version,
                              stock_type, return_policy, delivery_mode)
  values (p_id, p_order, p_line::smallint, p_seller, gen_random_uuid(), gen_random_uuid(), p_qty, '{"en":"Item","hi":"Item"}',
          'pgtap seller', '07AAAAA0000A1Z5', p_segment, '6911', p_gst, '07',
          p_unit, p_unit, p_unit * p_qty, p_cgst, p_sgst, p_igst,
          p_unit * p_qty, p_comm, 1, 'v1',
          p_stock, '{"window_days":7,"returnable":true,"reasons":[]}', p_mode)
$$;

create function pg_temp.ins_shipment(
  p_id uuid, p_order uuid, p_seller uuid,
  p_mode text default 'SELF', p_status text default 'pending_payment', p_pm text default 'prepaid', p_cod bigint default 0
) returns void language sql as $$
  insert into oms.shipment (id, order_id, seller_id, delivery_mode, status, payment_method, cod_amount_paise)
  values (p_id, p_order, p_seller, p_mode, p_status, p_pm, p_cod)
$$;

-- ============================================================================
-- C. oms.order constraints
-- ============================================================================
select lives_ok($$select pg_temp.ins_order('01000000-0000-7000-8000-000000000001', 'PGT-C1', 'c1000000-0000-7000-8000-0000000000c1',
  'pending_payment', 'prepaid', 1000, 0, 0, 0, 0, 1000, 'pgt:place:c1:1')$$, 'C. a plain prepaid order is accepted');
select lives_ok($$select pg_temp.ins_order('01000000-0000-7000-8000-000000000002', 'PGT-C2', 'c2000000-0000-7000-8000-0000000000c2',
  'confirmed', 'cod', 1000, 100, 50, 20, -3, 967, 'pgt:place:c2:1')$$,
  'C. grand_total = items - discount + delivery + cod_fee + round_off (1000-100+50+20-3 = 967) is accepted, round_off may be negative');
select is((select status from oms."order" where id = '01000000-0000-7000-8000-000000000001'), 'pending_payment',
          'C. a new order defaults to pending_payment');
select is((select version from oms."order" where id = '01000000-0000-7000-8000-000000000001'), 0, 'C. a new order has version 0');

select throws_ok($$select pg_temp.ins_order('01000000-0000-7000-8000-000000000003', 'PGT-C3', 'c1000000-0000-7000-8000-0000000000c1',
  'confirmed', 'prepaid', 1000, 100, 50, 20, -3, 968, 'pgt:place:c3:1')$$,
  '23514', null, 'C. grand_total off by one paise is rejected (total identity)');
select throws_ok($$select pg_temp.ins_order('01000000-0000-7000-8000-000000000004', 'PGT-C4', 'c1000000-0000-7000-8000-0000000000c1',
  'confirmed', 'prepaid', 1000, 0, 0, 0, 0, 1001, 'pgt:place:c4:1')$$,
  '23514', null, 'C. grand_total above the components is rejected');
select throws_ok($$select pg_temp.ins_order('01000000-0000-7000-8000-000000000005', 'PGT-C5', 'c1000000-0000-7000-8000-0000000000c1',
  'shipped', 'prepaid', 1000, 0, 0, 0, 0, 1000, 'pgt:place:c5:1')$$,
  '23514', null, 'C. an order status outside the 11.2 list is rejected');
select throws_ok($$select pg_temp.ins_order('01000000-0000-7000-8000-000000000006', 'PGT-C6', 'c1000000-0000-7000-8000-0000000000c1',
  'confirmed', 'upi', 1000, 0, 0, 0, 0, 1000, 'pgt:place:c6:1')$$,
  '23514', null, 'C. payment_method is prepaid or cod');
select throws_ok($$select pg_temp.ins_order('01000000-0000-7000-8000-000000000007', 'PGT-C7', 'c1000000-0000-7000-8000-0000000000c1',
  'confirmed', 'prepaid', -1, 0, 0, 0, 1, 0, 'pgt:place:c7:1')$$,
  '23514', null, 'C. negative items_total is rejected');
select throws_ok($$select pg_temp.ins_order('01000000-0000-7000-8000-000000000008', 'PGT-C8', 'c1000000-0000-7000-8000-0000000000c1',
  'confirmed', 'prepaid', 1000, -10, 0, 0, 10, 1000, 'pgt:place:c8:1')$$,
  '23514', null, 'C. negative discount is rejected');
select throws_ok($$select pg_temp.ins_order('01000000-0000-7000-8000-000000000009', 'PGT-C9', 'c1000000-0000-7000-8000-0000000000c1',
  'confirmed', 'prepaid', 0, 100, 0, 0, 0, -100, 'pgt:place:c9:1')$$,
  '23514', null, 'C. negative grand_total is rejected');
select throws_ok($$select pg_temp.ins_order('01000000-0000-7000-8000-00000000000a', 'PGT-C1', 'c1000000-0000-7000-8000-0000000000c1',
  'confirmed', 'prepaid', 1000, 0, 0, 0, 0, 1000, 'pgt:place:c10:1')$$,
  '23505', null, 'C. a duplicate order_no is rejected');
select throws_ok($$select pg_temp.ins_order('01000000-0000-7000-8000-00000000000b', 'PGT-C11', 'c1000000-0000-7000-8000-0000000000c1',
  'confirmed', 'prepaid', 1000, 0, 0, 0, 0, 1000, 'pgt:place:c1:1')$$,
  '23505', null, 'C. a duplicate placed_idem_key is rejected (one order per cart version)');
select throws_ok($$select pg_temp.ins_order('01000000-0000-7000-8000-000000000001', 'PGT-C12', 'c1000000-0000-7000-8000-0000000000c1',
  'confirmed', 'prepaid', 1000, 0, 0, 0, 0, 1000, 'pgt:place:c12:1')$$,
  '23505', null, 'C. a duplicate order id is rejected');
select throws_ok($$insert into oms."order" (id, order_no, customer_id, payment_method, place_of_supply_state, ship_to,
    items_total_paise, grand_total_paise, fee_config_snapshot, placed_idem_key)
  values ('01000000-0000-7000-8000-00000000000c', 'PGT-C13', 'c1000000-0000-7000-8000-0000000000c1', 'prepaid', '07', '{}',
    0, 0, '{}', 'pgt:place:c13:1')$$,
  '23502', null, 'C. expires_at is required');
select throws_ok($$insert into oms."order" (id, order_no, customer_id, payment_method, place_of_supply_state, ship_to,
    items_total_paise, grand_total_paise, placed_idem_key, expires_at)
  values ('01000000-0000-7000-8000-00000000000d', 'PGT-C14', 'c1000000-0000-7000-8000-0000000000c1', 'prepaid', '07', '{}',
    0, 0, 'pgt:place:c14:1', now())$$,
  '23502', null, 'C. the fee_config_snapshot is required');
select lives_ok($$select pg_temp.ins_order(('01000000-0000-7000-8000-0000000001' || lpad(to_hex(q.n), 2, '0'))::uuid, 'PGT-S' || q.s,
    'c3000000-0000-7000-8000-0000000000c3', q.s, 'prepaid', 0, 0, 0, 0, 0, 0, 'pgt:place:status:' || q.s)
  from (select u.s, row_number() over () as n from unnest(array['pending_payment','payment_failed','payment_expired','confirmed',
    'cancelled','cancelled_late_capture','closed']) as u(s)) q$$, 'C. all seven listed order statuses are accepted');
select is((select count(*)::int from oms."order" where customer_id = 'c3000000-0000-7000-8000-0000000000c3'), 7, 'C. seven orders were stored for customer 3');

-- ============================================================================
-- D. oms.order_item: constraints and immutable snapshot
-- ============================================================================
select lives_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-000000000001', '01000000-0000-7000-8000-000000000001', 1,
  'a1000000-0000-7000-8000-0000000000a1')$$, 'D. a valid order item is accepted');
select lives_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-000000000002', '01000000-0000-7000-8000-000000000001', 2,
  'a1000000-0000-7000-8000-0000000000a1', 2, 'A', 1800, 0, 0, 180)$$, 'D. a segment A item with IGST only is accepted');
select lives_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-000000000003', '01000000-0000-7000-8000-000000000002', 1,
  'a2000000-0000-7000-8000-0000000000a2', 1, 'B', 500, 12, 12, 0)$$, 'D. a segment B item with CGST + SGST is accepted');
select lives_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-000000000004', '01000000-0000-7000-8000-000000000002', 2,
  'a2000000-0000-7000-8000-0000000000a2', 1, 'C', 0, 0, 0, 0, 100, 'made_to_order', 'COURIER')$$,
  'D. segment C, zero GST, made_to_order, COURIER is accepted');
select is((select sku_attributes from oms.order_item where id = '02000000-0000-7000-8000-000000000001'), '{}'::jsonb, 'D. sku_attributes defaults to {}');
select is((select customisation_values from oms.order_item where id = '02000000-0000-7000-8000-000000000001'), '{}'::jsonb, 'D. customisation_values defaults to {}');

select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-000000000011', '01000000-0000-7000-8000-000000000001', 3,
  'a1000000-0000-7000-8000-0000000000a1', 0)$$, '23514', null, 'D. qty = 0 is rejected');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-000000000012', '01000000-0000-7000-8000-000000000001', 3,
  'a1000000-0000-7000-8000-0000000000a1', -1)$$, '23514', null, 'D. negative qty is rejected');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-000000000013', '01000000-0000-7000-8000-000000000001', 3,
  'a1000000-0000-7000-8000-0000000000a1', 1, 'D')$$, '23514', null, 'D. tax_segment outside A/B/C is rejected');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-000000000014', '01000000-0000-7000-8000-000000000001', 3,
  'a1000000-0000-7000-8000-0000000000a1', 1, 'A', 2801)$$, '23514', null, 'D. gst_rate_bps above 2800 is rejected');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-000000000015', '01000000-0000-7000-8000-000000000001', 3,
  'a1000000-0000-7000-8000-0000000000a1', 1, 'A', -1)$$, '23514', null, 'D. negative gst_rate_bps is rejected');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-000000000016', '01000000-0000-7000-8000-000000000001', 3,
  'a1000000-0000-7000-8000-0000000000a1', 1, 'A', 1800, 90, 90, 180)$$, '23514', null, 'D. IGST together with CGST/SGST is rejected');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-000000000017', '01000000-0000-7000-8000-000000000001', 3,
  'a1000000-0000-7000-8000-0000000000a1', 1, 'B', 500, 0, 0, 50)$$, '23514', null, 'D. segment B with IGST is rejected (intra-state only)');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-000000000018', '01000000-0000-7000-8000-000000000001', 3,
  'a1000000-0000-7000-8000-0000000000a1', 1, 'C', 0, 0, 0, 10)$$, '23514', null, 'D. segment C with IGST is rejected (intra-state only)');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-000000000019', '01000000-0000-7000-8000-000000000001', 3,
  'a1000000-0000-7000-8000-0000000000a1', 1, 'A', 1800, -1)$$, '23514', null, 'D. negative CGST is rejected');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-00000000001a', '01000000-0000-7000-8000-000000000001', 3,
  'a1000000-0000-7000-8000-0000000000a1', 1, 'A', 1800, 0, 0, 0, 5001)$$, '23514', null, 'D. commission above 5000 bps is rejected');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-00000000001b', '01000000-0000-7000-8000-000000000001', 3,
  'a1000000-0000-7000-8000-0000000000a1', 1, 'A', 1800, 0, 0, 0, -1)$$, '23514', null, 'D. negative commission is rejected');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-00000000001c', '01000000-0000-7000-8000-000000000001', 3,
  'a1000000-0000-7000-8000-0000000000a1', 1, 'A', 1800, 0, 0, 0, 800, 'consignment')$$, '23514', null, 'D. stock_type outside the list is rejected');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-00000000001d', '01000000-0000-7000-8000-000000000001', 3,
  'a1000000-0000-7000-8000-0000000000a1', 1, 'A', 1800, 0, 0, 0, 800, 'ready', 'DRONE')$$, '23514', null, 'D. delivery_mode outside the list is rejected');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-00000000001e', '01000000-0000-7000-8000-000000000001', 1,
  'a1000000-0000-7000-8000-0000000000a1')$$, '23505', null, 'D. a duplicate (order_id, line_no) is rejected');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-00000000001f', '01000000-0000-7000-8000-0000000000ff', 1,
  'a1000000-0000-7000-8000-0000000000a1')$$, '23503', null, 'D. an item must reference an existing order (intra-module FK)');
select throws_ok($$select pg_temp.ins_item('02000000-0000-7000-8000-000000000020', '01000000-0000-7000-8000-000000000001', 3,
  'a1000000-0000-7000-8000-0000000000a1', 1, 'A', 1800, 0, 0, 0, 800, 'ready', 'SELF', -5)$$, '23514', null, 'D. negative unit price is rejected');
select lives_ok($$insert into oms.order_item (id, order_id, line_no, seller_id, product_id, sku_id, qty, title_snapshot,
    seller_legal_name, seller_tax_id, tax_segment, hsn, gst_rate_bps, place_of_supply_state, mrp_paise, unit_price_paise,
    taxable_value_paise, line_total_paise, commission_rate_bps, commission_rate_id, fee_config_version, stock_type,
    return_policy, delivery_mode)
  values ('02000000-0000-7000-8000-000000000021', '01000000-0000-7000-8000-000000000001', 9, 'a1000000-0000-7000-8000-0000000000a1',
    gen_random_uuid(), gen_random_uuid(), 1, '{}', 'x', 'y', 'A', '6911', 0, '07', 0, 0, 0, 0, 0, 7, 'v1', 'ready', '{}', 'SELF')$$,
  'D. zero-valued money columns and a null hsn_rate_id / lead_time_days / promise_at are accepted');

-- immutable snapshot: UPDATE and DELETE always raise, even for the table owner
select throws_like($$update oms.order_item set unit_price_paise = unit_price_paise + 1
  where id = '02000000-0000-7000-8000-000000000001'$$, 'append_only%', 'D. UPDATE on an order_item snapshot row is rejected');
select throws_like($$update oms.order_item set hsn = '0000' where order_id = '01000000-0000-7000-8000-000000000001'$$,
  'append_only%', 'D. UPDATE of the tax snapshot is rejected');
select throws_like($$update oms.order_item set seller_id = seller_id where id = '02000000-0000-7000-8000-000000000001'$$,
  'append_only%', 'D. even a no-op UPDATE is rejected');
select throws_like($$delete from oms.order_item where id = '02000000-0000-7000-8000-000000000001'$$,
  'append_only%', 'D. DELETE on an order_item snapshot row is rejected');
select throws_like($$delete from oms.order_item$$, 'append_only%', 'D. a table-wide DELETE on order_item is rejected');
select is((select count(*)::int from oms.order_item where id = '02000000-0000-7000-8000-000000000001'), 1,
          'D. the snapshot row is still there after the rejected writes');
select is((select unit_price_paise from oms.order_item where id = '02000000-0000-7000-8000-000000000001'), 1000::bigint,
          'D. and unchanged');
-- no deferred triggers exist in oms, but flush anyway so nothing pending can mask the TRUNCATE trigger
set constraints all immediate;
select throws_like($$truncate oms.order_item cascade$$, 'append_only%', 'D. TRUNCATE order_item is rejected');
set constraints all deferred;

-- ============================================================================
-- E. oms.shipment, shipment_item, cancellation
-- ============================================================================
select lives_ok($$select pg_temp.ins_shipment('03000000-0000-7000-8000-000000000001', '01000000-0000-7000-8000-000000000001',
  'a1000000-0000-7000-8000-0000000000a1')$$, 'E. a prepaid shipment with defaults is accepted');
select lives_ok($$select pg_temp.ins_shipment('03000000-0000-7000-8000-000000000002', '01000000-0000-7000-8000-000000000002',
  'a2000000-0000-7000-8000-0000000000a2', 'COURIER', 'confirmed', 'cod', 96700)$$, 'E. a COD shipment with an amount to collect is accepted');
select lives_ok($$select pg_temp.ins_shipment('03000000-0000-7000-8000-000000000003', '01000000-0000-7000-8000-000000000002',
  'a2000000-0000-7000-8000-0000000000a2', 'PICKUP', 'ready_for_pickup')$$, 'E. a PICKUP shipment is accepted');
select is((select status from oms.shipment where id = '03000000-0000-7000-8000-000000000001'), 'pending_payment', 'E. a new shipment defaults to pending_payment');
select is((select version from oms.shipment where id = '03000000-0000-7000-8000-000000000001'), 0, 'E. a new shipment has version 0');
select is((select cod_amount_paise from oms.shipment where id = '03000000-0000-7000-8000-000000000001'), 0::bigint, 'E. cod_amount defaults to 0');

select lives_ok($$select pg_temp.ins_shipment(('03000000-0000-7000-8000-0000000001' || lpad(to_hex(q.n), 2, '0'))::uuid,
    '01000000-0000-7000-8000-000000000001', 'a1000000-0000-7000-8000-0000000000a1', 'SELF', q.s)
  from (select u.s, row_number() over () as n from unnest(array['pending_payment','payment_failed','confirmed','seller_accepted','in_production',
    'ready','packed','out_for_delivery','partner_booked','partner_assigned','partner_unavailable','mode_changed','ready_for_pickup',
    'picked_up_by_customer','pickup_expired','ready_to_ship','picked_up','in_transit','delivered','delivery_failed','returned_to_seller',
    'rto_initiated','rto_in_transit','rto_received','rto_delivered','cancelled','capacity_rejected','lost_in_transit','damaged_in_transit',
    'delivered_disputed','settlement_eligible']) as u(s)) q where q.n > 1$$,
  'E. every one of the 31 listed shipment statuses is accepted');
select is((select count(*)::int from oms.shipment where order_id = '01000000-0000-7000-8000-000000000001'), 31,
          'E. that makes 31 shipments on order 1 (1 default + 30 more statuses)');

select throws_ok($$select pg_temp.ins_shipment('03000000-0000-7000-8000-000000000011', '01000000-0000-7000-8000-000000000001',
  'a1000000-0000-7000-8000-0000000000a1', 'SELF', 'shipped')$$, '23514', null, 'E. a shipment status outside the list is rejected');
select throws_ok($$select pg_temp.ins_shipment('03000000-0000-7000-8000-000000000012', '01000000-0000-7000-8000-000000000001',
  'a1000000-0000-7000-8000-0000000000a1', 'SELF', 'return_requested')$$, '23514', null, 'E. a return-machine state is not a shipment status');
select throws_ok($$select pg_temp.ins_shipment('03000000-0000-7000-8000-000000000013', '01000000-0000-7000-8000-000000000001',
  'a1000000-0000-7000-8000-0000000000a1', 'DRONE')$$, '23514', null, 'E. a delivery mode outside the list is rejected');
select throws_ok($$select pg_temp.ins_shipment('03000000-0000-7000-8000-000000000014', '01000000-0000-7000-8000-000000000001',
  'a1000000-0000-7000-8000-0000000000a1', 'SELF', 'confirmed', 'wallet')$$, '23514', null, 'E. payment_method is prepaid or cod');
select throws_ok($$select pg_temp.ins_shipment('03000000-0000-7000-8000-000000000015', '01000000-0000-7000-8000-000000000001',
  'a1000000-0000-7000-8000-0000000000a1', 'SELF', 'confirmed', 'cod', 0)$$, '23514', null, 'E. a COD shipment with nothing to collect is rejected');
select throws_ok($$select pg_temp.ins_shipment('03000000-0000-7000-8000-000000000016', '01000000-0000-7000-8000-000000000001',
  'a1000000-0000-7000-8000-0000000000a1', 'SELF', 'confirmed', 'prepaid', -1)$$, '23514', null, 'E. a negative cod_amount is rejected');
select throws_ok($$select pg_temp.ins_shipment('03000000-0000-7000-8000-000000000017', '01000000-0000-7000-8000-0000000000ff',
  'a1000000-0000-7000-8000-0000000000a1')$$, '23503', null, 'E. a shipment must reference an existing order');

-- shipment_item
select lives_ok($$insert into oms.shipment_item (shipment_id, order_item_id, qty)
  values ('03000000-0000-7000-8000-000000000001', '02000000-0000-7000-8000-000000000001', 1)$$, 'E. a shipment item is accepted');
select throws_ok($$insert into oms.shipment_item (shipment_id, order_item_id, qty)
  values ('03000000-0000-7000-8000-000000000001', '02000000-0000-7000-8000-000000000001', 1)$$,
  '23505', null, 'E. the same order item cannot be added twice to a shipment');
select throws_ok($$insert into oms.shipment_item (shipment_id, order_item_id, qty)
  values ('03000000-0000-7000-8000-000000000001', '02000000-0000-7000-8000-000000000002', 0)$$,
  '23514', null, 'E. shipment_item qty must be positive');
select throws_ok($$insert into oms.shipment_item (shipment_id, order_item_id, qty)
  values ('03000000-0000-7000-8000-0000000000ff', '02000000-0000-7000-8000-000000000002', 1)$$,
  '23503', null, 'E. shipment_item needs an existing shipment');
select throws_ok($$insert into oms.shipment_item (shipment_id, order_item_id, qty)
  values ('03000000-0000-7000-8000-000000000001', '02000000-0000-7000-8000-0000000000ff', 1)$$,
  '23503', null, 'E. shipment_item needs an existing order item');
select lives_ok($$insert into oms.shipment_item (shipment_id, order_item_id, qty)
  values ('03000000-0000-7000-8000-000000000002', '02000000-0000-7000-8000-000000000003', 1),
         ('03000000-0000-7000-8000-000000000003', '02000000-0000-7000-8000-000000000004', 1)$$,
  'E. items of the second order are attached to its two shipments');
select throws_like($$delete from oms.order_item where id = '02000000-0000-7000-8000-000000000003'$$, 'append_only%',
  'E. an order item that is on a shipment cannot be deleted (immutability trigger fires before the FK)');
select throws_ok($$delete from oms.shipment where id = '03000000-0000-7000-8000-000000000001'$$, '23503', null,
  'E. a shipment with items cannot be deleted (ON DELETE RESTRICT)');
select throws_ok($$delete from oms."order" where id = '01000000-0000-7000-8000-000000000001'$$, '23503', null,
  'E. an order with shipments cannot be deleted (ON DELETE RESTRICT)');

-- cancellation
select lives_ok($$insert into oms.cancellation (id, shipment_id, cancelled_by, reason_code)
  values ('04000000-0000-7000-8000-000000000001', '03000000-0000-7000-8000-000000000003', 'customer', 'changed_mind')$$,
  'E. a cancellation is accepted');
select is((select stock_released from oms.cancellation where id = '04000000-0000-7000-8000-000000000001'), false, 'E. stock_released defaults to false');
select is((select seller_penalty from oms.cancellation where id = '04000000-0000-7000-8000-000000000001'), false, 'E. seller_penalty defaults to false');
select throws_ok($$insert into oms.cancellation (id, shipment_id, cancelled_by, reason_code)
  values ('04000000-0000-7000-8000-000000000002', '03000000-0000-7000-8000-000000000003', 'seller', 'out_of_stock')$$,
  '23505', null, 'E. at most one cancellation per shipment');
select throws_ok($$insert into oms.cancellation (id, shipment_id, cancelled_by, reason_code)
  values ('04000000-0000-7000-8000-000000000003', '03000000-0000-7000-8000-000000000002', 'courier', 'x')$$,
  '23514', null, 'E. cancelled_by is customer, seller, system or admin');
select throws_ok($$insert into oms.cancellation (id, shipment_id, cancelled_by, reason_code)
  values ('04000000-0000-7000-8000-000000000004', '03000000-0000-7000-8000-0000000000ff', 'system', 'x')$$,
  '23503', null, 'E. a cancellation needs an existing shipment');
select throws_ok($$insert into oms.cancellation (id, shipment_id, cancelled_by)
  values ('04000000-0000-7000-8000-000000000005', '03000000-0000-7000-8000-000000000002', 'system')$$,
  '23502', null, 'E. reason_code is required');

-- ============================================================================
-- F. oms.shipment_event: monthly partitions, append-only
-- ============================================================================
select lives_ok($$insert into oms.shipment_event (shipment_id, from_status, to_status, actor_role, source, payload)
  values ('03000000-0000-7000-8000-000000000001', 'pending_payment', 'confirmed', 'system', 'worker', '{"k":1}'),
         ('03000000-0000-7000-8000-000000000001', 'confirmed', 'seller_accepted', 'seller', 'rpc', null)$$,
  'F. shipment events are appended (no FK to shipment by design)');
select lives_ok($$insert into oms.shipment_event (shipment_id, to_status, source)
  values ('03000000-0000-7000-8000-0000000000ee', 'confirmed', 'cron')$$, 'F. an event for a shipment id with no row is accepted (partitioned log, no FK)');
select ok((select count(*) = 3 from oms.shipment_event where shipment_id in ('03000000-0000-7000-8000-000000000001', '03000000-0000-7000-8000-0000000000ee')),
          'F. the three events are stored');
select is((select array_agg(from_status order by id) from oms.shipment_event where shipment_id = '03000000-0000-7000-8000-000000000001'),
          array['pending_payment', 'confirmed']::text[], 'F. events keep their order by identity id');
select ok((select pg_get_expr(c.relpartbound, c.oid) <> 'DEFAULT' from pg_class c
           where c.oid = (select tableoid from oms.shipment_event where shipment_id = '03000000-0000-7000-8000-000000000001' limit 1)),
          'F. the event landed in a dated partition, not the default one');
select is((select count(*)::int from oms.shipment_event e join pg_class c on c.oid = e.tableoid
            where pg_get_expr(c.relpartbound, c.oid) = 'DEFAULT'), 0, 'F. nothing sits in the default partition');
select ok((select occurred_at between now() - interval '1 minute' and now() + interval '1 minute'
             from oms.shipment_event where shipment_id = '03000000-0000-7000-8000-0000000000ee'), 'F. occurred_at defaults to now()');

select throws_ok($$insert into oms.shipment_event (shipment_id, to_status, source)
  values ('03000000-0000-7000-8000-000000000001', 'confirmed', 'manual')$$, '23514', null, 'F. source is rpc, worker, webhook or cron');
select throws_ok($$insert into oms.shipment_event (shipment_id, source) values ('03000000-0000-7000-8000-000000000001', 'rpc')$$,
  '23502', null, 'F. to_status is required');
select throws_ok($$insert into oms.shipment_event (to_status, source) values ('confirmed', 'rpc')$$,
  '23502', null, 'F. shipment_id is required');
select throws_ok($$insert into oms.shipment_event (id, shipment_id, to_status, source)
  values (1, '03000000-0000-7000-8000-000000000001', 'confirmed', 'rpc')$$, '428C9', null, 'F. the identity id is GENERATED ALWAYS (cannot be supplied)');

select throws_like($$update oms.shipment_event set to_status = 'cancelled' where shipment_id = '03000000-0000-7000-8000-000000000001'$$,
  'append_only%', 'F. UPDATE on shipment_event is rejected');
select throws_like($$update oms.shipment_event set reason = 'edit'$$, 'append_only%', 'F. a table-wide UPDATE is rejected');
select throws_like($$delete from oms.shipment_event where shipment_id = '03000000-0000-7000-8000-000000000001'$$,
  'append_only%', 'F. DELETE on shipment_event is rejected');
select throws_like($$delete from oms.shipment_event$$, 'append_only%', 'F. a table-wide DELETE is rejected');
select is((select count(*)::int from oms.shipment_event where shipment_id = '03000000-0000-7000-8000-000000000001'), 2,
          'F. the events are still there after the rejected writes');
set constraints all immediate;
select throws_like($$truncate oms.shipment_event$$, 'append_only%', 'F. TRUNCATE of the shipment_event parent is rejected');
set constraints all deferred;
select is((select count(*)::int from oms.shipment_event where shipment_id = '03000000-0000-7000-8000-000000000001'), 2,
          'F. and nothing was truncated');

-- ============================================================================
-- G. oms.transition (DDL only; seeds come in 0014)
-- ============================================================================
select lives_ok($$insert into oms.transition (machine, from_state, to_state) values ('shipment', 'pgt_from', 'pgt_to')$$,
  'G. a transition row is accepted');
select is((select delivery_mode from oms.transition where machine = 'shipment' and from_state = 'pgt_from'), '*', 'G. delivery_mode defaults to the any-mode marker');
select is((select requires_reason from oms.transition where machine = 'shipment' and from_state = 'pgt_from'), false, 'G. requires_reason defaults to false');
select is((select required_permission from oms.transition where machine = 'shipment' and from_state = 'pgt_from'), null, 'G. a null permission means system actor only');
select throws_ok($$insert into oms.transition (machine, from_state, to_state) values ('shipment', 'pgt_from', 'pgt_to')$$,
  '23505', null, 'G. the same edge for the same mode cannot be entered twice (PK includes delivery_mode)');
select lives_ok($$insert into oms.transition (machine, from_state, to_state, delivery_mode, required_permission, requires_reason, guard)
  values ('shipment', 'pgt_from', 'pgt_to', 'SELF', 'orders.override_status', true, 'oms.guard_delivered_self')$$,
  'G. the same edge may exist per delivery mode');
select throws_ok($$insert into oms.transition (machine, from_state, to_state) values ('basket', 'a', 'b')$$,
  '23514', null, 'G. machine must be one of the listed state machines');
select throws_ok($$insert into oms.transition (machine, from_state, to_state, delivery_mode) values ('shipment', 'a', 'b', 'DRONE')$$,
  '23514', null, 'G. delivery_mode must be * or a known mode');
select lives_ok($$insert into oms.transition (machine, from_state, to_state)
  select u.m, 'pgt_x', 'pgt_y' from unnest(array['order','shipment','return','seller','seller_cod','saga','grievance','ticket']) as u(m)$$,
  'G. all eight listed machines are accepted');
select throws_ok($$insert into oms.transition (machine, from_state, to_state) values ('order', null, 'b')$$,
  '23502', null, 'G. from_state is required');

-- ============================================================================
-- H. oms.saga and oms.saga_step_log
-- ============================================================================
select lives_ok($$insert into oms.saga (id, kind, subject_id, step, status, deadline_at)
  values ('05000000-0000-7000-8000-000000000001', 'checkout', 'order:01000000-0000-7000-8000-000000000001', 'reserve_stock', 'running', now() + interval '1 hour')$$,
  'H. a saga is accepted');
select is((select context from oms.saga where id = '05000000-0000-7000-8000-000000000001'), '{}'::jsonb, 'H. saga context defaults to {}');
select is((select attempts from oms.saga where id = '05000000-0000-7000-8000-000000000001'), 0, 'H. attempts defaults to 0');
select is((select version from oms.saga where id = '05000000-0000-7000-8000-000000000001'), 0, 'H. saga version defaults to 0');
select throws_ok($$insert into oms.saga (id, kind, subject_id, step, status, deadline_at)
  values ('05000000-0000-7000-8000-000000000002', 'checkout', 'order:01000000-0000-7000-8000-000000000001', 'x', 'running', now() + interval '1 hour')$$,
  '23505', null, 'H. exactly one saga per (kind, subject_id)');
select lives_ok($$insert into oms.saga (id, kind, subject_id, step, status, deadline_at)
  values ('05000000-0000-7000-8000-000000000003', 'cancel', 'order:01000000-0000-7000-8000-000000000001', 'x', 'compensating', now() + interval '1 hour')$$,
  'H. the same subject may have a saga of another kind');
select throws_ok($$insert into oms.saga (id, kind, subject_id, step, status, deadline_at)
  values ('05000000-0000-7000-8000-000000000004', 'shipping', 's', 'x', 'running', now() + interval '1 hour')$$,
  '23514', null, 'H. saga kind must be checkout, cancel, return or settlement');
select throws_ok($$insert into oms.saga (id, kind, subject_id, step, status, deadline_at)
  values ('05000000-0000-7000-8000-000000000005', 'return', 's', 'x', 'paused', now() + interval '1 hour')$$,
  '23514', null, 'H. saga status must be running, compensating, completed, failed or manual');
select throws_ok($$insert into oms.saga (id, kind, subject_id, step, status) values ('05000000-0000-7000-8000-000000000006', 'return', 's', 'x', 'running')$$,
  '23502', null, 'H. deadline_at is required (past it the worker sets manual)');
select lives_ok($$insert into oms.saga (id, kind, subject_id, step, status, deadline_at)
  select ('05000000-0000-7000-8000-0000000001' || lpad(to_hex(q.n), 2, '0'))::uuid, 'settlement', 'run:' || q.s, 'x', q.s, now()
    from (select u.s, row_number() over () as n from unnest(array['running','compensating','completed','failed','manual']) as u(s)) q$$,
  'H. all five saga statuses are accepted');

select lives_ok($$insert into oms.saga_step_log (saga_id, step, action, result, idempotency_key)
  values ('05000000-0000-7000-8000-000000000001', 'reserve_stock', 'do', 'ok', 'saga:05000000-0000-7000-8000-000000000001:reserve_stock:do')$$,
  'H. a saga step log row is accepted (identity PK)');
select lives_ok($$insert into oms.saga_step_log (saga_id, step, action, idempotency_key)
  values ('05000000-0000-7000-8000-000000000001', 'reserve_stock', 'undo', 'saga:05000000-0000-7000-8000-000000000001:reserve_stock:undo')$$,
  'H. the undo of the same step has its own key');
select throws_ok($$insert into oms.saga_step_log (saga_id, step, action, idempotency_key)
  values ('05000000-0000-7000-8000-000000000001', 'reserve_stock', 'do', 'saga:05000000-0000-7000-8000-000000000001:reserve_stock:do')$$,
  '23505', null, 'H. a replayed idempotency_key is rejected (steps are replay-safe)');
select throws_ok($$insert into oms.saga_step_log (saga_id, step, action, idempotency_key)
  values ('05000000-0000-7000-8000-000000000001', 'x', 'redo', 'saga:k:redo')$$,
  '23514', null, 'H. action is do or undo');
select throws_ok($$insert into oms.saga_step_log (saga_id, step, action, idempotency_key)
  values ('05000000-0000-7000-8000-0000000000ff', 'x', 'do', 'saga:nosaga:x:do')$$,
  '23503', null, 'H. a step log needs an existing saga');
select throws_ok($$insert into oms.saga_step_log (saga_id, step, action) values ('05000000-0000-7000-8000-000000000001', 'x', 'do')$$,
  '23502', null, 'H. idempotency_key is required');
select throws_ok($$delete from oms.saga where id = '05000000-0000-7000-8000-000000000001'$$, '23503', null,
  'H. a saga with step logs cannot be deleted (ON DELETE RESTRICT)');
select is((select array_agg(action order by id) from oms.saga_step_log where saga_id = '05000000-0000-7000-8000-000000000001'),
          array['do', 'undo']::text[], 'H. step log rows are ordered by their identity id');

-- ============================================================================
-- I. RLS behaviour. No client grants exist on `oms` (only `api` is exposed), so table privileges would block clients
-- before the policies run. To exercise the policies themselves, grant SELECT inside this rolled-back transaction only.
-- ============================================================================
-- fixtures: seller owner users, a support agent (orders.view), an unrelated user
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'aa000000-0000-7000-8000-0000000000aa'::uuid, id, 'a1000000-0000-7000-8000-0000000000a1'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'seller_owner';
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'ab000000-0000-7000-8000-0000000000ab'::uuid, id, 'a2000000-0000-7000-8000-0000000000a2'::uuid, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'seller_owner';
insert into identity.user_role (user_id, role_id, granted_by)
select 'dd000000-0000-7000-8000-0000000000dd'::uuid, id, '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'support_agent';
-- a REVOKED support grant confers nothing
insert into identity.user_role (user_id, role_id, granted_by, revoked_at)
select 'de000000-0000-7000-8000-0000000000de'::uuid, id, '00000000-0000-7000-8000-000000000001'::uuid, now()
  from identity.role where code = 'support_agent';

grant usage on schema oms to authenticated;
grant select on oms.transition, oms."order", oms.order_item, oms.shipment, oms.shipment_item, oms.shipment_event,
                oms.cancellation, oms.saga, oms.saga_step_log to authenticated;

set local role authenticated;

-- customer C1: sees their own order only, and nothing else in oms
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select is((select array_agg(order_no order by order_no) from oms."order" where order_no like 'PGT-%'), array['PGT-C1']::text[],
          'I. customer 1 sees exactly their own orders (not customer 2''s)');
select is((select count(*)::int from oms."order" where customer_id = 'c2000000-0000-7000-8000-0000000000c2'), 0, 'I. customer 1 cannot read customer 2''s order, even by filtering for it');
select is((select count(*)::int from oms.order_item where order_id::text like '01000000-%'), 0, 'I. a customer reads no order_item directly (no policy)');
select is((select count(*)::int from oms.shipment where order_id::text like '01000000-%'), 0, 'I. a customer reads no shipment directly (no policy)');
select is((select count(*)::int from oms.shipment_event), 0, 'I. a customer reads no shipment_event');
select is((select count(*)::int from oms.shipment_item), 0, 'I. a customer reads no shipment_item');
select is((select count(*)::int from oms.cancellation), 0, 'I. a customer reads no cancellation');
select is((select count(*)::int from oms.transition) + (select count(*)::int from oms.saga) + (select count(*)::int from oms.saga_step_log), 0,
          'I. a customer reads no transition, saga or saga_step_log');

-- customer C2
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-7000-8000-0000000000c2","role":"authenticated","aal":"aal2"}', true);
select is((select array_agg(order_no) from oms."order" where order_no like 'PGT-%'), array['PGT-C2']::text[], 'I. customer 2 sees exactly their own order');

-- seller 1 (owner of seller a1): own shipments and own order items only; no orders (no ship_to PII), nothing else
select set_config('request.jwt.claims', '{"sub":"aa000000-0000-7000-8000-0000000000aa","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from oms.shipment where order_id::text like '01000000-%' and seller_id <> 'a1000000-0000-7000-8000-0000000000a1'), 0,
          'I. seller 1 sees no shipment of another seller');
select is((select count(*)::int from oms.shipment where order_id = '01000000-0000-7000-8000-000000000001'), 31, 'I. seller 1 sees their 31 shipments');
select is((select count(*)::int from oms.shipment where id = '03000000-0000-7000-8000-000000000002'), 0, 'I. seller 1 cannot read seller 2''s shipment');
select is((select array_agg(id order by id) from oms.order_item where id::text like '02000000-%'),
          array['02000000-0000-7000-8000-000000000001', '02000000-0000-7000-8000-000000000002', '02000000-0000-7000-8000-000000000021']::uuid[],
          'I. seller 1 sees only their own order items (the snapshot of seller 2''s lines is hidden)');
select is((select count(*)::int from oms."order" where order_no like 'PGT-%'), 0, 'I. a seller reads no order row (ship_to PII stays hidden before delivery)');
select is((select count(*)::int from oms.shipment_event), 0, 'I. a seller has no direct read of shipment_event (waits for api.can_see_shipment)');
select is((select count(*)::int from oms.shipment_item), 0, 'I. a seller has no direct read of shipment_item (waits for api.can_see_shipment)');
select is((select count(*)::int from oms.cancellation), 0, 'I. a seller reads no cancellation row directly');
select is((select count(*)::int from oms.transition) + (select count(*)::int from oms.saga) + (select count(*)::int from oms.saga_step_log), 0,
          'I. a seller reads no transition, saga or saga_step_log');

-- seller 2
select set_config('request.jwt.claims', '{"sub":"ab000000-0000-7000-8000-0000000000ab","role":"authenticated","aal":"aal2"}', true);
select is((select array_agg(id order by id) from oms.shipment where order_id = '01000000-0000-7000-8000-000000000002'),
          array['03000000-0000-7000-8000-000000000002', '03000000-0000-7000-8000-000000000003']::uuid[], 'I. seller 2 sees their two shipments');
select is((select count(*)::int from oms.shipment where order_id = '01000000-0000-7000-8000-000000000001'), 0, 'I. seller 2 cannot read seller 1''s shipments');
select is((select array_agg(id order by id) from oms.order_item where id::text like '02000000-%'),
          array['02000000-0000-7000-8000-000000000003', '02000000-0000-7000-8000-000000000004']::uuid[], 'I. seller 2 sees only their own order items');

-- staff with orders.view (support_agent)
select set_config('request.jwt.claims', '{"sub":"dd000000-0000-7000-8000-0000000000dd","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from oms.shipment where order_id::text like '01000000-%'), 33, 'I. staff with orders.view read every shipment (31 + 2)');
select is((select count(*)::int from oms.order_item where id::text like '02000000-%'), 5, 'I. staff with orders.view read every order item');
select is((select count(*)::int from oms.shipment_item where shipment_id::text like '03000000-%'), 3, 'I. staff with orders.view read the shipment items');
select is((select count(*)::int from oms.shipment_event where shipment_id in ('03000000-0000-7000-8000-000000000001', '03000000-0000-7000-8000-0000000000ee')), 3,
          'I. staff with orders.view read the shipment events through the partitioned parent');
select is((select count(*)::int from oms."order" where order_no like 'PGT-%'), 0, 'I. staff have no policy on oms.order (they read through RPCs)');
select is((select count(*)::int from oms.saga where id::text like '05000000-%'), 0, 'I. staff read no saga');
select is((select count(*)::int from oms.cancellation), 0, 'I. staff read no cancellation row directly');

-- a revoked grant and an unrelated user see nothing at all
select set_config('request.jwt.claims', '{"sub":"de000000-0000-7000-8000-0000000000de","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from oms.shipment where order_id::text like '01000000-%') + (select count(*)::int from oms.order_item where id::text like '02000000-%'), 0,
          'I. a user whose orders.view grant was revoked sees nothing');
select set_config('request.jwt.claims', '{"sub":"ee000000-0000-7000-8000-0000000000ee","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from oms."order" where order_no like 'PGT-%') + (select count(*)::int from oms.shipment where order_id::text like '01000000-%')
          + (select count(*)::int from oms.order_item where id::text like '02000000-%') + (select count(*)::int from oms.shipment_event
              where shipment_id::text like '03000000-%'), 0, 'I. an unrelated user sees nothing');

-- no direct writes, even with a table grant: only SELECT was granted, and no write policy exists
select throws_ok($$insert into oms."order" (id, order_no, customer_id, payment_method, place_of_supply_state, ship_to, items_total_paise,
    grand_total_paise, fee_config_snapshot, placed_idem_key, expires_at)
  values (gen_random_uuid(), 'HACK', 'ee000000-0000-7000-8000-0000000000ee', 'prepaid', '07', '{}', 0, 0, '{}', 'hack', now())$$,
  '42501', null, 'I. clients cannot insert orders directly');
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-7000-8000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$update oms."order" set status = 'confirmed' where id = '01000000-0000-7000-8000-000000000001'$$,
  '42501', null, 'I. a customer cannot update an order status directly');
select set_config('request.jwt.claims', '{"sub":"aa000000-0000-7000-8000-0000000000aa","role":"authenticated","aal":"aal2"}', true);
select throws_ok($$update oms.shipment set status = 'delivered' where id = '03000000-0000-7000-8000-000000000001'$$,
  '42501', null, 'I. a seller cannot update shipment.status directly (only transition_shipment may)');
select throws_ok($$delete from oms.shipment where id = '03000000-0000-7000-8000-000000000001'$$, '42501', null, 'I. a seller cannot delete a shipment');
select throws_ok($$insert into oms.shipment_event (shipment_id, to_status, source)
  values ('03000000-0000-7000-8000-000000000001', 'delivered', 'rpc')$$, '42501', null, 'I. a seller cannot forge a shipment event');
reset role;

select * from finish();
rollback;
