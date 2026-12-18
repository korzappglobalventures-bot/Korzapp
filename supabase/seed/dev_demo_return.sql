-- DEV ONLY. Creates ONE paid, delivered order from demo seller 1 (Rangoli Home Studio) for demo customer 9999900002 and files a REAL return
-- request on it (status "return_requested", reason "changed mind", pickup), so the admin /returns screen, the seller Returns screen and the customer
-- Account > Returns screen have something to show. Everything goes through the real RPCs (place_order, create_payment_intent, dev_simulate_payment,
-- request_return); the only direct writes are the "delivered" marks, exactly as supabase/tests/returns/002 does.
-- Run it in the Supabase SQL Editor on hosted DEV. NEVER in production (it refuses without the env.name=dev marker).
-- Needs first: dev_demo.sql (demo sellers, products, test phones) and dev_returns_config.sql (returns switched on; place the order AFTER it, so the order has a window).
-- Side effects on dev data: the customer's cart is emptied and refilled with the one item, an address "Dev Home" is added if the customer has none,
-- and one unit of stock is taken. Each run makes one more order and one more return. Not idempotent on purpose.
-- Afterwards: seller 9999900001 (seller app 5174, Returns) accepts, hands over with the customer's pickup code, passes the check; the refund then runs on the
-- dev mock provider through the worker. Reason is "changed mind" (no photo needed); a fault reason needs a photo, which only the storefront can upload.
begin;
select 1 / (case when exists (select 1 from platform.config_value c where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()) then 1 else 0 end) as dev_marker_check;

do $$
begin
  if not returns.enabled() or jsonb_array_length(returns.reasons()) = 0 then
    raise exception 'run supabase/seed/dev_returns_config.sql first (returns are switched off or have no reasons)';
  end if;
  if not exists (select 1 from auth.users where phone = '919999900002') then raise exception 'test customer 9999900002 has never signed in: sign in once in the storefront first'; end if;
end $$;

create temp table fx as
select u.id as customer_id,
       'dede0001-0000-7000-8000-000000000001'::uuid as seller_id,
       (select s.id from catalog.sku s join catalog.product p on p.id = s.product_id join catalog.listing l on l.product_id = p.id
         where p.seller_id = 'dede0001-0000-7000-8000-000000000001' and l.status = 'live' and s.stock_type = 'ready'
           and exists (select 1 from pricing.price pr where pr.sku_id = s.id and pr.valid @> now())
         order by s.id limit 1) as sku_id,
       (select r.value ->> 'code' from jsonb_array_elements(returns.reasons()) r where r.value ->> 'kind' = 'change_of_mind' limit 1) as reason_code,
       to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS') as run_key
  from auth.users u where u.phone = '919999900002';
create temp table res (tag text primary key, r jsonb);
grant all on res to authenticated;
grant select on fx to authenticated;
do $$
begin
  if (select sku_id from fx) is null then raise exception 'no live ready-stock SKU for demo seller 1: run supabase/seed/dev_demo.sql'; end if;
  if (select reason_code from fx) is null then raise exception 'returns.reason_codes has no change_of_mind reason: run dev_returns_config.sql';  end if;
end $$;

-- stock, address, cart
select inventory.receive_stock(fx.sku_id, st.location_id, fx.seller_id, 1, '00000000-0000-7000-8000-0000000000ff')
  from fx, lateral (select location_id from inventory.stock where sku_id = fx.sku_id limit 1) st;
insert into parties.customer_address (id, user_id, name, phone_e164, line1, city, state_code, pincode)
select gen_random_uuid(), fx.customer_id, 'Dev Home', '+919999900002', '1 Main Road', 'Jaipur', '08', '302001'
  from fx where not exists (select 1 from parties.customer_address a where a.user_id = fx.customer_id);
insert into cart.cart (id, user_id, pincode) select gen_random_uuid(), fx.customer_id, '302001' from fx
 where not exists (select 1 from cart.cart c where c.user_id = fx.customer_id);
delete from cart.cart_item where cart_id = (select c.id from cart.cart c, fx where c.user_id = fx.customer_id);
insert into cart.cart_item (id, cart_id, sku_id, seller_id, qty, customisation, added_price_paise)
select gen_random_uuid(), c.id, fx.sku_id, fx.seller_id, 1, '{}',
       (select pr.selling_paise from pricing.price pr where pr.sku_id = fx.sku_id and pr.valid @> now() limit 1)
  from fx, cart.cart c where c.user_id = fx.customer_id;

-- the customer places and pays (dev mock)
select set_config('request.jwt.claims', json_build_object('sub', (select customer_id from fx), 'role', 'authenticated')::text, true);
set local role authenticated;
insert into res select 'p', api.place_order('devret-' || (select run_key from fx), 'prepaid', (select a.id from parties.customer_address a, fx where a.user_id = fx.customer_id order by a.created_at limit 1));
insert into res select 'i', api.create_payment_intent((select (r ->> 'order_id')::uuid from res where tag = 'p'), 'devret-pi-' || (select run_key from fx));
insert into res select 'c', api.dev_simulate_payment((select (r ->> 'order_id')::uuid from res where tag = 'p'), 'captured');
reset role;

-- delivered two days ago (the shipment row, then the event the finance trigger reads)
update oms.shipment set status = 'delivered', delivered_at = now() - interval '2 days' where order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p');
insert into oms.shipment_event (shipment_id, from_status, to_status, source)
select s.id, 'out_for_delivery', 'delivered', 'rpc' from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p');

-- the return, filed by the customer
select set_config('request.jwt.claims', json_build_object('sub', (select customer_id from fx), 'role', 'authenticated')::text, true);
set local role authenticated;
insert into res select 'ret', api.request_return(
  (select s.id from oms.shipment s where s.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p')),
  jsonb_build_array(jsonb_build_object('order_item_id', (select i.id from oms.order_item i where i.order_id = (select (r ->> 'order_id')::uuid from res where tag = 'p') limit 1),
                                       'qty', 1, 'reason_code', (select reason_code from fx))),
  'pickup', 'Dev seed: please pick this up.', null, 'devret-rq-' || (select run_key from fx));
reset role;

select r ->> 'result' as payment, (select r ->> 'order_no' from res where tag = 'p') as order_no from res where tag = 'c'
union all
select 'return ' || (r ->> 'short_code'), r ->> 'status' from res where tag = 'ret';
commit;
