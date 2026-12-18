# Returns: live check in the browser (hosted dev only)

Purpose: click through the whole returns flow once, with real screens, because no returns screen has been run in a browser yet (only pgTAP and unit tests).
Nothing here is a business value: the config rows are DEV values (`supabase/seed/dev_returns_config.sql`). Run this on hosted dev only, never in production.

## Before you start

1. Migrations `0121`, `0132`, `0133`, `0134` are applied on hosted dev. `0135` must be applied too (the overdue flag and the export key); check with `node scripts/db/migration-status.mjs`.
2. Start the three apps from a current `main`: storefront `http://localhost:3100`, seller `http://localhost:5174`, admin `http://localhost:5175` (`pnpm run dev`).
3. Switch returns on (you run this, I do not): `cd apps/worker && node _q.mjs --commit ../../supabase/seed/dev_returns_config.sql` (or your scratch seed runner). It refuses to run without the `env.name = dev` marker. It writes five approved config rows, listed at the top of the file. **The return window is read when an order is placed, so place the test order AFTER running the seed.**
4. Staff login for the claim step needs two-factor: use the admin test login from `supabase/seed/README.md` (number 9999900003 or 9999900001, an email on the auth user, TOTP through `node scripts/totp.mjs <secret>`). Both are `ops_admin`, who holds `returns.view`, `returns.manage` and `claims.decide`.
5. Dev demo data must exist (`supabase/seed/dev_demo.sql`): seller 1 Rangoli Home Studio (owner 9999900001), seller 2 Annapurna Pantry (owner 9999900002).

OTP for every test number is `123456`.

## People

| Role | Number | App |
|---|---|---|
| Customer | 9999900002 | storefront 3100 |
| Seller (Rangoli, seller 1) | 9999900001 | seller 5174 |
| Staff (`ops_admin`) | 9999900003 (or 9999900001 in the admin app) | admin 5175 |

The customer buys from Rangoli, not from their own shop (Annapurna).

## Shortcut: a ready return in one SQL run

Instead of Parts A and B1, run `supabase/seed/dev_demo_return.sql` in the SQL Editor (after `dev_demo.sql` and `dev_returns_config.sql`). It places and pays one order from Rangoli for 9999900002 through the real RPCs, marks it delivered two days ago and files a "changed mind" return. Then continue at B2 (seller accepts). It was written without being run; if it errors, send the message.

## Part A: get a delivered order (about 10 minutes)

1. Storefront, signed in as 9999900002: add **Brass Diya set** (Rangoli) to the cart, add an address, check out with **online payment** and finish the payment with the dev test option. Cash on delivery is not returnable yet (answers "manual refund needed"); do not use it.
   - Expect: the order appears under **Orders** as placed.
2. Seller app, signed in as 9999900001: open the order, **Accept**, then in the **Pack and send** panel start production if asked, add a pack photo, **Mark packed**, **Dispatch** (own delivery).
3. Storefront, order page: a 6-digit **delivery code** is shown.
4. Seller app, same order: enter that code (optionally add a photo) and confirm delivery.
   - Expect: the order is **Delivered** on both sides.

## Part B: the return, happy path (refund after the check)

| Step | Who and where | Do | Each screen should show |
|---|---|---|---|
| B1 | Customer, order page | Press the return button on the delivered order. Pick the item and quantity 1, reason **It arrived broken (dev)** or **I changed my mind (dev)**, choose **pickup**. A fault reason needs a photo (no row = faults need photos): attach one. Send. | A confirmation, status "return requested". The request is under **Account > Returns** with a short code. |
| B2 | Seller, **Returns** | Open the new request. | The items, the reason, the photo, status "return requested". The bell shows a notification. Press **Accept**. |
| B3 | Customer, the return | Reload. | Status "pickup scheduled" and a large **6-digit pickup code**. |
| B4 | Seller, the return | In **Hand-over**, type a WRONG code first. | A plain answer "not right, N tries left" (not an error page). |
| B5 | Seller | Type the right code (ask the customer screen). Optionally add location and a photo. Confirm. | Status "picked up". The hand-over panel disappears. |
| B6 | Seller | In **Check the item** choose **Pass**, leave the put-back quantities, confirm. | The check result is shown. Status becomes "refund on its way". The seller sees the refund state in words, **no amount**. |
| B7 | Customer, the return | Reload. | "Your refund is on its way" with the amount and, after processing, the date. The order page shows the refund. |
| B8 | Admin, **Returns** | Open the return. | Pickup (by code), quality check (pass), refund (state, amount, due time, trigger **qc**), the timeline. |

Refunds in dev are paid out by the mock provider through the worker. If the refund stays "on its way", the worker is not running: start it (`apps/worker`, needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`). That is a setup issue, not a returns bug.

## Part C: the failed check and the staff claim decision

Place and deliver a second order (Part A), request a return with a **fault** reason, accept, hand over as in B3 to B5, then:

| Step | Who | Do | Expect |
|---|---|---|---|
| C1 | Seller | **Check the item**, choose **Fail**, write notes (3 or more characters), attach a photo, confirm. | Status "problem found" (claim). The customer sees "The shop found a problem with the item. Our team is reviewing it." |
| C2 | Admin | Open the return. | A **Claim decision** panel. No refund has been made yet. |
| C3 | Admin | Decide **Refund**, cost bearer **seller** or **platform**, give a reason (3 to 300 characters), confirm. | Status "refunded", the refund block shows the amount. The seller sees the decision and who bears the cost. |
| C4 | Customer | Reload. | The refund is on its way. |
| C5 | (another return) | Repeat C1 to C2 and decide **Deny** with a reason. | Status "refund denied". The customer sees the staff reason; no money moved. |

## Part D: smaller checks

- **Wrong code lock:** type five wrong pickup codes in a row. Expect "locked until ..." and, in admin, **Mark as picked up** (needs a reason of 3 to 300 characters) as the way out.
- **Reject:** on a new request, the seller presses **Reject** with a reason; the customer sees it and staff can overrule it in the admin return (overrule it, with a reason).
- **Overdue flag:** in the admin Returns list the **Refund overdue** filter appears because `returns.refund_sla_hours` is set. A return is flagged only after its due time (24 hours in dev), so this is checked with the pgTAP tests, not by waiting.
- **`/returns`:** open `http://localhost:3100/returns`. Expect a redirect to **Account > Returns** when signed in, and to sign-in, then back, when signed out. The footer "Return and refund" link does the same.
- **Hindi:** switch the storefront and seller language to Hindi and look at every screen above. Wording is a draft and needs native review.

## What to write down

For each step: it worked, it showed something unexpected (copy the exact text), or it failed (copy the message and the time; the audit log has the request id). Known open points are listed in `docs/RETURNS-PLAN.md` and `CLAUDE.md` (Returns R2 and R3).

## Undo

`node apps/worker/_q.mjs --commit supabase/seed/dev_returns_config_cleanup.sql` removes the five config rows and returns are off again. The test orders and returns stay as ordinary dev data.
