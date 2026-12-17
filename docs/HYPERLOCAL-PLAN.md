# Hyperlocal dispatch plan (mock provider first)

Status: written 2026-12-16. Slice H1 (migration 0171, C-172) is built; everything after it is planned. **No real Porter or Shadowfax call has ever been made, and none is written.** The only provider that runs is `mock`.

Reading rule: **[V]** = read on an official page (URL below). **[U]** = not found on an official page, or seen only in a blog, forum or vendor page; needs a written answer. A number that is not on an official page is not in this file.

## 1. What the providers publish

| Fact | Status | Source |
|---|---|---|
| Porter: Get Quote returns real-time fares and flags unserviceable pickup or drop | [V] | porter.in/api-integrations (via search summary) |
| Porter: Create Order returns a tracking link; one pickup and one drop only | [V] | same |
| Porter: Track Order is rate limited to 1 call per minute per order; webhooks exist ("Webhook - Order Update") | [V] | same |
| Porter: only two-wheeler orders can be booked through the API | [V] | ARCHITECTURE 4.2 |
| Porter: credentials come from a form on the API integrations page | [V] | same |
| Porter: enterprise trips are prepaid from a wallet (marketing page wording) | [U] | porter.in/api-integrations |
| Porter: auth scheme, webhook signature, idempotency, COD, OTP at drop, weight limit, minimum volume, UAT host, cancellation fees | [U] | the contract is a Notion page that does not render for a fetch; ask Porter for the PDF |
| Shadowfax: any public hyperlocal API documentation | [U] | none found; a third-party page (ClickPost) lists manifest, label, tracking, cancel, NDR |
| Uber Direct (a design reference only): quote then create with `quote_id`; webhook signed with `x-uber-signature`; proof by signature, photo, PIN, ID kept 30 days; no idempotency key found | [V] | developer.uber.com/docs/deliveries |
| Amazon Easy Ship, Flipkart (FBF, non-FBF, self ship): the seller packs, the platform's logistics collects; shipping cost sits with the seller; failed-delivery and RTO cost rules are not published; rider assignment logic is not published by Amazon, Flipkart, Swiggy or Zomato | [V] business model, [U] dispatch internals | sell.amazon.in/sell-online/easy-ship, seller.flipkart.com/fees-and-commission |

## 2. Decisions taken (recommendations; the client confirms the business ones)

1. **Book after `packed`**, by the system (worker), never at checkout; the seller does not wait on the partner and has no "book" button.
2. **Provider layer = one adapter interface** `quote, book, track, cancel, parseWebhook(rawBody, headers), capabilities`; `mock` is the only implemented adapter; `porter` and `shadowfax` are stubs that throw `provider_not_configured` and carry their [U] list.
3. **Idempotency is ours:** the booking key is `book:{shipment_id}:{attempt}`, unique in the database, at most two automatic attempts (config `hyperlocal.max_book_attempts`, 1 to 6, default 2); a staff "Book again" may go up to six (C-174). We never assume the partner de-duplicates.
4. **Fallback triggers** only on: unserviceable, no rider found, timeout or provider error on `book`, or a price change above the allowed tolerance. It tries the next `provider_account` by priority, then leaves the shipment `partner_unavailable` for the ops desk. It never retries a partner that accepted the booking.
5. **A customer or seller may cancel while no rider is assigned**; after assignment the cancel is a request and the cost owner is a client decision (section 5).
6. **Webhook receiver:** HMAC over the RAW body, size cap, the raw event stored first, dedupe by `(provider, event_key)`, status rank rule so an old event never moves a booking back, 5xx when the enqueue fails so the partner retries.
7. **Polling fallback** where the partner limits tracking calls: at most one call per minute per booking (`hyperlocal.poll_interval_seconds`).
8. **Off by default, two layers:** HYPERLOCAL is offered only when an approved config row `hyperlocal.enabled` = true exists AND at least one provider account is `active` or `sandbox` AND the kill switch `hyperlocal.disabled` is off AND the pincode is serviceable AND a fresh quote exists.
9. **Privacy:** the partner gets the minimum: pickup point (shop name, address), drop point (first name, phone for the rider call, address), item count and weight band. Never the customer's email, order value (except for COD), account id or delivery code. Raw events are redacted before they are stored.
10. **Secrets:** `provider_account.credentials_ref` is the NAME of a secret (a check refuses anything that is not an upper-case name). Values live in Supabase secrets and the worker environment, which only the owner sets.

## 3. Slices

| Slice | Migration / C-n | What | State |
|---|---|---|---|
| H1 | 0171 / C-172 | tables, status rank, HYPERLOCAL transition edges, kill switch, config names | built, not applied |
| H2 | 0172 / C-174 | quote cache, book, cancel, rebook, `apply_provider_event`, polling entry point; worker adapters (mock real, Porter and Shadowfax stubs), `hyperlocal-webhook` Edge Function (written, not deployed). The `delivery-quote` Edge Function moves to H3 (checkout is its only caller; the quote cache and `fresh_quote` are built) | built, not applied |
| H3 | 0173 / C-175 | `parties.delivery_offer` offers HYPERLOCAL; `delivery_fee` freezes the fee on the shipment like 0118 (`place_order` unchanged); quote requests queue and worker job replace the `delivery-quote` Edge Function; COD refused; storefront checkout shows the rider option, polls a pending quote, turns cash off | built, not applied |
| H4 | 0174 / C-176 | ledger: provider payable, platform buffer, refund of the fee on cancel; every tax point `[VERIFY, CA]` | built (mock provider; CI green) |
| H5 | 0182 / C-182 | seller booking panel, customer timeline and tracking link, admin exceptions desk extension, provider health, logistics configuration; en and hi | built: RPCs, customer tracking, seller panel, admin section on the exceptions desk (en, hi) |
| H6 | 0186 / C-186 | return pickup hook (a reverse booking linked to a return); privacy export and erasure hooks | built: hook table only, export and erasure hooks; retention purge built later as 0190 / C-190 (inert until the retention row is approved) |
| T4 | 0194 / C-194 | a rider collects a return (seller or staff asks, mock provider, cost recorded only, code unchanged) | built; inert until `hyperlocal.return_pickup_enabled` is approved |
| T9 | 0195 / C-195 | staff view of rider pickups of returns (desk list, per-return attempts, ask for or cancel a rider) | built; read only, fares only for `delivery.exceptions` |
| T10 | 0196 / C-196 | rider pickups of returns in the privacy export (key `rider_return_pickups`) | built; erasure was already covered by 0194 |
| T11 | 0198 / C-198 | staff alert for a stuck rider pickup of a return (banner and row note in the Rider desk, warning on the return); derived, limits are developer defaults, no push | built; dashboard chip, push alert and a `status_changed_at` column not built |
| T12 | 0199 / C-199 | status clock (`status_changed_at`, trigger) so a repeated partner event cannot hide a stuck pickup; admin home link when the stuck count is above zero | built; push alert not built |

COURIER (`awb`, `ndr_case`, `cod_remittance`, `courier_account`, labels) is not built (extension points are written at the end of this file); `tracking_event.awb_id` is already nullable so the same timeline table serves it later.

## 4. What is mock and what is real

- Mock: the provider, its quotes, its riders, its webhooks. It runs only where the dev marker row `platform.config_value env.name = "dev"` exists, and its events go through the same signed webhook path a real partner uses.
- Real: the tables, the rank rule, the state machine edges, the dedupe, the idempotency, the ledger postings, the screens.

## 5. Open questions

For Porter and Shadowfax (written): the API contract PDF; auth scheme and webhook signature; a client reference or idempotency key on create order; COD and OTP at drop; weight and dimension limits and other vehicle types; webhook retry and ordering guarantees; cancellation fees and the rule when the partner cancels after assignment; reverse pickup for returns; minimum volume and the wallet model; whether the quote needs coordinates (we store only pincodes today); whether Shadowfax has public hyperlocal APIs at all.

For the client: the customer fee model (partner fare plus a buffer, as paise, percent or distance bands); who pays when a booking is cancelled after assignment; whether COD may be used with HYPERLOCAL (only if the partner collects the cash); tax on the delivery fee and on the buffer `[VERIFY, CA]`; retention of raw events; gig-worker rules for riders `[VERIFY, lawyer]` (PHASES 15 #27).

## 6. How the mock behaves (click-through and tests)

The mock partner decides by the LAST DIGIT OF THE DROP PINCODE: 0 or 8 normal, 1 unserviceable, 2 no rider found, 3 partner cancels after assigning, 4 price changed (the database refuses it above the tolerance), 5 delayed note, 6 delivery failed, 7 booking timeout, 9 rider reassigned. Each stage takes `MOCK_HYPERLOCAL_STEP_SECONDS` (default 20). It runs only outside production, and a `mock` provider account can be created only on a database that carries the dev marker row. Its events are signed webhook bodies; the simulator sends them in-process into the same consumer code, or to the `hyperlocal-webhook` URL when `MOCK_HYPERLOCAL_WEBHOOK_URL` (ending `?provider=mock`) is set. To try it on the dev database: insert a `mock` provider account, add the approved config row `hyperlocal.enabled` = true (two different people create and approve it), and set `hyperlocal.poll_interval_seconds` to 10.


## Extension points for COURIER (planning only, written 2026-12-17; nothing here is built)

COURIER (Shiprocket, NimbusPost or a similar aggregator) is a different shape from a rider: a parcel travels for days through a network, so it has a waybill, a label, a pickup slot, delivery attempts, a return-to-origin path and cash remittance. This list says what the HYPERLOCAL work already gives it and what it will need, so nobody re-opens a settled choice.

**Reuse as is**
- The provider interface (`apps/worker/src/logistics/adapters/provider.ts`): `quote`, `book`, `track`, `cancel`, `lookup`, `verifyWebhook`, `parseWebhook`, `capabilities`. A courier adapter implements it; the contract-as-data pattern of `porter-contract.ts` (every unknown is a null field that fails before the network) is the template. `capabilities.cod` already exists and is false until a partner confirms cash handling in writing.
- `logistics.provider_account` (secret NAME only), `provider_quote` (route keyed), `provider_event_dedupe`, `provider_event_raw` (and the purge of 0190), `tracking_event` (its `awb_id` is already nullable), `logistics.status_rank`, the webhook Edge Function pattern, the `delivery.exceptions` desk, the switch-on checklist and the kill-switch / approved-config-row pattern (`courier.enabled`, `courier.disabled`).
- Money rules: the customer fee frozen on the shipment, the partner charge booked once at the end (`hl_cost:{booking}` becomes a `courier_cost:{awb}` key; same two accounts), nothing paid to the partner by us, tax points `[VERIFY, CA]`.

**New, in this order (each its own slice, as H1 to H6 were)**
1. Foundation: `logistics.awb` (one per shipment attempt: waybill, courier name, label path in a private bucket, status), `ndr_case` (a failed delivery attempt and the customer's reply), `courier_account` or reuse of `provider_account` with a `kind` column, `oms.transition` edges for COURIER (the `oms.shipment.delivery_mode` check already allows it), a kill switch seeded off.
2. Serviceability and rate: by pincode pair AND weight band (a rider quote ignores weight bands today). `parties.delivery_offer` already returns a per-mode block; COURIER becomes one more, with the fee rule decided by the client (flat per band, or quoted).
3. Booking, label and pickup: label bytes never pass through the database; the label lives in Storage and its path is the row. The seller prints it. Pickup slot is chosen by the courier; the seller's hand-over is the proof (a scan or a photo), not a customer code.
4. Tracking and NDR: webhooks and polling reuse the dedupe and ordering rules; a failed attempt opens an `ndr_case` that the customer or staff answers; the number of attempts is a `[TBD]` config row.
5. Return to origin and COD remittance: COD is allowed for a courier only when the partner confirms in writing that it collects and remits cash; remittance is a ledger receivable per courier, settled by a manual bank-transfer record like 0073 and 0074, not a payout engine.
6. Privacy and retention: export and erasure hooks as 0186 (the customer's drop address in a courier's raw payload), retention of raw events as 0190.

**Decisions that belong to the client before slice 1** (none is assumed): which aggregator and plan; who pays the courier (platform wallet or seller); weight and dimension bands; whether the fee is flat or quoted; COD and its remittance period; NDR attempt count; return-to-origin cost bearer; label format; insurance and declared value; prohibited items; gig-worker rules do not apply but courier KYC and GST on freight do `[VERIFY, CA]`.

**What not to do:** do not add a `courier` branch inside the HYPERLOCAL functions; do not widen `status_rank` ranks for HYPERLOCAL to fit courier states (add a courier ladder next to it); do not store label images or the courier's API key in the database.
