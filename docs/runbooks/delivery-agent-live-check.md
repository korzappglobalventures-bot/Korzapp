# Delivery agent: manual check list (hosted dev only)

Purpose: check what a person who is ONLY a delivery agent at a shop can and cannot do in the seller app (port 5174).
A delivery agent is a seller-scope role `seller_delivery_agent` ("Delivery module only: no prices, no payouts"). The seller app asks the server (`api.my_seller_access`) and, for an agent-only person, shows a small deliveries app. The server also refuses everything else, so the hidden screens are a convenience and the refusals are the rule.
Source: migrations `0005` (the role), `0089` (read gaps), `0090` (fulfilment writes), `0093`, `0098` (storage), `0102` (agent screens), `0071`, `0088`, `0091` (delivery code, photo, radius evidence), `apps/seller/src/features/auth/seller-role.ts`, `features/dashboard/dashboard-view.tsx`, `features/shell`, strings `packages/i18n/locales/{en,hi}/{dashboard,fulfilment,store,sellerCoupons,sellerCommission}.json`. Written from the code; **not run in a browser by the author.**

What an agent can do: see the orders to deliver (packed and out for delivery) WITHOUT prices (the cash to collect on a COD order stays visible), dispatch a packed order, confirm delivery with the customer's 6-digit code (optional photo, location recorded as evidence), report a failed delivery, retry. What an agent cannot do: accept or reject orders, start production, mark ready or packed, add a pack photo, see products, prices, invoices, earnings, payments, delivery settings, the store profile, notifications, support tickets, reviews and questions, or upload and read product and pack photos. Dispatch for an agent is a client decision still open (`[TBD, client]`).

## How to get an agent account (dev only)

Seller-side staff screens do not exist yet, so a dev agent is made by one SQL run (hosted DEV only; the dev marker must exist). Pick a test number that has signed in once (so its auth user exists), for example 9999900006, and make it an agent of Rangoli (seller 1, owner 9999900001). Run in the SQL Editor (written without a test run; send the error text if it fails):

```sql
insert into identity.user_role (user_id, role_id, seller_id, granted_by)
select a.id, r.id, 'dede0001-0000-7000-8000-000000000001', o.id
  from auth.users a
  join auth.users o on o.phone = '919999900001'
  join identity.role r on r.code = 'seller_delivery_agent'
 where a.phone = '919999900006'
on conflict do nothing;
```

To undo: `update identity.user_role set revoked_at = now() where user_id = (select id from auth.users where phone = '919999900006') and revoked_at is null;`
(If the seller id differs from the demo seed, take it from `select id from parties.seller where slug like '%rangoli%';`.)

## Before you start

1. `pnpm run dev`: seller `http://localhost:5174`, storefront `http://localhost:3100`.
2. The agent account above (OTP `123456` if the number is on the project's test list), the owner `9999900001` in another window, and a customer window (9999900002) with a paid or COD order from Rangoli. The owner accepts and packs it first (see `orders-live-check.md` part C), so the agent has something to deliver. Keep one packed COD order and one packed online order.
3. Use a private window per person.

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. What the agent sees

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Agent signs in at `http://localhost:5174`. | A small app: Home shows only deliveries ("N orders are packed and ready to go out" and those already out). No catalog card, no earnings card, no sales chart. | |
| A2 | Look at the bottom bar. | No Products and no Payments; Orders is there; More is replaced by a short note or reduced ("Your account is for deliveries. Orders to deliver are under Orders."). | |
| A3 | Open More. | A note, not the owner's menu (no store profile, delivery settings, commission, maker, messages, earnings). | |
| A4 | Open Orders. | Only the delivery stages (packed, out for delivery, delivered, failed); no unpacked or "new" orders to accept. | |
| A5 | Open one order. | The customer's name and address for delivery, items WITHOUT prices, the delivery mode and slot, and for COD the line "Collect ₹… in cash". No total, no price per item, no commission or earnings. | |
| A6 | Compare with the owner's view of the same order. | The owner sees prices and the accept/pack panel; the agent does not. | |

## B. What the agent can do

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | On a packed order, press Dispatch (own delivery). | The order becomes out for delivery; the customer sees "Out for delivery" and the 6-digit delivery code. (If your client decides agents may not dispatch, this will change; note what it does today.) | |
| B2 | At the door type a WRONG code. | A plain "not right" answer with the tries left; no error page. | |
| B3 | Type 3 or more wrong codes. | Locked ("Too many wrong codes. Try again after {time}."); staff unlock it in admin Delivery exceptions. | |
| B4 | Type the right code, add a photo of the parcel at the door (optional), allow location. | Delivered; "A delivery photo is saved." and "Your location was recorded with the confirmation." The agent is told nothing about any distance check. | |
| B5 | Deny location. | Still delivered (location is evidence only, never a gate). | |
| B6 | "Handed to" when someone other than the customer took it. | An optional name is saved. | |
| B7 | A COD order: after delivery. | The cash to collect was shown; the order moves to delivered; the books are handled by the owner and staff, not the agent. | |
| B8 | "Report failed delivery" with a reason. | The shipment shows delivery failed; staff see it in Delivery exceptions and can retry. | |
| B9 | After staff retry, the agent delivers again. | Works the same way. | |
| B10 | A PICKUP order (customer collects). | Marking ready for pickup is a seller step; check what the agent is offered and note it. The pickup code is confirmed with the same code form. | |

## C. What the agent must NOT do (the server refuses)

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | Type `/products` in the address bar. | Nothing shown or a refusal; no product list. | |
| C2 | Type `/payments`, `/earnings`, `/settings/delivery`, `/settings/store`, `/settings/commission`, `/settings/maker`, `/notifications`, `/reviews`, `/support`, `/coupons`. | Each shows "not available for your role" or empty, never the owner's data. | |
| C3 | Open an invoice page `/invoices/{shipmentId}`. | Not found or refused. | |
| C4 | On an unpacked order link, try accept, reject, start production, ready, pack photo, packed. | Not offered; if reached by URL or a repeated request, "not found" (the server refuses them). | |
| C5 | Try to see an order that has not been packed yet. | Not listed; direct link gives not found. | |
| C6 | Try to open another shop's order. | Not found. | |
| C7 | (DevTools console) call the Supabase storage to upload or read a product photo or a pack photo. | Refused by the storage policy. | |
| C8 | Look for any amount in the page, the page source and the network responses of the orders screen. | No prices, earnings or commission anywhere in the agent's responses (COD cash is the only money). | |
| C9 | Edit the delivery settings via a direct request. | Refused. | |

## D. The owner's side stays unchanged

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | The owner signs in. | The full app as before (dashboard, products, payments); nothing is hidden because an agent exists. | |
| D2 | The owner opens the order the agent delivered. | Delivered, with the delivery photo and the code check recorded. | |
| D3 | Revoke the agent (the undo SQL), the agent reloads. | The agent's next request is refused or the app says there is no seller account. | |
| D4 | Make the same person BOTH an agent and give them another role at the same shop, if you can. | They are no longer "agent only": the full app opens. | |

## E. Admin side of the same shipments

| # | Do | Expect | Result |
|---|---|---|---|
| E1 | Admin, Delivery exceptions (`delivery.exceptions`) after B3 or B8. | The locked or failed delivery is listed with its reason; Retry and Unlock work with a reason. | |
| E2 | Look for the delivery evidence (code check, photo, location distance). | The radius check is evidence only and is not shown on the admin Delivery exceptions screen today (not built). Note what is shown. | |

## F. Phone, language, accessibility

| # | Do | Expect | Result |
|---|---|---|---|
| F1 | 360 px window (an agent uses a phone). | One column; the code box and buttons are large; the Dispatch and Confirm buttons are easy to tap. | |
| F2 | Keyboard only through an order. | Every step reachable; errors tied to the code field. | |
| F3 | Hindi (where the app offers it). | Deliveries wording in Hindi (a draft). | |
| F4 | Slow 4G and offline at the door. | A clear message; a delivery is not marked done unless the server accepted it. | |
| F5 | Take a photo with the phone camera on the confirm step. | A photo from the camera is accepted (JPG, PNG or WebP). | |

## What to report back

- Any screen or response that showed a price, earnings, a product or a setting to the agent.
- Any step the agent could do that is listed under "cannot" (accept, pack, mark ready).
- What the agent saw for a PICKUP order (B10) and whether Dispatch should be allowed for agents (a client decision).
- The exact text of any message not in this list.

## Known limits (not bugs)

Agents are made by SQL on dev; there is no screen for the owner to add or remove one (seller-side staff is not built). Dispatch for agents is `[TBD, client]`. The delivery radius check is evidence only, not shown to the agent. No rider or courier flow for an agent (those run through partners). Photo quality checks are not built. The Hindi is a draft.

## Related lists

`seller-live-check.md` (part L), `orders-live-check.md` (part C), `delivery-test-journey.md`, `staff-access-live-check.md`.
