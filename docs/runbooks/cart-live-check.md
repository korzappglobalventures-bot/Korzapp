# Cart: manual check list (hosted dev only)

Purpose: click through the cart (guest and signed in) once in a real browser.
Source: migrations `0030`, `0031`, `0054` to `0058` (guest cart), `0065` (buy again), `0083` (customisation), `0118` (delivery fee), `0161`, `0162`, `0164` (coupons), `apps/storefront/src/features/cart`, strings `packages/i18n/locales/{en,hi}/checkout.json` (section `cart`), `catalog.json`. Written from the code; **not run in a browser by the author.**

What it does:
- "Add to cart" on the product page and cards. Works signed OUT too: the guest cart is saved on this device (kept 7 days, at most 50 lines, `[TBD]` limits) and merged into the account at sign in, with a notice.
- `/cart`: items grouped by shop with a shop subtotal, quantity buttons, Remove, Clear cart, a coupon box, an order summary (items, delivery "worked out at checkout", total so far), "Proceed to checkout" (signed in) or "Sign in to checkout" (signed out).
- Limits: 1 to 20 of one item. Items can become unavailable, run out of stock, change price, or lose their customisation options; the cart says so and blocks checkout until fixed.
- A signed-in cart lives in the database; a guest cart in a guest cart table with a cookie.

## Before you start

1. Storefront running (`pnpm run dev`, `http://localhost:3100`). Demo data (`supabase/seed/dev_demo.sql`): 8 products from 2 shops (Rangoli Home Studio, Annapurna Pantry). Know one product from each shop and one with options (variants or customisation fields, `dev_demo_customised.sql`) and one with low stock.
2. Test customer 9999900002 (OTP `123456`). Private window for the guest parts.
3. For stock and price changes you also need the seller app (5174) as 9999900001 (Rangoli) or 9999900002 (Annapurna; note 9999900002 is also the customer, use another window).

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. Guest cart

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Signed out, open a product page and press "Add to cart". | A confirmation; the header cart shows 1. | |
| A2 | Open `/cart`. | The item under "Shop 1" with unit price, quantity, line total, shop subtotal; the summary shows Items, "Worked out at checkout" for delivery, "Total so far". | |
| A3 | Reload, close the tab, come back later. | The cart is still there (saved on this device). | |
| A4 | Add a product from the other shop. | A second shop block "Shop 2"; each has its own subtotal. | |
| A5 | Add the same product again from its page. | The quantity of the same line rises (no duplicate line). | |
| A6 | Press "Sign in to checkout". | The hint "Your cart is saved on this device..." is visible; the button goes to login and back to checkout after sign in. | |
| A7 | Clear cookies, reload `/cart`. | An empty cart (the guest cart cannot be found without its cookie). | |

## B. Quantity, remove, clear

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | Press "+" on a line. | "Updating your cart…" then "Cart updated."; the line total and summary change. | |
| B2 | Press "-" down to 1, then once more. | It stops at 1 (Remove is the way to delete) or removes, note which. | |
| B3 | Increase to 20, then try 21 (use "+" or type if the box allows). | Capped at 20; the message says you can buy at most 20 of one item. | |
| B4 | Press "Remove" on one line. | The line leaves; the totals update. | |
| B5 | Press "Clear cart". | "Clearing…" then "Cart cleared." and the empty state with "Browse products". | |
| B6 | Press + several times quickly. | The final quantity is the number of presses (or the cap); no error and no duplicate request storm. | |

## C. Sign in and merge

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | As a guest add 2 items, then sign in as the test customer who already has 1 item (different product) in the account cart. | After sign in the cart holds all items; a notice "Your cart is now in your account: N items were added from your guest cart." | |
| C2 | Merge where the same product is in both carts. | The quantities are combined or the higher one kept (note which); if over a limit the notice says the quantity was lowered. | |
| C3 | Guest cart has a product that was archived or is out of stock, then sign in. | The notice says which items "are no longer available and were left out". | |
| C4 | Press "Dismiss this message". | The notice goes and does not come back on reload. | |
| C5 | Sign out and in again. | The account cart is unchanged; no second merge notice. | |

## D. Problems the cart must show

(Make the change in the seller app, then reload `/cart`.)

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | Seller pauses or archives a product in your cart. | The line says "This item is no longer available. Remove it to continue."; "Proceed to checkout" is blocked with "Fix the items marked above to continue." | |
| D2 | Seller sets stock below your quantity. | "Only N units are available. Lower the quantity or remove this item." Lowering it clears the block. | |
| D3 | Seller sets stock to 0. | "This item is out of stock. Remove it to continue." | |
| D4 | Seller changes the price. | "The price changed from X to Y. You will pay Y each." (not blocking); the totals use the new price. | |
| D5 | A customised item whose option was removed or changed. | "This item's options are no longer available. Remove it and choose again on the product page." | |
| D6 | Fix every problem. | The block disappears and "Proceed to checkout" works again. | |

## E. Customised items and options

| # | Do | Expect | Result |
|---|---|---|---|
| E1 | Add a product with a text or choice field, fill it, add to cart. | The cart line shows your choice; the price includes any price difference. | |
| E2 | Add the same product with a different choice. | A separate line (different options are different lines). | |
| E3 | Try to add without filling a required field. | Refused on the product page with a clear message. | |

## F. Coupons

| # | Do | Expect | Result |
|---|---|---|---|
| F1 | Press "Have a coupon code?". | A box with "Coupon code" and Apply. | |
| F2 | Signed out, type a code. | "Code X saved. It applies after you sign in." (a guest can save a code). | |
| F3 | Signed in, apply a code that does not exist. | "This code can't be used." | |
| F4 | Apply a real dev coupon (ask staff to create and approve one in admin `/coupons`; none exists by default). | "Coupon X applied. You save ₹…"; the summary shows the discount and the new total; each affected line shows "₹… off". | |
| F5 | Apply codes too often (more than about 20 in a minute). | "Too many attempts..." style message; the box still works later. | |
| F6 | "Remove" the coupon. | "Coupon removed." and the full price returns. | |
| F7 | Switch the kill switch `coupons.disabled` on (admin Flags). | "Coupons are paused right now. You can still place your order at the full price." | |

## G. Delivery fee and totals

| # | Do | Expect | Result |
|---|---|---|---|
| G1 | Look at the summary. | "Delivery fee: Worked out at checkout" (the fee depends on address and the shop's choice). | |
| G2 | Go to checkout. | The total there equals items plus the chosen delivery fee minus any coupon; compare it with the cart's "Total so far". | |
| G3 | Change an item's quantity in another tab and place the order. | "A price changed since you opened this page..." or an out of stock message; nothing is ordered wrongly. | |

## H. Other entry points

| # | Do | Expect | Result |
|---|---|---|---|
| H1 | Wishlist, "Move to cart" on an item. | It appears in the cart and leaves the wishlist. | |
| H2 | An old order, "Buy again". | The delivered items are added to the cart (those still available); the rest are reported. | |
| H3 | Header cart link. | Shows the number of items and opens `/cart`; the number is right after add, remove and sign in. | |

## I. Limits and failures

| # | Do | Expect | Result |
|---|---|---|---|
| I1 | Fill a guest cart toward 50 different lines (developer default `cart.guest_max_lines`; a quick way is to ask for a lower dev value). | At the limit: a "cart is full" style message; nothing breaks. | |
| I2 | DevTools Offline, press "+". | "We could not reach the server. Check your connection and try again."; the number does not change by itself. | |
| I3 | Open `/cart` in two tabs, change quantity in one, act in the other. | No broken state; the second shows the latest or refreshes. | |
| I4 | Create guest carts very fast (a script or many tabs). | A rate limit answer, not a crash (default 120 creates a minute; not easy to hit by hand, optional). | |

## J. Hindi, phone and accessibility

| # | Do | Expect | Result |
|---|---|---|---|
| J1 | Switch to Hindi, walk A1 to B5. | All cart words in Hindi (a draft wording). | |
| J2 | 360 px wide window. | Quantity buttons are large enough to tap; the price and totals do not overflow; the summary is reachable. | |
| J3 | Keyboard only. | Every button reachable; focus visible; the quantity buttons have names ("Increase quantity of {title}"). | |
| J4 | Screen reader text: press "+". | "Cart updated." is announced. | |

## What to report back

- Any quantity or total that was wrong after an action (give the steps).
- Which of B2 (minus at 1) and C2 (same product in both carts) behaved how.
- Any message not in this list, copied exactly.
- Whether a blocked "Proceed to checkout" ever stayed blocked after the problem was fixed.

## Known limits (not bugs)

Limits per item (20), per guest cart (50 lines), guest retention (7 days) and the rates are developer defaults, not approved business values (`[TBD]`); delivery fee and tax are not computed in the cart; GST is a placeholder; a guest wishlist does not exist; per-IP limits for guest carts are not built (they belong at the CDN); no browser end-to-end test for the cart fee.
