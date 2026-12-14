-- ============================================================================================================
-- DEV ONLY - never run in production. Needs dev_demo.sql first, and ONE order of the demo diya set placed by the sandbox
-- customer 9999900002 (any checkout e2e spec leaves one; or place one by hand through the storefront).
-- For the review follow-ups e2e spec (migration 0106, DBSCHEMA C-110):
--   * marks that customer's most recent order of "Brass Diya Set" (slug demo-brass-diya-set) as delivered (shipment status,
--     delivered_at and the delivered event, the same facts the seller's confirm-delivery step writes), and
--   * writes ONE published review on it (id dede0011-0000-7000-8000-000000000001, 5 stars), so the product card shows
--     stars and the customer can edit, delete it, and anyone else can report it.
-- Idempotent and RESETTING: running it again puts that review back to its published seed state (words, rating, no seller
-- reply, not deleted), which is how the e2e spec is "cleaned up" after it edits or deletes the review. Reports and
-- notifications the spec makes are removed by dev_demo_reviews_cleanup.sql.
-- One DO block (the Dashboard SQL Editor may split a script into several transactions), same dev guard as dev_demo.sql.
-- ============================================================================================================
do $seed$
declare
  v_prod uuid; v_user uuid; v_item uuid; v_order uuid; v_ship uuid; v_seller uuid;
begin
perform set_config('lock_timeout', '5s', true);
if not exists (
  select 1 from platform.config_value c
   where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
) then
  raise exception 'dev_demo_reviews.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
    using errcode = 'P0001';
end if;

select l.product_id, l.seller_id into v_prod, v_seller from catalog.listing l where l.slug = 'demo-brass-diya-set';
if v_prod is null then raise exception 'run dev_demo.sql first (no demo-brass-diya-set)' using errcode = 'P0001'; end if;
select u.id into v_user from auth.users u where u.phone = '919999900002';
if v_user is null then raise exception 'the sandbox customer 9999900002 has never signed in: sign in once first' using errcode = 'P0001'; end if;

-- the customer's most recent order item of this product
select oi.id, oi.order_id into v_item, v_order
  from oms.order_item oi join oms."order" o on o.id = oi.order_id
 where o.customer_id = v_user and oi.product_id = v_prod
 order by o.placed_at desc, oi.id limit 1;
if v_item is null then
  raise exception 'place one order of demo-brass-diya-set as 9999900002 first (checkout, cash on delivery), then run this again' using errcode = 'P0001';
end if;

-- delivered: the shipment and the event reviews.item_state looks for (idempotent: nothing is added when it already is)
update oms.shipment set status = 'delivered', delivered_at = coalesce(delivered_at, now()) where order_id = v_order and status <> 'delivered';
insert into oms.shipment_event (shipment_id, from_status, to_status, actor_role, source)
select s.id, 'out_for_delivery', 'delivered', 'seller', 'rpc'
  from oms.shipment s
 where s.order_id = v_order
   and not exists (select 1 from oms.shipment_event e where e.shipment_id = s.id and e.to_status = 'delivered');

insert into identity.user_profile (user_id) values (v_user) on conflict (user_id) do nothing;
-- the review, put back to its seed state every time (the update path fires the same triggers as a moderator would)
insert into reviews.review (id, order_item_id, product_id, seller_id, customer_id, rating, title, body, language, verified_purchase, status)
values ('dede0011-0000-7000-8000-000000000001', v_item, v_prod, v_seller, v_user, 5, 'Lovely diyas',
        'Heavy brass, good finish, arrived well wrapped.', 'en', true, 'published')
on conflict (id) do update
   set rating = 5, title = 'Lovely diyas', body = 'Heavy brass, good finish, arrived well wrapped.', language = 'en',
       status = 'published', seller_reply = null, seller_replied_at = null, author_removed_at = null,
       moderation_reason = null, moderated_by = null, moderated_at = null, content_version = 0, version = reviews.review.version + 1;
end
$seed$;
