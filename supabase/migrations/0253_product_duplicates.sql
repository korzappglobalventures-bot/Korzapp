-- 0253 (DBSCHEMA C-256): duplicate products in one shop. A staff member finds products of ONE shop whose titles are the same after
-- normalising (lower case, punctuation and runs of spaces collapsed), and marks one of them as a duplicate of another: the duplicate is archived
-- with a reason and a link to the product that stays. No cross-shop merge, no order history touched (an archived product keeps its SKUs and orders).
--   * catalog.product_duplicate (duplicate_id PK, kept_id, reason, marked_by, marked_at): insert-only record, RLS, no client grant.
--   * api.admin_duplicate_groups(seller): groups (capped at 100 groups of 2..10 products), plus the 20 latest marks; listings.moderate (AAL2).
--   * api.admin_mark_duplicate(duplicate, kept, reason, expected_version): same shop, both normalised titles equal, duplicate not archived,
--     kept not archived; the duplicate becomes archived and its listing delisted; audit row, outbox event product.marked_duplicate, seller
--     notification kind product_marked_duplicate (params title, kept title, reason). Maker-checker like the takedown (not the shop's owner or creator).
-- The scan has no index (a normalised title is not stored): it reads non-archived products only and is capped; fine for a staff desk, not for a hot path.
-- Not built: un-marking (restoring), cross-shop merge, automatic detection on submit.
set lock_timeout = '5s';

do $$
declare v_def text; v_kinds text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint
   where conrelid = 'notify.seller_notification'::regclass and conname = 'seller_notification_kind_check';
  select array_agg(m[1]) into v_kinds from regexp_matches(substring(v_def from '\{(.*)\}'), '([a-z_]+)', 'g') m;
  if not ('product_marked_duplicate' = any (v_kinds)) then
    v_kinds := array_append(v_kinds, 'product_marked_duplicate'::text);
    alter table notify.seller_notification drop constraint seller_notification_kind_check;
    execute format('alter table notify.seller_notification add constraint seller_notification_kind_check check (kind = any (%L::text[]))', v_kinds);
  end if;
end $$;

create table catalog.product_duplicate (
  duplicate_id uuid primary key references catalog.product(id) on delete cascade,
  kept_id      uuid not null references catalog.product(id) on delete restrict,
  reason       text not null check (char_length(reason) between 5 and 2000),
  marked_by    uuid not null,
  marked_at    timestamptz not null default now(),
  check (duplicate_id <> kept_id)
);
create index product_duplicate_kept on catalog.product_duplicate (kept_id);
alter table catalog.product_duplicate enable row level security;
alter table catalog.product_duplicate owner to r_catalog;

create function catalog.norm_title(p_title text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select btrim(regexp_replace(lower(coalesce(p_title, '')), '[[:space:][:punct:]]+', ' ', 'g'))
$$;
revoke all on function catalog.norm_title(text) from public, anon, authenticated, service_role;

create function api.admin_duplicate_groups(p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_groups jsonb; v_recent jsonb; v_total int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  with g as (
    select p.seller_id, catalog.norm_title(p.title) as nt, count(*) as n
      from catalog.product p
     where p.status <> 'archived' and (p_seller_id is null or p.seller_id = p_seller_id)
     group by 1, 2 having count(*) > 1 and catalog.norm_title(p.title) <> ''
  ), top as (select * from g order by n desc, seller_id, nt limit 100)
  select (select count(*) from g),
         coalesce(jsonb_agg(jsonb_build_object(
           'seller', jsonb_build_object('id', t.seller_id, 'display_name', s.display_name),
           'title', t.nt,
           'products', (select jsonb_agg(jsonb_build_object('product_id', x.id, 'title', x.title, 'status', x.status, 'version', x.version,
                                                            'created_at', x.created_at) order by x.created_at, x.id)
                          from (select p.* from catalog.product p where p.seller_id = t.seller_id and p.status <> 'archived'
                                   and catalog.norm_title(p.title) = t.nt order by p.created_at, p.id limit 10) x)
         ) order by t.n desc, t.seller_id, t.nt), '[]'::jsonb)
    into v_total, v_groups
    from top t join parties.seller s on s.id = t.seller_id;
  select coalesce(jsonb_agg(jsonb_build_object('duplicate_id', d.duplicate_id, 'duplicate_title', a.title, 'kept_id', d.kept_id, 'kept_title', b.title,
                                               'reason', d.reason, 'marked_at', d.marked_at, 'by_you', d.marked_by = v_uid) order by d.marked_at desc), '[]'::jsonb)
    into v_recent
    from (select * from catalog.product_duplicate order by marked_at desc limit 20) d
    join catalog.product a on a.id = d.duplicate_id join catalog.product b on b.id = d.kept_id;
  return jsonb_build_object('groups', v_groups, 'total_groups', coalesce(v_total, 0), 'truncated', coalesce(v_total, 0) > 100, 'recent', v_recent);
end $$;
revoke all on function api.admin_duplicate_groups(uuid) from public, anon, service_role;
grant execute on function api.admin_duplicate_groups(uuid) to authenticated;

create function api.admin_mark_duplicate(p_duplicate_id uuid, p_kept_id uuid, p_reason text, p_expected_version int) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  d catalog.product%rowtype; k catalog.product%rowtype; v_owner uuid; v_creator uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if not (select api.has_permission('listings.moderate')) then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_duplicate_id is null or p_kept_id is null or p_duplicate_id = p_kept_id or p_expected_version is null or p_expected_version < 1
     or char_length(v_reason) not between 5 and 2000 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  -- lock in id order so two staff marking a pair at once cannot deadlock
  perform 1 from catalog.product where id in (p_duplicate_id, p_kept_id) order by id for update;
  select * into d from catalog.product where id = p_duplicate_id;
  select * into k from catalog.product where id = p_kept_id;
  if d.id is null or k.id is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  if d.seller_id <> k.seller_id then raise exception 'different_shop' using errcode = 'P0001'; end if;
  select owner_user_id, created_by into v_owner, v_creator from parties.seller where id = d.seller_id;
  if v_uid in (v_owner, v_creator) then raise exception 'maker_checker' using errcode = 'P0001'; end if;
  if d.status = 'archived' or k.status = 'archived' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if catalog.norm_title(d.title) <> catalog.norm_title(k.title) then raise exception 'titles_differ' using errcode = 'P0001'; end if;
  if d.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  update catalog.product set status = 'archived', version = version + 1, updated_at = now() where id = d.id;
  update catalog.listing set status = 'delisted', paused_reason = null, updated_at = now(), version = version + 1
   where product_id = d.id and status in ('draft', 'rejected', 'paused', 'in_review', 'live');
  insert into catalog.product_duplicate (duplicate_id, kept_id, reason, marked_by) values (d.id, k.id, v_reason, v_uid);
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, reason, request_id, before, after)
  values (v_uid, 'moderator', 'catalog.product.mark_duplicate', 'catalog.product', d.id::text, v_reason, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('status', d.status), jsonb_build_object('status', 'archived', 'kept_product_id', k.id));
  perform platform.emit_outbox_event('product', d.id::text, 'product.marked_duplicate',
    jsonb_build_object('product_id', d.id, 'kept_product_id', k.id, 'seller_id', d.seller_id), v_uid);
  perform notify.add_seller_notification(d.seller_id, 'product_marked_duplicate', 'product', d.id,
    jsonb_build_object('title', d.title, 'kept_title', k.title, 'reason', v_reason), 'product:' || d.id::text || ':duplicate');
  return jsonb_build_object('product_id', d.id, 'status', 'archived', 'version', d.version + 1, 'kept_id', k.id);
end $$;
revoke all on function api.admin_mark_duplicate(uuid, uuid, text, int) from public, anon, service_role;
grant execute on function api.admin_mark_duplicate(uuid, uuid, text, int) to authenticated;
