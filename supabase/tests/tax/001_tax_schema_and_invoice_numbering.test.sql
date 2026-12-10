-- pgTAP: tax schema, constraints, RLS, immutability and the gapless invoice-number allocator (migration 0013).
-- docs/DBSCHEMA.md section 14. No totals/rounding rule is built (GST rounding is [VERIFY - CA]); only the CHECK
-- total = taxable + taxes + round_off is exercised.
-- NOTE: a true two-session concurrency test (50 concurrent issuers, row-lock serialisation) cannot run inside one pgTAP
-- session; it belongs in the worker/Testcontainers suite. Here gaplessness is proven through subtransaction rollback.
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure ----------
select has_schema('tax', 'schema tax exists');
select has_table('tax', t, 'tax.' || t || ' exists')
  from unnest(array['invoice_counter','invoice','invoice_line','credit_note','tcs_record','tds_record']) as t;

select ok(c.relrowsecurity, c.oid::regclass::text || ' has row level security enabled')
  from pg_class c
 where c.relnamespace = 'tax'::regnamespace and c.relkind = 'r';
select is((select count(*)::int from pg_class c where c.relnamespace = 'tax'::regnamespace and c.relkind = 'r'), 6,
          'tax has exactly six tables');

select is(pg_get_userbyid(n.nspowner), 'r_tax', 'schema tax is owned by r_tax')
  from pg_namespace n where n.nspname = 'tax';
select is(pg_get_userbyid(c.relowner), 'r_tax', c.oid::regclass::text || ' is owned by r_tax')
  from pg_class c
 where c.relnamespace = 'tax'::regnamespace and c.relkind = 'r';
select is(pg_get_userbyid(p.proowner), 'r_tax', p.oid::regprocedure::text || ' is owned by r_tax')
  from pg_proc p where p.pronamespace = 'tax'::regnamespace;

select is((select count(*)::int from pg_constraint k
            where k.contype = 'f' and k.connamespace = 'tax'::regnamespace
              and k.confrelid::regclass::text not like 'tax.%'),
          0, 'no cross-schema foreign keys in tax');

-- no client privileges on tables or the function
select is(has_table_privilege(r, c.oid, p), false, r || ' has no ' || p || ' on ' || c.oid::regclass::text)
  from unnest(array['anon','authenticated','service_role']) as r,
       unnest(array['SELECT','INSERT','UPDATE','DELETE']) as p,
       pg_class c
 where c.relnamespace = 'tax'::regnamespace and c.relkind = 'r';
select is(has_schema_privilege(r, 'tax', 'USAGE'), false, r || ' has no USAGE on schema tax')
  from unnest(array['anon','authenticated','service_role']) as r;
select is(has_function_privilege(r, 'tax.allocate_invoice_no(text,text,text)', 'EXECUTE'), false,
          r || ' cannot execute tax.allocate_invoice_no')
  from unnest(array['anon','authenticated','service_role']) as r;
select is(has_function_privilege('r_worker', 'tax.allocate_invoice_no(text,text,text)', 'EXECUTE'), true,
          'r_worker can execute tax.allocate_invoice_no');
select is(has_schema_privilege('r_worker', 'tax', 'USAGE'), true, 'r_worker has USAGE on schema tax');

-- the function is security definer with an empty search_path
select is((select p.prosecdef from pg_proc p where p.oid = 'tax.allocate_invoice_no(text,text,text)'::regprocedure), true,
          'allocate_invoice_no is security definer');
select ok(exists (select 1 from pg_proc p, unnest(p.proconfig) as cfg
                   where p.oid = 'tax.allocate_invoice_no(text,text,text)'::regprocedure and cfg like 'search_path=%'),
          'allocate_invoice_no pins search_path to empty');

-- ---------- invoice_counter constraints ----------
select throws_ok($$insert into tax.invoice_counter (issuer_id, doc_type, fy) values ('CHK-1', 'XXX', '2026-27')$$,
  '23514', null, 'counter doc_type is restricted to INV/BOS/SIM/FEE/CN');
select throws_ok($$insert into tax.invoice_counter (issuer_id, doc_type, fy) values ('CHK-1', 'INV', '2026')$$,
  '23514', null, 'counter fy must be YYYY-YY');
select throws_ok($$insert into tax.invoice_counter (issuer_id, doc_type, fy) values ('CHK-1', 'INV', '26-27')$$,
  '23514', null, 'counter fy must have a four-digit start year');
select throws_ok($$insert into tax.invoice_counter (issuer_id, doc_type, fy, last_no) values ('CHK-1', 'INV', '2026-27', -1)$$,
  '23514', null, 'counter last_no cannot be negative');
select lives_ok($$insert into tax.invoice_counter (issuer_id, doc_type, fy) values ('CHK-1', 'CN', '2026-27')$$,
  'a CN series counter is accepted');
select is((select last_no from tax.invoice_counter where issuer_id = 'CHK-1'), 0, 'last_no defaults to 0');
select throws_ok($$insert into tax.invoice_counter (issuer_id, doc_type, fy) values ('CHK-1', 'CN', '2026-27')$$,
  '23505', null, 'one counter row per (issuer, doc_type, fy)');

-- ---------- invoice constraints ----------
select lives_ok($$insert into tax.invoice (id, issuer_id, issuer_type, seller_id, doc_type, fy, number, shipment_id,
                                           place_of_supply_state, taxable_paise, cgst_paise, sgst_paise, total_paise)
  values ('a1000000-0000-7000-8000-000000000001', 'GSTIN-S1', 'seller', 'a5000000-0000-7000-8000-0000000000a1', 'INV', '2026-27',
          'INV/2026-27/1', 'b1000000-0000-7000-8000-000000000001', 'MH', 1000, 90, 90, 1180)$$,
  'a consistent intra-state invoice is accepted');
select is((select status from tax.invoice where id = 'a1000000-0000-7000-8000-000000000001'), 'issued', 'invoice status defaults to issued');
select lives_ok($$insert into tax.invoice (id, issuer_id, issuer_type, seller_id, doc_type, fy, number, place_of_supply_state,
                                           taxable_paise, igst_paise, round_off_paise, total_paise)
  values ('a1000000-0000-7000-8000-000000000002', 'GSTIN-S1', 'seller', 'a5000000-0000-7000-8000-0000000000a1', 'INV', '2026-27',
          'INV/2026-27/2', 'KA', 1000, 180, -2, 1178)$$,
  'a consistent inter-state invoice with a negative round_off is accepted');
select throws_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, place_of_supply_state,
                                            taxable_paise, cgst_paise, sgst_paise, total_paise)
  values (gen_random_uuid(), 'GSTIN-S1', 'seller', 'INV', '2026-27', 'X1', 'MH', 1000, 90, 90, 1181)$$,
  '23514', null, 'total must equal taxable + taxes + round_off');
select throws_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, place_of_supply_state,
                                            taxable_paise, cgst_paise, igst_paise, total_paise)
  values (gen_random_uuid(), 'GSTIN-S1', 'seller', 'INV', '2026-27', 'X2', 'MH', 1000, 90, 180, 1270)$$,
  '23514', null, 'igst cannot coexist with cgst/sgst');
select throws_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, place_of_supply_state,
                                            taxable_paise, cgst_paise, sgst_paise, total_paise)
  values (gen_random_uuid(), 'GSTIN-S1', 'seller', 'INV', '2026-27', 'X3', 'MH', 1000, -90, 90, 1000)$$,
  '23514', null, 'negative cgst is rejected');
select throws_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, place_of_supply_state, taxable_paise, total_paise)
  values (gen_random_uuid(), 'GSTIN-S1', 'seller', 'INV', '2026-27', 'X4', 'MH', -1, -1)$$,
  '23514', null, 'negative taxable is rejected');
select throws_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, place_of_supply_state, taxable_paise, total_paise)
  values (gen_random_uuid(), 'GSTIN-S1', 'seller', 'CN', '2026-27', 'X5', 'MH', 0, 0)$$,
  '23514', null, 'CN is not an invoice doc_type');
select throws_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, place_of_supply_state, taxable_paise, total_paise)
  values (gen_random_uuid(), 'GSTIN-S1', 'seller', 'INV', '2026', 'X6', 'MH', 0, 0)$$,
  '23514', null, 'invoice fy must be YYYY-YY');
select throws_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, place_of_supply_state, taxable_paise, total_paise)
  values (gen_random_uuid(), 'GSTIN-S1', 'seller', 'INV', '2026-27', 'lower/1', 'MH', 0, 0)$$,
  '23514', null, 'invoice number must match ^[A-Z0-9/-]{1,16}$');
select throws_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, place_of_supply_state, taxable_paise, total_paise)
  values (gen_random_uuid(), 'GSTIN-S1', 'seller', 'INV', '2026-27', 'ABCDEFGHIJKLMNOPQ', 'MH', 0, 0)$$,
  '23514', null, 'invoice number is at most 16 characters');
select throws_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, place_of_supply_state, taxable_paise, total_paise)
  values (gen_random_uuid(), 'GSTIN-S1', 'nobody', 'INV', '2026-27', 'X7', 'MH', 0, 0)$$,
  '23514', null, 'issuer_type is restricted to seller/platform');
select throws_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, place_of_supply_state, taxable_paise, total_paise, status)
  values (gen_random_uuid(), 'GSTIN-S1', 'seller', 'INV', '2026-27', 'X8', 'MH', 0, 0, 'void')$$,
  '23514', null, 'invoice status is restricted to issued/cancelled');
select throws_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, place_of_supply_state, taxable_paise, total_paise)
  values (gen_random_uuid(), 'GSTIN-S1', 'seller', 'INV', '2026-27', 'INV/2026-27/1', 'MH', 0, 0)$$,
  '23505', null, 'an invoice number is unique per (issuer, doc_type, fy)');
select lives_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, place_of_supply_state, taxable_paise, total_paise)
  values ('a1000000-0000-7000-8000-000000000003', 'GSTIN-S2', 'seller', 'INV', '2026-27', 'INV/2026-27/1', 'MH', 0, 0)$$,
  'the same number under another issuer is accepted');
select lives_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, place_of_supply_state, taxable_paise, total_paise, irn)
  values ('a1000000-0000-7000-8000-000000000004', 'GSTIN-S2', 'seller', 'INV', '2026-27', 'INV/2026-27/2', 'MH', 0, 0, 'irn-1')$$,
  'an invoice with an IRN is accepted');
select throws_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, place_of_supply_state, taxable_paise, total_paise, irn)
  values (gen_random_uuid(), 'GSTIN-S2', 'seller', 'INV', '2026-27', 'INV/2026-27/3', 'MH', 0, 0, 'irn-1')$$,
  '23505', null, 'IRN is unique');

-- one sale invoice per shipment (INV/BOS/SIM); FEE invoices are outside that index
select throws_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, shipment_id, place_of_supply_state, taxable_paise, total_paise)
  values (gen_random_uuid(), 'GSTIN-S1', 'seller', 'BOS', '2026-27', 'BOS/1', 'b1000000-0000-7000-8000-000000000001', 'MH', 0, 0)$$,
  '23505', null, 'a second sale document for the same shipment is rejected');
select lives_ok($$insert into tax.invoice (id, issuer_id, issuer_type, doc_type, fy, number, shipment_id, place_of_supply_state, taxable_paise, total_paise)
  values ('a1000000-0000-7000-8000-000000000005', 'GSTIN-P1', 'platform', 'FEE', '2026-27', 'FEE/1', 'b1000000-0000-7000-8000-000000000001', 'MH', 0, 0)$$,
  'a platform fee invoice may share the shipment');

-- ---------- invoice_line ----------
select lives_ok($$insert into tax.invoice_line (invoice_id, description, hsn, qty, taxable_paise, gst_rate_bps, cgst_paise, sgst_paise)
  values ('a1000000-0000-7000-8000-000000000001', 'Widget', '1234', 2, 1000, 1800, 90, 90)$$,
  'a valid invoice line is accepted');
select throws_ok($$insert into tax.invoice_line (invoice_id, description, hsn, qty, taxable_paise, gst_rate_bps)
  values ('a1000000-0000-7000-8000-000000000001', 'Widget', '1234', 0, 1000, 1800)$$,
  '23514', null, 'line qty must be positive');
select throws_ok($$insert into tax.invoice_line (invoice_id, description, hsn, qty, taxable_paise, gst_rate_bps)
  values ('a1000000-0000-7000-8000-000000000001', 'Widget', '1234', 1, 1000, 2801)$$,
  '23514', null, 'line gst_rate_bps is bounded to 0..2800');
select throws_ok($$insert into tax.invoice_line (invoice_id, description, hsn, qty, taxable_paise, gst_rate_bps)
  values ('a1000000-0000-7000-8000-000000000001', 'Widget', '1234', 1, 1000, -1)$$,
  '23514', null, 'line gst_rate_bps cannot be negative');
select throws_ok($$insert into tax.invoice_line (invoice_id, description, hsn, qty, taxable_paise, gst_rate_bps)
  values ('a1000000-0000-7000-8000-000000000001', 'Widget', '1234', 1, -5, 0)$$,
  '23514', null, 'line taxable cannot be negative');
select throws_ok($$insert into tax.invoice_line (invoice_id, description, hsn, qty, taxable_paise, gst_rate_bps, sgst_paise)
  values ('a1000000-0000-7000-8000-000000000001', 'Widget', '1234', 1, 1000, 0, -1)$$,
  '23514', null, 'line component cannot be negative');
select lives_ok($$insert into tax.invoice_line (invoice_id, description, hsn, qty, taxable_paise, gst_rate_bps, round_off_paise)
  values ('a1000000-0000-7000-8000-000000000001', 'Widget', '1234', 1, 1000, 0, -1)$$,
  'line round_off may be negative');
select throws_ok($$insert into tax.invoice_line (invoice_id, description, hsn, qty, taxable_paise, gst_rate_bps)
  values (gen_random_uuid(), 'Widget', '1234', 1, 1000, 0)$$,
  '23503', null, 'a line must reference an existing invoice');

-- ---------- credit_note ----------
select lives_ok($$insert into tax.credit_note (id, invoice_id, issuer_id, fy, number, reason, taxable_paise, cgst_paise, sgst_paise, total_paise)
  values ('c1000000-0000-7000-8000-000000000001', 'a1000000-0000-7000-8000-000000000001', 'GSTIN-S1', '2026-27', 'CN/2026-27/1', 'return', 500, 45, 45, 590)$$,
  'a consistent credit note is accepted');
select throws_ok($$insert into tax.credit_note (id, invoice_id, issuer_id, fy, number, reason, taxable_paise, total_paise)
  values (gen_random_uuid(), 'a1000000-0000-7000-8000-000000000001', 'GSTIN-S1', '2026-27', 'CN/2', 'bogus', 0, 0)$$,
  '23514', null, 'credit note reason is restricted');
select throws_ok($$insert into tax.credit_note (id, invoice_id, issuer_id, fy, number, reason, taxable_paise, total_paise)
  values (gen_random_uuid(), 'a1000000-0000-7000-8000-000000000001', 'GSTIN-S1', '2026-27', 'CN/3', 'return', 100, 99)$$,
  '23514', null, 'credit note total must equal taxable + taxes + round_off');
select throws_ok($$insert into tax.credit_note (id, invoice_id, issuer_id, fy, number, reason, taxable_paise, cgst_paise, igst_paise, total_paise)
  values (gen_random_uuid(), 'a1000000-0000-7000-8000-000000000001', 'GSTIN-S1', '2026-27', 'CN/4', 'return', 100, 9, 18, 127)$$,
  '23514', null, 'credit note igst cannot coexist with cgst/sgst');
select throws_ok($$insert into tax.credit_note (id, invoice_id, issuer_id, fy, number, reason, taxable_paise, total_paise)
  values (gen_random_uuid(), 'a1000000-0000-7000-8000-000000000001', 'GSTIN-S1', '2026-27', 'cn/5', 'return', 0, 0)$$,
  '23514', null, 'credit note number must match the charset');
select throws_ok($$insert into tax.credit_note (id, invoice_id, issuer_id, fy, number, reason, taxable_paise, total_paise)
  values (gen_random_uuid(), 'a1000000-0000-7000-8000-000000000001', 'GSTIN-S1', '2026-27', 'CN/2026-27/1', 'return', 0, 0)$$,
  '23505', null, 'credit note number is unique per (issuer, fy)');
select throws_ok($$insert into tax.credit_note (id, invoice_id, issuer_id, fy, number, reason, taxable_paise, total_paise)
  values (gen_random_uuid(), gen_random_uuid(), 'GSTIN-S1', '2026-27', 'CN/6', 'return', 0, 0)$$,
  '23503', null, 'a credit note must reference an existing invoice');

-- ---------- tcs_record / tds_record ----------
select lives_ok($$insert into tax.tcs_record (seller_id, order_item_id, fy, period, base_paise, rate_bps, rate_row_id, amount_paise)
  values ('a5000000-0000-7000-8000-0000000000a1', 'd1000000-0000-7000-8000-000000000001', '2026-27', '2026-12-01', 1000, 1, 1, 10)$$,
  'a TCS record is accepted');
select is((select kind from tax.tcs_record where order_item_id = 'd1000000-0000-7000-8000-000000000001'), 'collected', 'tcs kind defaults to collected');
select lives_ok($$insert into tax.tcs_record (seller_id, order_item_id, fy, period, kind, base_paise, rate_bps, rate_row_id, amount_paise)
  values ('a5000000-0000-7000-8000-0000000000a1', 'd1000000-0000-7000-8000-000000000001', '2026-27', '2026-12-01', 'reversal', 1000, 1, 1, 10)$$,
  'a reversal row for the same item is a separate row');
select throws_ok($$insert into tax.tcs_record (seller_id, order_item_id, fy, period, base_paise, rate_bps, rate_row_id, amount_paise)
  values ('a5000000-0000-7000-8000-0000000000a1', 'd1000000-0000-7000-8000-000000000001', '2026-27', '2026-12-01', 1000, 1, 1, 10)$$,
  '23505', null, 'one tcs row per order item per kind');
select throws_ok($$insert into tax.tcs_record (seller_id, order_item_id, fy, period, kind, base_paise, rate_bps, rate_row_id, amount_paise)
  values ('a5000000-0000-7000-8000-0000000000a1', gen_random_uuid(), '2026-27', '2026-12-01', 'bogus', 1, 1, 1, 1)$$,
  '23514', null, 'tcs kind is restricted');
select throws_ok($$insert into tax.tcs_record (seller_id, order_item_id, fy, period, base_paise, rate_bps, rate_row_id, amount_paise)
  values ('a5000000-0000-7000-8000-0000000000a1', gen_random_uuid(), '2026-27', '2026-12-01', -1, 1, 1, 1)$$,
  '23514', null, 'tcs base cannot be negative');
select throws_ok($$insert into tax.tcs_record (seller_id, order_item_id, fy, period, base_paise, rate_bps, rate_row_id, amount_paise)
  values ('a5000000-0000-7000-8000-0000000000a1', gen_random_uuid(), '2026-27', '2026-12-01', 1, -1, 1, 1)$$,
  '23514', null, 'tcs rate cannot be negative');
select throws_ok($$insert into tax.tcs_record (seller_id, order_item_id, fy, period, base_paise, rate_bps, rate_row_id, amount_paise)
  values ('a5000000-0000-7000-8000-0000000000a1', gen_random_uuid(), '2026', '2026-12-01', 1, 1, 1, 1)$$,
  '23514', null, 'tcs fy must be YYYY-YY');

select lives_ok($$insert into tax.tds_record (seller_id, order_item_id, fy, quarter, base_paise, rate_bps, rate_row_id, amount_paise)
  values ('a5000000-0000-7000-8000-0000000000a1', 'd2000000-0000-7000-8000-000000000001', '2026-27', 3, 1000, 1, 1, 1)$$,
  'a TDS record is accepted');
select is((select kind from tax.tds_record where order_item_id = 'd2000000-0000-7000-8000-000000000001'), 'deducted', 'tds kind defaults to deducted');
select is((select seller_collected_cash from tax.tds_record where order_item_id = 'd2000000-0000-7000-8000-000000000001'), false,
          'seller_collected_cash defaults to false');
select throws_ok($$insert into tax.tds_record (seller_id, order_item_id, fy, quarter, base_paise, rate_bps, rate_row_id, amount_paise)
  values ('a5000000-0000-7000-8000-0000000000a1', 'd2000000-0000-7000-8000-000000000001', '2026-27', 3, 1000, 1, 1, 1)$$,
  '23505', null, 'one tds row per order item per kind');
select throws_ok($$insert into tax.tds_record (seller_id, order_item_id, fy, quarter, base_paise, rate_bps, rate_row_id, amount_paise)
  values ('a5000000-0000-7000-8000-0000000000a1', gen_random_uuid(), '2026-27', 5, 1, 1, 1, 1)$$,
  '23514', null, 'tds quarter is 1..4');
select throws_ok($$insert into tax.tds_record (seller_id, order_item_id, fy, quarter, base_paise, rate_bps, rate_row_id, amount_paise)
  values ('a5000000-0000-7000-8000-0000000000a1', gen_random_uuid(), '2026-27', 0, 1, 1, 1, 1)$$,
  '23514', null, 'tds quarter 0 is rejected');
select throws_ok($$insert into tax.tds_record (seller_id, order_item_id, fy, quarter, kind, base_paise, rate_bps, rate_row_id, amount_paise)
  values ('a5000000-0000-7000-8000-0000000000a1', gen_random_uuid(), '2026-27', 1, 'bogus', 1, 1, 1, 1)$$,
  '23514', null, 'tds kind is restricted');
select lives_ok($$insert into tax.tds_record (seller_id, order_item_id, fy, quarter, kind, base_paise, rate_bps, rate_row_id, amount_paise)
  values ('a5000000-0000-7000-8000-0000000000a1', 'd2000000-0000-7000-8000-000000000001', '2026-27', 3, 'exempt', 1000, 0, 1, 0)$$,
  'an exempt row for the same item is a separate row');

-- ---------- immutability ----------
-- invoice: never deleted; only status issued->cancelled, pdf_path, irn may change
select throws_like($$delete from tax.invoice where id = 'a1000000-0000-7000-8000-000000000002'$$, 'append_only%', 'an invoice cannot be deleted');
select throws_like($$update tax.invoice set taxable_paise = 1 where id = 'a1000000-0000-7000-8000-000000000002'$$,
  'append_only%', 'invoice amounts cannot be edited');
select throws_like($$update tax.invoice set number = 'INV/2026-27/99' where id = 'a1000000-0000-7000-8000-000000000002'$$,
  'append_only%', 'invoice number cannot be edited');
select throws_like($$update tax.invoice set customer_snapshot = '{}'::jsonb where id = 'a1000000-0000-7000-8000-000000000002'$$,
  'append_only%', 'invoice customer snapshot cannot be edited');
select lives_ok($$update tax.invoice set pdf_path = 'invoices/2.pdf', irn = 'irn-2' where id = 'a1000000-0000-7000-8000-000000000002'$$,
  'pdf_path and irn can be set');
select is((select pdf_path from tax.invoice where id = 'a1000000-0000-7000-8000-000000000002'), 'invoices/2.pdf', 'pdf_path was stored');
select lives_ok($$update tax.invoice set status = 'cancelled' where id = 'a1000000-0000-7000-8000-000000000002'$$,
  'an issued invoice can become cancelled');
select throws_like($$update tax.invoice set status = 'issued' where id = 'a1000000-0000-7000-8000-000000000002'$$,
  'illegal_transition%', 'a cancelled invoice cannot be re-issued');
select throws_like($$update tax.invoice set status = 'cancelled', taxable_paise = 5 where id = 'a1000000-0000-7000-8000-000000000001'$$,
  'append_only%', 'cancelling together with an amount edit is rejected');

select throws_like($$update tax.invoice_line set qty = 9 where invoice_id = 'a1000000-0000-7000-8000-000000000001'$$,
  'append_only%', 'invoice lines cannot be updated');
select throws_like($$delete from tax.invoice_line where invoice_id = 'a1000000-0000-7000-8000-000000000001'$$,
  'append_only%', 'invoice lines cannot be deleted');
select throws_like($$update tax.credit_note set taxable_paise = 1 where id = 'c1000000-0000-7000-8000-000000000001'$$,
  'append_only%', 'credit notes cannot be updated');
select throws_like($$delete from tax.credit_note where id = 'c1000000-0000-7000-8000-000000000001'$$,
  'append_only%', 'credit notes cannot be deleted');
select throws_like($$update tax.tcs_record set amount_paise = 1 where order_item_id = 'd1000000-0000-7000-8000-000000000001'$$,
  'append_only%', 'tcs records cannot be updated');
select throws_like($$delete from tax.tcs_record where order_item_id = 'd1000000-0000-7000-8000-000000000001'$$,
  'append_only%', 'tcs records cannot be deleted');
select throws_like($$update tax.tds_record set amount_paise = 1 where order_item_id = 'd2000000-0000-7000-8000-000000000001'$$,
  'append_only%', 'tds records cannot be updated');
select throws_like($$delete from tax.tds_record where order_item_id = 'd2000000-0000-7000-8000-000000000001'$$,
  'append_only%', 'tds records cannot be deleted');
select throws_like($$delete from tax.invoice_counter where issuer_id = 'CHK-1'$$,
  'append_only%', 'a counter row cannot be deleted (numbering would restart)');

set constraints all immediate;
select throws_like($$truncate tax.invoice cascade$$, 'append_only%', 'TRUNCATE invoice is rejected');
select throws_like($$truncate tax.invoice_line$$, 'append_only%', 'TRUNCATE invoice_line is rejected');
select throws_like($$truncate tax.credit_note$$, 'append_only%', 'TRUNCATE credit_note is rejected');
select throws_like($$truncate tax.tcs_record$$, 'append_only%', 'TRUNCATE tcs_record is rejected');
select throws_like($$truncate tax.tds_record$$, 'append_only%', 'TRUNCATE tds_record is rejected');
select throws_like($$truncate tax.invoice_counter$$, 'append_only%', 'TRUNCATE invoice_counter is rejected');

-- ---------- allocate_invoice_no: sequence, independence, gaplessness ----------
select is(tax.allocate_invoice_no('ALLOC-A', 'INV', '2026-27'), 1, 'first allocation is 1');
select is(tax.allocate_invoice_no('ALLOC-A', 'INV', '2026-27'), 2, 'second allocation is 2');
select is(tax.allocate_invoice_no('ALLOC-A', 'INV', '2026-27'), 3, 'third allocation is 3');
select is((select last_no from tax.invoice_counter where issuer_id = 'ALLOC-A' and doc_type = 'INV' and fy = '2026-27'), 3,
          'the counter row holds the last allocated number');

-- a raising block rolls its allocation back, so the next call reuses the number (no gap)
select throws_like($q$do $x$
  begin
    perform tax.allocate_invoice_no('ALLOC-A', 'INV', '2026-27');
    raise exception 'boom_after_alloc';
  end $x$$q$, 'boom_after_alloc%', 'an allocation inside a failing block raises as expected');
select is((select last_no from tax.invoice_counter where issuer_id = 'ALLOC-A' and doc_type = 'INV' and fy = '2026-27'), 3,
          'the rolled-back allocation left the counter at 3');
select is(tax.allocate_invoice_no('ALLOC-A', 'INV', '2026-27'), 4, 'the next allocation is 4: no gap after a rollback');

-- a rolled-back FIRST allocation also leaves no counter row behind
select throws_like($q$do $x$
  begin
    perform tax.allocate_invoice_no('ALLOC-ROLL', 'INV', '2026-27');
    raise exception 'boom_first';
  end $x$$q$, 'boom_first%', 'a first allocation inside a failing block raises as expected');
select is((select count(*)::int from tax.invoice_counter where issuer_id = 'ALLOC-ROLL'), 0, 'a rolled-back first allocation leaves no counter row');
select is(tax.allocate_invoice_no('ALLOC-ROLL', 'INV', '2026-27'), 1, 'numbering for that series still starts at 1');

-- independent counters per issuer, doc_type and fy
select is(tax.allocate_invoice_no('ALLOC-B', 'INV', '2026-27'), 1, 'another issuer starts at 1');
select is(tax.allocate_invoice_no('ALLOC-A', 'BOS', '2026-27'), 1, 'another doc_type starts at 1');
select is(tax.allocate_invoice_no('ALLOC-A', 'CN', '2026-27'), 1, 'the CN series is separate and starts at 1');
select is(tax.allocate_invoice_no('ALLOC-A', 'INV', '2027-28'), 1, 'a new financial year starts at 1');
select is(tax.allocate_invoice_no('ALLOC-A', 'INV', '2026-27'), 5, 'the original series was not disturbed');
select is(tax.allocate_invoice_no('ALLOC-A', 'FEE', '2026-27'), 1, 'FEE series starts at 1');
select is(tax.allocate_invoice_no('ALLOC-A', 'SIM', '2026-27'), 1, 'SIM series starts at 1');

-- the returned values are exactly 1..N with no duplicate
select is((select array_agg(n order by n) from (select tax.allocate_invoice_no('ALLOC-SEQ', 'INV', '2026-27') as n
                                                  from generate_series(1, 10)) s),
          array[1,2,3,4,5,6,7,8,9,10], 'ten allocations return 1..10 with no gap or duplicate');

-- input validation
select throws_like($$select tax.allocate_invoice_no(null, 'INV', '2026-27')$$, 'invalid_input%', 'a null issuer is rejected');
select throws_like($$select tax.allocate_invoice_no('', 'INV', '2026-27')$$, 'invalid_input%', 'an empty issuer is rejected');
select throws_like($$select tax.allocate_invoice_no('ALLOC-C', 'XXX', '2026-27')$$, 'invalid_input%', 'an unknown doc_type is rejected');
select throws_like($$select tax.allocate_invoice_no('ALLOC-C', null, '2026-27')$$, 'invalid_input%', 'a null doc_type is rejected');
select throws_like($$select tax.allocate_invoice_no('ALLOC-C', 'INV', '2026')$$, 'invalid_input%', 'a malformed fy is rejected');
select throws_like($$select tax.allocate_invoice_no('ALLOC-C', 'INV', null)$$, 'invalid_input%', 'a null fy is rejected');
select is((select count(*)::int from tax.invoice_counter where issuer_id = 'ALLOC-C'), 0, 'rejected calls create no counter row');

-- r_worker can allocate, and still cannot touch the tables directly
set local role r_worker;
do $x$
declare v int; v_direct text;
begin
  v := tax.allocate_invoice_no('ALLOC-W', 'INV', '2026-27');
  perform set_config('pgtap.worker_no', v::text, true);
  begin
    perform 1 from tax.invoice_counter limit 1;
    v_direct := 'readable';
  exception when insufficient_privilege then
    v_direct := 'denied';
  end;
  perform set_config('pgtap.worker_direct', v_direct, true);
exception when others then
  perform set_config('pgtap.worker_no', sqlstate || ' ' || sqlerrm, true);
end $x$;
reset role;
select is(current_setting('pgtap.worker_no'), '1', 'r_worker can allocate a number through the function');
select is(current_setting('pgtap.worker_direct'), 'denied', 'r_worker has no direct access to tax.invoice_counter');

-- ---------- policies (catalog) ----------
select policies_are('tax', 'invoice', array['seller_reads_own_invoice']::name[], 'invoice has only the seller-read policy');
select policies_are('tax', 'invoice_counter', array['staff_reads_invoice_counter']::name[], 'invoice_counter has only the staff-read policy');
select policies_are('tax', 'tcs_record', array['staff_reads_tcs']::name[], 'tcs_record has only the staff-read policy');
select policies_are('tax', 'tds_record', array['staff_reads_tds']::name[], 'tds_record has only the staff-read policy');
select policies_are('tax', 'invoice_line', array[]::name[], 'invoice_line has no client policy');
select policies_are('tax', 'credit_note', array[]::name[], 'credit_note has no client policy');

-- ---------- policies (behaviour) ----------
-- Fixtures: seller owner of seller a5...a1; a platform finance user holding tax.read; an unrelated user.
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select 'aa000000-0000-7000-8000-0000000000aa'::uuid, id, 'a5000000-0000-7000-8000-0000000000a1'::uuid,
       '00000000-0000-7000-8000-000000000001'::uuid
  from identity.role where code = 'seller_owner';
insert into identity.role (id, code, scope) values ('e1000000-0000-7000-8000-000000000001', 'pgtap_tax_finance', 'platform');
insert into identity.permission (role_id, code) values ('e1000000-0000-7000-8000-000000000001', 'tax.read');
insert into identity.user_role (user_id, role_id, granted_by)
values ('bb000000-0000-7000-8000-0000000000bb', 'e1000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000001');

-- No client grants exist on `tax`; to exercise the RLS policies grant SELECT inside this rolled-back transaction only.
grant usage on schema tax to authenticated;
grant select on tax.invoice_counter, tax.invoice, tax.invoice_line, tax.credit_note, tax.tcs_record, tax.tds_record to authenticated;

set local role authenticated;

select set_config('request.jwt.claims', '{"sub":"aa000000-0000-7000-8000-0000000000aa","role":"authenticated","aal":"aal2"}', true);
select is((select array_agg(number order by number) from tax.invoice),
          array['INV/2026-27/1','INV/2026-27/2']::text[], 'a seller sees only their own invoices');
select is((select count(*)::int from tax.invoice_line), 0, 'a seller cannot read invoice_line (no policy)');
select is((select count(*)::int from tax.credit_note), 0, 'a seller cannot read credit_note directly (api.my_credit_notes later)');
select is((select count(*)::int from tax.invoice_counter), 0, 'a seller cannot read invoice_counter');
select is((select count(*)::int from tax.tcs_record), 0, 'a seller cannot read tcs_record');
select is((select count(*)::int from tax.tds_record), 0, 'a seller cannot read tds_record');

select set_config('request.jwt.claims', '{"sub":"bb000000-0000-7000-8000-0000000000bb","role":"authenticated","aal":"aal2"}', true);
select ok((select count(*)::int from tax.invoice_counter) >= 1, 'finance staff (tax.read) read invoice_counter');
select is((select count(*)::int from tax.tcs_record), 2, 'finance staff read tcs_record');
select is((select count(*)::int from tax.tds_record), 2, 'finance staff read tds_record');
select is((select count(*)::int from tax.invoice), 0, 'finance staff have no invoice policy (seller scope only)');
select is((select count(*)::int from tax.credit_note), 0, 'finance staff cannot read credit_note directly');

select set_config('request.jwt.claims', '{"sub":"cc000000-0000-7000-8000-0000000000cc","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from tax.invoice), 0, 'an unrelated user sees no invoices');
select is((select count(*)::int from tax.invoice_counter), 0, 'an unrelated user sees no counters');
select is((select count(*)::int from tax.tcs_record), 0, 'an unrelated user sees no tcs records');
select is((select count(*)::int from tax.tds_record), 0, 'an unrelated user sees no tds records');
select throws_ok($$insert into tax.invoice_counter (issuer_id, doc_type, fy) values ('HACK', 'INV', '2026-27')$$,
  '42501', null, 'clients cannot write counters directly');
reset role;

select * from finish();
rollback;
