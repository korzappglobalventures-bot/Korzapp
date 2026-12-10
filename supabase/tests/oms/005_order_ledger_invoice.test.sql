-- pgTAP: COD confirmation ledger entry + gapless invoice (migration 0035), M1 skeleton, GST PLACEHOLDER (all tax 0).
-- Spec: docs/05-system-design.md section 16, 22, 28; docs/DBSCHEMA.md 13, 14. Orders are placed with the real api.place_order and
-- confirmed with api.confirm_cod_order (customer) or the core (r_worker), as real callers; assertions run as the migrating role.
-- pgTAP is not callable as a module role: role-switched calls are plain statements, results land in temp tables.
-- Fixtures are inserted inside the test transaction and rolled back. Ids are hex uuids, unique per section.
-- Seed data may exist in the DB: every count is scoped to fixture ids (shipment ids, fixture seller tax ids).
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Fixtures (as the migrating role)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
create temp table ords (tag text primary key, id uuid);
create temp table sh  (tag text primary key, id uuid);
create temp table kv  (k text primary key, v text);
grant all on res, kv, ords, sh to anon, authenticated, r_worker;

-- expected fiscal year label and short form, same rule as the migration (IST, Apr-Mar)
insert into kv
select 'fy', y::text || '-' || lpad(((y + 1) % 100)::text, 2, '0')
  from (select extract(year from (now() at time zone 'Asia/Kolkata'))::int
               - case when extract(month from (now() at time zone 'Asia/Kolkata')) < 4 then 1 else 0 end as y) t;
insert into kv select 'yyfy', substr(v, 3, 2) || substr(v, 6, 2) from kv where k = 'fy';

-- sellers: S1, S2 segment A (SELF, COD enabled); S3 segment B (PICKUP). Home state 08.
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status,
                            cod_status, approved_at, approved_by) values
  ('53000000-0000-7000-8000-000000000001', '0c000000-0000-7000-8000-0000000000a1', 'Seller One', 'Seller One Pvt Ltd', 'oli-s1', 'A', '08AAAAA0021A1Z5', '08', 'approved', 'enabled', now(), '0c000000-0000-7000-8000-0000000000a2'),
  ('53000000-0000-7000-8000-000000000002', '0c000000-0000-7000-8000-0000000000a1', 'Seller Two', 'Seller Two Pvt Ltd', 'oli-s2', 'A', '08AAAAA0022A1Z5', '08', 'approved', 'enabled', now(), '0c000000-0000-7000-8000-0000000000a2'),
  ('53000000-0000-7000-8000-000000000003', '0c000000-0000-7000-8000-0000000000a1', 'Seller B', 'Seller B Composition', 'oli-s3', 'B', '08AAAAA0023A1Z5', '08', 'approved', 'enabled', now(), '0c000000-0000-7000-8000-0000000000a2');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('63000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 'W1', '{}', '302001'),
  ('63000000-0000-7000-8000-000000000002', '53000000-0000-7000-8000-000000000002', 'W2', '{}', '302001'),
  ('63000000-0000-7000-8000-000000000003', '53000000-0000-7000-8000-000000000003', 'W3', '{}', '302001');
insert into parties.seller_delivery_settings (seller_id, modes) values
  ('53000000-0000-7000-8000-000000000001', '{SELF}'),
  ('53000000-0000-7000-8000-000000000002', '{SELF}'),
  ('53000000-0000-7000-8000-000000000003', '{PICKUP}');

insert into catalog.category (id, slug, name, path) values ('73000000-0000-7000-8000-000000000001', 'oli-cat', 'OLI Category', 'oli-cat');
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('d3000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', '73000000-0000-7000-8000-000000000001', 'Blue vase',    '6913', 'published'),
  ('d3000000-0000-7000-8000-000000000002', '53000000-0000-7000-8000-000000000002', '73000000-0000-7000-8000-000000000001', 'Clay pot',     '6913', 'published'),
  ('d3000000-0000-7000-8000-000000000003', '53000000-0000-7000-8000-000000000003', '73000000-0000-7000-8000-000000000001', 'Cotton scarf', '6214', 'published');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('a3000000-0000-7000-8000-000000000001', 'd3000000-0000-7000-8000-000000000001', 'A', 'ready', 60000),
  ('b4000000-0000-7000-8000-000000000001', 'd3000000-0000-7000-8000-000000000002', 'B', 'ready', 20000),
  ('c4000000-0000-7000-8000-000000000001', 'd3000000-0000-7000-8000-000000000003', 'C', 'ready', 15000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('e4000000-0000-7000-8000-000000000001', 'd3000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 'oli-l1', 'live'),
  ('e4000000-0000-7000-8000-000000000002', 'd3000000-0000-7000-8000-000000000002', '53000000-0000-7000-8000-000000000002', 'oli-l2', 'live'),
  ('e4000000-0000-7000-8000-000000000003', 'd3000000-0000-7000-8000-000000000003', '53000000-0000-7000-8000-000000000003', 'oli-l3', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('a3000000-0000-7000-8000-000000000001', 50000, 60000, tstzrange(now() - interval '1 day', null, '[)'), '0c000000-0000-7000-8000-0000000000a2'),
  ('b4000000-0000-7000-8000-000000000001', 20000, 20000, tstzrange(now() - interval '1 day', null, '[)'), '0c000000-0000-7000-8000-0000000000a2'),
  ('c4000000-0000-7000-8000-000000000001', 15000, 15000, tstzrange(now() - interval '1 day', null, '[)'), '0c000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('a3000000-0000-7000-8000-000000000001', '63000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 100, '0c000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('b4000000-0000-7000-8000-000000000001', '63000000-0000-7000-8000-000000000002', '53000000-0000-7000-8000-000000000002', 100, '0c000000-0000-7000-8000-0000000000a2');
select inventory.receive_stock('c4000000-0000-7000-8000-000000000001', '63000000-0000-7000-8000-000000000003', '53000000-0000-7000-8000-000000000003', 100, '0c000000-0000-7000-8000-0000000000a2');

-- customers: U1 two sellers (S1 x2, S2 x1: happy path, replay), U2 S1 x1 (second S1 invoice), U3 S1 x1 (failure mid-way, then
-- success), U4 segment B seller S3 (bill of supply, run through the worker core)
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode) values
  ('ad300000-0000-7000-8000-000000000001', 'c3000000-0000-7000-8000-000000000001', 'U1 Home', '+919999920001', '1 Main Road', 'Jaipur', '08', '302001'),
  ('ad300000-0000-7000-8000-000000000002', 'c3000000-0000-7000-8000-000000000002', 'U2 Home', '+919999920002', '2 Main Road', 'Jaipur', '08', '302001'),
  ('ad300000-0000-7000-8000-000000000003', 'c3000000-0000-7000-8000-000000000003', 'U3 Home', '+919999920003', '3 Main Road', 'Jaipur', '08', '302001'),
  ('ad300000-0000-7000-8000-000000000004', 'c3000000-0000-7000-8000-000000000004', 'U4 Home', '+919999920004', '4 Main Road', 'Jaipur', '08', '302001');
insert into cart.cart (id, user_id, pincode) values
  ('ca300000-0000-7000-8000-000000000001', 'c3000000-0000-7000-8000-000000000001', '302001'),
  ('ca300000-0000-7000-8000-000000000002', 'c3000000-0000-7000-8000-000000000002', '302001'),
  ('ca300000-0000-7000-8000-000000000003', 'c3000000-0000-7000-8000-000000000003', '302001'),
  ('ca300000-0000-7000-8000-000000000004', 'c3000000-0000-7000-8000-000000000004', '302001');
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise) values
  ('cb300000-0000-7000-8000-000000000001', 'ca300000-0000-7000-8000-000000000001', 'a3000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 2, '{}', 50000),
  ('cb300000-0000-7000-8000-000000000002', 'ca300000-0000-7000-8000-000000000001', 'b4000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000002', 1, '{}', 20000),
  ('cb300000-0000-7000-8000-000000000003', 'ca300000-0000-7000-8000-000000000002', 'a3000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb300000-0000-7000-8000-000000000004', 'ca300000-0000-7000-8000-000000000003', 'a3000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000001', 1, '{}', 50000),
  ('cb300000-0000-7000-8000-000000000005', 'ca300000-0000-7000-8000-000000000004', 'c4000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000003', 1, '{}', 15000);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'p1', api.place_order('k-oli-1', 'cod', 'ad300000-0000-7000-8000-000000000001');
select set_config('request.jwt.claims', '{"sub":"c3000000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'p2', api.place_order('k-oli-2', 'cod', 'ad300000-0000-7000-8000-000000000002');
select set_config('request.jwt.claims', '{"sub":"c3000000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'p3', api.place_order('k-oli-3', 'cod', 'ad300000-0000-7000-8000-000000000003');
select set_config('request.jwt.claims', '{"sub":"c3000000-0000-7000-8000-000000000004","role":"authenticated"}', true);
insert into res select 'p4', api.place_order('k-oli-4', 'cod', 'ad300000-0000-7000-8000-000000000004');
reset role;

insert into ords select tag, (r ->> 'order_id')::uuid from res;
insert into sh select 'u1s1', s.id from oms.shipment s where s.order_id = (select id from ords where tag = 'p1') and s.seller_id = '53000000-0000-7000-8000-000000000001';
insert into sh select 'u1s2', s.id from oms.shipment s where s.order_id = (select id from ords where tag = 'p1') and s.seller_id = '53000000-0000-7000-8000-000000000002';
insert into sh select 'u2s1', s.id from oms.shipment s where s.order_id = (select id from ords where tag = 'p2');
insert into sh select 'u3s1', s.id from oms.shipment s where s.order_id = (select id from ords where tag = 'p3');
insert into sh select 'u4s3', s.id from oms.shipment s where s.order_id = (select id from ords where tag = 'p4');

select is((select count(*)::int from sh), 5, 'A. five shipments across four placed orders');
select is((select count(*)::int from oms."order" o where o.id in (select id from ords) and o.status = 'pending_payment'), 4, 'A. all four orders are pending_payment');
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key in (select 'cod_pending:' || id::text from sh)), 0,
          'A. placement posts no ledger entry (accounting happens at confirmation)');
select is((select count(*)::int from tax.invoice i where i.order_id in (select id from ords)), 0, 'A. placement issues no invoice');
select is((select count(*)::int from ledger.account a where a.owner_id in ('53000000-0000-7000-8000-000000000001', '53000000-0000-7000-8000-000000000002', '53000000-0000-7000-8000-000000000003')), 0,
          'A. the fixture sellers have no ledger accounts yet (like the demo sellers)');

-- ============================================================================
-- B. Structure and privileges (unchanged contract of 0032, new helper of 0035)
-- ============================================================================
select has_function('ledger', 'ensure_seller_accounts', array['uuid']::name[], 'B. ledger.ensure_seller_accounts(uuid) exists');
select is(has_function_privilege(r, 'ledger.ensure_seller_accounts(uuid)', 'EXECUTE'), false, 'B. ' || r || ' cannot execute ensure_seller_accounts')
  from unnest(array['anon', 'authenticated', 'service_role']) as r;
select is(has_function_privilege(r, 'ledger.ensure_seller_accounts(uuid)', 'EXECUTE'), true, 'B. ' || r || ' can execute ensure_seller_accounts')
  from unnest(array['r_worker', 'postgres']) as r;
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                       where p.oid = 'ledger.ensure_seller_accounts(uuid)'::regprocedure and a.grantee = 0), 'B. ensure_seller_accounts is not executable by PUBLIC');
select is((select pg_get_userbyid(proowner)::text from pg_proc where oid = 'ledger.ensure_seller_accounts(uuid)'::regprocedure), 'r_ledger', 'B. ensure_seller_accounts is owned by r_ledger');

select ok((select prosecdef from pg_proc where oid = 'api.confirm_cod_order_core(uuid,uuid,text)'::regprocedure), 'B. the core is still SECURITY DEFINER');
select ok(exists (select 1 from pg_proc p, unnest(p.proconfig) cfg
                   where p.oid = 'api.confirm_cod_order_core(uuid,uuid,text)'::regprocedure and cfg = 'search_path=""'), 'B. the core still pins search_path to empty');
select is((select pg_get_userbyid(proowner)::text from pg_proc where oid = 'api.confirm_cod_order_core(uuid,uuid,text)'::regprocedure), 'postgres', 'B. the core is still owned by postgres');
select is(has_function_privilege(r, 'api.confirm_cod_order_core(uuid,uuid,text)', 'EXECUTE'), false, 'B. ' || r || ' still cannot execute the core')
  from unnest(array['anon', 'authenticated', 'service_role']) as r;
select is(has_function_privilege(r, 'api.confirm_cod_order_core(uuid,uuid,text)', 'EXECUTE'), true, 'B. ' || r || ' can still execute the core')
  from unnest(array['r_worker', 'postgres']) as r;
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                       where p.oid = 'api.confirm_cod_order_core(uuid,uuid,text)'::regprocedure and a.grantee = 0), 'B. the core is still not executable by PUBLIC');
select is(has_function_privilege('authenticated', 'api.confirm_cod_order(uuid)', 'EXECUTE'), true, 'B. authenticated can still execute api.confirm_cod_order');
select is(has_function_privilege(r, 'api.confirm_cod_order(uuid)', 'EXECUTE'), false, 'B. ' || r || ' still cannot execute api.confirm_cod_order')
  from unnest(array['anon', 'service_role', 'r_worker']) as r;
select is((select count(*)::int from pg_proc where proname in ('confirm_cod_order', 'confirm_cod_order_core') and pronamespace = 'api'::regnamespace), 2,
          'B. exactly one overload of each confirm function (create or replace, no duplicate)');

-- ============================================================================
-- C. ledger.ensure_seller_accounts: idempotent, four accounts with the documented normal sides
-- ============================================================================
select lives_ok($$select ledger.ensure_seller_accounts('53000000-0000-7000-8000-000000000099')$$, 'C. ensure_seller_accounts creates the accounts');
select lives_ok($$select ledger.ensure_seller_accounts('53000000-0000-7000-8000-000000000099')$$, 'C. a second call is a no-op');
select is((select array_agg(a.code || ':' || a.normal_side order by a.code) from ledger.account a where a.owner_id = '53000000-0000-7000-8000-000000000099' and a.owner_type = 'seller'),
          array['seller_deposit_liability:credit', 'seller_payable:credit', 'seller_receivable:debit', 'seller_reserve:credit'],
          'C. exactly four seller accounts with the 25.5 normal sides');
select throws_ok($$select ledger.ensure_seller_accounts(null)$$, 'P0001', 'invalid_input: seller id required', 'C. a null seller id is invalid_input');

-- ============================================================================
-- D. Happy path: U1 confirms (two sellers, two shipments)
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'c1', api.confirm_cod_order((select id from ords where tag = 'p1'));
reset role;

select is((select r ->> 'status' from res where tag = 'c1'), 'confirmed', 'D. the response says confirmed');
select is((select jsonb_array_length(r -> 'shipments') from res where tag = 'c1'), 2, 'D. the response body is unchanged in shape (two shipments)');

-- ledger: one pending entry per shipment
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key in (select 'cod_pending:' || id::text from sh where tag like 'u1%')), 2,
          'D. one ledger entry per shipment of the order');
select is((select count(*)::int from ledger.journal_key k where k.idempotency_key in (select 'cod_pending:' || id::text from sh where tag like 'u1%')), 2,
          'D. each entry has its idempotency key in journal_key');
select is((select count(*)::int
             from ledger.journal_entry e join sh on e.idempotency_key = 'cod_pending:' || sh.id::text
            where sh.tag like 'u1%' and e.status = 'pending' and e.kind = 'fee' and e.source_type = 'shipment'
              and e.source_id = sh.id::text and e.resolved_at is null), 2,
          'D. both entries are pending, kind fee, sourced from their shipment');
select is((select count(*)::int from (
             select e.id, sum(l.amount_paise) filter (where l.direction = 'D')::bigint as d, sum(l.amount_paise) filter (where l.direction = 'C')::bigint as c, count(*) as n
               from ledger.journal_entry e join ledger.journal_line l on l.entry_id = e.id and l.entry_created_at = e.created_at
              where e.idempotency_key in (select 'cod_pending:' || id::text from sh where tag like 'u1%')
              group by e.id) t
            where t.d = t.c and t.d > 0 and t.n = 2), 2,
          'D. both entries balance to the paisa (sum D = sum C, two lines)');
select is((select array_agg(a.code || ':' || l.direction::text || ':' || l.amount_paise::text order by a.code)
             from ledger.journal_entry e join ledger.journal_line l on l.entry_id = e.id and l.entry_created_at = e.created_at
             join ledger.account a on a.id = l.account_id
            where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'u1s1')),
          array['commission_revenue:C:1000', 'seller_receivable:D:1000'],
          'D. S1 entry: D seller_receivable / C commission_revenue = 1% of 100000 (floor)');
select is((select array_agg(a.code || ':' || l.direction::text || ':' || l.amount_paise::text order by a.code)
             from ledger.journal_entry e join ledger.journal_line l on l.entry_id = e.id and l.entry_created_at = e.created_at
             join ledger.account a on a.id = l.account_id
            where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'u1s2')),
          array['commission_revenue:C:200', 'seller_receivable:D:200'],
          'D. S2 entry: 1% of 20000 = 200');
select is((select a.owner_id::text from ledger.journal_entry e join ledger.journal_line l on l.entry_id = e.id and l.entry_created_at = e.created_at
             join ledger.account a on a.id = l.account_id
            where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'u1s1') and a.code = 'seller_receivable'),
          '53000000-0000-7000-8000-000000000001', 'D. the receivable account belongs to the shipment seller');
select is((select count(*)::int from ledger.account a where a.owner_id = '53000000-0000-7000-8000-000000000001' and a.owner_type = 'seller'), 4,
          'D. the seller accounts were created lazily (four for S1)');
select is((select b.pending_paise::text || '|' || b.posted_paise::text
             from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'seller_receivable' and a.owner_id = '53000000-0000-7000-8000-000000000001'),
          '1000|0', 'D. S1 receivable: pending 1000, posted 0 (nothing recognised yet)');
select is((select count(*)::int from platform.outbox_event o where o.event_type = 'ledger.entry_pending'
              and o.payload ->> 'idempotency_key' in (select 'cod_pending:' || id::text from sh where tag like 'u1%')), 2,
          'D. each ledger entry emitted its ledger.entry_pending outbox event');

-- invoices: one per seller shipment, independent gapless numbers from different issuers
select is((select count(*)::int from tax.invoice i where i.order_id = (select id from ords where tag = 'p1')), 2, 'D. one invoice per seller shipment');
select is((select count(distinct i.issuer_id)::int from tax.invoice i where i.order_id = (select id from ords where tag = 'p1')), 2, 'D. the two invoices have different issuers');
select is((select i.issuer_id || '|' || i.issuer_type || '|' || i.doc_type || '|' || i.fy || '|' || i.number || '|' || i.status || '|' || i.place_of_supply_state
             from tax.invoice i where i.shipment_id = (select id from sh where tag = 'u1s1')),
          '08AAAAA0021A1Z5|seller|INV|' || (select v from kv where k = 'fy') || '|INV/' || (select v from kv where k = 'yyfy') || '/000001|issued|08',
          'D. S1 invoice: issuer = seller GSTIN, doc INV, current IST fiscal year, number 000001, issued');
select is((select i.issuer_id || '|' || i.number from tax.invoice i where i.shipment_id = (select id from sh where tag = 'u1s2')),
          '08AAAAA0022A1Z5|INV/' || (select v from kv where k = 'yyfy') || '/000001',
          'D. S2 invoice: its own issuer series starts at 000001 independently');
select is((select count(*)::int from tax.invoice i where i.order_id = (select id from ords where tag = 'p1') and i.seller_id = (select s.seller_id from oms.shipment s where s.id = i.shipment_id)), 2,
          'D. invoice.seller_id and shipment_id match the shipment');
select ok((select i.number ~ '^[A-Z0-9/-]{1,16}$' from tax.invoice i where i.shipment_id = (select id from sh where tag = 'u1s1')), 'D. the number respects the spec charset and length');
select is((select i.taxable_paise::text || '|' || i.cgst_paise || '|' || i.sgst_paise || '|' || i.igst_paise || '|' || i.round_off_paise || '|' || i.total_paise
             from tax.invoice i where i.shipment_id = (select id from sh where tag = 'u1s1')),
          '100000|0|0|0|0|100000', 'D. S1 invoice: placeholder GST, all components 0, round_off 0, total = taxable');
select is((select i.taxable_paise::text || '|' || i.cgst_paise || '|' || i.sgst_paise || '|' || i.igst_paise || '|' || i.round_off_paise || '|' || i.total_paise
             from tax.invoice i where i.shipment_id = (select id from sh where tag = 'u1s2')),
          '20000|0|0|0|0|20000', 'D. S2 invoice: taxable 20000, total 20000');
select is((select count(*)::int from tax.invoice i where i.order_id = (select id from ords where tag = 'p1')
              and i.total_paise = i.taxable_paise + i.cgst_paise + i.sgst_paise + i.igst_paise + i.round_off_paise), 2, 'D. total = taxable + taxes + round_off on both');
select is((select i.customer_snapshot::text from tax.invoice i where i.shipment_id = (select id from sh where tag = 'u1s1')),
          '{"city": "Jaipur", "name": "U1 Home", "pincode": "302001", "state_code": "08"}', 'D. customer snapshot has name, city, state, pincode and no phone or address lines');
select is((select last_no from tax.invoice_counter where issuer_id = '08AAAAA0021A1Z5' and doc_type = 'INV' and fy = (select v from kv where k = 'fy')), 1, 'D. S1 counter is at 1');
select is((select last_no from tax.invoice_counter where issuer_id = '08AAAAA0022A1Z5' and doc_type = 'INV' and fy = (select v from kv where k = 'fy')), 1, 'D. S2 counter is at 1');

-- invoice lines match the order items
select is((select count(*)::int from tax.invoice_line l join tax.invoice i on i.id = l.invoice_id where i.order_id = (select id from ords where tag = 'p1')), 2, 'D. one line per order item');
select is((select l.description || '|' || l.hsn || '|' || l.qty || '|' || l.taxable_paise || '|' || l.gst_rate_bps || '|' || l.cgst_paise || '|' || l.sgst_paise || '|' || l.igst_paise || '|' || l.round_off_paise
             from tax.invoice_line l join tax.invoice i on i.id = l.invoice_id where i.shipment_id = (select id from sh where tag = 'u1s1')),
          'Blue vase|6913|2|100000|0|0|0|0|0', 'D. S1 line copies title, hsn, qty and taxable; rate and taxes 0');
select is((select l.order_item_id from tax.invoice_line l join tax.invoice i on i.id = l.invoice_id where i.shipment_id = (select id from sh where tag = 'u1s1')),
          (select oi.id from oms.order_item oi where oi.order_id = (select id from ords where tag = 'p1') and oi.seller_id = '53000000-0000-7000-8000-000000000001'),
          'D. the S1 line points at its order item');
select is((select count(*)::int from tax.invoice i where i.order_id = (select id from ords where tag = 'p1')
              and i.taxable_paise = (select sum(l.taxable_paise)::bigint from tax.invoice_line l where l.invoice_id = i.id)), 2, 'D. invoice taxable = sum of its lines');

-- outbox: order.confirmed carries the invoice numbers; aggregate sequence is unchanged by the ledger events (own aggregate)
select is((select jsonb_array_length(payload -> 'invoice_numbers') from platform.outbox_event where event_type = 'order.confirmed' and aggregate_id = (select id::text from ords where tag = 'p1')),
          2, 'D. order.confirmed lists both invoice numbers');
select ok((select payload -> 'invoice_numbers' @> to_jsonb(('INV/' || (select v from kv where k = 'yyfy') || '/000001')::text)
            from platform.outbox_event where event_type = 'order.confirmed' and aggregate_id = (select id::text from ords where tag = 'p1')),
          'D. the payload contains the formatted number');
select is((select aggregate_seq from platform.outbox_event where event_type = 'order.confirmed' and aggregate_id = (select id::text from ords where tag = 'p1')), 2::bigint,
          'D. order.confirmed is still the second event of the order aggregate');

-- ============================================================================
-- E. Idempotent replay: no second entry, no second invoice, counters unchanged
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3000000-0000-7000-8000-000000000001","role":"authenticated"}', true);
insert into res select 'c1b', api.confirm_cod_order((select id from ords where tag = 'p1'));
reset role;
select is((select r from res where tag = 'c1b'), (select r from res where tag = 'c1'), 'E. the replay returns the same body');
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key in (select 'cod_pending:' || id::text from sh where tag like 'u1%')), 2, 'E. still exactly two ledger entries');
select is((select count(*)::int from tax.invoice i where i.order_id = (select id from ords where tag = 'p1')), 2, 'E. still exactly two invoices');
select is((select last_no from tax.invoice_counter where issuer_id = '08AAAAA0021A1Z5' and doc_type = 'INV' and fy = (select v from kv where k = 'fy')), 1, 'E. the S1 counter did not move');
select is((select b.pending_paise::text || '|' || b.posted_paise::text from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'seller_receivable' and a.owner_id = '53000000-0000-7000-8000-000000000001'), '1000|0', 'E. the S1 pending balance did not move');
select is((select count(*)::int from platform.outbox_event where event_type = 'order.confirmed' and aggregate_id = (select id::text from ords where tag = 'p1')), 1, 'E. no second order.confirmed event');
-- the ledger itself is idempotent on the key (a direct second post replays instead of duplicating)
select is((select (ledger.post_entry('cod_pending:' || (select id::text from sh where tag = 'u1s1'), 'fee', 'pending', now(), 'shipment', (select id::text from sh where tag = 'u1s1'),
             jsonb_build_array(jsonb_build_object('account', 'seller_receivable', 'owner_id', '53000000-0000-7000-8000-000000000001'::uuid, 'd', 1000),
                               jsonb_build_object('account', 'commission_revenue', 'c', 1000)),
             '00000000-0000-7000-8000-000000000002')).replayed), true, 'E. posting the same key and lines again is a replay');
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'u1s1')), 1, 'E. still one entry for the key');

-- ============================================================================
-- F. Second S1 order: invoice number 000002 (gapless), pending balance accumulates
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3000000-0000-7000-8000-000000000002","role":"authenticated"}', true);
insert into res select 'c2', api.confirm_cod_order((select id from ords where tag = 'p2'));
reset role;
select is((select i.number from tax.invoice i where i.shipment_id = (select id from sh where tag = 'u2s1')), 'INV/' || (select v from kv where k = 'yyfy') || '/000002',
          'F. the second S1 invoice is number 000002');
select is((select array_agg(i.number order by i.number) from tax.invoice i where i.issuer_id = '08AAAAA0021A1Z5' and i.doc_type = 'INV' and i.fy = (select v from kv where k = 'fy')),
          array['INV/' || (select v from kv where k = 'yyfy') || '/000001', 'INV/' || (select v from kv where k = 'yyfy') || '/000002'],
          'F. S1 numbers are gapless 1, 2');
select is((select last_no from tax.invoice_counter where issuer_id = '08AAAAA0021A1Z5' and doc_type = 'INV' and fy = (select v from kv where k = 'fy')), 2, 'F. the S1 counter is at 2');
select is((select last_no from tax.invoice_counter where issuer_id = '08AAAAA0022A1Z5' and doc_type = 'INV' and fy = (select v from kv where k = 'fy')), 1, 'F. the S2 counter is unaffected');
select is((select b.pending_paise::text || '|' || b.posted_paise::text from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'seller_receivable' and a.owner_id = '53000000-0000-7000-8000-000000000001'), '1500|0', 'F. S1 pending receivable accumulates (1000 + 500)');
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'u2s1') and e.status = 'pending'), 1,
          'F. the second order has its own pending entry');

-- ============================================================================
-- G. A failure after the accounting rolls everything back, including the allocated number
-- ============================================================================
-- (1) the bare allocator inside a subtransaction
do $$
declare n1 int; n2 int;
begin
  begin
    n1 := tax.allocate_invoice_no('ISS-ROLLBACK-TEST', 'INV', '2099-00');
    raise exception 'forced' using errcode = 'P0001';
  exception when others then null;
  end;
  n2 := tax.allocate_invoice_no('ISS-ROLLBACK-TEST', 'INV', '2099-00');
  insert into kv values ('rb1', n1::text), ('rb2', n2::text);
end $$;
select is((select v from kv where k = 'rb1'), '1', 'G. the forced-error subtransaction allocated 1');
select is((select v from kv where k = 'rb2'), '1', 'G. after the rollback the next allocation reuses 1 (no gap)');
select is((select last_no from tax.invoice_counter where issuer_id = 'ISS-ROLLBACK-TEST' and doc_type = 'INV' and fy = '2099-00'), 1, 'G. the counter row holds 1');

-- (2) the real confirmation: a trigger makes the final outbox insert fail, after the ledger entry and the invoice were written
create function public.tg_test_boom() returns trigger language plpgsql as $$
begin raise exception 'boom_test' using errcode = 'P0001'; end $$;
create trigger tg_test_boom before insert on platform.outbox_event
  for each row when (new.event_type = 'order.confirmed') execute function public.tg_test_boom();
do $$
declare m text;
begin
  begin
    perform api.confirm_cod_order_core((select id from ords where tag = 'p3'), null, 'otp');
  exception when others then m := sqlerrm;
  end;
  insert into kv values ('boom_msg', m);
end $$;
select is((select v from kv where k = 'boom_msg'), 'boom_test', 'G. the confirmation failed with the forced error');
select is((select status from oms."order" where id = (select id from ords where tag = 'p3')), 'pending_payment', 'G. the order is still pending_payment');
select is((select s.status from oms.shipment s where s.id = (select id from sh where tag = 'u3s1')), 'pending_payment', 'G. the shipment is still pending_payment');
select is((select count(*)::int from tax.invoice i where i.order_id = (select id from ords where tag = 'p3')), 0, 'G. no invoice survived the rollback');
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'u3s1')), 0, 'G. no ledger entry survived the rollback');
select is((select count(*)::int from ledger.journal_key k where k.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'u3s1')), 0, 'G. no journal_key survived the rollback');
select is((select last_no from tax.invoice_counter where issuer_id = '08AAAAA0021A1Z5' and doc_type = 'INV' and fy = (select v from kv where k = 'fy')), 2, 'G. the S1 counter is back at 2 (the allocated number was rolled back)');
select is((select b.pending_paise::text from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'seller_receivable' and a.owner_id = '53000000-0000-7000-8000-000000000001'), '1500', 'G. the S1 pending balance did not move');
select is((select v.status from inventory.reservation v where v.order_id = (select id from ords where tag = 'p3')), 'held', 'G. the reservation is still held (commit rolled back)');
drop trigger tg_test_boom on platform.outbox_event;
drop function public.tg_test_boom();

-- (3) the retry succeeds and takes number 3: no gap
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3000000-0000-7000-8000-000000000003","role":"authenticated"}', true);
insert into res select 'c3', api.confirm_cod_order((select id from ords where tag = 'p3'));
reset role;
select is((select i.number from tax.invoice i where i.shipment_id = (select id from sh where tag = 'u3s1')), 'INV/' || (select v from kv where k = 'yyfy') || '/000003',
          'G. the retry gets number 000003: the failed attempt burned nothing');
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'u3s1') and e.status = 'pending'), 1, 'G. the retry posted one pending entry');
select is((select b.pending_paise::text from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'seller_receivable' and a.owner_id = '53000000-0000-7000-8000-000000000001'), '2000', 'G. S1 pending receivable is 1000 + 500 + 500');

-- ============================================================================
-- H. Segment B seller through the worker core (null actor): bill of supply, system actor on the entry
-- ============================================================================
set local role r_worker;
insert into res select 'c4', api.confirm_cod_order_core((select id from ords where tag = 'p4'), null, 'whatsapp');
reset role;
select is((select r ->> 'status' from res where tag = 'c4'), 'confirmed', 'H. r_worker confirms the segment B order');
select is((select i.doc_type || '|' || i.number || '|' || i.issuer_id from tax.invoice i where i.shipment_id = (select id from sh where tag = 'u4s3')),
          'BOS|BOS/' || (select v from kv where k = 'yyfy') || '/000001|08AAAAA0023A1Z5', 'H. segment B gets a bill of supply in its own series');
select is((select e.created_by::text from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'u4s3')),
          '00000000-0000-7000-8000-000000000002', 'H. with no actor the entry is created by the worker system actor');
select is((select array_agg(a.code || ':' || l.direction::text || ':' || l.amount_paise::text order by a.code)
             from ledger.journal_entry e join ledger.journal_line l on l.entry_id = e.id and l.entry_created_at = e.created_at
             join ledger.account a on a.id = l.account_id
            where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'u4s3')),
          array['commission_revenue:C:150', 'seller_receivable:D:150'], 'H. S3 entry is 1% of 15000 = 150');
select is(api.confirm_cod_order_core((select id from ords where tag = 'p4'), null, 'whatsapp'), (select r from res where tag = 'c4'), 'H. a second core call returns the same body');
select is((select count(*)::int from tax.invoice i where i.order_id = (select id from ords where tag = 'p4')), 1, 'H. the second core call issued no second invoice');
select is((select count(*)::int from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'u4s3')), 1, 'H. the second core call posted no second entry');

-- ============================================================================
-- I. Deferred balance check, immutability, uniqueness
-- ============================================================================
-- deferred constraint triggers fire at commit, which never happens here: force the check now, then restore the deferred mode
select lives_ok($$set constraints all immediate$$, 'I. every entry written in this transaction passes the commit-time balance check');
select lives_ok($$set constraints all deferred$$, 'I. constraints restored to deferred');

select throws_ok(format($$update tax.invoice set total_paise = total_paise + 1, taxable_paise = taxable_paise + 1 where shipment_id = %L$$, (select id from sh where tag = 'u1s1')),
                 'P0001', 'append_only: an issued invoice is immutable; only status, pdf_path and irn may change', 'I. an issued invoice cannot be changed');
select throws_ok(format($$delete from tax.invoice where shipment_id = %L$$, (select id from sh where tag = 'u1s1')),
                 'P0001', 'append_only: DELETE on tax.invoice', 'I. an invoice cannot be deleted');
select throws_ok(format($$update tax.invoice_line set qty = 9 where invoice_id = (select id from tax.invoice where shipment_id = %L)$$, (select id from sh where tag = 'u1s1')),
                 'P0001', 'append_only: UPDATE on tax.invoice_line', 'I. an invoice line cannot be changed');
select throws_ok(format($$delete from tax.invoice_line where invoice_id = (select id from tax.invoice where shipment_id = %L)$$, (select id from sh where tag = 'u1s1')),
                 'P0001', 'append_only: DELETE on tax.invoice_line', 'I. an invoice line cannot be deleted');
select throws_ok($$delete from tax.invoice_counter where issuer_id = '08AAAAA0021A1Z5'$$, 'P0001', 'append_only: DELETE on tax.invoice_counter', 'I. a counter row cannot be deleted');
select throws_ok(format($$insert into tax.invoice (id, issuer_id, issuer_type, seller_id, doc_type, fy, number, order_id, shipment_id, place_of_supply_state, taxable_paise, total_paise)
                         values (gen_random_uuid(), '08AAAAA0021A1Z5', 'seller', '53000000-0000-7000-8000-000000000001', 'INV', %L, 'INV/ZZ/000009', %L, %L, '08', 1, 1)$$,
                         (select v from kv where k = 'fy'), (select id from ords where tag = 'p1'), (select id from sh where tag = 'u1s1')),
                 '23505', null, 'I. a second sale invoice for the same shipment is a unique violation');
select throws_ok(format($$update ledger.journal_line set amount_paise = amount_paise + 1 where entry_id = (select id from ledger.journal_entry where idempotency_key = %L)$$,
                        'cod_pending:' || (select id::text from sh where tag = 'u1s1')), 'P0001', null, 'I. a ledger line cannot be changed');
select throws_ok(format($$delete from ledger.journal_line where entry_id = (select id from ledger.journal_entry where idempotency_key = %L)$$,
                        'cod_pending:' || (select id::text from sh where tag = 'u1s1')), 'P0001', null, 'I. a ledger line cannot be deleted');
select throws_ok(format($$update ledger.journal_entry set status = 'posted' where idempotency_key = %L$$,
                        'cod_pending:' || (select id::text from sh where tag = 'u1s1')), 'P0001', null, 'I. a pending entry cannot be posted by a bare update (only resolve_entry)');

-- ============================================================================
-- J. The pending entry resolves and reverses cleanly (what delivery will do later)
-- ============================================================================
insert into kv select 'e4_id', e.id::text from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'u4s3');
insert into kv select 'e4_at', e.created_at::text from ledger.journal_entry e where e.idempotency_key = 'cod_pending:' || (select id::text from sh where tag = 'u4s3');
select lives_ok(format($$select ledger.resolve_entry(%L::bigint, %L::timestamptz, 'posted', null)$$, (select v from kv where k = 'e4_id'), (select v from kv where k = 'e4_at')),
                'J. a pending COD entry resolves to posted');
select is((select e.status from ledger.journal_entry e where e.id = (select v::bigint from kv where k = 'e4_id')), 'posted', 'J. the entry is posted');
select is((select b.pending_paise::text || '|' || b.posted_paise::text from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'seller_receivable' and a.owner_id = '53000000-0000-7000-8000-000000000003'), '0|150', 'J. S3 receivable moved from pending to posted');
select lives_ok(format($$select ledger.post_entry('test_rev:u4', 'reversal', 'posted', now(), 'shipment', %L,
                   jsonb_build_array(jsonb_build_object('account', 'commission_revenue', 'd', 150),
                                     jsonb_build_object('account', 'seller_receivable', 'owner_id', '53000000-0000-7000-8000-000000000003'::uuid, 'c', 150)),
                   '00000000-0000-7000-8000-000000000002', %L::bigint, %L::timestamptz)$$,
                   (select id::text from sh where tag = 'u4s3'), (select v from kv where k = 'e4_id'), (select v from kv where k = 'e4_at')),
                'J. the posted entry reverses with a mirrored reversal entry');
select is((select b.pending_paise::text || '|' || b.posted_paise::text from ledger.account_balance b join ledger.account a on a.id = b.account_id
            where a.code = 'seller_receivable' and a.owner_id = '53000000-0000-7000-8000-000000000003'), '0|0', 'J. after the reversal the S3 receivable is zero');

select * from finish();
rollback;
