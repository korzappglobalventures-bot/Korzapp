# Delivery questions (rider delivery, HYPERLOCAL)

Written for: the owner and the client, who have to answer these. Each question says what it is, why it matters, what the system does today without an answer, and a suggested answer. **A suggested answer is only a suggestion**: nothing in the code assumes it. Business values stay as `config_value` rows that are `[TBD]` until you approve them (see `CLAUDE.md`, rule 6).

Where the work stands: the rider chain is built on a **mock** partner and was walked end to end on the hosted dev database on 2026-12-17 (quote, checkout, pay, book, assigned, picked up, delivered, books balanced). It is switched on in dev for one test shop only, and that shop's product is paused. No real partner (Porter, Shadowfax) is connected. Plan: `docs/HYPERLOCAL-PLAN.md`. Switch-on steps: `docs/runbooks/hyperlocal-switch-on.md`.

How to read the "If you do not answer" line: it is what happens today, so you can see how urgent the question is.

---

## Part A. Questions for the client (business decisions)

### A1. What does the customer pay for a rider delivery?
- **Explanation:** The partner charges Korza a fare for each trip. The customer fee is the partner's quoted fare plus an optional buffer, or a different rule. The buffer covers fare differences, failed trips and handling.
- **Options:** (a) the fare only, (b) fare plus a flat amount in rupees, (c) fare plus a percentage, (d) distance bands set by Korza.
- **If you do not answer:** the fee is the quoted fare with no buffer and no cap (config rows `hyperlocal.fee_buffer_paise` or `hyperlocal.fee_buffer_bps`, and `hyperlocal.fee_cap_paise`, do not exist).
- **Suggested answer:** (b) a small flat buffer on top of the fare (for example ₹5 to ₹10), plus a cap so a bad quote never shocks a customer (for example ₹150). Review after the first 100 real rider orders. This matches CLIENT-DECISIONS 74.

### A2. Is the rider fee refunded when the order is cancelled?
- **Explanation:** If the customer cancels before a rider is booked, nothing was spent. After a rider is assigned, the partner may charge a cancellation fee.
- **If you do not answer:** the fee follows the normal refund of the order; no special rule for a cancel after a rider was assigned is coded.
- **Suggested answer:** refund the whole fee when the cancel happens before a rider is assigned. After assignment, see A3.

### A3. Who pays when an order is cancelled after a rider was already assigned?
- **Explanation:** Amazon and Flipkart put shipping cost on the seller, while your plan puts delivery on the customer. The partner's real cancellation fee is not known until Porter answers (B1).
- **Options:** Korza absorbs it, the seller pays it, the customer pays it, or it depends on who cancelled.
- **If you do not answer:** no one is charged automatically; the partner charge, if any, is only recorded.
- **Suggested answer:** Korza absorbs it at first (CLIENT-DECISIONS 75), until the partner's rate card is known. Then: seller pays when the seller cancels or fails to pack, Korza when the partner cancels, and the customer pays nothing for a cancel they make before pickup.

### A4. May cash on delivery be used with a rider?
- **Explanation:** A rider can collect cash only if the partner agrees to, and then Korza needs a way to get that cash back from the partner (remittance).
- **If you do not answer:** COD is refused for a rider delivery (a rule in the database).
- **Suggested answer:** prepaid only until Porter confirms in writing that its riders collect cash and how the money is remitted (CLIENT-DECISIONS 76).

### A5. What tax applies to the rider fee, the buffer and the partner's charge?
- **Explanation:** The delivery fee, any buffer, and the partner's invoice each have a GST treatment. TCS and TDS may also apply. The books today post these as plain amounts and the invoice shows "Delivery charge" with 0 tax.
- **Marked:** `[VERIFY, CA]`.
- **If you do not answer:** the placeholder stays; this blocks going live with real money, not testing.
- **Suggested answer:** ask your CA for one written rule covering (1) GST rate and place of supply on the customer's delivery fee, (2) whether the buffer is part of the same supply, (3) input tax credit on the partner's invoice, (4) TCS or TDS on partner payments. Do not launch before this is answered.

### A6. Do riders raise any gig-worker or labour-law questions for Korza?
- **Explanation:** The partner employs the riders, not Korza. A lawyer should confirm Korza has no duty as the platform (registration, social-security contributions, safety rules).
- **Marked:** `[VERIFY, lawyer]` (PHASES §15 #27).
- **If you do not answer:** nothing in the code depends on it.
- **Suggested answer:** a short written opinion from your lawyer before launch. We only show the rider's first name and a tracking link, never a phone number.

### A7. How long do we keep the partner's raw event messages?
- **Explanation:** Every partner webhook is stored raw so a dispute can be checked. They can contain a rider's name. Old ones should be blanked.
- **If you do not answer:** nothing is ever blanked (no `hyperlocal.raw_event_retention_days` row). Blanking never deletes the row, only the payload.
- **Suggested answer:** 90 days. Run in dry-run mode first, check the count, then add `hyperlocal.raw_event_purge_mode = "blank"`.

### A8. Rider pickups of returns: who bears the cost?
- **Explanation:** When a customer returns an item and a rider collects it, the partner charges for the trip.
- **Options:** the seller, Korza, the customer, or by reason (a defect is on the seller or Korza, a change of mind is on the customer).
- **If you do not answer:** the cost is only recorded on the pickup; nobody is charged and nothing is posted to the books.
- **Suggested answer:** by reason, matching your return rules: defect or wrong item is borne by the seller (or Korza when the claim is decided for the seller), change of mind by the customer through a deduction from the refund. Ask the CA before posting anything to the books (A5).

### A9. Rider pickups of returns: who proves the handover?
- **Explanation:** Today the seller types the customer's pickup code when the parcel arrives, which ends the return. A rider event never closes a return.
- **Options:** keep the seller's code (simple, strong proof), or accept the rider's "delivered to seller" event (cheaper, weaker proof), or both.
- **If you do not answer:** the seller's code stays the only proof.
- **Suggested answer:** keep the seller's pickup code as the only proof. A rider event is informative only. Staff have an override for a seller who does not respond.

### A10. Switch rider pickups of returns on?
- **Explanation:** Needs the approved row `hyperlocal.return_pickup_enabled = true`. Off by default.
- **Suggested answer:** switch it on only after A8 and A9 are answered, after the rider chain has run for orders for a while, and after a returns walk-through in a browser (`docs/runbooks/returns-live-check.md`).

### A11. Stuck return pickup alert: are these waiting times right?
- **Explanation:** Staff see a banner when a rider pickup of a return waits too long at a stage. The limits are my own technical defaults, not business rules.
- **Defaults today (minutes):** not booked 10, booked but no rider 30, assigned but not picked up 90, picked up but not delivered 180, delivered but the seller has not entered the code 240, cancel asked but not confirmed 10. A failed or cancelled rider shows at once.
- **Replace with:** approved rows `hyperlocal.return_pickup_stuck.<reason>_minutes` (1 to 10080).
- **Suggested answer:** keep the defaults for the first month, then tune them from real data.

### A12. Technical safety values: confirm or change
These are developer-chosen defaults with no config row. They are not business rules, but you may want to approve different numbers.
| Setting | Default | Meaning | Suggested |
|---|---|---|---|
| `hyperlocal.max_book_attempts` | 2 | automatic booking attempts per shipment (staff may go up to 6) | keep 2 |
| `hyperlocal.price_tolerance_bps` | 0 | how much higher than the quote a final booking fare may be before it is refused | 500 (5%) once real fares are known |
| `hyperlocal.quote_requests_per_minute` | 60 | cap on new quote requests so a failing partner is not hammered | keep 60 |
| quote freshness | see code | how long a quote can be used at checkout | keep |

---

## Part B. Questions for Porter (and Shadowfax), to be asked in writing

Everything marked `[U]` in `docs/HYPERLOCAL-PLAN.md` is unconfirmed. The real adapter in `porter-contract.ts` stays at "not configured" (every call fails closed, before any network call) until these are answered. Ask for the **API contract PDF**: their public page does not render for an automated read.

### B1. Cancellation fees and cancels after assignment
- **Question:** What do you charge when we cancel after a rider is assigned, and what happens when you cancel after assigning?
- **Why:** decides A3 and the event our system must handle (a partner cancel with a rebook).
- **Suggested ask:** the full fee table by stage (before assignment, after assignment, after pickup) and a written rule for partner-side cancels.

### B2. Authentication and webhook signature
- **Question:** How do we authenticate (API key, token, signature)? How is a webhook signed, with what algorithm, over which bytes, and how do you rotate the secret?
- **Why:** the webhook handler verifies a signature over the raw body; we need the exact scheme.
- **Suggested ask:** a worked example with a sample body and its signature.

### B3. Idempotency on booking
- **Question:** Does the create-order call accept our client reference or idempotency key, and what happens on a retry with the same key?
- **Why:** we send a unique key per attempt (`book:{shipment}:{attempt}`) and never assume the partner de-duplicates. If you do, we can retry safely after a timeout.

### B4. Webhook delivery guarantees
- **Question:** Do you retry failed webhooks, for how long, and can events arrive out of order or twice?
- **Why:** our handler accepts events in any order and de-duplicates, but we need the retry window to set our polling backstop.

### B5. COD and OTP at drop
- **Question:** Do your riders collect cash on delivery, and how is it remitted? Do you support a delivery OTP we generate?
- **Why:** answers A4 and decides whether our existing delivery code can be passed to the partner.

### B6. Reverse pickup (returns)
- **Question:** Do you support a pickup from the customer and a drop at the seller, with its own fare, tracking and events?
- **Why:** today a return pickup is a separate booking on the same mock provider. A real partner needs the real call and field names.

### B7. Limits and minimums
- **Question:** Weight and size limits, other vehicle types, minimum volume or monthly commitment, and the wallet model (are trips prepaid from a wallet?).
- **Why:** a minimum volume or a wallet changes the cash plan; a weight limit must block the offer at checkout.

### B8. Test environment
- **Question:** Do you provide a sandbox host and test credentials?
- **Why:** we have never made a real call. A sandbox lets us test the adapter before any live trip.

### B9. Coordinates
- **Question:** Does a quote or booking need latitude and longitude, or are pincodes enough?
- **Why:** we store only pincodes today. A coordinates requirement would need an address-pin change on the checkout.

### B10. Shadowfax
- **Question:** Does Shadowfax offer a public hyperlocal API at all? We found none on an official page.
- **Suggested answer:** treat Shadowfax as unavailable unless they send documentation; Porter alone is enough for the first launch.

---

## Part C. Things only the owner can do (not decisions)

### C1. Set the dev webhook secret
- **What:** set the Edge Function secret `HYPERLOCAL_MOCK_WEBHOOK_SECRETS` (`current,previous`) on the **development** project in the Supabase dashboard.
- **Why:** until it exists, `hyperlocal-webhook?provider=mock` answers 500 on purpose. The 2026-12-17 walk used the direct database path, so the webhook path through the Edge Function is still untested.
- **Suggested:** do it, then ask me to run the webhook path once.

### C2. Click through the rider screens in a browser
- **What:** checkout (the rider option and fee), the customer's order tracking block, the seller's booking panel, the admin Rider delivery section on `/delivery-exceptions`, and the stuck return pickup warning.
- **Why:** I have no browser tool, so these screens are covered only by component tests and database checks.

### C3. Decide what stays on in dev
- **Today:** `hyperlocal.enabled = true` and `hyperlocal.fee_model = "fare_plus_buffer"` are approved on hosted dev. The only shop with the rider mode is the "Rider Walk Shop" test shop and its product is paused, so no shopper sees a rider.
- **Suggested:** leave it as it is until C1 and C2 are done.

### C4. Production approval of config rows
- **What:** in production, two different real staff create and approve each `hyperlocal.*` row. No row exists in production.
- **Suggested:** do this last, after A1 to A5 are answered and a real partner is connected (Part B).

---

## Part D. COURIER (later, a separate project)

Not started. A courier parcel travels for days through a network, so it has waybills, labels, pickup slots, delivery attempts, return-to-origin and cash remittance. Extension points are written at the end of `docs/HYPERLOCAL-PLAN.md`.

### D1. Which aggregator and plan? (Shiprocket, NimbusPost or another)
- **Suggested:** pick one aggregator and one plan first; do not integrate several.

### D2. Who pays the courier, the platform wallet or the seller?
- **Suggested:** the seller pays through a deduction from their payout, shown to them before they ship, as Amazon and Flipkart do.

### D3. Weight and size bands, and flat fee or quoted fee?
- **Suggested:** a quoted fee from the aggregator, with weight bands set by Korza.

### D4. COD and its remittance period; how many delivery attempts (NDR); who bears return-to-origin cost; label format; insurance and declared value; prohibited items.
- **Suggested:** answer these together with the aggregator's rate card. They are all `[TBD]` and none has a default in the code.

---

## What is still not built (so you know it is not forgotten)
- A real Porter adapter (waits on Part B).
- Push, SMS or WhatsApp alerts to staff or customers about a stuck pickup or rider status (waits on DLT registration and MSG91 keys).
- Posting a return pickup's partner charge to the books (waits on A8 and A5).
- Photo proof of packing in the walk (needs a browser), and a live check of the rider screens (C2).
- COURIER (Part D).
