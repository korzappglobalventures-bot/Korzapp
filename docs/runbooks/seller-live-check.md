# Seller app: manual check list (hosted dev only)

Purpose: walk the whole seller app once in a real browser, from a new store to products, orders, money and settings. It is the overview; the deeper flows have their own lists (see the end).
Source: `apps/seller/src/routes` (`_authed/index` dashboard, `products.*`, `products.import`, `orders.*`, `earnings`, `payments`, `reviews`, `support.*`, `notifications`, `coupons.*`, `returns.*`, `settings.store|delivery|commission|maker|messages`, `invoices`, `labels`, `more`, `_session/onboarding`, `login`), `features/*`, strings `packages/i18n/locales/{en,hi}/{dashboard,products,fulfilment,earnings,finance,delivery,onboarding,orders}.json`. Written from the code; **not run in a browser by the author.**

The app at a glance: bottom bar Home, Orders, Products, Payments, More (a delivery-agent-only account sees a smaller app). More holds: store profile, delivery settings, Verified Maker, commission, messages, earnings, coupons, returns, reviews, support, notifications.

## Before you start

1. `pnpm run dev`: seller `http://localhost:5174`, admin `http://localhost:5175` (needed to approve products and KYC), storefront `http://localhost:3100` (to see the result).
2. Logins (OTP `123456`): `9999900001` Rangoli Home Studio owner, `9999900002` Annapurna Pantry owner, `9999900004` no seller yet (self-serve onboarding). Admin `9999900003` with its authenticator (for moderation; for KYC approval a staff member with `sellers.kyc.review`).
3. Demo data from `supabase/seed/dev_demo.sql` (2 sellers, 8 products). Use FAKE values only: no real PAN, bank number, GSTIN or documents.
4. Use a private window per app. Keep a customer window (9999900002) for the storefront side.

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. Getting in

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Sign in as `9999900001`. | The seller dashboard (see the login check for every sign-in case). | |
| A2 | Sign in as `9999900004` (no seller). | Only "Create your store" is reachable; other screens say there is no seller account. | |
| A3 | Open a seller URL while signed out. | Login, then back to that page. | |
| A4 | Look at the bottom bar. | Home, Orders, Products, Payments, More; the current one is marked; badges only where there is something waiting. | |

## B. Dashboard

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | Read Home. | Cards: orders waiting for you to accept or reject, orders packed and ready to go out, catalog counts (in review), earnings (pending), and a sales trend chart with a time-period switch and an "Orders by status" chart. | |
| B2 | Press each card. | Opens the right screen (orders, products, earnings). | |
| B3 | A new store with nothing yet. | Friendly empty text ("You have no products yet."), no broken charts. | |
| B4 | Change the trend period. | The chart updates; the note says cancelled and unpaid orders are not counted. | |
| B5 | Block the network and reload. | Each card shows its own error with "Try again" (one failing card does not break the page). | |

## C. Onboarding (new store)

(Full list: the self-serve flow in `docs/SELLER-ONBOARDING.md`; admin side in the KYC check.)

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | As `9999900004` create a store: name, tax registration, state. | The application status page; a second create is refused. | |
| C2 | The five steps with fake values: business details, bank (typed twice, encrypted), pickup address, documents, consent and submit. | Each step saves; refresh lands on the first unfinished step; submit gives "KYC pending". | |
| C3 | Before approval try Products and Payments. | Not available or read-only, no crash. | |
| C4 | Admin approves (KYC), then reload the seller app. | The store is approved and the full app opens. | |

## D. Store profile (More, store)

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | Open the store profile. | Logo, description, maker story, city. | |
| D2 | Upload a logo (JPG or PNG under the limit) and write a story. Save. | Saved; open the shop page `/shop/{slug}` on the storefront: logo, name, city and the story (plain text) show. | |
| D3 | A wrong file type or a huge file. | A clear refusal. | |
| D4 | Text with HTML or a link. | Shown as plain text on the storefront (never as markup). | |

## E. Products

| # | Do | Expect | Result |
|---|---|---|---|
| E1 | Products list. | Filter by status, search by title, thumbnail, price range, stock; empty text for a new store. | |
| E2 | "New product": name, category, description, HSN (4 to 8 digits, "check it with your CA"), brand (optional) and category fields; leave things empty. | Required ones block saving with clear messages. | |
| E3 | Create a product. | A draft; the product page opens. | |
| E4 | Add a variant (SKU code, type: ready, made to order, one of a kind; MRP, weight, flags such as fragile). | Saved; made-to-order shows "no stock to keep"; one-of-a-kind allows at most 1. | |
| E5 | Set the selling price. | "Selling price ₹…" shows; the price must not exceed MRP (note what happens if it does). | |
| E6 | Receive stock and set the low-stock warning. | "{n} in stock"; the warning threshold is saved. | |
| E7 | Add photos (several, set the main one, reorder, remove one). | A photo is required before "Send for review"; the order and main photo follow what you chose. | |
| E8 | Customisation fields (optional): add a text and a choice field with a price difference. | Shown on the storefront product page; limits explained (up to 5 fields). | |
| E9 | "Send for review". | Status "In review"; editing is limited while in review. | |
| E10 | Admin moderation approves it (or rejects with a reason). | Approved: "This product is live." and it appears on the storefront and in search; Rejected: the reason shows and you can fix and send again. | |
| E11 | Pause a live product. | It leaves the storefront; "Resume" sends it for review again (it does not go straight back live). | |
| E12 | Archive a product that has orders. | Archived; it stays in order history. | |
| E13 | Delete a draft that was never published, never ordered, never given stock. | Deleted for good. A published or stocked one cannot be deleted (archive instead). | |
| E14 | Edit a live product's price or stock. | Applied at once; the storefront shows the new price within the cache time. | |

## F. Bulk upload

| # | Do | Expect | Result |
|---|---|---|---|
| F1 | Products, import: download the sample sheet and fill 5 rows (one wrong on purpose). | Row checks list each problem by row; the good rows can be imported. | |
| F2 | Import. | Drafts are created through the normal rules (photos still needed to submit); a "Stop" button works; a refused row is reported. | |
| F3 | A wrong file type or a very large file. | Refused with a clear message. | |
| F4 | Brand column. | A known brand name matches; an unknown name is a row error (a brand is never created from a sheet). | |

## G. Delivery settings (More)

| # | Do | Expect | Result |
|---|---|---|---|
| G1 | Turn on "I deliver orders myself", set a flat fee and "free above". | Saved; checkout shows the fee for your shop. | |
| G2 | A fee above the cap. | The cap is not set yet ("[TBD] Korza has not set a limit"), so any fee is accepted for now. | |
| G3 | Zones: add an area with pincodes (up to 50 per area, 20 areas), an optional fee; try a duplicate name. | Saved; "You already have an area with this name" on a duplicate; checkout offers home delivery only inside active zones. | |
| G4 | Cut-off time and up to 6 slots (a slot with an end before its start, or two overlapping). | Refused with "Give every slot a name, an end time after its start, and no overlap". | |
| G5 | Pickup: turn on, set hours. | Needs a pickup address first ("Add a pickup address in your store settings first."). | |
| G6 | Edit the pickup address after approval. | Allowed here; before approval read-only. | |
| G7 | Open the settings in two tabs and save in both. | The second shows "These settings changed. We reloaded them". | |
| G8 | Turn everything off. | Checkout says the shop cannot deliver to that address (see the checkout check). | |

## H. Orders and fulfilment

(Details in `docs/runbooks/orders-live-check.md` parts C and J.)

| # | Do | Expect | Result |
|---|---|---|---|
| H1 | Orders list with the status filter. | New, accepted, packed, delivered; "Collect ₹… in cash" for COD. | |
| H2 | Accept and reject (reject needs a reason). | As the strings say; stock released on reject. | |
| H3 | Pack and send: start production (made to order), mark ready, pack photo, packed, dispatch. | Each step enables the next; photo required before packed. | |
| H4 | Delivery by code (a wrong code first), optional photo. | Wrong code: a plain answer, lock after too many tries; right code: delivered. | |
| H5 | Invoice page and print. | The invoice with GST shown as provisional (zero). | |
| H6 | Labels page (courier mock only). | Reachable for a courier shipment; not for SELF. | |

## I. Money

| # | Do | Expect | Result |
|---|---|---|---|
| I1 | Earnings (read only). | Totals in progress, commission (estimate), balances; the page says "Nothing here is a payout". | |
| I2 | Payments: balance and statement. | "You can ask for", "You owe Korza", "Coming from orders on the way"; the statement lines name the order and kind. | |
| I3 | Request a settlement (bank account verified first). | A request with status; the amount is capped at what you can ask for; a second open request is refused. | |
| I4 | Change the bank account (fake values). | The new account is "waiting for verification"; the old one stays in use; a payout request while pending is refused. | |
| I5 | COD account. | Collected from customers, "Korza's share", how to pay, your payments listed, status Paid or "Needs a check". | |
| I6 | Security deposit. | "Not set" until an amount exists (the amount is a client decision). | |
| I7 | A route-mode seller (only if the Razorpay route model is on; normally off). | A note and the held amount instead of the request form. | |
| I8 | Test payout (dev only). | "Test payout done... nothing was transferred." | |

## J. Reviews, questions and support

| # | Do | Expect | Result |
|---|---|---|---|
| J1 | Reviews: a published customer review of your product. | You can reply once; you cannot change the rating or delete it. | |
| J2 | Questions: answer a customer question. | Your answer shows on the product page after the cache time. | |
| J3 | Support: raise a ticket and reply on it. | The thread works; status changes show; a staff reply appears. | |

## K. Notifications, coupons, commission, messages, maker

| # | Do | Expect | Result |
|---|---|---|---|
| K1 | The bell and Notifications. | New order, return, review, coupon decision, etc. appear; marking read works; nothing is sent by SMS or WhatsApp yet. | |
| K2 | Coupons (owner only): create a shop coupon, submit it. | Waits for a second Korza person to approve (unless self-serve is on); you can withdraw, pause, resume, end, duplicate. | |
| K3 | Commission: see your rate and the take-home; ask for a LOWER product rate. | The rate is the 1% default placeholder; a request goes to staff. | |
| K4 | Messages (notification preferences). | Choices save; legally required messages cannot be switched off. | |
| K5 | Verified Maker: request with photos, workshop point and a video link. | Request is listed as waiting; approval needs a staff member with `sellers.verify_maker` (the badge stays dark until then). | |
| K6 | Returns (seller side): see `docs/runbooks/returns-live-check.md`. | Accept, reject with a reason, hand-over code, quality check. | |

## L. Delivery-agent-only account

| # | Do | Expect | Result |
|---|---|---|---|
| L1 | Sign in as a number that is only a delivery agent at a seller (set up through staff access). | A small app: deliveries only; Products, Payments, earnings, reviews, support and store settings are hidden or refused; orders show no prices (COD cash stays). | |
| L2 | Try a hidden screen by typing its URL. | Refused ("not found" or empty), not shown. | |
| L3 | Try accept, reject, pack. | Not offered; dispatch and the delivery steps are. | |

## M. Hindi, phone and accessibility

| # | Do | Expect | Result |
|---|---|---|---|
| M1 | Switch to Hindi where the app offers it. | Seller words in Hindi (a draft wording, native review pending). | |
| M2 | 360 px wide window. | One column; the bottom bar is reachable with a thumb; tables become cards; nothing overflows. | |
| M3 | Keyboard only through products and orders. | Reachable; focus visible; dialogs close with Escape. | |
| M4 | Slow 4G on the dashboard and product list. | Usable; note how long they take. | |
| M5 | Go offline in DevTools. | A clear offline or "could not reach the server" message, not a blank page. | |

## What to report back

- Any screen a seller can open that they should not (especially for the delivery-agent account).
- Any step that let you skip a required step (photo before review, bank before payout, code before delivered).
- The exact text of any message not in this list.
- Which screens felt slow or confusing on a phone.

## Known limits (not bugs)

No real SMS or WhatsApp (sandbox); no real payment partner (test mode only), so payouts are recorded by hand or are test payouts; commission is the 1% placeholder and GST is a placeholder; real PAN, bank numbers and documents are forbidden until KMS exists; the delivery fee cap is `[TBD]`; zones on a map, rider and courier dispatch are not offered unless an owner switches them on; photo quality checks and a sweep of unused photos are not built; the Hindi is a draft.

## Related lists

`signup-live-check.md` and `login-otp-live-check.md` (getting in), `orders-live-check.md`, `returns-live-check.md`, `checkout-live-check.md`, `delivery-test-journey.md`, `mock-payment-test-journey.md`, `staff-access-live-check.md`.
