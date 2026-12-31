-- DEV ONLY. One PAID (prepaid, mock provider) order that the shop has already accepted, for demo customer 9999900002, so the cancel form shows the
-- repeat-cancellation fee kept out of the refund (migration 0295). NEVER run in production (refuses without the env.name=dev marker).
-- Needs migrations 0294 and 0295, supabase/seed/dev_demo_cancel_fee.sql run once before (Address Demo Shop, the customer's earlier cancels), and 9999900002 signed in once.
-- Try it as the customer: storefront > My orders > the newest order > "Cancel order": the form says Rs 10 stays with Korza and the rest is refunded
-- (Rs 510 paid, Rs 500 back). Cancelling writes a collected row in oms.cancellation_fee and a posted ledger entry. Each run makes one more order.
-- The accept is a fixture update (status seller_accepted plus its event) because the demo shop has no login. The cart is emptied.
begin;
select 1 / (case when exists (select 1 from platform.config_value c where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()) then 1 else 0 end) as dev_marker_missing;

do $$
begin
  if not exists (select 1 from auth.users where phone = '919999900002') then raise exception 'test customer 9999900002 has never signed in: sign in once in the storefront first'; end if;
  if to_regprocedure('api.cancel_my_order_after_accept(uuid,text,bigint)') is null then raise exception 'apply migrations 0294 and 0295 first'; end if;
  if not exists (select 1 from ledger.account where code = 'cancellation_fee_revenue') then raise exception 'apply migration 0295 first'; end if;
  if not exists (select 1 from parties.seller where id = 'dede0004-0000-7000-8000-000000000001') then raise exception 'run supabase/seed/dev_demo_cancel_fee.sql first (it makes Address Demo Shop)'; end if;
end $$;

create temp table fx as
select u.id as customer_id, to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS') as run_key from auth.users u where u.phone = '919999900002';
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
grant select on fx to authenticated;

do $$
declare v_cart uuid; v_uid uuid := (select customer_id from fx); v_key text := (select run_key from fx); v_order uuid;
begin
  select id into v_cart from cart.cart where user_id = v_uid and status = 'active';
  if v_cart is null then
    v_cart := gen_random_uuid();
    insert into cart.cart (id, user_id, pincode) values (v_cart, v_uid, '324001');
  else
    update cart.cart set pincode = '324001' where id = v_cart;
  end if;
  delete from cart.cart_item where cart_id = v_cart;
  insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
  values (gen_random_uuid(), v_cart, 'dede0004-0000-7000-8000-000000000041', 'dede0004-0000-7000-8000-000000000001', 1, '{}', 50000);
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  insert into res select 'p', api.place_order('devcfp-' || v_key, 'prepaid', 'dede0004-0000-7000-8000-0000000000b1');
  v_order := (select (r ->> 'order_id')::uuid from res where tag = 'p');
  insert into res select 'i', api.create_payment_intent(v_order, 'devcfp-pi-' || v_key);
  insert into res select 'c', api.dev_simulate_payment(v_order, 'captured');
  execute 'reset role';
end $$;

update oms.shipment set status = 'seller_accepted' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p');
insert into oms.shipment_event (shipment_id, from_status, to_status, source)
select s.id, 'confirmed', 'seller_accepted', 'rpc' from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p');

select (select r ->> 'order_no' from res where tag = 'p') as order_no, s.status as shipment_status, s.delivery_fee_paise as fee_paise,
       (select i.status || ' ' || i.amount_paise from payments.payment_intent i where i.order_id = s.order_id) as intent
  from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p');
commit;
