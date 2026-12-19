# Checkout: manual check list (hosted dev only)

Purpose: place orders through the whole checkout once in a real browser: address, delivery by shop, payment, review, place, pay (test mode) and the order page.
Source: `apps/storefront/src/app/[locale]/(shop)/checkout`, `pay`, `features/checkout`, `features/cart`, migrations `0031`, `0032`, `0041` (mock online payment), `0109` (delivery zones and slots), `0118` (delivery fee), `0119`, `0120` (kill switches), `0161`, `0162` (coupons), `0083` (customisation), `0189` (prepaid switch), strings `packages/i18n/locales/{en,hi}/checkout.json`. Written from the code; **not run in a browser by the author.**

What it does (one page, four steps):
1. **Delivery address**: choose a saved address or add one (optionally pin the spot with browser location).
2. **Delivery by shop**: for every shop in the cart, the options that shop offers for this address (seller delivers, pick up, rider delivery when switched on), with an optional slot and a cut-off note.
3. **Payment**: Cash on delivery (when allowed) or "Pay online (test mode)". The only online payment is the dev test page: no real money, no real gateway.
4. **Review and place order**: items, delivery fee, taxes note (GST is a placeholder, invoice carries it), total, "Place order" (or "Place order and pay").

## Before you start

1. `pnpm run dev`: storefront `http://localhost:3100`, seller `http://localhost:5174` (to change things), admin `http://localhost:5175` (switches).
2. Test customer 9999900002 (OTP `123456`). Demo products from 2 shops (Rangoli: COD on; Annapurna: COD off, so the two COD paths of `place_order` can be tried).
3. Test mode only: `dev_simulate_payment` works only on a database with the dev marker. Never try this on production.
4. Have at least one saved address (Jaipur 302001 is used in seeds) and know one product with a customisation field.

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. Getting in

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Open `/checkout` with an empty cart. | "There is nothing to check out" and a way back. | |
| A2 | Signed out, add an item, open `/checkout`. | Sent to login and back to checkout. | |
| A3 | Signed in with one item from Rangoli, open checkout. | The four steps on one page; "Back to cart" link. | |
| A4 | Make an item unavailable (seller pauses it), open checkout. | "Some items need your attention", pointing back to the cart. | |

## B. Step 1: address

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | No saved address. | "You have no saved address yet. Add one to continue." and "Place order" is not possible ("Choose or add a delivery address above to place your order."). | |
| B2 | Add an address with every field empty, then invalid values (phone `12345`, pincode `012345`, name over 120 characters). | A clear message per field (the exact wording is in the strings file). | |
| B3 | Add a valid address and "Save and use this address". | It is chosen; delivery options for it are checked. | |
| B4 | Add up to 10 addresses, try an 11th. | "You can save at most 10 addresses..." | |
| B5 | Edit an address, set another as default, delete one (with the confirm "Yes, delete / Keep it"). | Each works; the default badge moves. | |
| B6 | "Pin my delivery spot" (allow location), then deny location once. | Allowed: "Spot pinned, accurate to about N m". Denied: a calm message and you can skip. The order never needs it. | |
| B7 | Switch to another address. | The delivery options and the total are checked again for it. | |

## C. Step 2: delivery by shop

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | Watch step 2 after choosing an address. | "Checking delivery options for this address…", then "Delivery options for {shop}" per shop with the recommended option marked. | |
| C2 | Cart with items from both shops. | Two shop blocks, each with its own options and "Delivery fee". | |
| C3 | A shop with zones that does not cover the pincode (use the zones demo seed, `dev_demo_zones.sql`). | "{shop} cannot deliver to this address" with the reason ("It does not deliver to PIN code ...") and "Choose another delivery address above...". The page says some shops cannot deliver and blocks placing. | |
| C4 | A shop that offers pickup. | "Pick up from the seller", no delivery, fee 0. | |
| C5 | A shop with delivery slots. | "Delivery slot (optional)" list; the cut-off note; "No preferred slot" is allowed; the chosen slot shows later on the order. | |
| C6 | A shop with a delivery fee (set one in the seller app, `/settings/delivery`). | "Delivery fee: ₹…" and the total includes it. | |
| C7 | Rider delivery (only if you have switched on the hyperlocal mock, see `docs/runbooks/hyperlocal-switch-on.md`; nothing is offered by default). | "Rider delivery", "about N min", online payment only, and the fee added. Otherwise skip: it must NOT appear. | |
| C8 | Failure: block the delivery check in DevTools. | "We could not check delivery for this address. Try again, or pick another address." and a Try again button. | |

## D. Step 3: payment

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | Rangoli item only. | "Cash on delivery" (with "keep the exact amount ready") and "Pay online (test mode)". | |
| D2 | Annapurna item (COD off for that shop). | COD is not offered or is explained ("Cash on delivery is not available right now for: ..."); online remains. | |
| D3 | A customised item in the cart. | COD is off with "Customised items are paid online..." | |
| D4 | Admin Flags: turn `cod.disabled` on. | "Cash on delivery is not available right now. Please choose another way to pay."; turn it off after. | |
| D5 | Admin Flags: turn `checkout.disabled` on. | "Ordering is paused for a short while. Your cart is saved..."; turn it off after. | |
| D6 | Admin Flags: turn `prepaid.disabled` on. | The online option is hidden or disabled; COD still works; turn it off after. | |
| D7 | Admin Flags: per-shop COD switch off for Rangoli. | COD is refused for that shop with its name. | |

## E. Step 4 and placing: cash on delivery

| # | Do | Expect | Result |
|---|---|---|---|
| E1 | Review the summary. | Items, delivery fee, "Cash on delivery fee" (if any), "Taxes" with the note "Tax details are not calculated yet...", "Total to pay"; "You pay this amount in cash on delivery." | |
| E2 | Press "Place order" and double-click it. | "Placing order…", then the order page; ONE order only (a double click does not create two). | |
| E3 | Reload the confirmation page. | The same order; no second order. | |
| E4 | Open "Orders". | The order is listed as confirmed with the right total. | |
| E5 | Check the cart. | The ordered items are gone from the cart. | |
| E6 | Seller app, same order. | It appears for the seller (accept, pack and so on is in the fulfilment check). | |

## F. Online payment (test mode)

| # | Do | Expect | Result |
|---|---|---|---|
| F1 | Choose "Pay online (test mode)", read the review. | "You pay online now..."; the button says "Place order and pay"; a "Test mode: no real money is charged." notice. | |
| F2 | Press it. | "Placing order and opening payment…", then the pay page: "Pay for your order", order number, "TEST MODE" banner, amount. | |
| F3 | Press "Pay ₹… (test)". | "Working on your test payment…", then "Payment received. Taking you to your order…" and the order shows paid/confirmed. | |
| F4 | Repeat and press "Fail this payment (test)". | "The test payment failed. Nothing was charged. Your order is still waiting for payment, so you can try again." You can pay afterwards. | |
| F5 | Leave the pay page and come back from the order page. | The order still waits for payment; "Your items are held for a short time". | |
| F6 | Let it expire (the hold time is short; ask the owner for the dev value) and then press Pay. | "The time to pay for this order has run out. Your items were released." | |
| F7 | Open the pay page of an already paid order. | "This order is already paid." and a link to the order. | |

## G. Things that change under you

| # | Do | Expect | Result |
|---|---|---|---|
| G1 | On the review step, change the price in the seller app, then press Place order. | "A price changed since you opened this page... The new total is ₹…" and the button becomes "Confirm new total and place order"; nothing is placed at the old total. | |
| G2 | Make an item out of stock, then Place order. | "One of the items is out of stock. Go back to your cart..." | |
| G3 | Make the shop's zone stop covering your pincode, then Place order. | "The delivery option you picked is no longer available for this address..." or the shop message. | |
| G4 | Book a slot, let the slot become unavailable (cut-off passes) and Place order. | "The delivery slot you picked can no longer be booked..." | |
| G5 | Coupon that stops applying (end it in admin) and Place order. | "Your coupon no longer applies, so your total has changed. Check the new total..." | |
| G6 | Network off at the moment you press Place order, then back on and press again. | No double order; the order is placed once or a clear message is shown. | |

## H. Coupon in checkout

| # | Do | Expect | Result |
|---|---|---|---|
| H1 | A real dev coupon applied in the cart (admin `/coupons`: staff create, a second person approves). | It shows on checkout with "You save ₹…" and the total is lower; the order page shows the discount. | |
| H2 | Remove it on checkout. | Full price again. | |

## I. The order page after placing

| # | Do | Expect | Result |
|---|---|---|---|
| I1 | Open the order. | Order number, status, items, totals, delivery mode and slot, address, and "What happens next". | |
| I2 | A SELF or PICKUP delivery. | A 6-digit delivery code is shown (never sent by SMS or message). | |
| I3 | Change the address before dispatch (once). | Allowed once; after dispatch not. | |
| I4 | Print or open the invoice. | Prints; GST shows as 0 (a placeholder until the CA confirms). | |

## J. Hindi, phone and accessibility

| # | Do | Expect | Result |
|---|---|---|---|
| J1 | Hindi: walk A to F. | All checkout words in Hindi (a draft wording). | |
| J2 | 360 px wide window. | One column; nothing overflows; buttons can be tapped; the total is visible near "Place order". | |
| J3 | Keyboard only. | All steps reachable; the focus ring visible; errors tied to the fields; the address form announces errors. | |
| J4 | Screen reader text: place an order. | "Placing order…" and the result are announced. | |

## What to report back

- Any total that differs between the cart, the review step and the order page (give the numbers).
- Any case where two orders were created from one press.
- The exact text of any message not in this list.
- Whether D2 (COD off for a shop) explained itself clearly.
- How long the "Checking delivery options" step took.

## Known limits (not bugs)

The only online payment is the dev test page (no real gateway yet; Razorpay is planned, nothing live). GST is a placeholder and the invoice shows 0. A customised item can only be bought online, so in production it cannot be bought until a real gateway exists. Rider delivery is not offered unless an owner turns it on with approved settings. No promise date. The "total so far" in the cart does not include the delivery fee. Coupons need approved coupons to exist.
