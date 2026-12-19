# Test journey: delivery (SELF, PICKUP, rider, courier) on the development database

Written 2026-12-19 for testers. Everything here uses the development project only. No real courier or rider company is called: the rider and the courier are MOCKS.
Status of each part is marked. Payment: use "Pay online (test mode)" ( `docs/runbooks/mock-payment-test-journey.md` ), because rider and courier delivery are prepaid only.

## Who you log in as (test phone numbers, any code the sandbox shows)
- Customer: 9999900004 or 9999900006. Seller (demo shops): 9999900001 (Rangoli Home Studio) or 9999900002 (Annapurna Pantry). Staff: 9999900003 (needs 2FA, so staff steps cannot be automated).

## A. Seller delivers (SELF) — works today
1. Customer: add a product of Rangoli Home Studio to the cart, checkout, choose "Delivered to you by the seller", pay online (test mode), press Captured.
2. Seller (9999900001): Orders, open the order. Accept, (start production if the item is made to order), add a pack photo, Packed, then Dispatch.
3. Customer: the order page shows a 6-digit delivery code and the timeline.
4. Seller: type the code at "Confirm delivery". Expect the order to become Delivered. A wrong code three times locks it; staff unlock it on the admin Delivery exceptions screen.
5. Failure path: Seller presses "Report failed delivery". Expect the order to show delivery failed; staff retry from Delivery exceptions.

## B. Customer collects (PICKUP) — works today
Same as A, but choose "Pick up from the seller" (the shop must have PICKUP on in Settings, Delivery). After Packed the seller marks Ready for pickup; the customer shows the pickup code; the seller enters it.

## C. Rider (HYPERLOCAL, mock) — works when staff switched it on
Needs the worker running and a shop with the rider mode. The last digit of the delivery pincode picks the scenario: 0 or 8 normal, 1 unserviceable, 2 no rider found, 3 partner cancels, 4 price changed, 5 delayed, 6 delivery failed, 7 timeout, 9 rider reassigned. Steps and switch-on: `docs/runbooks/hyperlocal-switch-on.md`.

## D. Courier (COURIER, mock) — added with `docs/COURIER-PLAN.md`
Status: **checkout offer done (slice C1 and C2); booking, label, tracking and "Advance now" are slices C3 and C4 (not built yet)**. This section is completed when they land.
Set-up (once, by the owner): run `supabase/seed/dev_courier.sql` on the development database. It adds the mock courier, TEST fees (up to 500 g Rs 40, up to 1 kg Rs 60, up to 2 kg Rs 90, up to 5 kg Rs 150) and the COURIER mode on both demo shops.
Checkout check (works now): add items to the cart and choose a delivery address.
- Pincode ending in 0, 2 to 9: "Courier delivery" is offered with the fee for the cart weight and "about 3 days"; "Pay on delivery" is switched off.
- Pincode ending in 1: not offered; the page says courier delivery does not reach that PIN code.
- A cart heavier than 5 kg: "too heavy for courier delivery". An item with no weight: "has no weight yet".
