-- 0012_cart_payments
-- Source: docs/DBSCHEMA.md section 10 (cart) and section 12 (payments), sections 3.1-3.2 (owner roles, no cross-schema
-- FKs: "ref:" comments only), 4.1 (idempotency), 4.7 (RLS patterns), 24 (index checklist); docs/05-system-design.md D8.
-- Depends on 0001 (schemas cart/payments, roles r_cart/r_payments, partman) and 0004 (api.has_permission, used by the
-- finance read policies). Nothing here references oms, catalog, pricing, parties or identity tables. Written to apply
-- once, in one transaction, after 0011.
--
-- Tables only. NOT in this file (later migrations): the owner RPCs cart.add_item / update_item_qty / remove_item /
-- set_customisation / merge_guest_cart / checkout_preview / apply_coupon / clear_cart and payments.create_payment_intent /
-- apply_payment_captured / apply_payment_failed / poll_payment_status / create_refund / apply_refund_result /
-- record_webhook_event, and the api.get_cart() / api.my_payments reads. Payments never posts money itself (D8): there is no
-- ledger access here; apply_payment_captured and the refund RPCs will call ledger.post_entry from the worker path.
--
-- [TBD]/[VERIFY] kept exactly as the spec has them, nothing invented: cart_item.qty max 20 per line [TBD]; pa_provider
-- default 'cashfree' [VERIFY - vendor]; split_details jsonb [VERIFY - vendor: COD split]; webhook payload stored as raw jsonb
-- (shape is vendor-defined); webhook_event retention 8 years, partitions never dropped [VERIFY - CA/lawyer].
set lock_timeout = '5s';

grant usage on schema cart     to r_cart;
grant usage on schema payments to r_payments;
alter schema cart     owner to r_cart;
alter schema payments owner to r_payments;

-- =====================================================================================================================
-- 10. cart
-- =====================================================================================================================
create table cart.cart (
  id               uuid primary key,
  user_id          uuid,                                    -- ref: identity.user_profile(user_id); null for a guest cart
  guest_token_hash text unique,                             -- hash of the anonymous token (Turnstile-gated)
  status           text not null default 'active' check (status in ('active','converted','abandoned','merged')),
  coupon_code      text,
  pincode          char(6) check (pincode ~ '^[1-9][0-9]{5}$'),
  version          int not null default 1,
  updated_at       timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  check (user_id is not null or guest_token_hash is not null)
);
-- One active cart per user; guest carts (user_id null) are outside this index and keyed by guest_token_hash.
create unique index cart_one_active_per_user on cart.cart (user_id) where status = 'active' and user_id is not null;
create index cart_abandon on cart.cart (updated_at) where status = 'active';
-- RLS policy column (the unique index above only covers status = 'active')
create index cart_user on cart.cart (user_id) where user_id is not null;

create table cart.cart_item (
  id                uuid primary key,
  cart_id           uuid not null references cart.cart(id) on delete cascade,   -- cascade as written in section 10: retention purges delete carts
  sku_id            uuid not null,                          -- ref: catalog.sku(id)
  seller_id         uuid not null,                          -- ref: parties.seller(id)
  qty               int not null check (qty between 1 and 20),                  -- [TBD] max per line
  customisation     jsonb not null default '{}',
  added_price_paise bigint not null check (added_price_paise > 0),              -- "price changed since added" display only; never used for billing
  created_at        timestamptz not null default now()
);
create unique index cart_item_line_uq on cart.cart_item (cart_id, sku_id, md5(customisation::text));
create index cart_item_cart on cart.cart_item (cart_id);
create index cart_item_sku on cart.cart_item (sku_id);

alter table cart.cart      enable row level security;
alter table cart.cart_item enable row level security;
create policy own_cart on cart.cart for select to authenticated using (user_id = (select auth.uid()));
-- cart_item has no user_id: no client policy (deny-all); reads go through api.get_cart() (security definer).
-- Guests use the RPC only; anon has no table grants and no policy.

-- =====================================================================================================================
-- 12. payments
-- =====================================================================================================================
create table payments.payment_intent (
  id               uuid primary key,
  order_id         uuid not null,                                -- ref: oms.order(id) (no FK)
  method           text not null check (method in ('prepaid','cod')),
  amount_paise     bigint not null check (amount_paise > 0),
  status           text not null default 'created' check (status in
                     ('created','pending','captured','failed','expired','refunded_partial','refunded_full')),
  pa_provider      text not null default 'cashfree',             -- [VERIFY - vendor] final PA choice
  pa_order_id      text unique,                                  -- = Korza order id sent to the PA
  split_details    jsonb,                                        -- vendor split plan (delayed split) [VERIFY - vendor: COD split]
  expires_at       timestamptz not null,
  idempotency_key  text not null unique,                         -- 'pi:{order_id}'
  version          int not null default 0,
  created_at       timestamptz not null default now()
);
create index payment_intent_order on payments.payment_intent (order_id);
create index payment_intent_open_idx on payments.payment_intent (expires_at) where status in ('created','pending');

create table payments.payment_attempt (
  id               uuid primary key,
  intent_id        uuid not null references payments.payment_intent(id) on delete restrict,
  pa_payment_id    text unique,
  status           text not null check (status in ('initiated','pending','captured','failed','reversed')),
  instrument       text,                                         -- upi | card | netbanking | wallet (no PAN/VPA stored)
  amount_paise     bigint not null check (amount_paise > 0),
  failure_code     text,
  captured_at      timestamptz,
  created_at       timestamptz not null default now()
);
create index payment_attempt_intent on payments.payment_attempt (intent_id);
create unique index one_capture_per_intent on payments.payment_attempt (intent_id) where status = 'captured';

create table payments.refund (
  id               uuid primary key,
  intent_id        uuid not null references payments.payment_intent(id) on delete restrict,
  shipment_id      uuid,                                         -- ref: oms.shipment(id) (no FK)
  return_id        uuid,                                         -- ref: returns.return_request(id) (no FK)
  reason           text not null check (reason in ('cancel','return','late_capture','rto','goodwill','claim')),
  amount_paise     bigint not null check (amount_paise > 0),
  status           text not null default 'initiated' check (status in ('initiated','pending','processed','failed','manual')),
  pa_refund_id     text unique,
  idempotency_key  text not null unique,                         -- 'rf_{return_id}' | 'refund:{payment_id}:late' | 'rf_cancel_{shipment_id}'
  journal_key      text,                                         -- ref: ledger.journal_key.idempotency_key (pending -> posted/voided); no FK
  initiated_at     timestamptz not null default now(),
  processed_at     timestamptz,
  version          int not null default 0
);
create index refund_intent on payments.refund (intent_id);
create index refund_open_idx on payments.refund (initiated_at) where status in ('initiated','pending');
-- Sum of refunds per intent <= captured amount: enforced in create_refund under FOR UPDATE on the intent row (+ nightly check).

-- Global dedupe lives in this unpartitioned key table: a unique key on the partitioned webhook_event must contain the
-- partition key (05 section 4). record_webhook_event does INSERT ... ON CONFLICT DO NOTHING; zero rows = duplicate.
create table payments.webhook_event_key (        -- [new helper table, not in PRD A.5]
  provider    text not null,
  event_id    text not null,
  received_at timestamptz not null,
  primary key (provider, event_id)
);

create table payments.webhook_event (
  id             bigint generated always as identity,
  provider       text not null,
  event_id       text not null,
  event_type     text not null,
  received_at    timestamptz not null default now(),             -- partition key
  signature_ok   boolean not null,
  payload        jsonb not null,                                 -- raw body, redacted of PII/instrument data
  status         text not null default 'received' check (status in ('received','processed','ignored','failed')),
  processed_at   timestamptz,
  attempts       int not null default 0,
  primary key (id, received_at)
) partition by range (received_at);
create index webhook_event_provider_event on payments.webhook_event (provider, event_id);
create index webhook_event_pending_idx on payments.webhook_event (received_at) where status in ('received','failed');

-- Monthly partitions, 8 years [VERIFY - CA/lawyer]. pg_partman 5.x named-argument form, copied from 0002 (C-11).
select partman.create_parent(
  p_parent_table => 'payments.webhook_event', p_control => 'received_at', p_interval => '1 month', p_type => 'range', p_premake => 3
);
-- never dropped: money evidence
update partman.part_config set retention_keep_table = true, retention = null
 where parent_table = 'payments.webhook_event';

-- webhook_event: only status, processed_at and attempts may change; payload and identity are never edited; never deleted.
-- Same pattern as ledger.tg_entry_immutable (0010). The row triggers are cloned onto every partition.
create function payments.tg_webhook_event_limited_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'append_only: delete on payments.webhook_event' using errcode = 'P0001';
  end if;
  if (to_jsonb(new) - 'status' - 'processed_at' - 'attempts') = (to_jsonb(old) - 'status' - 'processed_at' - 'attempts') then
    return new;
  end if;
  raise exception 'append_only: only status, processed_at and attempts of webhook_event may change' using errcode = 'P0001';
end $$;
create trigger webhook_event_limited_update before update or delete on payments.webhook_event
  for each row execute function payments.tg_webhook_event_limited_update();

create function payments.tg_webhook_event_no_truncate() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'append_only: truncate on payments.webhook_event' using errcode = 'P0001';
end $$;
create trigger webhook_event_no_truncate before truncate on payments.webhook_event
  for each statement execute function payments.tg_webhook_event_no_truncate();

-- ===== RLS: enabled on every table in the creating migration; deny-all unless a policy is listed =====
alter table payments.payment_intent    enable row level security;
alter table payments.payment_attempt   enable row level security;
alter table payments.refund            enable row level security;
alter table payments.webhook_event_key enable row level security;   -- no policy: service/worker path only
alter table payments.webhook_event     enable row level security;   -- no policy: service/worker path only

-- Finance staff read via the permission checked in the table (section 12 RLS / grants). Sellers get no payments policy.
-- NOTE: 'finance.read' is not in the PRD 3.5 permission seed (0005, DBSCHEMA 25.3), so until it is seeded this policy
-- grants nothing (fail closed). Customers' own-intent read (api.my_payments over api.current_order_ids()) is NOT created:
-- that helper is "to be defined" (section 12) and needs oms.order. Both are tracked in the report, not guessed.
create policy finance_reads on payments.payment_intent  for select to authenticated using ((select api.has_permission('finance.read')));
create policy finance_reads on payments.payment_attempt for select to authenticated using ((select api.has_permission('finance.read')));
create policy finance_reads on payments.refund          for select to authenticated using ((select api.has_permission('finance.read')));

-- =====================================================================================================================
-- Ownership (hosted pattern from 0004/0009/0010: the migrating role is not a superuser but is a member of r_*)
-- =====================================================================================================================
alter table cart.cart                  owner to r_cart;
alter table cart.cart_item             owner to r_cart;
alter table payments.payment_intent    owner to r_payments;
alter table payments.payment_attempt   owner to r_payments;
alter table payments.refund            owner to r_payments;
alter table payments.webhook_event_key owner to r_payments;
alter table payments.webhook_event     owner to r_payments;

-- partitions pg_partman has already created (incl. the default partition); later ones come from partman maintenance
do $$
declare r record;
begin
  for r in
    select i.inhrelid::regclass as child
      from pg_inherits i
     where i.inhparent = 'payments.webhook_event'::regclass
  loop
    execute format('alter table %s owner to r_payments', r.child);
  end loop;
end $$;

alter function payments.tg_webhook_event_limited_update() owner to r_payments;
alter function payments.tg_webhook_event_no_truncate()    owner to r_payments;

-- =====================================================================================================================
-- Grants: none for any client role (RPC-only; only `api` is exposed). Revoked explicitly because hosted default
-- privileges may hand new objects to anon/authenticated/service_role.
-- =====================================================================================================================
revoke all on all tables    in schema cart     from public, anon, authenticated, service_role;
revoke all on all sequences in schema cart     from public, anon, authenticated, service_role;
revoke all on all functions in schema cart     from public, anon, authenticated, service_role;
revoke all on schema cart                      from public, anon, authenticated, service_role;
revoke all on all tables    in schema payments from public, anon, authenticated, service_role;
revoke all on all sequences in schema payments from public, anon, authenticated, service_role;
revoke all on all functions in schema payments from public, anon, authenticated, service_role;
revoke all on schema payments                  from public, anon, authenticated, service_role;
