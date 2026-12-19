# COURIER (parcel by a courier company) on a MOCK courier — plan, values, status

Written 2026-12-19 for testers and the owner. Companion of `docs/HYPERLOCAL-PLAN.md` (the rider mock); the COURIER extension notes at the end of that file are the design this plan follows.

**Why a mock.** The real aggregator (Shiprocket, NimbusPost or similar) is not contracted. A tester still has to follow a parcel from "packed" to "delivered", a failed delivery, and a return to the seller. The mock courier does that on the development database only; the real adapter later writes into the same tables. No real courier call exists; every Shiprocket wire detail (endpoints, auth, webhook signature, status names) stays unknown until their contract or a sandbox account is in hand.

## Decisions taken (recommended values; the client confirms the business ones)

| # | Decision | Value | Kind |
|---|---|---|---|
| 1 | Where the mock lives | In the database (SQL functions), so a tester needs **no worker running**. A pg_cron job ticks it every minute; "Advance now" moves one parcel at once. A real courier will be a worker adapter calling the same lifecycle functions. | technical |
| 2 | Separate account table | `logistics.courier_account` (not `provider_account`), so the rider code is untouched. | technical |
| 3 | Offer rule | shop has COURIER, `courier.enabled`, kill switch `courier.disabled` off, an active or sandbox account, approved `courier.weight_bands`, a pickup point, every SKU in the shop's cart lines has `weight_g`, weight within the largest band, route serviceable. Otherwise a plain reason is shown. | rule |
| 4 | Weight source | the signed-in customer's active cart (grams), never a guess; a SKU with no weight blocks the offer (`weight_missing`) | rule |
| 5 | Customer fee | flat per weight band, frozen on the shipment like SELF | `[TBD, client]`, test values below |
| 6 | Test bands and fees | up to 500 g Rs 40, up to 1 kg Rs 60, up to 2 kg Rs 90, up to 5 kg Rs 150; above 5 kg not offered | test values, dev seed only |
| 7 | COD | refused for COURIER until a courier confirms in writing it collects and remits cash | `[TBD, client]` |
| 8 | Failed delivery (NDR) | the customer answers re-attempt or return; at most 3 delivery attempts (`courier.ndr_max_attempts` 3); 48 hours to answer (`courier.ndr_reply_hours` 48); no answer in time = return to the seller | test values; Shiprocket's usual limit is 3 attempts `[VERIFY]` |
| 9 | Courier charge to us (books) | the mock charges 80% of the customer fee (`courier.mock_cost_bps` 8000, dev only); booked once at delivery like the rider charge | mock only |
| 10 | Label | the mock prints a label page from data (AWB, courier, weight, from, to). A real courier's label file will live in a private Storage bucket; the path is the row. | technical |
| 11 | Mock speed | one stage per `courier.mock_step_seconds` (60) on the cron tick; "Advance now" ignores the wait | technical |
| 12 | "Advance now" | one RPC, refused unless the database carries the dev marker AND a mock courier account exists; allowed for the shop's owner or staff and for staff with `delivery.exceptions` | technical |

## Mock scenarios (last digit of the drop pincode)

At checkout the digit 1 is unserviceable. After booking: 0, 8 or 9 normal; 2 the pickup is missed once, then collected; 3 the first delivery attempt fails (customer unavailable), the second works; 4 two failed attempts, then return to the seller; 5 a delay note in transit, then delivered; 6 lost in transit; 7 damaged in transit.

## Slices (each its own migration, pgTAP file and docs row)

| Slice | Migration / C-n | What | Status |
|---|---|---|---|
| C0 | none | tester guide `docs/runbooks/delivery-test-journey.md` | see the guide |
| C1 + C2 | `0211` / C-211 | account, waybill, event and failed-delivery tables, kill switch, weight bands, the courier block in the checkout offer and fee, COD refusal, thirteen shipment edges; storefront checkout shows "Courier delivery" (en, hi) | in the repo |
| C3 + C4 | `0212` / C-212 | booking, label, pickup, tracking, NDR, return to the seller, the mock simulator and "Advance now"; seller, customer and admin screens | DONE: database (0212, pgTAP `logistics/018`, applied to hosted dev) and screens (seller panel and label page, customer order block with the failed-delivery answer, admin Courier delivery desk; en, hi; not run in a browser) |
| C5 | `0213` / C-213 | the books (fee to the platform, courier charge once), privacy export and erasure, raw-event purge | database and books DONE (0213, pgTAP `logistics/019`, applied to hosted dev); privacy export and erasure of the customer reply note NOT built (the storefront collects no note) |
| C6 | none | `apps/worker/src/logistics/adapters/shiprocket-contract.ts`: every wire field null, with one test; no adapter, no network call | DONE |

**What not to do:** do not add a courier branch inside the HYPERLOCAL functions; do not store label files or the courier's API key in the database; never offer COURIER with no cart weight.
