-- 0296_seller_subscriptions: seller subscription plans and a manually-recorded, maker-checker subscription (slice 1 of a
-- new feature; owner request 2026-12-31, "to kisi ko apna product uper... suscription plan... apne product recommendation me
-- dikhenge"). docs/DBSCHEMA.md C-296.
--
-- SCOPE OF THIS SLICE: the subscription model, staff plan management, and the manual payment record + approve flow only.
-- Nothing reads this data to actually SHOW a sponsored product anywhere yet (home, search, category) -- that is slice 2, a
-- separate migration, once this slice is reviewed working. This mirrors how coupons (0160) shipped: slice 1 = model + admin
-- desk, "nothing reads a coupon yet, so no price changes"; here, "nothing shows a sponsored product yet, so no page changes".
--
-- WHY MANUAL PAYMENT, NOT RAZORPAY SUBSCRIPTIONS: a monthly/yearly RECURRING charge needs the Razorpay Subscriptions product,
-- a different API surface from the one-time Orders API the Razorpay plan (docs/RAZORPAY-PLAN.md) already covers, and even
-- that one-time flow has never made a real call yet (provider row stays 'mock' everywhere). Building subscriptions-grade
-- recurring billing now would be new, unreviewed surface ahead of the simpler flow going live. Owner decision (2026-12-31):
-- collect payment OUTSIDE the platform (UPI/bank transfer) and record it by hand, the same way settlement payouts and COD
-- refunds are recorded today (0073, 0288) -- two DIFFERENT real staff (maker records, checker approves), no new money-
-- handling permission key (reuses settlement.prepare / settlement.approve, the existing finance maker-checker pair).
--
-- WHY A SEPARATE "SPONSORED" SURFACE (not folded into search.search_products' relevance score, 0142): Consumer Protection
-- (E-Commerce) Rules require a paid position to be clearly labelled; 0142's own header already promises "there is no paid-
-- placement input anywhere in this function" and the (draft) "How we rank" page promises organic results are never sold.
-- Mixing a paying seller into the organic score would break both. Slice 2 will add a SEPARATE, clearly "Sponsored"-labelled
-- read, never touching search.rank_config() or search.search_products.
--
-- New tables:
--   growth.subscription_plan     admin-defined plans (name, price, monthly|yearly, active); no price or count is invented
--                                 here -- the ADMIN sets the actual numbers when creating a plan.
--   parties.seller_subscription  one row per subscription attempt: pending_payment -> awaiting_approval -> active|rejected,
--                                 active -> expired (by the sweep) or cancelled (not built: no cancel RPC in this slice).
--                                 amount_paise and billing_period are FROZEN from the plan at request time (a later plan
--                                 price change never changes a subscription already requested or active).
-- New permission key: subscriptions.manage (DRAFT: super_admin, ops_admin) -- create/edit plans, view the queue. NOT the
-- maker-checker money actions themselves (record payment, approve/reject), which stay on the existing finance keys
-- settlement.prepare / settlement.approve, so no new money-handling key is introduced (same reasoning as 0290).
-- identity/001 pgTAP: distinct permission key count 49 -> 50 (comment and count both updated in that test file).
--
-- RPCs:
--   api.list_subscription_plans()                                            any authenticated user; active plans only
--   api.admin_subscription_plans()                                           subscriptions.manage; all plans
--   api.admin_save_subscription_plan(id|null, name, price_paise, period, active, expected_version)   subscriptions.manage
--   api.seller_my_subscription(seller_id default null)                       owner only (owner_user_id; multi-seller picks)
--   api.seller_request_subscription(seller_id, plan_id, idempotency_key)     owner only; refused if one is already open
--   api.seller_set_sponsored_product(seller_id, subscription_id, product_id) owner only; product must be the seller's own
--                                                                             PUBLISHED listing; only while pending or active
--   api.admin_subscription_queue(status default null, limit, after)         subscriptions.manage OR settlement.prepare OR
--                                                                             settlement.approve (read only; same multi-key
--                                                                             shape as api.admin_settlement_queue, 0073)
--   api.admin_subscription_record_payment(subscription_id, reference, reason)   settlement.prepare (maker)
--   api.admin_subscription_decide(subscription_id, decision, reason, expected_version)  settlement.approve (checker);
--                                                                             refused if the checker is also the maker
-- parties.expire_seller_subscriptions()   security definer, no client grant; sets active + period_end < now() to expired;
--   scheduled hourly by pg_cron (subscription-expiry-sweep), same pattern as support.sweep_sla (0099).
--
-- Error codes (P0001): not_authenticated, forbidden, invalid_input, not_found, invalid_state, stale_version, maker_checker,
-- seller_selection_required, duplicate_reference.
set lock_timeout = '5s';

-- =====================================================================================================================
-- Permission key
-- =====================================================================================================================
insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000005', 'subscriptions.manage'),
  ('00000000-0000-7000-9000-000000000006', 'subscriptions.manage')
on conflict do nothing;

-- =====================================================================================================================
-- growth.subscription_plan
-- =====================================================================================================================
create table growth.subscription_plan (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (char_length(btrim(name)) between 2 and 80),
  price_paise    bigint not null check (price_paise > 0),
  billing_period text not null check (billing_period in ('monthly', 'yearly')),
  active         boolean not null default true,
  created_by     uuid not null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        int not null default 1
);
alter table growth.subscription_plan enable row level security;   -- deny-all: every read/write goes through a security definer api.* function

-- =====================================================================================================================
-- parties.seller_subscription
-- =====================================================================================================================
create table parties.seller_subscription (
  id                   uuid primary key default gen_random_uuid(),
  seller_id            uuid not null references parties.seller(id),
  plan_id              uuid not null references growth.subscription_plan(id),
  status               text not null default 'pending_payment'
                         check (status in ('pending_payment', 'awaiting_approval', 'active', 'rejected', 'expired')),
  amount_paise         bigint not null,                                        -- frozen from the plan at request time
  billing_period       text not null check (billing_period in ('monthly', 'yearly')),
  reference            text,                                                   -- the UPI/bank reference, set when staff record the payment
  recorded_by          uuid,
  recorded_at          timestamptz,
  approved_by          uuid,
  approved_at          timestamptz,
  decision_reason      text,
  period_start         timestamptz,
  period_end           timestamptz,
  featured_product_id  uuid references catalog.product(id),
  created_by           uuid not null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  version              int not null default 1,
  constraint seller_subscription_reference_unique unique (reference)
);
create index seller_subscription_seller_idx on parties.seller_subscription (seller_id, status);
create index seller_subscription_active_period_idx on parties.seller_subscription (status, period_end) where status = 'active';
alter table parties.seller_subscription enable row level security;

-- =====================================================================================================================
-- api.list_subscription_plans: any authenticated user, active plans only
-- =====================================================================================================================
create function api.list_subscription_plans() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'price_paise', p.price_paise,
                                                'billing_period', p.billing_period) order by p.price_paise), '[]'::jsonb)
    from growth.subscription_plan p where p.active;
$$;
revoke all on function api.list_subscription_plans() from public, anon, service_role;
grant execute on function api.list_subscription_plans() to authenticated;

-- =====================================================================================================================
-- api.admin_subscription_plans / api.admin_save_subscription_plan
-- =====================================================================================================================
create function api.admin_subscription_plans() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select api.has_permission('subscriptions.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'price_paise', p.price_paise,
                                                        'billing_period', p.billing_period, 'active', p.active,
                                                        'version', p.version, 'created_at', p.created_at)
                                     order by p.created_at desc)
                     from growth.subscription_plan p), '[]'::jsonb);
end $$;
revoke all on function api.admin_subscription_plans() from public, anon, service_role;
grant execute on function api.admin_subscription_plans() to authenticated;

create function api.admin_save_subscription_plan(
  p_plan_id uuid, p_name text, p_price_paise bigint, p_billing_period text, p_active boolean, p_expected_version int
) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := (select auth.uid()); v_name text := btrim(coalesce(p_name, '')); p growth.subscription_plan%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('subscriptions.manage')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if char_length(v_name) not between 2 and 80 or p_price_paise is null or p_price_paise <= 0
     or p_billing_period is null or p_billing_period not in ('monthly', 'yearly') or p_active is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_plan_id is null then
    insert into growth.subscription_plan (name, price_paise, billing_period, active, created_by)
    values (v_name, p_price_paise, p_billing_period, p_active, v_uid)
    returning * into p;
  else
    select * into p from growth.subscription_plan where id = p_plan_id for update;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
    if p_expected_version is null or p.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
    update growth.subscription_plan
       set name = v_name, price_paise = p_price_paise, billing_period = p_billing_period, active = p_active,
           version = version + 1, updated_at = now()
     where id = p.id
    returning * into p;
  end if;
  return jsonb_build_object('id', p.id, 'name', p.name, 'price_paise', p.price_paise, 'billing_period', p.billing_period,
                            'active', p.active, 'version', p.version);
end $$;
revoke all on function api.admin_save_subscription_plan(uuid, text, bigint, text, boolean, int) from public, anon, service_role;
grant execute on function api.admin_save_subscription_plan(uuid, text, bigint, text, boolean, int) to authenticated;

-- =====================================================================================================================
-- parties.subscription_owned_seller_ids: the shops this user OWNS, approved-onward only (same shape as 0279's FSSAI check)
-- =====================================================================================================================
create function parties.subscription_owned_seller_ids(p_uid uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(s.id), '{}'::uuid[])
    from parties.seller s where s.owner_user_id = p_uid and s.status = any (array['approved', 'live', 'warned', 'on_hold']::text[]);
$$;
revoke all on function parties.subscription_owned_seller_ids(uuid) from public, anon, authenticated, service_role;

create function parties.subscription_resolve_seller(p_uid uuid, p_seller_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[] := parties.subscription_owned_seller_ids(p_uid);
begin
  if cardinality(v_ids) = 0 then raise exception 'not_found' using errcode = 'P0001'; end if;
  if p_seller_id is null then
    if cardinality(v_ids) > 1 then raise exception 'seller_selection_required' using errcode = 'P0001'; end if;
    return v_ids[1];
  elsif p_seller_id = any (v_ids) then
    return p_seller_id;
  else
    raise exception 'not_found' using errcode = 'P0001';
  end if;
end $$;
revoke all on function parties.subscription_resolve_seller(uuid, uuid) from public, anon, authenticated, service_role;

-- =====================================================================================================================
-- api.seller_my_subscription: the caller's latest subscription row (any status), newest first, plus the active one if any
-- =====================================================================================================================
create function api.seller_my_subscription(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_id := parties.subscription_resolve_seller(v_uid, p_seller_id);
  return jsonb_build_object(
    'seller_id', v_id,
    'current', (select jsonb_build_object(
                  'id', x.id, 'plan_id', x.plan_id, 'plan_name', pl.name, 'status', x.status,
                  'amount_paise', x.amount_paise, 'billing_period', x.billing_period, 'reference', x.reference,
                  'period_start', x.period_start, 'period_end', x.period_end,
                  'featured_product_id', x.featured_product_id, 'decision_reason', x.decision_reason,
                  'version', x.version)
                  from parties.seller_subscription x join growth.subscription_plan pl on pl.id = x.plan_id
                 where x.seller_id = v_id order by x.created_at desc limit 1));
end $$;
revoke all on function api.seller_my_subscription(uuid) from public, anon, service_role;
grant execute on function api.seller_my_subscription(uuid) to authenticated;

-- =====================================================================================================================
-- api.seller_request_subscription
-- =====================================================================================================================
create function api.seller_request_subscription(p_seller_id uuid, p_plan_id uuid, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid uuid := (select auth.uid()); v_id uuid; v_scope text; v_replay jsonb; v_body jsonb;
  pl growth.subscription_plan%rowtype; v_open boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_id := parties.subscription_resolve_seller(v_uid, p_seller_id);
  if p_plan_id is null or p_idempotency_key is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  v_scope := 'seller_request_subscription:' || v_id::text;
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, sha256(convert_to(p_plan_id::text, 'UTF8')));
  if v_replay is not null then return v_replay; end if;

  select * into pl from growth.subscription_plan where id = p_plan_id and active for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  select exists (select 1 from parties.seller_subscription x
                  where x.seller_id = v_id and x.status in ('pending_payment', 'awaiting_approval', 'active')) into v_open;
  if v_open then raise exception 'invalid_state' using errcode = 'P0001'; end if;

  insert into parties.seller_subscription (seller_id, plan_id, amount_paise, billing_period, created_by)
  values (v_id, pl.id, pl.price_paise, pl.billing_period, v_uid)
  returning jsonb_build_object('id', id, 'seller_id', seller_id, 'plan_id', plan_id, 'status', status,
                               'amount_paise', amount_paise, 'billing_period', billing_period, 'version', version)
    into v_body;
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;
revoke all on function api.seller_request_subscription(uuid, uuid, text) from public, anon, service_role;
grant execute on function api.seller_request_subscription(uuid, uuid, text) to authenticated;

-- =====================================================================================================================
-- api.seller_set_sponsored_product
-- =====================================================================================================================
create function api.seller_set_sponsored_product(p_seller_id uuid, p_subscription_id uuid, p_product_id uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := (select auth.uid()); v_id uuid; s parties.seller_subscription%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_id := parties.subscription_resolve_seller(v_uid, p_seller_id);
  if p_subscription_id is null or p_product_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select * into s from parties.seller_subscription x where x.id = p_subscription_id and x.seller_id = v_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.status not in ('pending_payment', 'awaiting_approval', 'active') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if not exists (select 1 from catalog.product p where p.id = p_product_id and p.seller_id = v_id and p.status = 'published') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  update parties.seller_subscription set featured_product_id = p_product_id, updated_at = now(), version = version + 1 where id = s.id;
  return jsonb_build_object('id', s.id, 'featured_product_id', p_product_id, 'version', s.version + 1);
end $$;
revoke all on function api.seller_set_sponsored_product(uuid, uuid, uuid) from public, anon, service_role;
grant execute on function api.seller_set_sponsored_product(uuid, uuid, uuid) to authenticated;

-- =====================================================================================================================
-- api.admin_subscription_queue
-- =====================================================================================================================
create function api.admin_subscription_queue(p_status text default null, p_limit int default 25, p_after jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_limit int := least(greatest(coalesce(p_limit, 25), 1), 50); v_at timestamptz; v_rid uuid; v_items jsonb; v_has_more boolean;
begin
  if not ((select api.has_permission('subscriptions.manage')) or (select api.has_permission('settlement.prepare'))
          or (select api.has_permission('settlement.approve'))) then
    if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_status is not null and p_status not in ('pending_payment', 'awaiting_approval', 'active', 'rejected', 'expired') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_after is not null and p_after <> 'null'::jsonb then
    begin v_at := (p_after ->> 'created_at')::timestamptz; v_rid := (p_after ->> 'id')::uuid;
    exception when others then raise exception 'invalid_input' using errcode = 'P0001'; end;
  end if;

  with page as (
    select x.id, x.seller_id, s.display_name as seller_name, x.plan_id, pl.name as plan_name, x.status,
           x.amount_paise, x.billing_period, x.reference, x.recorded_by, x.recorded_at, x.approved_by, x.approved_at,
           x.decision_reason, x.period_start, x.period_end, x.created_at, x.version,
           row_number() over (order by x.created_at desc, x.id desc) as rn
      from parties.seller_subscription x
      join parties.seller s on s.id = x.seller_id
      join growth.subscription_plan pl on pl.id = x.plan_id
     where (p_status is null or x.status = p_status)
       and (v_rid is null or (x.created_at, x.id) < (v_at, v_rid))
  )
  select
    (select coalesce(jsonb_agg(jsonb_build_object(
         'id', g.id, 'seller_id', g.seller_id, 'seller_name', g.seller_name, 'plan_id', g.plan_id, 'plan_name', g.plan_name,
         'status', g.status, 'amount_paise', g.amount_paise, 'billing_period', g.billing_period, 'reference', g.reference,
         'recorded_at', g.recorded_at, 'approved_at', g.approved_at, 'decision_reason', g.decision_reason,
         'period_start', g.period_start, 'period_end', g.period_end, 'created_at', g.created_at, 'version', g.version)
         order by g.rn), '[]'::jsonb)
       from page g where g.rn <= v_limit),
    (select count(*) > v_limit from page where rn <= v_limit + 1)
    into v_items, v_has_more;

  return jsonb_build_object('items', v_items, 'has_more', coalesce(v_has_more, false),
                            'can_record', (select api.has_permission('settlement.prepare')),
                            'can_decide', (select api.has_permission('settlement.approve')));
end $$;
revoke all on function api.admin_subscription_queue(text, int, jsonb) from public, anon, service_role;
grant execute on function api.admin_subscription_queue(text, int, jsonb) to authenticated;

-- =====================================================================================================================
-- api.admin_subscription_record_payment (maker)
-- =====================================================================================================================
create function api.admin_subscription_record_payment(p_subscription_id uuid, p_reference text, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_uid uuid := parties.require_finance('settlement.prepare'); c parties.seller_subscription%rowtype;
        v_ref text := upper(btrim(coalesce(p_reference, ''))); v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if p_subscription_id is null or v_ref !~ '^[A-Z0-9]{6,30}$' or v_reason is null or char_length(v_reason) not between 3 and 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into c from parties.seller_subscription x where x.id = p_subscription_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.status <> 'pending_payment' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  update parties.seller_subscription
     set status = 'awaiting_approval', reference = v_ref, recorded_by = v_uid, recorded_at = now(),
         version = version + 1, updated_at = now()
   where id = c.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_maker', 'parties.seller_subscription.record_payment', 'parties.seller_subscription', c.id::text,
          nullif(current_setting('app.request_id', true), ''), v_reason,
          jsonb_build_object('status', c.status), jsonb_build_object('status', 'awaiting_approval', 'reference', v_ref));
  return jsonb_build_object('id', c.id, 'status', 'awaiting_approval', 'version', c.version + 1);
exception when unique_violation then
  raise exception 'duplicate_reference' using errcode = 'P0001';
end $$;
revoke all on function api.admin_subscription_record_payment(uuid, text, text) from public, anon, service_role;
grant execute on function api.admin_subscription_record_payment(uuid, text, text) to authenticated;

-- =====================================================================================================================
-- api.admin_subscription_decide (checker)
-- =====================================================================================================================
create function api.admin_subscription_decide(p_subscription_id uuid, p_decision text, p_reason text, p_expected_version int) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_uid uuid := parties.require_finance('settlement.approve'); c parties.seller_subscription%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_to text; v_start timestamptz; v_end timestamptz;
begin
  if p_subscription_id is null or p_decision is null or p_decision not in ('approve', 'reject') or p_expected_version is null
     or (p_decision = 'reject' and (v_reason is null or char_length(v_reason) not between 3 and 500))
     or (v_reason is not null and char_length(v_reason) > 500) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into c from parties.seller_subscription x where x.id = p_subscription_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if c.status <> 'awaiting_approval' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if c.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if v_uid = c.recorded_by then raise exception 'maker_checker' using errcode = 'P0001'; end if;        -- the recorder never approves their own entry
  v_to := case p_decision when 'approve' then 'active' else 'rejected' end;
  if v_to = 'active' then
    v_start := now();
    v_end := v_start + case c.billing_period when 'monthly' then interval '1 month' else interval '1 year' end;
  end if;
  update parties.seller_subscription
     set status = v_to, approved_by = v_uid, approved_at = now(), decision_reason = v_reason,
         period_start = coalesce(v_start, period_start), period_end = coalesce(v_end, period_end),
         version = version + 1, updated_at = now()
   where id = c.id;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, reason, before, after)
  values (v_uid, 'finance_checker', 'parties.seller_subscription.' || p_decision, 'parties.seller_subscription', c.id::text,
          nullif(current_setting('app.request_id', true), ''), v_reason,
          jsonb_build_object('status', c.status), jsonb_build_object('status', v_to, 'period_end', v_end));
  if v_to = 'active' then
    perform platform.emit_outbox_event('seller', c.seller_id::text, 'seller.subscription_activated',
      jsonb_build_object('subscription_id', c.id, 'seller_id', c.seller_id, 'period_end', v_end), v_uid);
  end if;
  return jsonb_build_object('id', c.id, 'status', v_to, 'period_start', v_start, 'period_end', v_end, 'version', c.version + 1);
end $$;
revoke all on function api.admin_subscription_decide(uuid, text, text, int) from public, anon, service_role;
grant execute on function api.admin_subscription_decide(uuid, text, text, int) to authenticated;

-- =====================================================================================================================
-- parties.expire_seller_subscriptions: no client grant; the hourly sweep
-- =====================================================================================================================
create function parties.expire_seller_subscriptions() returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  update parties.seller_subscription
     set status = 'expired', version = version + 1, updated_at = now()
   where status = 'active' and period_end < now();
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function parties.expire_seller_subscriptions() from public, anon, authenticated;

select cron.schedule('subscription-expiry-sweep', '0 * * * *', $$select parties.expire_seller_subscriptions()$$);
