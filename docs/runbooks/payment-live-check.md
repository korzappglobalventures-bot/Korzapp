# Payments: manual check list (hosted dev only)

Purpose: check every way money is shown or recorded in Korza, in a real browser: the customer paying (cash on delivery, the online TEST page), refunds, what the seller sees as balance and payouts, and what staff record in Finance.
**No real money moves anywhere.** There is no real payment partner yet: online payment is a dev test page (the mock provider); Razorpay is planned and not live; seller payouts are bank transfers recorded BY HAND with a reference (or a dev "test payout"); GST, TCS and TDS are placeholders.
Source: migrations `0031`, `0032`, `0041` (mock online payment), `0044`, `0045` (mock refunds), `0073`, `0074` (ledger, settlements, COD remittance, deposits), `0080`, `0083` (bank change, payout proof), `0132` to `0135` (return refunds), `0183` (manual refunds), `0189` (prepaid switch), `0204`, `0205` (reconciliation, disputes, alerts), `0214` (test payout), `apps/storefront/src/app/[locale]/(shop)/pay`, `apps/seller/src/features/finance`, `apps/admin/src/features/finance`, strings `packages/i18n/locales/{en,hi}/{checkout,finance,earnings,adminFinance}.json`. Written from the code; **not run in a browser by the author.**

Related lists exist for the details: `mock-payment-test-journey.md` (the online test page end to end), `manual-refunds.md` (maker and checker refunds), `razorpay-test-mode-checklist.md` and `razorpay-cutover.md` (the future real gateway), `checkout-live-check.md`, `orders-live-check.md`, `returns-live-check.md`.

## Before you start

1. `pnpm run dev`: storefront `http://localhost:3100`, seller `http://localhost:5174`, admin `http://localhost:5175`. The **worker must be running** (`apps/worker`, with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`) or the mock refunds stay pending.
2. The test online payment is enabled on hosted dev only (the dev marker; on the Vercel storefront through `PAYMENTS_MOCK_ENABLED=1`). It must be removed before any real launch.
3. People: customer `9999900002`; seller `9999900001` (Rangoli: COD on, a verified bank account needed for payouts) and `9999900002` Annapurna (COD off); admin `9999900003` needs 2FA, and for money screens a role holding `settlement.prepare` / `settlement.approve` (two DIFFERENT people for maker and checker).
4. Place the orders you need first: one COD, one paid online, one paid online that you will cancel, one delivered paid order for a return.

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. Choosing how to pay (customer)

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Checkout with a Rangoli item. | "Cash on delivery" and "Pay online (test mode)" are both offered, with the test notice "no real money is charged". | |
| A2 | An Annapurna item (COD off for that shop). | COD refused or explained; online offered. | |
| A3 | A customised item. | COD is off ("Customised items are paid online"). | |
| A4 | Rider delivery chosen (only if the rider mock is on). | Online payment only. | |
| A5 | Admin Flags: `cod.disabled` on; then `prepaid.disabled` on; then a shop's COD switch off. | The matching option is hidden or explained ("Cash on delivery is not available right now..." / "Online payment is paused for a short while"); turn each back off. | |

## B. Cash on delivery

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | Place a COD order. | Confirmed at once; no payment page; the order says "Pay the total in cash when it is delivered". | |
| B2 | Seller sees it. | "Collect ₹… in cash" with the exact amount (items plus delivery fee, minus any coupon). | |
| B3 | Deliver it (code). | Delivered; the books record the sale at delivery (the seller owes Korza its commission on the cash). | |
| B4 | Seller, Payments, COD account. | "Collected from customers" rises by the order's cash; "Korza's share" (the commission, a 1% placeholder) shows as owed. | |
| B5 | A COD order that is cancelled before the seller accepts. | Cancelled; nothing to refund; "Nothing was charged." | |
| B6 | A COD return. | The return page answers that the refund needs manual handling (COD refunds are not automated); no money is promised by the screen. | |
| B7 | A COD order with a failed delivery. | Staff retry; no cash is booked until it is delivered. | |

## C. Online payment on the test page

(Full steps: `mock-payment-test-journey.md`.)

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | Place an online order. | The order is "Awaiting payment"; the pay page shows "TEST MODE", the order number and the amount. | |
| C2 | Press "Pay ₹… (test)". | "Working on your test payment…", then "Payment received. Taking you to your order…"; the order is confirmed and shows "Paid online". | |
| C3 | Press "Fail this payment (test)". | "The test payment failed. Nothing was charged. Your order is still waiting for payment, so you can try again." Then pay and it confirms. | |
| C4 | Leave and come back from the order page ("Pay now"). | The same pay page; "Your items are held for a short time". | |
| C5 | Let the hold run out, then press Pay. | "The time to pay for this order has run out. Your items were released." The order is "Not confirmed in time". | |
| C6 | Pay an order that is already paid (open its pay page again). | "This order is already paid." and a link to the order. | |
| C7 | Press Pay twice quickly. | One payment, one confirmation; no duplicate order or duplicate refund later. | |
| C8 | Open the pay page of another customer's order. | Not found. | |
| C9 | On a database without the dev marker (never try on production). | Test payments are refused ("Test payments are not available here"). Do not run this on production. | |

## D. Refunds (the worker must be running)

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | Cancel a PAID online order before the seller accepts. | "We will refund the amount you paid"; a Refunds block on the order shows the refund and its progress; it becomes complete after the worker runs ("Refund completed", amount and date). | |
| D2 | The worker is stopped, cancel another paid order. | The refund stays "on its way" (pending) until the worker runs; nothing is lost; start the worker and it completes once. | |
| D3 | A return refunded after the quality check (see the returns list). | The refund amount is exact for the returned quantity (rounding per line); one reversal entry in the books; a credit note; the customer sees the amount. | |
| D4 | Staff claim decision: Refund with the cost on the seller or the platform; Deny. | Refund goes out and the seller sees who bears it; Deny sends none and the customer sees the staff reason. | |
| D5 | Refund timer overdue (only when `returns.refund_sla_hours` is set). | The admin Returns queue flags it; a refund held "awaiting float" is not flagged overdue. | |
| D6 | Finance, Refunds tab: a manual refund recorded by one person and confirmed by another. | A maker cannot confirm their own record; a held refund can be released after the float is topped up. See `manual-refunds.md`. | |
| D7 | The same cancel pressed twice (Back, then Cancel again). | Refused calmly; only one refund exists. | |

## E. What the seller sees (money)

| # | Do | Expect | Result |
|---|---|---|---|
| E1 | Earnings (read only). | Orders with their totals, commission (an estimate), "In progress", balances; the page says "Nothing here is a payout; weekly payouts are not started yet." | |
| E2 | Payments, balance. | "You can ask for" (delivered prepaid orders after any hold), "Coming from orders on the way", "You owe Korza" (COD commission), reserve. | |
| E3 | The statement. | One line per entry with the order and a plain kind ("Commission owed (cash on delivery)", "Security deposit used or returned", and so on). | |
| E4 | A cancelled or fully refunded order. | It reverses what it added; the totals stay balanced. | |
| E5 | Bank account. | Holder and "account ending ####" with verification status; the full number is never shown. Use FAKE values only. | |
| E6 | Change the bank account. | The new one is "waiting for verification"; the verified one stays in use; a payout request while pending is refused. | |
| E7 | Request a settlement for an amount above what you can ask for. | Refused with a clear limit ("Up to ₹…"). | |
| E8 | Request a settlement within the limit. | A request with status; only one open request at a time. | |
| E9 | "Pay me now (test)" (dev only, needs `0214`). | The request completes at once with a test reference; "Test payout done... nothing was transferred." | |
| E10 | Security deposit. | "Not set" (the amount is a client decision) or the staff-recorded amount. | |

## F. What staff record (admin Finance)

| # | Do | Expect | Result |
|---|---|---|---|
| F1 | Finance, Settlements. | The seller's request in the queue; approve (maker), then record the payout with a bank reference and optional proof by a DIFFERENT person (checker); reject with a reason. The seller's status follows. | |
| F2 | Try to approve your own request. | Refused (maker and checker must differ). | |
| F3 | "Pay now (test)" on an open request (dev). | Completes at once with a test reference. | |
| F4 | COD remittance. | Record that a seller paid Korza its commission (by bank, UPI or at the office) with the reference; reconcile; a mismatch shows "Needs a check". | |
| F5 | Netting. | Offsetting what the seller owes against what Korza owes; a seller whose payouts run through route mode is refused. | |
| F6 | Deposits. | Record, use and refund a security deposit (the amount is a client decision); a refund needs approval. | |
| F7 | Bank account check. | Verify a seller's new bank account (a finance maker); until then payouts for that seller pause. | |
| F8 | Reconciliation, Disputes, Alerts, Held and disputes, Linked accounts, Go-live tabs. | On the mock provider they are empty or "not available yet"; no real Razorpay call exists. The Go-live tab lists what is still missing before real payments. Note what each shows. | |
| F9 | Audit history tab. | Every finance write is listed with who and when. | |
| F10 | Alerts. | A warning appears if a verified partner message could not be read (none on the mock). | |

## G. Books and totals (spot checks)

| # | Do | Expect | Result |
|---|---|---|---|
| G1 | Take one online order: customer total, seller's statement line, admin order price breakup. | The same amounts everywhere (items, delivery fee, discount, total). | |
| G2 | One COD order the same way. | Same; plus the COD collected and the commission owed. | |
| G3 | After a refund. | Customer total refunded, seller's statement reversed, admin shows the refund; the books balance (one reversal entry). | |
| G4 | A coupon order. | The discount is in the totals; a platform-funded coupon is booked as a promo expense, a shop-funded one reduces the shop's earnings. | |
| G5 | Sum of everything for a day (admin Reports). | The orders report and the finance numbers agree within the stated placeholders. | |

## H. Failure and safety

| # | Do | Expect | Result |
|---|---|---|---|
| H1 | Network off while you press Pay. | A clear message; the order is not double-charged or double-created; when back, the order page shows the real status. | |
| H2 | Close the pay page after pressing Pay. | The order page shows the true state (paid or still waiting), never a wrong "paid". | |
| H3 | Open the pay page in two tabs; Pay in both. | One payment is taken; the other says already paid. | |
| H4 | Look for card or bank details anywhere in the storefront. | None: the test page has no card form; the real gateway will use its own window. | |
| H5 | Look for any amount a customer, seller or agent should not see (agent: only COD cash). | None. | |
| H6 | A seller who is only a delivery agent opens Payments. | Refused. | |
| H7 | A staff member without the finance key opens Finance. | Refused. | |

## I. Hindi, phone and accessibility

| # | Do | Expect | Result |
|---|---|---|---|
| I1 | Hindi on the pay page, order page and seller Payments. | Money words in Hindi (a draft wording); the rupee amounts are the same. | |
| I2 | 360 px window on the pay page and Payments. | Buttons large; the amount and the status visible without scrolling sideways. | |
| I3 | Keyboard only. | Pay, Fail and the settlement request reachable; the result is announced. | |

## What to report back

- Any amount that differs between the customer, seller and admin screens for the same order.
- Any case of two payments, two orders or two refunds from one action.
- Any refund that stayed pending with the worker running.
- A maker who could also be the checker.
- The exact text of any message not in this list.

## Known limits (not bugs)

No real gateway (Razorpay is planned and nothing live exists); the pay page is a test page; reconciliation, disputes, held transfers and linked accounts need real test keys to show anything; payouts are hand-recorded bank transfers, not money movement; COD refunds are not automated; GST on commission, TCS and TDS are not posted; commission is the 1% placeholder; the rounding mode is floor until the owner and the CA approve half-up; the security deposit amount and the return window are client decisions; no payout engine or weekly payouts yet.
