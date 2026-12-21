# Korza: Local Maker Model — Analysis, Methodology and Strategy (v1, 2026-12-07)

**Why this document exists.** The client clarified the core model: **sellers are local shopkeepers who make their own products** and list them on Korza. **Each order is delivered either by the seller's own delivery or by a third-party service Korza provides.** This changes several assumptions in `03-PRD.md`. This document analyses every affected area, the methods and techniques to use, and the strategy, based on four research tracks (comparable platforms, delivery, tax/legal, seller enablement).

**Decisions given by the client (7 Dec 2026)**
- Product scope: every kind of category, Flipkart-like breadth.
- Reach: one city first (Kota, confirmed 2026-12-21), then all-India shipping.
- Sellers: mixed — GST-registered shops plus many small unregistered makers.
- COD on seller-delivered orders: platform commission netted from the seller's prepaid payouts.

**Evidence tags:** **[V]** verified in a source the researcher read; **[U]** unverified. Legal and tax rows need a lawyer and CA.

---

## 1. Executive summary

1. **This is a different business from the PRD's "Amazon-lite".** It is a *local maker marketplace with hybrid fulfilment*. Closest comparables: Amazon Local Shops and Karigar, Flipkart Samarth, Swiggy Minis (shut Aug 2025), Etsy (exited domestic India in Jun 2024), ONDC seller apps.
2. **The biggest risk is demand, not supply.** Makers are easy to sign up; buyers are hard to win. Swiggy Minis (5-10% of traffic from Swiggy itself) and ONDC (retail orders fell when discounts stopped) died or shrank because sellers got storefronts but no buyers. Amazon Karigar onboarded a tiny fraction of artisans who actually sell. **Budget for buyers before scaling sellers.**
3. **Self-delivery makes the local-first promise possible at launch without a fleet.** Wedge promise 5 (same-day local delivery) moves from Phase 2 to Launch, delivered by sellers and hyperlocal partners (Porter, Shadowfax).
4. **GST rules fit "city first" well.** Unregistered makers can sell through an e-commerce operator **intra-state only**, with a PAN-based enrolment number, and the platform **does not collect TCS** for them [V, Notif. 34/2023 and 37/2023-CT]. When Korza goes all-India, only regular GST-registered sellers can ship out of state. This must be a per-seller rule in the product.
5. **"Every category" must be phased by compliance burden.** Handicrafts, décor, apparel and textiles are low-burden; packaged food needs FSSAI work (platform licence plus seller registration); cosmetics, toys and fresh food carry licences most small makers lack. Build the category engine for everything, but **unlock categories in waves**.
6. **Made-to-order is the default, not the exception.** Karigar failed partly because a stock-based marketplace did not fit made-to-order artisans [V]. Inventory must support ready stock, one-of-a-kind, and made-to-order with lead time and capacity.
7. **Self-delivery COD inverts the money flow.** The seller holds the cash and owes Korza commission, fees, TCS and TDS. Netting from prepaid payouts works only while the seller has enough prepaid sales; a seller wallet with a negative-balance limit and COD shut-off is required.
8. **New finding: payment-hold limit vs made-to-order.** Cashfree's delayed split holds funds up to 45 days from the transaction [V]. Made-to-order lead time (up to 2-3 weeks) plus delivery plus a 7-day return window can exceed 45 days. Settlement must release before the limit and carry the remaining return risk as a seller reserve or receivable.
9. **Monetisation must be gentle at first but real.** Zero commission alone is not a business (Meesho works only at huge scale via ads and logistics). Amazon has zero referral fee under ₹1,000 since March 2026 [V]. Recommended: introductory 0% for 3-6 months, then low commission or a subscription option, plus delivery margin, then ads and paid services.

---

## 2. Impact on the PRD (what changes)

| Area | PRD v1 assumption | New reality | Change |
|---|---|---|---|
| Seller type | Generic businesses, GSTIN assumed | Local makers; mixed registered/composition/unregistered | Seller tax-type model, enrolment number path, intra-state rule, Udyam as seller ID |
| Catalog | Stock-based, product matching across sellers | Handmade, unique, made-to-order, customised; few shared products | Three stock types, capacity, lead time, customisation fields, craft tags; matching less important |
| Categories | Focused set | Every category | Category engine for all; compliance gates; unlock in waves |
| Delivery | 3PL couriers only at launch; riders Phase 2 | Seller self-delivery or platform-provided third party | Four delivery modes per order; hyperlocal providers at launch; courier later for out-of-city |
| Local-first promise | Phase 2 | Launch | Same-day via self-delivery and hyperlocal |
| COD | Courier collects, remits | Seller collects for self-delivery | Seller receivable, wallet, negative limit, netting |
| Proof of delivery | Courier events | Seller-entered OTP and GPS for self-delivery | Seller delivery mode in the seller app |
| Returns | Courier reverse pickup | Seller pickup or platform pickup; handmade variation; custom non-returnable | Return rules per stock type; seller-verified pickup flow |
| Store pickup | Not in scope | Natural for local shops | Click-and-collect added at launch |
| Seller onboarding | Self-serve | Low-literacy makers | Field agents, WhatsApp-first, voice; photo-to-listing moves to Launch |
| Trust | Platform pays first | Seller-delivered failures | Cost bearer is seller for self-delivery; SLA ladder |
| GTM | Generic | Demand is the bottleneck | Demand-first plan, local brand positioning |

---

## 3. Seller model and eligibility

### 3.1 Seller segments

| Segment | Who | GST status | Can ship out of state | TCS | Invoice type |
|---|---|---|---|---|---|
| A. Registered shop | Established maker with GSTIN | Regular | Yes | 0.5% collected | Tax invoice |
| B. Composition seller | Small registered maker (turnover ≤ ₹1.5 cr) | Composition | **No** (intra-state only via ECO) [V] | Collected (registered) | Bill of supply, no GST charged |
| C. Enrolled unregistered maker | Home or micro maker below ₹40 lakh (Rajasthan goods threshold [V]) | Unregistered, ECO enrolment number | **No** [V] | **Not collected**; reported in GSTR-8 [V] | Simple invoice/receipt without GST `[VERIFY — CA]` |

Rules the product must enforce:
- Every seller needs PAN (enrolment number, TDS exemption) and a verified bank account.
- Segment C: collect the enrolment number at onboarding and verify through the GSP (GSTN API) [V]; alert at ~80% of the threshold and require registration before it is crossed.
- Segments B and C: delivery restricted to the seller's own state. When all-India shipping launches, their listings show "Ships within Rajasthan only".
- Seller government ID shown on listings (2026 amendment): GSTIN, or **Udyam number** where there is no GSTIN [V]. Make Udyam mandatory for Segment C (Korza can assist registration).

### 3.2 Maker vs reseller

The client described sellers as people who **make** their products. Selling breadth "like Flipkart" will attract resellers too. Decide whether Korza is **maker-only**, **maker-first with resellers allowed**, or open. A "Verified Maker" badge (workshop visit, geo-tagged photos, making video) separates the two either way. `[TBD — confirm with client]`

### 3.3 Income-tax TDS

0.1% of gross sales, Income-tax Act 2025 s.393(1) (formerly 194-O), **including amounts the buyer pays directly to the seller**, such as self-delivered COD [V, law-firm source]. Individuals or HUFs with gross sales up to ₹5 lakh a year who give PAN or Aadhaar are exempt; without PAN the rate is 5% [V]. The ledger must therefore track gross sales per PAN **including seller-collected cash**, and recover TDS from prepaid payouts or the seller wallet.

---

## 4. Categories: "everything", phased by compliance burden

| Wave | Categories | What must exist first |
|---|---|---|
| **Launch** | Handicrafts, home décor, art, gifts, apparel, textiles, bags, footwear, jewellery (non-precious and silver), furniture and woodwork (confirm BIS orders), stationery, leather goods | GST/TDS engine, legal metrology fields (maker, quantity, MRP, origin), made-to-order flows, GI and "handloom" claims blocked without certificates |
| **Wave 1** | Packaged non-perishable food: namkeen, sweets with shelf life, pickles, spices, papad | Platform FSSAI licence (historically Central Licence for e-commerce FBOs; confirm after 2026 changes) [U]; seller FSSAI registration (now up to ₹1.5 cr turnover, perpetual, per FSSAI order of 13 Mar 2026) [V]; FSSAI number on listing and invoice; label template; 30% shelf-life check at dispatch [V] |
| **Wave 2** | Fresh and perishable food (bakery, fresh sweets) | Same-day only, hygiene SOP for self-delivery, s.9(5) classification opinion (prepared food may make the platform pay GST as "restaurant service") [U], tight return rules |
| **Gated / defer** | Cosmetics and soaps (State manufacturing licence, no small-maker exemption) [V]; toys (BIS, unless the seller is a registered artisan or GI user) [V]; medicines; electronics; anything regulated | Licence upload and verification per category |
| **Not for makers** | Branded electronics, appliances, mobiles | Only if resellers are allowed (Section 3.2) |

The category engine (attributes, HSN, licence requirements, return rules, delivery restrictions, allowed claims) is built for all categories from day one; each category is a configuration switch.

---

## 5. Catalog methodology for makers

### 5.1 Three stock types (replaces simple stock)

| Type | How it works | Promise shown |
|---|---|---|
| **Ready stock** | Count per variant; reserve on checkout | Prep hours + transit |
| **One of a kind** | Quantity 1; the photo is the item itself | Prep hours + transit; sold-out after one order |
| **Made to order** | Lead time in days + capacity (N orders per day or week) | Lead time + queue position + transit; date moves out automatically when capacity fills (Etsy processing-time pattern) [V] |

### 5.2 Customisation
Option fields per listing: text (character limit), size, colour, material; required or optional; extra price per option. Custom orders are non-returnable for change of mind but still covered for defects, not-as-described and late delivery (Consumer Protection Rules) [V]. Customised order details are snapshotted on the order item.

### 5.3 Product identity
Internal IDs instead of barcodes. Craft tags: craft, technique, region, GI (only with an authorised-user certificate [V]), "handmade" or "handloom" claims only with proof. Product matching across sellers is useful only for commodity items; for handmade it is off by default.

### 5.4 Photos and listing text
- Guided capture in the app with overlays; mandatory scale shot (hand or ruler) because size confusion caused Karigar returns [V]; minimum four shots (front, detail, in use, maker at work).
- AI background clean-up, **labelled as enhanced** so expectations match reality.
- Listing text generated from photo plus a **Hindi voice note** using a fixed template (what it is / material / technique / size / care / lead time); Hindi first, English generated. No major Indian platform offers voice-to-listing yet — an opening [V for gap claim per research].
- HSN is suggested, never auto-assigned.

### 5.5 Quality and authenticity
Verified Maker badge (workshop visit, geo-tagged photos, making video); yearly re-verification; mystery-shop test orders for new sellers; photo-match checks on first orders; handmade-variation disclosure on product pages.

---

## 6. Delivery architecture (four modes)

### 6.1 Modes

| Mode | Who delivers | When used | Proof |
|---|---|---|---|
| **SELF** | Seller's own person | Inside the seller's self-delivery zone, seller has opted in | Customer delivery OTP entered by the seller in the seller app + GPS and time stamp; photo required above a value threshold or if left unattended |
| **HYPERLOCAL** | Porter (primary), Shadowfax (secondary) via API | Same city, outside SELF zone or seller opted out | Provider POD by webhook + customer OTP where supported |
| **COURIER** | Shiprocket/NimbusPost aggregator | Out of city (after all-India launch) or seller choice for non-urgent | Courier events; OTP delivery where supported [VERIFY — vendor] |
| **PICKUP** | Customer collects at the shop | Customer chooses; seller enables | Customer OTP/QR scanned or entered at the counter |

### 6.2 Selection logic at checkout
1. Out of city → COURIER (only Segment A sellers once all-India is live; perishables never).
2. In city and inside the seller's SELF polygon and SELF enabled → offer SELF.
3. Otherwise → HYPERLOCAL quote (cached ~10 min); fall back to the second provider if the first cannot serve.
4. If no provider can serve → offer a slot or PICKUP.
5. PICKUP always offered when the seller enables it.

### 6.3 Promise
Promise = prep time (per product: hours for ready stock, lead time and queue for made-to-order) + seller cut-off rule + transit (hyperlocal 30-90 min, courier D+1 to D+5). **Slots** (e.g. 11-1, 4-7) are the default for made-to-order and fragile items; instant only for ready stock. Slots allow batching several orders from one shop (Shiprocket Quick does not support multi-drop) [V].

### 6.4 Fees
- HYPERLOCAL: base fee for the first 1-2 km + per-km bands (0-3, 3-6, 6-10 km); pass through most of the live quote plus a small buffer. Indicative market rates: Porter Jaipur from about ₹30-48 base [V page, dynamic]; Shiprocket Quick from ₹10/km [V marketing].
- SELF: seller sets a flat fee per band; Korza caps it.
- Mixed carts: **one shipment per seller**, fees shown per seller, "free delivery over ₹X from this shop" threshold. No cross-shop consolidation at launch.
- Unit economics: hyperlocal cost of roughly ₹40-80 per drop needs an average order value around ₹800+ or slot batching to work [U, derived].

### 6.5 Seller self-delivery rules
- Cut-off time; orders not dispatched by the deadline are auto-cancelled (Amazon Self Ship pattern) [U].
- Seller marks "out for delivery" with an ETA; customer sees ETA and a masked call button.
- SLA ladder: warning → fee per breach → SELF switched off (forced to HYPERLOCAL at the seller's cost) → suspension [pattern from research].
- Disputes: customer reports "not received" within 48 h. OTP entered and GPS within ~200 m → seller wins by default; no OTP → refund charged to whoever delivered (seller for SELF, provider for HYPERLOCAL/COURIER under contract).
- Hygiene SOP for food delivered by sellers (FSSAI advisory covers delivery staff) [V].

### 6.6 Packaging
Product flags: fragile, perishable (shelf life in hours), liquid, oversized. Perishable → SELF or HYPERLOCAL same day only. Fragile → padding rules, "pack proof" photo before handover, breakage replacement guarantee. Two-wheeler load limit (Porter API 20 kg) [V]; bigger vehicle above a threshold. Packaging kit for sellers (sold at cost or subsidised).

### 6.7 Labels without printers
Most sellers have no printer. Options: pickup agent brings the label; QR sticker pack with handwritten order code; print at a cluster centre or cyber café. For SELF and PICKUP, no label needed — the order code and OTP suffice.

### 6.8 Provider strategy
Integrate **Porter Enterprise (needs 50+ trips/month) and Shadowfax** behind an in-house provider layer (quote, book, track, cancel, webhooks) [V]. Borzo does not list Jaipur [V]; Uber Direct is Bengaluru-only via ONDC [V]; Dunzo and Swiggy Genie are shut [V] — do not plan around them. ONDC logistics in a later phase (one integration, many providers, heavy onboarding).

---

## 7. Money flows

### 7.1 Prepaid orders (all modes)
Unchanged: payment aggregator escrow, delayed split, settlement after eligibility, release before the aggregator's hold limit.

### 7.2 Self-delivered COD orders
The seller collects cash. Korza's commission, fees, GST on fees, TCS (Segments A, B) and TDS become a **seller receivable**.

**Ledger postings (₹1,050 COD order, same rates as the PRD example: 8% product commission, no closing fee per PRD 6.2):**

| Event | Debit | Credit | ₹ |
|---|---|---|---|
| Delivered, seller collected cash | Seller receivable | Commission 80.00; delivery fee 0 (SELF); GST on commission 14.40; TCS payable 5.00; TDS payable 1.00 | 100.40 |
| Recovered by netting from prepaid payout | Seller payable | Seller receivable | 100.40 |

(No delivery fee to Korza because the seller delivered; GST on commission = 18% of 80. Matches PRD Section 5.10.)

### 7.3 Recovery policy (client chose netting)
1. **Net from prepaid payouts** at each settlement run.
2. **Seller wallet with a negative-balance limit** (e.g. −₹2,000) or debt older than 7 days → **COD switched off** for that seller until cleared [pattern V, Eshopbox/Lazada].
3. New sellers: prepaid-only for the first N orders, or a small security deposit (₹1,000-5,000) `[TBD — confirm with client]`.
4. Later option: weekly UPI AutoPay or e-NACH sweep (recurring debits up to ₹15,000 without extra authentication after the first) [V, RBI directions].
5. Cap COD order value (e.g. ₹2,000-3,000) and outstanding COD per shop; prepaid nudges (UPI discount, or a small COD fee like Zomato's ₹5-21 in 2026 [V]).

### 7.4 Payment hold limit vs made-to-order (new risk)
If the aggregator's delayed-split hold is 45 days from transaction [V Cashfree], a made-to-order item with a 21-day lead time, 3-day delivery and 7-day return window reaches day 31 at the earliest — fine — but longer lead times or late deliveries can pass 45 days. Rule: the settlement engine releases every split before day 40; any open return risk after release becomes a **seller reserve** (held from the next payouts) instead of escrow. Cap made-to-order lead times at launch (e.g. 21 days) `[TBD — confirm with client]`.

### 7.5 Payout speed
Weekly or faster payouts counted from delivery are a major seller retention lever (Meesho cut to 7 days) [V]. Recommended: weekly settlement; verified sellers in good standing get faster release.

---

## 8. Trust promises re-examined

| Promise | Works with SELF? | Change |
|---|---|---|
| Refund within 24 h of verified pickup | Yes, if the seller's pickup is verified (customer OTP + photos + GPS in the seller app) | Seller-pickup flow mirrors rider QC; platform refunds first and recovers from seller on a valid claim |
| Non-delivery guarantee | Yes | Cost bearer = seller for SELF, provider for HYPERLOCAL/COURIER |
| Honest fees + calculator | Yes | Calculator must show SELF vs HYPERLOCAL vs PICKUP take-home |
| Vernacular AI | Stronger fit | Voice-to-listing becomes a seller acquisition tool |
| Local same-day | **Now possible at launch** | Via SELF and HYPERLOCAL |
| New: "Photo match" guarantee | — | Item matches photos or refund; breakage replacement for fragile items |

Consumer-law note: sellers cannot refuse refunds for defects, not-as-described or **delivery after the stated schedule**, even for seller-delivered orders; "non-returnable" for custom or perishable goods covers change-of-mind only and must be shown before checkout [V, law-firm notes].

---

## 9. Seller enablement methodology

1. **Field-first onboarding by cluster** (Kota: Kaithoon Kota Doria weavers, Kota stone and stone craft, miniature painting, pottery, the main bazaars; the cluster list is a draft for field staff to confirm). One visit: Aadhaar e-KYC via vendor, PAN, GSTIN or enrolment number, bank penny-drop, geo-tagged shop/workshop photos, first 5-10 listings, 60-second maker video [method from Samarth/Karigar] [V].
2. **WhatsApp-first afterwards:** photo + Hindi voice note → AI draft → seller replies "हाँ" to approve. Voice-first bot messages.
3. **Cohorts of 20-30 sellers** with a launch workshop and a cohort WhatsApp group.
4. **Order operations:** WhatsApp alert with Accept/Reject buttons; IVR call if no response in ~2 h; dispatch countdown; pack-proof photo.
5. **Pricing helper:** cost-plus calculator (materials + hours × wage + packaging + fee + delivery) with a suggested range from similar listings.
6. **First-sale programme:** "New Makers of Kota" collection, platform-funded launch discount, seed test orders.
7. **Seller Academy:** 2-3 minute Hindi videos on WhatsApp (photography, packing, pricing, custom orders).
8. **Coaching:** weekly WhatsApp scorecard; account manager for top 20%.
9. **Partnerships:** Rajasthan ODOP (Kota's ODOP product is Kota Doria [V india.gov.in ODOP]; ODOP policy reportedly reimburses part of e-commerce costs [U]), RUDA, trade associations, NGOs, Rajasthan Haat and Shilpgram events.

**Metrics:** leads → KYC → first listing → live with ≥5 products; time to first listing; share self-served vs assisted; first sale within 7 and 30 days; acceptance rate; on-time dispatch; lead-time accuracy; capacity hits; not-as-described and breakage rates; active sellers at 30/60/90 days; seller GMV retention by cohort; cost per active seller.

---

## 10. Strategy and go-to-market

### 10.1 Positioning
"**Made in Kota, by the maker. Delivered today, or shipped anywhere.**" Compete on what Amazon, Flipkart and quick commerce cannot copy easily: the maker's face and story, custom and made-to-order work, the city's craft identity, visiting or trying in the shop. Do not compete on speed or price. Etsy's exit from domestic India leaves the handmade and gifting segment open [V].

### 10.2 Cold start (supply and demand together)
1. Validate demand first: a waitlist and a pre-launch Instagram and WhatsApp campaign; 3-4 hero categories.
2. Supply: 50-100 hand-picked makers, then about 300 before adding categories.
3. Demand: makers' Google Business Profiles linked to Korza; Instagram Reels of making; Kota influencers; QR stand-ups in shops ("order online, we deliver"); neighbourhood WhatsApp communities; hotel and tourist partnerships (buy in Kota, shipped home); wedding, festival and corporate gifting (raises order value).
4. Avoid subsidy-led growth (Paytm Mall, ONDC lesson); spend on retention and repeat purchases.

### 10.3 Monetisation (recommended hybrid)

| Stage | Seller pays | Notes |
|---|---|---|
| Months 0-3/6 | 0% commission (introductory) | Samarth pattern [V older terms] |
| After intro | Commission ~5-8% **or** subscription ₹299-999/month with 0-3% commission | Seller chooses; calculator shows both |
| Always | Delivery fee margin on HYPERLOCAL/COURIER; SELF free of delivery charge | Customer or seller pays per Section 6.4 decision |
| Wave 2+ | Promoted listings, paid photography, packaging kits, GST/Udyam help | Once traffic exists |

### 10.4 Why local commerce fails (and the counter)

| Failure cause | Example | Korza counter |
|---|---|---|
| Owned inventory and dark stores | Dunzo | Asset-light: sellers hold stock, partners deliver |
| Delivery cost > order margin | LocalBanya, Flipkart Nearby | AOV focus, slots, batching, free-delivery thresholds per shop |
| Sellers with no buyers | Swiggy Minis, ONDC | Demand-first budget, local brand |
| Quality and trust | ShopClues | Curation, Verified Maker, photo-match guarantee |
| Subsidy-dependence | Paytm Mall | No cashback-led growth |
| Marketplace that does not fit makers | Amazon Karigar | Made-to-order, capacity, customisation, assisted onboarding |

---

## 11. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Sellers list but never sell | Demand-first plan; first-sale programme; cohort coaching |
| Made-to-order delays and over-commitment | Capacity limits; auto-moving promise dates; lead-time accuracy score |
| Fake "delivered" marks by self-delivering sellers | OTP + GPS + photo; customer spot checks; dispute rule; SLA ladder |
| Unpaid COD commission | Netting, negative-balance limit, COD shut-off, deposit, AutoPay later |
| Payment hold expiry on long lead times | Release before day 40; seller reserve; lead-time cap |
| Disintermediation (seller and buyer move to WhatsApp) | Masked phone numbers; customer address shared only for the delivery; loyalty value on Korza; protections only on-platform |
| Customer data shared with sellers (DPDP) | Minimum data to sellers, masked calls, data-use terms in seller agreement |
| AI-enhanced photos misleading | "Enhanced" label, raw photo required, photo-match guarantee |
| Fragile breakage | Pack-proof photo, packaging kits, breakage replacement |
| Compliance in risky categories | Category gates, licence verification, waved unlock |
| Unregistered seller crossing threshold or shipping out of state | Turnover tracking, intra-state lock, forced registration |
| Hyperlocal provider gaps or shutdowns | Two providers + fallback; SELF and PICKUP as alternatives |
| Off-brand resellers posing as makers | Workshop verification, making video, Verified Maker badge |

---

## 12. Changes to make in `03-PRD.md` (pending approval)

1. Section 1: reposition as a local maker marketplace with hybrid fulfilment; local-first promise moves to Launch.
2. Section 3.2: seller segments A/B/C, enrolment number path, Udyam, maker vs reseller.
3. Section 4.2: three stock types, customisation, capacity, voice-to-listing and photo-to-listing at Launch, Verified Maker, packaging and pack-proof, pricing helper.
4. Section 4.4: replace "3PL only" with the four delivery modes, selection logic, SELF proof and SLA ladder, Porter/Shadowfax at launch, courier at all-India.
5. Section 5: new state branches (self-delivery out_for_delivery by seller, pickup_ready, picked_up_by_customer); return pickup by seller.
6. Section 6: monetisation hybrid; self-COD receivable and recovery; payout weekly; hold-limit rule.
7. Section 8.1: unregistered/composition intra-state rule, TCS not collected for Segment C, TDS on seller-collected cash, FSSAI 2026 thresholds, cosmetics and toys gates, GI claims.
8. Section 10: category waves; GTM and seller-ops team (field agents) as launch requirements; Phase 2 (own riders) becomes optional and may not be needed.
9. Section 11: new open questions below.

---

## 13. Questions for the client

Client answers (7 December 2026); applied to `03-PRD.md` v2:

| # | Question | Answer |
|---|---|---|
| 1 | Maker-only, maker-first or open to resellers? | **Open to all sellers** |
| 2 | 3-4 hero categories for launch | Not yet decided |
| 3 | Monetisation model | **Percentage commission per product** (each product can have its own rate); no subscription plan |
| 4 | Who pays hyperlocal delivery | **The customer** |
| 5 | Field team budget | Not yet decided |
| 6 | New-seller COD | **Security deposit** |
| 7 | Maximum made-to-order lead time | **21 days** |
| 8 | Own rider fleet in Phase 2 | **No** |

---

## Sources (selected; full lists in the research reports)

Comparables and strategy: [Rest of World on Amazon Karigar](https://restofworld.org/2024/amazon-karigar-india-handicraft-makers) · [Local Shops on Amazon](https://sell.amazon.in/sell-online/local-shops-on-amazon) · [Amazon zero referral fee, Mar 2026](https://press.aboutamazon.com/in/2026/3/amazon-announces-zero-referral-fees-on-over-12-5-crore-products-sellers-to-save-up-to-70-in-fees) · [Flipkart Samarth ODOP](https://stories.flipkart.com/odop-flipkart-samarth-uttar-pradesh) · [Swiggy Minis shutdown](https://www.indianstartuptimes.com/news/swiggy-pulls-plug-on-minis-its-no-commission-digital-storefront-for-small-sellers/) · [Meesho model](https://inc42.com/features/decoding-meesho-business-model-seller-centric-revenue-engine/) · [ONDC retail orders](https://in.benzinga.com/content/32481122/ondcs-retail-orders-halve-as-discounts-dry-up) · [Etsy and India](https://www.ithinklogistics.com/blog/does-etsy-work-in-india/) · [Dunzo shutdown](https://restofworld.org/2025/dunzo-shutdown-india-quick-commerce/) · [a16z GMV retention](https://a16z.com/gmv-retention-the-marketplace-metric-most-ignore/)

Delivery: [Porter API](https://porter.in/api-integrations) · [Porter Jaipur](https://porter.in/two-wheelers/jaipur) · [Shadowfax hyperlocal](https://shadowfax.in/hyperlocal) · [Shiprocket Quick](https://shiprocket.in/quick) · [Borzo cities](https://borzodelivery.com/in/cities) · [Uber Direct on ONDC](https://www.business-standard.com/companies/news/uber-direct-ondc-launch-logistics-delivery-bengaluru-metro-ticket-booking-125121000656_1.html) · [ONDC hyperlocal logistics](https://ondc.org/pages/hyperlocal-logistics.html) · [Eshopbox COD wallet deduction](https://help.eshopbox.com/portal/en/kb/articles/cod-to-wallet-auto-deduction-and-recharge-26-11-2025) · [RBI recurring payments directions](https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=13374) · [Zomato COD fee](https://www.businesstoday.in/india/story/zomato-adds-a-new-charge-for-cash-payments-heres-what-customers-choosing-cod-need-to-know-555369-2026-09-14)

Tax and legal: [Notif. 34/2023-CT](https://www.gstcouncil.gov.in/sites/default/files/2024-05/gst-ct-34-2023.pdf) · [Notif. 37/2023-CT](https://www.gstcouncil.gov.in/sites/default/files/2024-05/gst-ct-37-2023.pdf) · [TDS s.393(1)](https://blog.tdsman.com/2026/11/tds-on-e-commerce-transactions-section-3931-194o/) · [FSSAI turnover thresholds, 13 Mar 2026](https://fssai.gov.in/upload/advisories/2026/03/69b4054bb6cd6Order%20dated%2013thMarch2026_Revised%20Turnover%20threshold.pdf) · [FSSAI e-commerce advisory, Dec 2024](https://fssai.gov.in/upload/advisories/2024/12/674efa161d756Adobe%20Scan%203%20Dec%202024.pdf) · [Toys QCO artisan exemption](https://pib.gov.in/PressReleasePage.aspx?PRID=1907200) · [Khaitan on E-Commerce Amendment Rules 2026](https://www.khaitanco.com/sites/default/files/2026-09/Ergo_E-Commerce%20Amendment%20Rules_18%20September%202026.pdf)

Seller enablement: [IDR on artisans and e-commerce](https://idronline.org/article/ecosystem-development/indian-artisans-are-still-missing-from-e-commerce-platforms/) · [ONDC Sahayak bot](https://egov.eletsonline.com/2025/07/ondc-launches-sahayak-whatsapp-bot-to-support-sellers-in-indian-languages/) · [Amazon Seller Assistant](https://www.aboutamazon.in/news/small-business/amazon-seller-assistant-ai-tool-india) · [Etsy processing times](https://help.etsy.com/hc/en-us/articles/115015588087-How-to-Set-Processing-Times-and-Ship-By-Dates)
