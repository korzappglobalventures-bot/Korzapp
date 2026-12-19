# Orders: manual check list (hosted dev only)

Purpose: follow one order from the customer's list to delivery, and look at it from the seller's and the admin's side.
Source: storefront `apps/storefront/src/app/[locale]/(shop)/orders` and `features/orders` (list, detail, timeline, cancel, change address, delivery codes, refunds, invoice, buy again, rider tracking), seller order screens (`/orders`), admin `/orders`, migrations `0036` (order reads), `0038`, `0039` (accept, reject, mock payment), `0059` (timeline, address change, invoice view), `0062`, `0071` (fulfilment, delivery code), `0065` (buy again), `0208` (admin order detail), strings `packages/i18n/locales/{en,hi}/orders.json`. Written from the code; **not run in a browser by the author.**

Order and shipment statuses (what the screens show):
- Order: awaiting payment, payment failed, payment expired, confirmed, cancelled, cancelled (late payment), closed.
- Shipment (one per shop): confirmed, accepted, being made, ready, packed, out for delivery, delivered, delivery failed, plus pickup and return states.
- The customer timeline: Order placed, confirmed, accepted by the seller, packed, shipped, out for delivery, delivered (or cancelled).

## Before you start

1. `pnpm run dev`: storefront `http://localhost:3100`, seller `http://localhost:5174`, admin `http://localhost:5175`.
2. Test customer 9999900002 (OTP `123456`); seller Rangoli is 9999900001. Admin `9999900003` has `orders.view` (needs the authenticator).
3. Place at least three orders first (see `docs/runbooks/checkout-live-check.md`): one COD, one paid online (test mode), one with items from both shops. Keep one unaccepted so you can cancel it.

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. The orders list (customer)

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | A new customer with no orders opens `/orders`. | "You have no orders yet" with "Browse products". | |
| A2 | The customer with orders. | Newest first; each row: order number, date, item count, "Cash on delivery" or "Paid online", total, status, "View order". | |
| A3 | More than one page of orders. | "Older orders" / "Newer orders" and a page number; no order repeated or skipped between pages. | |
| A4 | Signed out, open `/orders`. | Login, then back to the list. | |
| A5 | Open someone else's order link (change the id in the URL). | "We could not find this order... belongs to another account." (the same text for a wrong id). | |

## B. The order page

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | Open an order straight after placing it. | A banner "Your order {number} has been placed. Thank you...", and for COD "Pay the total in cash when it is delivered." | |
| B2 | Read the page. | Items with quantity and price each, shipment per shop ("From {seller}"), price details (items, delivery fee, COD fee, round off, taxes note, total, payment). | |
| B3 | The "What happens next" line. | One plain sentence that fits the status (placed, confirmed, accepted, packed, shipped, out for delivery, delivered, cancelled). | |
| B4 | Order progress (timeline). | Steps marked "Done", "Next up", "Not yet"; for a two-shop order, one timeline per shop. | |
| B5 | A booked delivery slot. | The line "Delivery slot: {label}, {day}, {from} to {to}". | |
| B6 | An order with a coupon. | "Discount ({code})" and "You saved ₹…", each affected item shows "₹… off". | |
| B7 | A customised item. | Your choices are shown on the item. | |
| B8 | An online order not yet paid. | "Awaiting payment", a "Pay now" action, and the note that the items are held for a short time. | |

## C. Following one order to delivery (customer, seller together)

(Use the seller app for each step; reload the customer page after each.)

| # | Seller does | Customer sees | Result |
|---|---|---|---|
| C1 | Opens the new order. | Confirmed: "The seller has your order and will accept it soon." | |
| C2 | Accepts. | "Accepted by the seller"; the "next" sentence changes. | |
| C3 | Starts production (if the product is made to order), marks ready, adds a pack photo, Marks packed. | "Packed". | |
| C4 | Dispatches (own delivery). | "Out for delivery"; a "Your delivery code" box with 6 digits and the warning to give it only when you have the parcel. | |
| C5 | Types the code at "delivery" (a wrong code first). | A wrong code gives a plain "not right" answer; the right one marks Delivered. The customer sees "Delivered" and "You can buy it again any time." | |
| C6 | For a PICKUP shop: marks ready for pickup, then confirms with the code. | "Ready for pickup" then "Picked up by you"; the code box says "Pickup code for {seller}". | |
| C7 | Rejects a new order (reason required). | The customer sees "Cancelled" and, if paid online, the refund; the items go back on sale. | |

## D. Cancel (customer)

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | On a COD order the seller has not accepted, press "Cancel order". | A confirm box: "nothing will be charged... items go back on sale"; an optional reason (up to 200 characters). | |
| D2 | Confirm. | "Your order {number} has been cancelled. Nothing was charged." Status Cancelled. | |
| D3 | The same on a PAID online order. | The text says the paid amount will be refunded; after cancel a Refunds block shows the refund and its progress. | |
| D4 | After the seller has accepted, look for Cancel. | No cancel, or the message "The seller has already accepted this order, so it can no longer be cancelled here." | |
| D5 | Cancel, then press Back and Cancel again. | Refused with a calm message; no double refund. | |

## E. Change delivery address (customer)

| # | Do | Expect | Result |
|---|---|---|---|
| E1 | Before dispatch, "Change delivery address". | "You can change the address once, before the order is dispatched." and the list of your other addresses in the same state. | |
| E2 | No other address in the same state. | "You have no other saved address in the same state. Add one while checking out, then come back." | |
| E3 | Choose another and "Use this address". | "Your delivery address has been changed." and a note "You changed the delivery address on {date}." | |
| E4 | Try a second change. | "The delivery address was already changed once for this order." | |
| E5 | After dispatch. | The button is gone or "This order can no longer change its address." | |
| E6 | The same address again. | "That is already the delivery address." | |

## F. Invoice

| # | Do | Expect | Result |
|---|---|---|---|
| F1 | Before dispatch, look for the invoice. | "Invoice will be available once your order is dispatched." | |
| F2 | After dispatch/delivery, "View invoice". | The invoice: seller name, legal name, GSTIN or registration, "Sold through Korza" with the marketplace note, number, date, items with HSN, taxable value, tax (provisional zero), total, "Delivered to". | |
| F3 | "Print or save as PDF". | A clean print view. | |
| F4 | A cancelled order's invoice. | "This invoice has been cancelled." | |
| F5 | The provisional note. | "Tax values on this invoice are provisional... shown as zero" (GST is a placeholder, a client and CA decision). | |

## G. Buy again, support, returns

| # | Do | Expect | Result |
|---|---|---|---|
| G1 | "Buy again" on a delivered order. | "Adding to cart..." then "N items from your past order are in your cart"; anything not added is listed with a reason (no longer sold, out of stock, cart full, options must be chosen again). | |
| G2 | Buy again after a price changed. | A notice names the items whose price changed. | |
| G3 | "Raise a ticket" on the order page. | Opens the help form linked to this order (ticket check is separate). | |
| G4 | A delivered order inside the return window (returns switched on, see the returns check). | A return button; not shown when returns are off or the window has passed. | |

## H. Payment states and refunds

| # | Do | Expect | Result |
|---|---|---|---|
| H1 | Start an online payment and abandon it. | The order stays "Awaiting payment"; after the hold time it becomes "Not confirmed in time" / payment expired and the items are released. | |
| H2 | A failed test payment. | "This order was not confirmed because the payment did not go through. You have not been charged." | |
| H3 | A refunded order. | "This order was cancelled and your refund is complete." with the amount and date; while processing "Your refund is on its way" (the page refreshes itself). | |

## I. Rider tracking (only if the rider mock is switched on)

| # | Do | Expect | Result |
|---|---|---|---|
| I1 | An order with rider delivery. | A "Rider delivery" block: "We are arranging a rider", then rider name, steps Rider booked, assigned, picked up, on the way, delivered, and a "Track the rider" link. | |
| I2 | Without the rider switch (default). | No such block at all. | |

## J. Seller side

| # | Do | Expect | Result |
|---|---|---|---|
| J1 | Seller app, Orders. | A list with status filters ("Filter orders by status"), order number, items, total, "Collect ₹… in cash" for COD. | |
| J2 | Open an order. | Items (variant, quantity, price), customer address, delivery mode, slot, summary with delivery charge and cash to collect. | |
| J3 | "Accept order" and "Reject order" (reject needs a reason up to 200 characters). | Accept: "The customer can see that you are preparing it." Reject: stock released and the customer told. | |
| J4 | Another person's order link. | "Order not found". | |
| J5 | A delivery-agent-only account (a number linked only as an agent). | Sees only the delivery stages and no prices (COD cash stays); no accept or reject. | |
| J6 | The seller's order shows the rider fee. | Shows 0 for the fee of a rider shipment (the platform books it). | |

## K. Admin side

| # | Do | Expect | Result |
|---|---|---|---|
| K1 | Admin, Orders (sidebar needs `orders.view`). | A table: order, status, payment, total, fulfilment ("N shipments, N sellers"), placed, seller; "Showing X of Y"; filters by status and by seller. | |
| K2 | Open an order. | Summary, customer (name, phone), shipping address, items, price breakup, shipments with slot and delivery fee, and a data note. | |
| K3 | The override buttons (Force cancel, Fix address, Override delivery mode, Override status). | **These are a preview: they change only the screen, not the order** (the page says so). Do not expect the real order to change. Confirm the real order did not change. | |
| K4 | Someone without `orders.view`. | "You do not have permission to view orders." | |

## L. Hindi, phone and accessibility

| # | Do | Expect | Result |
|---|---|---|---|
| L1 | Hindi on the storefront: list, detail, cancel, address, invoice. | Hindi words everywhere (a draft wording). | |
| L2 | 360 px wide window. | No sideways overflow; the timeline and totals read well; the code box is large. | |
| L3 | Keyboard only. | Every button reachable; confirm boxes trap focus and close with Escape. | |
| L4 | Screen reader text. | Order number and status are in each row's name ("View order {number}"). | |

## What to report back

- Any status that did not match between the customer, seller and admin screens at the same moment.
- Any order that could be cancelled after the seller accepted it.
- Anything that showed another customer's data.
- The exact text of any message not in this list.

## Known limits (not bugs)

GST on the invoice is a placeholder (zero) until the CA confirms the rules. The admin override actions are a preview and change nothing. Returns, support tickets and the rider block have their own checks and are off or hidden by default. COD refunds are not built (a cancelled COD order has nothing to refund). SELF and PICKUP are the delivery modes built for real use. Rider (HYPERLOCAL) and COURIER exist only on mock partners behind owner switches (no real partner account), so no order uses them unless someone has switched them on in dev; they have their own plans and checks (`docs/HYPERLOCAL-PLAN.md`, `docs/COURIER-PLAN.md`).
