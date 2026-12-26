-- 0231 low-stock alerts and "pause at zero" (DBSCHEMA C-234, wave 3 lane 3B item 2).
-- What was missing: a seller could already set a low-stock threshold per variant (inventory.stock.low_stock_threshold, 0009, api.seller_set_stock 0057),
-- but nothing used it, and a listing with no stock left stayed live and showed "out of stock".
--   * Notification kinds 'low_stock' and 'auto_paused' (the seller bell; no SMS or WhatsApp). The kind list is read from the live constraint and extended,
--     as 0163 did, so a kind another lane added in the meantime is kept.
--   * inventory.tg_stock_alerts (after update on inventory.stock): when the available quantity (on_hand - reserved) of a variant crosses DOWN to or below
--     its threshold, ONE in-app notification per crossing (dedupe key carries the transaction id). Never fails the stock write (a warning only).
--   * catalog.product_stock_rule (product_id, seller_id, pause_at_zero default false): the seller's optional switch, off by default, nothing seeded.
--   * With the switch on, when the product's total available stock over its active tracked variants reaches 0, the LISTING (not the product) is set to
--     paused with paused_reason 'out_of_stock' (hidden from search and the shop, product status stays 'published', so no review round is needed), and
--     the seller gets an 'auto_paused' notification. When stock is back above 0 the same listing goes live again. Products with an active made_to_order
--     variant are never auto-paused (their stock is 0 by design). A seller or moderator pause keeps its own reason and is never touched.
--   * api.seller_set_pause_at_zero(product, enabled, key), api.seller_get_stock_rule(product).
-- The threshold stays per variant (the existing field); there is no product-level default. No SMS or WhatsApp is sent.
set lock_timeout = '5s';

do $$
declare v_name text; v_def text; v_kinds text[];
begin
  select c.conname, pg_get_constraintdef(c.oid) into v_name, v_def from pg_constraint c
   where c.conrelid = 'notify.seller_notification'::regclass and c.contype = 'c'
     and pg_get_constraintdef(c.oid) like '%kind%' and pg_get_constraintdef(c.oid) like '%order_new%';
  if v_name is null then raise exception 'seller_notification kind check not found'; end if;
  if v_def ~ '\{[a-z_,]+\}' then
    select array_agg(distinct k order by k) into v_kinds from unnest(string_to_array((regexp_match(v_def, '\{([a-z_,]+)\}'))[1], ',')) k;
  else
    select array_agg(distinct m[1] order by m[1]) into v_kinds from regexp_matches(v_def, '''([a-z_]+)''::text', 'g') m;
  end if;
  if v_kinds is null or not (v_kinds @> array['order_new', 'kyc_approved']) then raise exception 'seller_notification kinds not read: %', v_def; end if;
  v_kinds := (select array_agg(distinct k order by k) from unnest(v_kinds || array['low_stock', 'auto_paused']) k);
  execute format('alter table notify.seller_notification drop constraint %I', v_name);
  execute format('alter table notify.seller_notification add constraint seller_notification_kind_check check (kind = any (%L::text[]))', v_kinds);
end $$;

create table catalog.product_stock_rule (
  product_id    uuid primary key references catalog.product(id) on delete cascade,
  seller_id     uuid not null,                          -- denormalised for RLS (ref: parties.seller)
  pause_at_zero boolean not null default false,
  updated_at    timestamptz not null default now()
);
create index product_stock_rule_seller on catalog.product_stock_rule (seller_id);
alter table catalog.product_stock_rule enable row level security;      -- no policy, no grant: reads and writes go through the RPCs
alter table catalog.product_stock_rule owner to r_catalog;

-- total available stock over the product's active tracked variants; null when the product has no stock row at all or has a made-to-order variant
create function catalog.product_available(p_product_id uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from catalog.sku k where k.product_id = p_product_id and k.active and k.stock_type = 'made_to_order') then null
              else (select sum(s.on_hand - s.reserved)::bigint
                      from inventory.stock s join catalog.sku k on k.id = s.sku_id
                     where k.product_id = p_product_id and k.active) end
$$;

-- pause the live listing when a product with the switch on has nothing left; put it back when stock returns. Called from the stock trigger and the RPC.
create function catalog.apply_stock_pause(p_product_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_rule boolean; v_avail bigint; v_title text; v_seller uuid; v_n int;
begin
  select r.pause_at_zero, p.title, p.seller_id into v_rule, v_title, v_seller
    from catalog.product p left join catalog.product_stock_rule r on r.product_id = p.id where p.id = p_product_id and p.status = 'published';
  if not found then return null; end if;
  v_avail := catalog.product_available(p_product_id);
  if v_avail is null then return null; end if;
  if coalesce(v_rule, false) and v_avail <= 0 then
    update catalog.listing set status = 'paused', paused_reason = 'out_of_stock', updated_at = now(), version = version + 1
     where product_id = p_product_id and status = 'live';
    get diagnostics v_n = row_count;
    if v_n > 0 then
      perform notify.add_seller_notification(v_seller, 'auto_paused', 'product', p_product_id, jsonb_build_object('title', v_title),
                                             'auto-paused:' || p_product_id::text || ':' || txid_current()::text);
      insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, before, after)
      values (null, 'system', 'catalog.listing.auto_pause', 'catalog.product', p_product_id::text, jsonb_build_object('listing', 'live'), jsonb_build_object('listing', 'paused', 'reason', 'out_of_stock'));
      return 'paused';
    end if;
  elsif v_avail > 0 then
    update catalog.listing set status = 'live', paused_reason = null, updated_at = now(), version = version + 1
     where product_id = p_product_id and status = 'paused' and paused_reason = 'out_of_stock';
    get diagnostics v_n = row_count;
    if v_n > 0 then
      insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, before, after)
      values (null, 'system', 'catalog.listing.auto_resume', 'catalog.product', p_product_id::text, jsonb_build_object('listing', 'paused'), jsonb_build_object('listing', 'live'));
      return 'resumed';
    end if;
  end if;
  return null;
end $$;

create function inventory.tg_stock_alerts() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_old bigint := old.on_hand - old.reserved; v_new bigint := new.on_hand - new.reserved; v_p record;
begin
  if v_new = v_old then return null; end if;
  select k.product_id, k.seller_sku, p.title, p.seller_id into v_p
    from catalog.sku k join catalog.product p on p.id = k.product_id where k.id = new.sku_id;
  if not found then return null; end if;
  if new.low_stock_threshold is not null and v_old > new.low_stock_threshold and v_new <= new.low_stock_threshold then
    perform notify.add_seller_notification(v_p.seller_id, 'low_stock', 'product', v_p.product_id,
      jsonb_build_object('title', v_p.title, 'sku', v_p.seller_sku, 'available', v_new, 'threshold', new.low_stock_threshold),
      'low-stock:' || new.sku_id::text || ':' || txid_current()::text);
  end if;
  if (v_new <= 0) <> (v_old <= 0) then perform catalog.apply_stock_pause(v_p.product_id); end if;
  return null;
exception when others then
  raise warning 'stock alert skipped: %', sqlerrm;
  return null;
end $$;
create trigger stock_alerts after update of on_hand, reserved on inventory.stock for each row execute function inventory.tg_stock_alerts();

-- ===== seller RPCs =====
create function api.seller_set_pause_at_zero(p_product_id uuid, p_enabled boolean, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; v_old boolean; v_body jsonb;
begin
  if p_idempotency_key is null or p_enabled is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  p := catalog.lock_product(p_product_id);
  v_scope := 'seller_set_pause_at_zero:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'e', p_enabled)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;
  select pause_at_zero into v_old from catalog.product_stock_rule where product_id = p.id;
  insert into catalog.product_stock_rule (product_id, seller_id, pause_at_zero) values (p.id, p.seller_id, p_enabled)
  on conflict (product_id) do update set pause_at_zero = excluded.pause_at_zero, updated_at = now();
  perform catalog.apply_stock_pause(p.id);       -- switch on with nothing in stock pauses now; switch off with an auto-paused listing and stock back resumes
  if not p_enabled then
    update catalog.listing set status = 'live', paused_reason = null, updated_at = now(), version = version + 1
     where product_id = p.id and status = 'paused' and paused_reason = 'out_of_stock';   -- switched off: an automatic pause is lifted at once
  end if;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.product.pause_at_zero', 'catalog.product', p.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('pause_at_zero', coalesce(v_old, false)), jsonb_build_object('pause_at_zero', p_enabled));
  v_body := catalog.stock_rule_json(p.id);
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

create function catalog.stock_rule_json(p_product_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'product_id', p_product_id,
    'pause_at_zero', coalesce((select r.pause_at_zero from catalog.product_stock_rule r where r.product_id = p_product_id), false),
    'auto_paused', exists (select 1 from catalog.listing l where l.product_id = p_product_id and l.status = 'paused' and l.paused_reason = 'out_of_stock'))
$$;

create function api.seller_get_stock_rule(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_seller uuid;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select seller_id into v_seller from catalog.product where id = p_product_id;
  if v_seller is null or not (v_seller = any (coalesce((select api.current_seller_ids()), '{}'::uuid[]))) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  return catalog.stock_rule_json(p_product_id);
end $$;

alter function catalog.product_available(uuid) owner to postgres;
alter function catalog.apply_stock_pause(uuid) owner to postgres;
alter function catalog.stock_rule_json(uuid) owner to postgres;
alter function inventory.tg_stock_alerts() owner to postgres;
revoke all on function catalog.product_available(uuid), catalog.apply_stock_pause(uuid), catalog.stock_rule_json(uuid), inventory.tg_stock_alerts()
  from public, anon, authenticated, service_role;
revoke all on function api.seller_set_pause_at_zero(uuid, boolean, text), api.seller_get_stock_rule(uuid) from public, anon, authenticated, service_role;
grant execute on function api.seller_set_pause_at_zero(uuid, boolean, text), api.seller_get_stock_rule(uuid) to authenticated;
