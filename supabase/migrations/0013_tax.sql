-- 0013_tax
-- Source: docs/DBSCHEMA.md section 14 (tax: invoice_counter, invoice, invoice_line, credit_note, tcs_record, tds_record),
-- 4.x patterns, 24 checklist, 29.1 conflicts C-13/C-14/C-18/C-19.
--
-- NO invoice totals are built here. The GST rounding sequence is [VERIFY - CA]: the tables carry per-line components plus
-- an explicit round_off_paise and the spec's CHECK (total = taxable + taxes + round_off); there is NO rounding rule, NO GST
-- rate, NO TCS/TDS rate and NO default anywhere in this file. No seeds.
--
-- ONE function is built: tax.allocate_invoice_no, the gapless counter ("invoice with a gapless number" is an M1 invariant
-- and has nothing to do with rounding). It returns the integer sequence only: DBSCHEMA 14 gives the number column's
-- charset (^[A-Z0-9/-]{1,16}$) but NO format (prefix, padding, FY segment), so no formatting helper is invented.
-- Not here (later): issue_invoice, issue_platform_fee_invoice, issue_credit_note, cancel_invoice_via_credit_note,
-- record_tcs, record_tds, reverse_tcs_tds, export_gstr8, export_form_26q, api.my_credit_notes, the customer invoice helper.
--
-- Cross-module links (oms, parties, payments, pricing config) are plain columns with "ref:" comments, never FKs (3.2 rule 3).
set lock_timeout = '5s';

grant usage on schema tax to r_tax;
alter schema tax owner to r_tax;

-- ===== 14 Tables =====
create table tax.invoice_counter (
  issuer_id text not null,                                   -- seller GSTIN | enrolment no. | Udyam | platform GSTIN
  doc_type  text not null check (doc_type in ('INV','BOS','SIM','FEE','CN')),   -- invoice, bill of supply, simple invoice (C), platform fee invoice, credit note
  fy        text not null check (fy ~ '^[0-9]{4}-[0-9]{2}$'),
  last_no   int  not null default 0 check (last_no >= 0),
  primary key (issuer_id, doc_type, fy)
);

create table tax.invoice (
  id                  uuid primary key,
  issuer_id           text not null,
  issuer_type         text not null check (issuer_type in ('seller','platform')),
  seller_id           uuid,                                  -- ref: parties.seller(id); FEE invoice addressee is the seller (set seller_id) [TBD per spec]
  doc_type            text not null check (doc_type in ('INV','BOS','SIM','FEE')),
  fy                  text not null check (fy ~ '^[0-9]{4}-[0-9]{2}$'),   -- format check added (spec had none; same as invoice_counter.fy)
  number              text not null check (number ~ '^[A-Z0-9/-]{1,16}$'),
  order_id            uuid,                                  -- ref: oms.order(id)
  shipment_id         uuid,                                  -- ref: oms.shipment(id)
  customer_snapshot   jsonb,                                 -- name/address/GSTIN if B2B; PII
  place_of_supply_state text not null,
  taxable_paise       bigint not null check (taxable_paise >= 0),
  cgst_paise          bigint not null default 0 check (cgst_paise >= 0),   -- non-negative checks added (spec had none)
  sgst_paise          bigint not null default 0 check (sgst_paise >= 0),
  igst_paise          bigint not null default 0 check (igst_paise >= 0),
  round_off_paise     bigint not null default 0,             -- signed; [VERIFY - CA] the only residual field
  total_paise         bigint not null check (total_paise >= 0),
  irn                 text unique,                           -- e-invoice, qualifying B2B only (via GSP)
  status              text not null default 'issued' check (status in ('issued','cancelled')),   -- cancelled only via credit note
  issued_at           timestamptz not null default now(),
  pdf_path            text,                                  -- private Storage; signed URLs only
  unique (issuer_id, doc_type, fy, number),
  check (total_paise = taxable_paise + cgst_paise + sgst_paise + igst_paise + round_off_paise),
  check (igst_paise = 0 or (cgst_paise = 0 and sgst_paise = 0))
);
create index on tax.invoice (seller_id, issued_at desc);       -- RLS policy column seller_id
create index on tax.invoice (order_id);
create unique index one_sale_invoice_per_shipment on tax.invoice (shipment_id) where doc_type in ('INV','BOS','SIM');

create table tax.invoice_line (
  id              bigint generated always as identity primary key,
  invoice_id      uuid not null references tax.invoice(id),
  order_item_id   uuid,                                       -- ref: oms.order_item(id); no FK
  description     text not null,
  hsn             text not null,
  qty             int not null check (qty > 0),
  taxable_paise   bigint not null check (taxable_paise >= 0),
  gst_rate_bps    int not null check (gst_rate_bps between 0 and 2800),
  cgst_paise      bigint not null default 0 check (cgst_paise >= 0),
  sgst_paise      bigint not null default 0 check (sgst_paise >= 0),
  igst_paise      bigint not null default 0 check (igst_paise >= 0),
  round_off_paise bigint not null default 0                   -- signed; [VERIFY - CA]
);
create index on tax.invoice_line (invoice_id);

create table tax.credit_note (
  id              uuid primary key,
  invoice_id      uuid not null references tax.invoice(id),
  issuer_id       text not null,
  fy              text not null check (fy ~ '^[0-9]{4}-[0-9]{2}$'),
  number          text not null check (number ~ '^[A-Z0-9/-]{1,16}$'),     -- series 'CN', separate from invoices
  reason          text not null check (reason in ('return','cancellation','price_adjustment','rto','claim','correction')),
  refund_id       uuid,                                       -- ref: payments.refund(id)
  taxable_paise   bigint not null check (taxable_paise >= 0),
  cgst_paise      bigint not null default 0 check (cgst_paise >= 0),
  sgst_paise      bigint not null default 0 check (sgst_paise >= 0),
  igst_paise      bigint not null default 0 check (igst_paise >= 0),
  round_off_paise bigint not null default 0,                  -- signed; [VERIFY - CA]
  total_paise     bigint not null check (total_paise >= 0),
  issued_at       timestamptz not null default now(),
  unique (issuer_id, fy, number),
  check (total_paise = taxable_paise + cgst_paise + sgst_paise + igst_paise + round_off_paise),
  check (igst_paise = 0 or (cgst_paise = 0 and sgst_paise = 0))   -- same intra/inter-state rule as invoice (added; spec had it on invoice only)
);
create index on tax.credit_note (invoice_id);

create table tax.tcs_record (            -- GST TCS (Segments A, B; none for C); append-only, reversal rows for returns
  id              bigint generated always as identity primary key,
  seller_id       uuid not null,                              -- ref: parties.seller(id)
  order_item_id   uuid not null,                              -- ref: oms.order_item(id)
  fy              text not null check (fy ~ '^[0-9]{4}-[0-9]{2}$'),
  period          date not null,                              -- first day of GSTR-8 month (IST)
  kind            text not null default 'collected' check (kind in ('collected','reversal')),
  base_paise      bigint not null check (base_paise >= 0),
  rate_bps        int not null check (rate_bps >= 0),         -- value comes from a config row; no rate is defined here
  rate_row_id     bigint not null,                            -- config row id (D11); ref: platform.config_value
  amount_paise    bigint not null check (amount_paise >= 0),
  journal_key     text,                                       -- ref: ledger.journal_key(idempotency_key)
  created_at      timestamptz not null default now(),
  unique (order_item_id, kind)
);
create index on tax.tcs_record (seller_id, period);

create table tax.tds_record (            -- Income-tax TDS on gross sales incl. seller-collected cash; per PAN via seller_id
  id              bigint generated always as identity primary key,
  seller_id       uuid not null,                              -- ref: parties.seller(id)
  order_item_id   uuid not null,                              -- ref: oms.order_item(id)
  fy              text not null check (fy ~ '^[0-9]{4}-[0-9]{2}$'),
  quarter         smallint not null check (quarter between 1 and 4),
  kind            text not null default 'deducted' check (kind in ('deducted','reversal','exempt')),
  seller_collected_cash boolean not null default false,
  base_paise      bigint not null check (base_paise >= 0),
  rate_bps        int not null check (rate_bps >= 0),         -- rates are [VERIFY - CA] config rows; none defined here
  rate_row_id     bigint not null,                            -- ref: platform.config_value
  amount_paise    bigint not null check (amount_paise >= 0),
  journal_key     text,
  created_at      timestamptz not null default now(),
  unique (order_item_id, kind)
);
create index on tax.tds_record (seller_id, fy, quarter);

-- ===== RLS (same migration as the tables; D2/D5: no client writes anywhere) =====
alter table tax.invoice_counter enable row level security;
alter table tax.invoice         enable row level security;
alter table tax.invoice_line    enable row level security;
alter table tax.credit_note     enable row level security;
alter table tax.tcs_record      enable row level security;
alter table tax.tds_record      enable row level security;

-- sellers read their own invoices (C-18 form)
create policy seller_reads_own_invoice on tax.invoice for select to authenticated
  using (seller_id = any (coalesce((select api.current_seller_ids()), '{}'::uuid[])));
-- finance / staff
create policy staff_reads_invoice_counter on tax.invoice_counter for select to authenticated
  using ((select api.has_permission('tax.read')));
create policy staff_reads_tcs on tax.tcs_record for select to authenticated
  using ((select api.has_permission('tax.read')));
create policy staff_reads_tds on tax.tds_record for select to authenticated
  using ((select api.has_permission('tax.read')));
-- invoice_line, credit_note: NO client policy (deny-all). Sellers read credit notes through api.my_credit_notes and
-- customers read invoices through a security-definer helper (invoice PII); both are later migrations (14 RLS).

-- ===== Immutability triggers =====
-- Strictly forbid mutation. (docs/DBSCHEMA.md 14 names platform.tg_forbid_mutation(), which does not exist in 0002; tax
-- carries its own copy, like ledger.tg_forbid_mutation in 0010, C-19.)
create function tax.tg_forbid_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'append_only: % on %.%', tg_op, tg_table_schema, tg_table_name using errcode = 'P0001';
end $$;

-- invoice: never deleted; only status issued->cancelled (via cancel_invoice_via_credit_note) and pdf_path / irn may change.
create function tax.tg_invoice_limited_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - 'status' - 'pdf_path' - 'irn') is distinct from (to_jsonb(old) - 'status' - 'pdf_path' - 'irn') then
    raise exception 'append_only: an issued invoice is immutable; only status, pdf_path and irn may change' using errcode = 'P0001';
  end if;
  if new.status is distinct from old.status and not (old.status = 'issued' and new.status = 'cancelled') then
    raise exception 'illegal_transition: invoice status % -> %', old.status, new.status using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger invoice_no_delete before delete on tax.invoice
  for each row execute function tax.tg_forbid_mutation();
create trigger invoice_limited_update before update on tax.invoice
  for each row execute function tax.tg_invoice_limited_update();
create trigger invoice_no_truncate before truncate on tax.invoice
  for each statement execute function tax.tg_forbid_mutation();

-- invoice_line: insert-only (added; spec lists no trigger but the lines are part of the legal document)
create trigger invoice_line_append_only before update or delete on tax.invoice_line
  for each row execute function tax.tg_forbid_mutation();
create trigger invoice_line_no_truncate before truncate on tax.invoice_line
  for each statement execute function tax.tg_forbid_mutation();

create trigger credit_note_no_mutation before update or delete on tax.credit_note
  for each row execute function tax.tg_forbid_mutation();
create trigger credit_note_no_truncate before truncate on tax.credit_note
  for each statement execute function tax.tg_forbid_mutation();

create trigger tcs_append_only before update or delete on tax.tcs_record
  for each row execute function tax.tg_forbid_mutation();
create trigger tcs_no_truncate before truncate on tax.tcs_record
  for each statement execute function tax.tg_forbid_mutation();

create trigger tds_append_only before update or delete on tax.tds_record
  for each row execute function tax.tg_forbid_mutation();
create trigger tds_no_truncate before truncate on tax.tds_record
  for each statement execute function tax.tg_forbid_mutation();

-- invoice_counter: rows are only ever created/incremented by allocate_invoice_no; never deleted or truncated (a lost
-- counter row would restart numbering and duplicate numbers). UPDATE is the increment itself, so it stays allowed.
create trigger invoice_counter_no_delete before delete on tax.invoice_counter
  for each row execute function tax.tg_forbid_mutation();
create trigger invoice_counter_no_truncate before truncate on tax.invoice_counter
  for each statement execute function tax.tg_forbid_mutation();

-- ===== tax.allocate_invoice_no (internal, never exposed to clients) =====
-- Gapless per (issuer_id, doc_type, fy): the upsert takes the counter row lock, so concurrent allocations for the same
-- series serialise until the holder commits or rolls back; a rolled-back transaction (or subtransaction) rolls the
-- increment back with it and burns no number. Call it inside the short transaction that also writes the invoice row, at
-- dispatch/delivery time, never batched (14). Returns the integer sequence 1..N; formatting into tax.invoice.number is
-- not defined by the spec and is left to issue_invoice.
create function tax.allocate_invoice_no(p_issuer_id text, p_doc_type text, p_fy text) returns int
language plpgsql security definer set search_path = '' as $$
declare v_no int;
begin
  if p_issuer_id is null or length(p_issuer_id) = 0 then
    raise exception 'invalid_input: issuer_id required' using errcode = 'P0001';
  end if;
  if p_doc_type is null or p_doc_type not in ('INV','BOS','SIM','FEE','CN') then
    raise exception 'invalid_input: unknown doc_type %', p_doc_type using errcode = 'P0001';
  end if;
  if p_fy is null or p_fy !~ '^[0-9]{4}-[0-9]{2}$' then
    raise exception 'invalid_input: fy must look like 2026-27' using errcode = 'P0001';
  end if;
  insert into tax.invoice_counter as c (issuer_id, doc_type, fy, last_no)
  values (p_issuer_id, p_doc_type, p_fy, 1)
  on conflict (issuer_id, doc_type, fy) do update set last_no = c.last_no + 1
  returning c.last_no into v_no;
  return v_no;
end $$;

-- ===== Ownership (hosted pattern from 0002/0004: the migrating role is not a superuser) =====
alter table tax.invoice_counter owner to r_tax;
alter table tax.invoice         owner to r_tax;
alter table tax.invoice_line    owner to r_tax;
alter table tax.credit_note     owner to r_tax;
alter table tax.tcs_record      owner to r_tax;
alter table tax.tds_record      owner to r_tax;

alter function tax.tg_forbid_mutation()                       owner to r_tax;
alter function tax.tg_invoice_limited_update()                owner to r_tax;
alter function tax.allocate_invoice_no(text, text, text)      owner to r_tax;

-- ===== Grants: RPC-only writes. Nothing for clients; the worker may call the internal function. =====
revoke all on all tables    in schema tax from public, anon, authenticated, service_role;
revoke all on all sequences in schema tax from public, anon, authenticated, service_role;
revoke all on all functions in schema tax from public, anon, authenticated, service_role;
revoke all on schema tax from public, anon, authenticated, service_role;

grant usage on schema tax to r_worker;
grant execute on function tax.allocate_invoice_no(text, text, text) to r_worker;
