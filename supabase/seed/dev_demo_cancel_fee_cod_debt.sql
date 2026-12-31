-- DEV ONLY. Gives demo customer 9999900002 an UNPAID cancellation fee (status owed) from a cancelled cash-on-delivery order, and leaves one item in the cart,
-- so the next COD checkout shows the debt line (migration 0297). NEVER run in production (refuses without the env.name=dev marker).
-- Needs migrations 0294 to 0297, supabase/seed/dev_demo_cancel_fee.sql run once before (Address Demo Shop), and 9999900002 signed in once.
-- Try it as the customer: storefront > /checkout (COD): the line "Also Rs 10 in cash at the door" shows under the total; place the order and the
-- order's cash on delivery is Rs 510 + Rs 10. Cancel that order (before the shop accepts, free) and the fee is owed again.
-- Needs the customer to have cancelled 2 or more orders in the last 30 days (the fee only applies then; this customer already has many from the other seeds).
-- Each run makes one more accepted-then-cancelled order, so a second run adds a second fee row. The accept is a fixture update (the demo shop has no login).
begin;
select 1 / (case when exists (select 1 from platform.config_value c where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()) then 1 else 0 end) as dev_marker_missing;

do $$
begin
  if not exists (select 1 from auth.users where phone = '919999900002') then raise exception 'test customer 9999900002 has never signed in: sign in once in the storefront first'; end if;
  if to_regprocedure('api.my_cancel_fee_debt()') is null then raise exception 'apply migration 0297 first'; end if;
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
  insert into res select 'p', api.place_order('devcfd-' || v_key, 'cod', 'dede0004-0000-7000-8000-0000000000b1');
  v_order := (select (r ->> 'order_id')::uuid from res where tag = 'p');
  insert into res select 'c', api.confirm_cod_order(v_order);
  execute 'reset role';
  -- the shop accepts (fixture update), then the customer cancels and accepts the fee
  update oms.shipment set status = 'seller_accepted' where order_id = v_order;
  insert into oms.shipment_event (shipment_id, from_status, to_status, source)
  select s.id, 'confirmed', 'seller_accepted', 'rpc' from oms.shipment s where s.order_id = v_order;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  insert into res select 'x', api.cancel_my_order_after_accept(v_order, 'Dev seed: cancel with fee', 1000);
  execute 'reset role';
  -- put one item back in the cart for the next checkout
  delete from cart.cart_item where cart_id = v_cart;
  insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
  values (gen_random_uuid(), v_cart, 'dede0004-0000-7000-8000-000000000041', 'dede0004-0000-7000-8000-000000000001', 1, '{}', 50000);
end $$;

select (select r ->> 'order_no' from res where tag = 'p') as cancelled_order_no, (select r ->> 'fee_paise' from res where tag = 'x') as fee_paise,
       (select coalesce(sum(f.amount_paise), 0) from oms.cancellation_fee f where f.customer_id = (select customer_id from fx) and f.status = 'owed') as owed_now_paise;
commit;
