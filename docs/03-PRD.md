# Korza: Product Requirements Document

**Document status:** Draft v2, 7 December 2026. Nothing is built yet; every feature carries a target phase, not a shipped status.
**Changes in v2:** local-seller model (shopkeepers and makers, open to all sellers); four delivery modes at launch (seller self-delivery, hyperlocal partner, courier, store pickup); no own rider fleet in any phase; customer pays delivery; security deposit for seller-collected COD; three stock types with a 21-day made-to-order cap; seller GST segments. Detail and sources: `04-local-maker-model-analysis.md`.
**Audience:** The client (founders), the engineering and design team, and future hires or investors.
**Legal entity:** `[TBD — confirm with client]` (company name, CIN, GSTIN). "Korza" is the working product name.
**Related documents (same folder):** `01-platform-requirements-baseline.md` (detailed rules, corrected state machines, legal register), `02-tech-research.md` (vendors, costs, approvals, verification backlog), `04-local-maker-model-analysis.md` (seller model, delivery modes, money flows, strategy), **`05-system-design.md` (binding high-level and low-level system design; see Section 13)**. Where this PRD summarises, those documents hold the detail. Where v2 of this PRD and the baseline disagree on delivery (riders, hubs), this PRD wins.

**Markers used in this document**

- **`[TBD — confirm with client]`**: a business decision the client has not made yet.
- **`[VERIFY — lawyer/CA]`**: a legal or tax point that must be confirmed before scope freeze.
- **`[VERIFY — vendor]`**: a vendor capability, price or limit that needs a written answer.

---

## 1. Overview

Korza is a **local multi-vendor marketplace for India**. The sellers are **local shopkeepers and makers**: many make their own products (handicrafts, textiles, food, décor), and the platform is **open to all sellers**, including resellers and brands. Sellers list and own their stock. Korza owns the customer relationship, the checkout, the rules and the money flow (through an RBI-authorised payment aggregator).

**Delivery:** each order is fulfilled in one of four modes: the **seller delivers it** (own person), a **hyperlocal partner** booked by Korza delivers it (Porter, Shadowfax), a **courier** ships it (out of city, after all-India launch), or the **customer picks it up** at the shop. Korza does **not** run its own rider fleet in any phase. The **customer pays the delivery fee**, shown at checkout.

**Target market at launch:** one launch city and its surrounding pincodes (Kota, confirmed by the owner on 2026-12-21), then all-India shipping. Hindi and English. The category engine supports every category; categories are switched on in compliance waves (Section 10), and the 3-4 hero categories for launch are `[TBD — confirm with client]`.

**Positioning (the wedge):** Korza cannot beat Amazon and Flipkart on national selection or price. It competes on **local and trust**:

1. **Your city's shops and makers, delivered today:** same-day delivery inside the city through seller self-delivery and hyperlocal partners, plus click-and-collect.
2. **Made by the maker:** maker stories, a **Verified Maker** badge, custom and made-to-order products that national platforms handle poorly.
3. **Refund sent within 24 hours** of a verified return pickup, and a **non-delivery guarantee**.
4. **Honest seller economics:** one simple fee card, a live profit calculator that matches the payout to the paisa, weekly payouts, no surprise penalties.
5. **Vernacular, AI-assisted selling and shopping:** voice and photo-to-listing in Hindi for sellers; Hindi and Hinglish search for customers.

The wedge must be validated with real sellers and buyers before launch. **Demand, not supply, is the main risk** (Swiggy Minis and ONDC retail showed sellers without buyers); the go-to-market plan in `04-local-maker-model-analysis.md` Section 10 is part of launch scope.

**Product shape:** one platform with four surfaces at launch.

| Surface | Who uses it | Typical URL | Phase |
|---|---|---|---|
| Customer storefront (web, installable PWA) | Customers and guests | `korza.in/` `[TBD — domain]` | Launch |
| Seller panel (installable PWA, includes **delivery mode** for the seller's own delivery staff) | Sellers, their staff and delivery persons | `seller.korza.in` | Launch |
| Admin panel | Korza's operations team | `admin.korza.in` | Launch |
| WhatsApp channel | Customers and sellers | Korza WhatsApp Business number | Launch (order alerts, accept/reject, confirmations), Wave 1 (more actions) |
| Customer native apps (Android, iOS) | Customers | App stores | Wave 1 |
| Seller native app (Android) | Sellers and delivery staff | Play Store | Later, only if the PWA falls short (background location, camera reliability) |

---

## 2. Goals and Success Metrics

### 2.1 Business goals

1. Launch a compliant, trustworthy marketplace in one city with a small, curated seller base.
2. Prove that the trust promises can be kept at a sustainable cost per order.
3. Reach positive contribution margin per order in the launch city before expanding (gate for all-India shipping and new cities).
4. Get new sellers to a first sale quickly: sellers who never sell leave (Amazon Karigar lesson).

### 2.2 Launch success metrics

Targets are starting hypotheses to agree with the client after four weeks of real data `[TBD — confirm with client]`.

| Area | Metric | Starting target |
|---|---|---|
| Supply | Active sellers at launch / live listings | `[TBD]` (e.g. 50 sellers, 2,000 listings) |
| Trust | Refunds sent within 24 h of verified pickup | ≥ 98% |
| Trust | Non-delivery breaches compensated without the customer asking | 100% |
| Seller trust | Payout statement matches calculator | 100% to the paisa |
| Supply | New sellers with a first sale within 30 days | `[TBD]` (e.g. ≥ 60%) |
| Delivery | Delivery-promise hit rate (per mode: SELF, HYPERLOCAL, COURIER, PICKUP) | ≥ 90% |
| Delivery | Share of in-city orders delivered same day | `[TBD]` |
| Delivery | Seller self-delivery disputes ("not received") per 1,000 SELF orders | Falling month on month |
| Delivery | COD RTO rate vs prepaid RTO rate | Trending down from baseline |
| Made-to-order | Lead-time accuracy (delivered by the promised date) | ≥ 90% |
| Money | Seller COD receivable older than 7 days | < 2% of monthly COD commission |
| Conversion | Checkout conversion, payment success rate | Baseline, then +X% `[TBD]` |
| Support | Tickets per 100 orders; NCH complaints per 1,000 orders | Falling month on month |
| Economics | Contribution margin per order | Positive by month 6 |

**North-star metric:** `[TBD — confirm with client]`. Suggested: *orders delivered on promise with no complaint, per week*.

---

## 3. User Roles and Personas

Korza has one identity system with many roles. A person can hold several roles (for example a customer who is also a seller). Platform-operator access is separate from seller and customer access.

### 3.1 Customers

Shoppers on the storefront. Browsing works without an account; buying needs a verified mobile number.

**They need:**

- Find products in Hindi, Hinglish or English, filter by price, brand, rating, delivery speed and country of origin
- See an honest price: MRP, selling price, **prior price** (lowest in the last 30 days) for any discount, all fees before paying
- See whether an item can be delivered to their pincode, by when, and whether COD is available
- Pay by UPI, card, net banking, wallet or COD (where allowed)
- Choose how to get the order: delivered by the shop, delivered by a partner, shipped, or picked up at the shop; see the delivery fee per shop before paying
- Order made-to-order and customised items with a clear "ready by" date and a description of what can and cannot be returned
- Track orders, change the address once before dispatch, reschedule failed deliveries on WhatsApp
- Return or exchange easily and get the refund within 24 hours of verified pickup
- Get help from a bot or a human, and raise a formal grievance
- Control their data and marketing consent

**They do not need at launch:** native apps (Wave 1), membership plans, gift cards, pay-later.

**Auth:** mobile OTP (SMS through a DLT-registered vendor, WhatsApp OTP fallback). Email is optional for invoices. Google sign-in in Wave 1.

### 3.2 Sellers (merchants)

Local shopkeepers and makers, and any other seller who passes KYC (the platform is **open to all sellers**). They list products, own stock or make to order, pack orders, optionally deliver them, and get paid. A seller has a **seller account** (the business) with one **owner** and optional **staff**, including **delivery staff**.

**Seller segments (tax).** The product must support all three; rules in Section 8.1 and `04-local-maker-model-analysis.md` Section 3.

| Segment | Who | Can sell out of state | GST TCS |
|---|---|---|---|
| A. Regular GST-registered | Established shops, brands, resellers | Yes | Collected |
| B. Composition | Small registered sellers | No (intra-state only) | Collected |
| C. Unregistered, with e-commerce enrolment number | Home and micro makers below the GST threshold | No (intra-state only) | Not collected; reported in GSTR-8 |

**Maker vs reseller.** All sellers are allowed. Makers can earn a **Verified Maker** badge (workshop visit or geo-tagged workshop photos, a short making video). Resellers of branded goods must show brand authorisation or invoices for gated brands. Listings carry a "Handmade", "Made locally" or neither claim, and the claim must be backed by the badge.

**They need:**

- Onboarding in one visit or self-serve: KYC, a decision within 24 hours, and a guided first listing; field-agent-assisted onboarding for low-literacy makers
- Fast listing: single, bulk sheet, and photo-to-listing and voice-to-listing in Hindi (Launch)
- Products that are **ready stock, one-of-a-kind, or made-to-order** (lead time up to 21 days, daily capacity), with customisation fields
- A choice of delivery: deliver themselves inside a zone they draw, hand over to a Korza-booked partner, ship by courier, or offer store pickup
- One view of orders with dispatch deadlines, invoices and labels generated for them (no printer needed for self-delivery and pickup)
- A live profit calculator beside every price field
- Clear payout statements with every deduction explained, and a way to question any line
- Health metrics, warnings before penalties, and an appeal for every penalty or rejection
- WhatsApp alerts for new orders with Accept/Reject buttons (launch), and more WhatsApp actions such as mark packed and update stock (Wave 1)
- A clear COD account when they collect cash themselves: what they owe Korza, how it is netted, and their COD limit

**Auth:** mobile OTP; email optional for makers without email. Staff get their own logins created by the owner, with limited permissions. Money actions (bank change, payout dispute) need the owner's verified number plus a PIN.

### 3.3 Delivery

Korza does **not** employ or engage riders in any phase. The "delivery" role is filled by three parties:

| Party | How they use Korza | Needs |
|---|---|---|
| **Seller's delivery person** (owner or a staff member with the Delivery permission) | **Delivery mode** in the seller PWA | Today's drops in order, customer address and masked call button, "out for delivery" with ETA, customer OTP entry, GPS and time stamp captured automatically, photo where required, COD amount to collect, return pickup with photos |
| **Hyperlocal partners** (Porter primary, Shadowfax secondary) | API integration, not a user role | Quote, book, track, cancel, proof-of-delivery webhooks |
| **Courier aggregator** (Shiprocket or NimbusPost) | API integration, not a user role (out-of-city orders after all-India launch) | As in Section 4.4 |

Korza's ops team handles delivery exceptions for all modes in the admin panel. Because Korza engages no delivery workers, gig-worker welfare duties should not fall on Korza; confirm this, including for hyperlocal bookings `[VERIFY — lawyer/CA]`.

### 3.4 Platform admins (super admin and sub-admins)

Korza's internal team. The **super admin** creates sub-admin roles from fine-grained permissions. Role templates at launch: **Ops** (includes delivery exceptions), **Catalog**, **Finance**, **Support**, **Trust & Safety**, **Compliance**, **Seller Success** (field agents and account managers: assisted onboarding, listing help, cohort coaching).

**They need:**

- Approve sellers and listings; govern categories, attributes, HSN and GST mapping
- See and act on any order, shipment, return or dispute with a full timeline
- Configure fees, return windows, COD rules, serviceability and promise rules with effective dates
- Run settlements with maker-checker, reconcile gateway, courier COD and ledger daily
- Handle support tickets, grievances and NCH complaints within legal timelines
- Run fraud queues, moderation and compliance tasks (dark-pattern audit, policy versions, consent records)
- See an audit log of every privileged action

**Auth:** mobile OTP plus mandatory TOTP 2FA (AAL2) for every admin role, optional IP allow-list, short sessions.

### 3.5 Admin permission catalogue (launch)

Permissions are keys such as `sellers.kyc.review`, `sellers.suspend`, `listings.moderate`, `orders.view`, `orders.override_status`, `refunds.approve.l1`, `refunds.approve.l2`, `wallet.adjust`, `fees.edit`, `settlement.prepare`, `settlement.approve`, `config.edit`, `grievance.manage`, `fraud.review`, `cms.edit`, `admins.manage`, `audit.view`, `sellers.onboard_assisted`, `sellers.verify_maker`, `delivery.exceptions`, `delivery.mode_override`, `deposits.manage`, `deposits.refund.approve`, `cod.limit.edit`. Maker and checker must be different people for every `*.approve` action.

### 3.6 Seller staff permission modules (launch)

Dashboard; Catalog (view, create, edit); Inventory and capacity; Pricing; Orders (view, accept, pack, cancel); **Delivery** (delivery mode only: assigned drops, OTP entry, COD collection, return pickups; no prices or payouts); Returns and claims; Payments (view only; disputes owner-only); Reports; Store settings; Staff (owner-only); Support.

---

## 4. Core Feature Areas

**Phase key:** **Launch** = required to go live. **Wave 1** = launch to month 3. **Wave 2** = months 3 to 6. **All-India** = courier shipping out of the launch city, after the gate in Section 10. **Later** = months 6 to 12+. (There is no own-rider phase.)

### 4.1 Customer storefront

| Module | Phase | What it does |
|---|---|---|
| Home and discovery | Launch | Banners, category tiles, deals, recently viewed. Personalised home in Wave 2 |
| Pincode-first serviceability | Launch | Pincode or location set early; every listing and product page shows deliverability and promise date |
| Search | Launch | Typo-tolerant search with Hindi, Hinglish and transliteration synonyms; filters (price, brand, rating, size, colour, delivery speed, **country of origin**); sort; "Sponsored" label on paid slots (when ads exist); **"How we rank"** page. Natural-language search in Wave 1 |
| Category and listing pages | Launch | Server-rendered, SEO-friendly, structured data |
| Shop pages and maker stories | Launch | Shop profile, maker photo and story, Verified Maker badge, location and distance, "delivers today in your area", store-pickup address and hours; "Shops near you" and "New makers of [city]" collections |
| Product page | Launch | Gallery, variants, MRP, selling price, **prior price** for any discount, seller name, seller ID (GSTIN, or Udyam number where there is no GSTIN), address and email, stock type (ready / one-of-a-kind / made-to-order with "ready by" date), customisation fields, "Handmade" or "Made locally" claim only if verified, delivery options with fee and promise, COD availability, return terms in plain words (custom and perishable items non-returnable for change of mind, shown before checkout), legal disclosures (manufacturer/packer/importer, net quantity, country of origin, consumer care), reviews, "other sellers" sorted by value. Q&A and AI review summary in Wave 1 |
| Cart and wishlist | Launch | Revalidates price and stock on every open and shows what changed; save for later; wishlist. Price-drop and back-in-stock alerts in Wave 1 |
| Checkout | Launch | Address (pincode, map pin, landmark, optional DIGIPIN, address-quality score); **delivery option per shop** (seller delivery, partner delivery, courier, store pickup) chosen by the rules in Section 5.9, with fee, promise and slot; one shipment per shop; **full price break-up from the first screen, including delivery fees per shop** and any "free delivery above ₹X from this shop"; no pre-ticked add-ons; UPI first, then cards (tokenised), net banking, wallets; COD only if the COD gate allows |
| Orders and tracking | Launch | Timeline built only from real events (seller actions, partner and courier webhooks, payments); live partner tracking link for hyperlocal; ETA and masked call for seller delivery; pickup code (OTP/QR) for store pickup; invoice download (seller named as prominently as Korza); cancel before dispatch; one address change before dispatch |
| Returns, exchange, refunds | Launch (returns, refunds), Wave 1 (exchange) | Reason and photos, pickup slot (pickup by the seller or a Korza-booked partner, or drop-off at the shop), refund to source (prepaid) or verified UPI/bank (COD), "expected in your account by" date, instant refund for trusted customers |
| Reviews and ratings | Launch | Verified buyers only; product and seller ratings; photo reviews; report abuse |
| Help, support and grievance | Launch | Help centre; ticket on any order; human chat; grievance officer page and formal grievance route. Resolution bot (Hindi, Hinglish, English) in Wave 1 |
| Account and privacy centre | Launch | Profile, addresses, saved payment tokens, devices, "log out everywhere", marketing consent toggles, data export and erasure requests, account deletion |
| Wallet (store credit) | Wave 1 | Refund and cashback credits only; no top-up, no cash-out, no transfer `[VERIFY — lawyer/CA]` |
| Rewards, referral, bundles | Wave 1 | Coins with expiry shown at earning; referral paid after the friend's first delivered order and closed return window |
| Customer native apps | Wave 1 | React Native/Expo apps sharing logic with the web |
| Visual search, size and fit, price history badges, family cart | Wave 2 | See Section 3 of the competitive strategy doc |
| Membership, subscribe and save, gift cards, pre-order | Later | Gift cards only through a licensed PPI partner `[VERIFY — lawyer/CA]` |

### 4.2 Seller panel

| Module | Phase | What it does |
|---|---|---|
| Onboarding and KYC | Launch | Self-serve or **assisted by a field agent** (one visit); mobile OTP; business type; **tax segment** (A regular GSTIN, B composition, C unregistered with e-commerce enrolment number, verified through the GSP); live GSTIN check (status, legal name, state); PAN (mandatory for all); Aadhaar e-KYC via vendor; Udyam number (mandatory for Segment C; Korza helps register); entity documents; category licences (FSSAI, BIS and similar); EPR numbers where relevant; bank penny-drop name match; pickup addresses with map pin; e-signed agreement with truthfulness undertaking; status tracker; resubmission with fix hints |
| Store profile | Launch | Store name, logo, description, maker story and video, seller grievance contact, return policy within platform limits, holiday mode, store-pickup hours |
| Verified Maker | Launch | Request verification; field visit or geo-tagged workshop photos plus a 60-second making video; badge shown on shop and listings; re-verified yearly |
| Delivery settings | Launch | Turn on self-delivery; draw the self-delivery zone on a map; set a flat fee per distance band (capped by Korza); cut-off time; slots; turn on store pickup; default pickup address for partner and courier collection |
| **Security deposit and COD account** | Launch | Pay the COD security deposit (UPI) to turn on self-delivered COD; see COD limit, amount owed to Korza, netting history, and deposit balance; top up; deposit refund on exit after dues are cleared (Section 5.10) |
| Staff and permissions | Launch | Owner invites staff with the modules in Section 3.6; every action logged |
| Catalog and listings | Launch | Create on a new or existing product page (no duplicates; matching matters for resellers, less for one-off handmade items), **stock type** (ready, one-of-a-kind, made-to-order), lead time (made-to-order, max 21 days at launch), **customisation fields** (text, size, colour, upload, with price add-ons), craft and material tags, handling flags (fragile, perishable with shelf life, liquid, oversized), weight, category attributes, HSN and GST rate (blank GST for Segments B and C), images with quality checks (raw photo required; AI-enhanced photos labelled), variants, MRP, legal disclosures, bulk upload sheet with row-level errors and partial success; statuses draft, in review, live, rejected (reason and fix hint), blocked |
| Photo-to-listing and voice-to-listing (AI) | **Launch** (moved from Wave 1: the main seller-acquisition tool for makers) | Three photos plus a Hindi voice note (seller panel or WhatsApp); background clean-up; AI drafts title, category, attributes, description and an HSN **suggestion** (seller confirms; never auto-assigned) in Hindi and English; seller approves with one tap or a "हाँ" reply; reads the label and flags mismatches |
| Pricing helper | Launch | Cost-plus calculator (materials + hours × wage + packaging + Korza fees) with a suggested range from similar listings; feeds the profit calculator |
| Inventory and capacity | Launch | Ready stock: quantity per SKU per pickup address, reserved vs available, low-stock alerts, auto-pause at zero. One-of-a-kind: quantity fixed at 1, delisted on sale. Made-to-order: daily or weekly capacity; when the queue is full the "ready by" date moves out automatically, and the listing pauses if it would pass 21 days |
| Pricing and offers | Launch | Selling price, seller-funded discounts, sale-event opt-in, price history (feeds the prior-price service), price above MRP blocked |
| **Live profit calculator** | Launch | Take-home shown beside every price field, computed by the same fee engine that settlement uses; optional cost price shows estimated profit |
| Orders | Launch | New-order queue with accept timer (WhatsApp Accept/Reject, IVR call if no response in ~2 h); accept or reject (stock-out or capacity only, counts against cancellation rate); made-to-order progress ("started", "ready"); **pack-proof photo** before handover; tax invoice or bill of supply generated automatically; for partner delivery: one-tap booking, rider ETA, handover code; for courier: label (AWB), manifest and pickup slot; no label needed for self-delivery and store pickup (order code); auto-cancel if not dispatched by the cut-off |
| Delivery mode (seller delivery staff) | Launch | Today's drops; "out for delivery" with ETA; masked call; customer OTP entry with GPS and time stamp; photo above a value threshold or when left with someone else; COD amount and "collected" confirmation; failed attempt with reason; store-pickup handover by scanning or typing the customer's code |
| Returns, RTO and claims | Launch | Return notices; seller return pickup in delivery mode (customer OTP, photos, GPS) or partner pickup; seller receipt results with photos; claim within the set window (suggested 3 days from receipt) for damaged, used or wrong returns; RTO receipt confirmation |
| Payments and settlements | Launch | Weekly payouts; upcoming and past payouts; per-order lines (sale, each fee, GST on fees, TCS, TDS, adjustments, **COD receivable netted**, seller reserve); holds with reason and release condition; "question this" on any line; downloadable statements; GST and TDS reports; platform fee invoices |
| Performance and health | Launch (basic), Wave 1 (score and tiers) | Acceptance rate, on-time dispatch, lead-time accuracy, self-delivery on-time rate and "not received" disputes, seller-caused cancellation and return rates, not-as-described and breakage rates, rating, complaints; published penalty ladder including the self-delivery SLA ladder (Section 5.9); warnings before penalties; weekly WhatsApp scorecard |
| Appeals centre | Launch | Appeal on every penalty, listing rejection and suspension, with evidence upload and a response SLA |
| WhatsApp seller channel | Launch (alerts), Wave 1 (accept, mark packed, update stock) | A channel, not the source of truth; money actions need registered number plus PIN |
| Seller Academy and help | Launch (basic), Wave 1 (full) | 2-3 minute Hindi videos on WhatsApp (photography, packing, pricing, custom orders, self-delivery), checklists, sandbox with sample data, cohort WhatsApp groups |
| First-sale programme | Launch | "New makers" collection placement, platform-funded launch discount within a budget, first-sale tracking per seller |
| Packaging kits | Wave 1 | Order Korza packaging (at cost or subsidised) from the panel |
| Analytics, return-reason insights | Wave 1 | Sales, views, conversion, stock-outs, "23% of returns say size runs small" |
| Advertising (labelled) | Wave 2 | Sponsored listings with budget caps |
| Seller finance, B2B pricing | Later | Through lending partners only |

### 4.3 Admin panel

| Module | Phase | What it does |
|---|---|---|
| Dashboard | Launch | GMV, orders, AOV, cancellations, return and RTO rates, payment success, live orders by status, SLA breaches, payouts due, promise payouts, alerts |
| Admin users and roles | Launch | Role templates, permission matrix, 2FA, sessions, IP rules |
| Customer management | Launch | Search, orders, tickets, block, fraud and return-abuse flags, wallet adjustments (maker-checker), data export and erasure requests |
| Seller management and KYC queue | Launch | Pre-checked cases (GSTIN or enrolment number, PAN-GSTIN match, Udyam, bank name, duplicate PAN/bank/phone/device across sellers); tax segment and intra-state lock; turnover tracking per PAN with an alert at ~80% of the GST threshold for Segment C; Verified Maker queue; assisted-onboarding visits by field agent; approve, reject with template, ask for info; 24-hour decision target with ageing alerts; tiers, commission overrides (second approver), warnings, suspension, agreements |
| Catalog governance and moderation | Launch | Category tree, attribute templates, effective-dated HSN/GST master, brand authorisation, banned keywords, moderation queue sorted by risk, duplicate merge, IP and counterfeit takedown desk |
| Order and shipment control | Launch | Any order with full event timeline; force cancel, address correction, delivery-mode change (for example SELF to HYPERLOCAL at the seller's cost), partner or courier reallocation, status override (reason required, logged); money effects post ledger adjustments |
| Delivery exceptions desk | Launch | Live board of late seller deliveries, unassigned hyperlocal bookings, partner cancellations, "not received" claims with OTP, GPS and photo evidence side by side; self-delivery SLA ladder actions |
| Returns, disputes and claims | Launch | Return policies per category, reason taxonomy, customer-vs-seller disputes (customer paid first, then cost allocation), seller claims |
| Fee and commission engine | Launch | **Per-product commission %** with lookup product → category (and price band) → platform default; bulk rate tools; rate-change requests from sellers; min/max per category; time-limited promotional rates; customer delivery fees (hyperlocal pass-through plus buffer, courier slabs, seller self-delivery caps), COD fee, platform fee; effective dates; advance notice to sellers before any increase with before/after calculator; maker-checker on overrides |
| Finance and settlement | Launch | Weekly settlement runs (schedule, preview with exceptions, maker-checker, execute through the payment aggregator, every split released before day 40); payout ledger; holds and seller reserves; **seller COD receivables** with netting, ageing, negative-balance limit and COD shut-off; **security deposits** (receipt, top-up, forfeit to clear unpaid dues, refund on exit, maker-checker); refund approvals by band; gateway, hyperlocal-partner invoice and courier-COD reconciliation; TCS (GSTR-8, including Segment C reporting) and TDS reports (including seller-collected cash); platform fee invoices |
| Promotions | Launch (coupons), Wave 1 (sale events) | Coupons with budgets and per-user limits, who funds each rupee, banners, consent-checked campaigns |
| Logistics configuration | Launch | Serviceable and COD pincodes, value caps, promise rules, slots, holiday calendar, failed-attempt limits; hyperlocal provider priority and fallback; fee bands; self-delivery fee caps and zone limits; perishable and oversized rules; courier allocation rules (All-India) |
| Category waves and gates | Launch | Turn categories on per wave; required licences per category (FSSAI, BIS, cosmetics, toys); blocked claims (GI, "handloom") without certificates |
| Seller Success console | Launch | Field-agent visit log, cohorts, first-sale tracking, funnel (lead → KYC → first listing → live with 5 products → first sale) |
| Content and CMS | Launch | Home layout, static and legal pages (versioned), FAQs, notification templates |
| Support desk and grievance workbench | Launch | Tickets from customers and sellers with SLAs; grievance register with 48-hour acknowledgement and one-month resolution timers; copy of the recorded complaint to the complainant; NCH complaint intake |
| Trust and safety | Launch (rules), Wave 1 (models) | Fraud and COD-abuse queues with reason codes; fake-review queue; coupon abuse; seller account linking |
| Compliance centre | Launch | Prior-price audit, ranking change log, dark-pattern audit kit and certificate, policy versions and acceptance log, consent ledger, compliance calendar with owners |
| Kill switches and feature flags | Launch | COD (global, per seller), self-delivery (per seller), a hyperlocal provider, coupons, a category, sale mode, maintenance banner |
| Incident management and status page | Launch | Severities, on-call, public status page |
| Reports and analytics | Launch (operational), Wave 1 (funnels, cohorts) | One metric definition per KPI; delivery metrics split by mode |

### 4.4 Delivery

Every seller shipment uses one of **four delivery modes**. Korza runs no riders, hubs or rider app in any phase.

| Mode | Who delivers | Phase | Proof of delivery |
|---|---|---|---|
| **SELF** | Seller's own person (delivery mode in the seller PWA) | Launch | Customer OTP entered by the seller + automatic GPS and time stamp; photo above a value threshold or if handed to someone else |
| **HYPERLOCAL** | Porter (primary), Shadowfax (secondary), booked by Korza through an in-house provider layer | Launch | Partner proof-of-delivery webhook + customer OTP where the partner supports it `[VERIFY — vendor]` |
| **PICKUP** | Customer collects at the shop | Launch | Customer's pickup code (OTP or QR) entered or scanned by the seller |
| **COURIER** | Shiprocket or NimbusPost aggregator | All-India (also optional in-city for non-urgent parcels at launch) | Courier events; OTP delivery where supported `[VERIFY — vendor]` |

**Launch: SELF, HYPERLOCAL and PICKUP**

| Capability | What it does |
|---|---|
| Delivery-mode selection | Rules in Section 5.9; one mode per seller shipment; admin can override |
| Hyperlocal provider layer | One internal interface: quote (cached ~10 min), book, track, cancel, webhooks, proof of delivery; fallback to the second provider; maps partner statuses to Korza's canonical set; stores raw payloads; dedupes events. Porter Enterprise needs a minimum trip volume (about 50/month) `[VERIFY — vendor]`. Two-wheeler weight limit (Porter API 20 kg) moves heavier items to a larger vehicle class |
| Seller self-delivery | Seller draws a zone; seller fee per distance band within Korza's cap; cut-off time; ETA; SLA ladder (Section 5.9); proof as above; customer "not received" claim within 48 h |
| Store pickup | Pickup hours, "ready for pickup" notification, pickup code, auto-cancel and refund if not collected within N days (config) |
| Slots and batching | Slots (for example 11-1, 4-7) are the default for made-to-order and fragile items; instant only for ready stock; several orders from one shop in one slot are booked together where the partner allows |
| Packaging rules | Fragile, perishable, liquid, oversized flags; perishable only SELF or HYPERLOCAL same day; pack-proof photo before handover; breakage replacement guarantee |
| Return pickup | By the seller in delivery mode (customer OTP, photos, GPS) or by a hyperlocal partner; drop-off at the shop. QC at the seller's shop with photos; disputes go to Korza |

**All-India: courier shipping through an aggregator** (only Segment A sellers can ship out of state)

| Capability | What it does |
|---|---|
| Courier adapter layer | One internal interface for every carrier: create shipment, label/AWB, pickup, cancel, NDR action, reverse pickup, tracking. Maps every carrier status to Korza's canonical set; stores raw payloads; dedupes on (AWB, status, timestamp); polls when webhooks drop |
| Courier allocation | By pincode performance, cost and promise; manual override in admin |
| NDR handling | Failed attempt → customer WhatsApp with reschedule, address fix or cancel; target customer action within 2 to 4 hours; push the choice to the courier; RTO after the attempt limit |
| COD with couriers | Courier collects; remittance reconciled against delivered COD shipments daily; COD sits outside the payment aggregator's escrow and is tracked as a courier receivable in the ledger |
| Delivery proof | Courier "delivered" event plus OTP-based delivery where the courier supports it `[VERIFY — vendor]`; open-box option only where supported |
| Return pickup with QC | Reverse pickup with doorstep QC where the courier offers it `[VERIFY — vendor]`; otherwise QC at seller receipt. The 24-hour refund clock starts at the **verified pickup event** (QC passed at doorstep, or pickup of a low-risk item for trusted customers). Wording of the promise must match what couriers can verify `[TBD — confirm with client]` |
| Weight disputes | Seller-declared vs courier-charged weight; dispute flow |
| Labels without printers | Pickup agent brings the label, QR sticker packs, or print at a cluster centre |

**Not planned:** own riders, hubs, rider app, route optimisation. If volume later justifies it, revisit as a new decision, not an existing phase. ONDC logistics may be added Later as a second route to many providers.

### 4.5 Cross-cutting capabilities

| Capability | Phase | Notes |
|---|---|---|
| Identity, roles, permissions | Launch | Supabase Auth with Send SMS hook (DLT vendor, WhatsApp fallback) and custom access-token hook for role claims |
| Catalog and product matching | Launch | One product page, many seller offers |
| Inventory reservations and capacity | Launch | Ready stock: atomic conditional reserve at checkout, 15-minute expiry, commit on payment or COD confirmation, deduct on dispatch, restock after QC. Made-to-order: reserve a capacity slot instead of stock; the slot sets the "ready by" date |
| Pricing and prior-price service | Launch | Records every price change; serves the lowest price of the last 30 days wherever a discount is shown |
| Order management (OMS) | Launch | One order, one shipment per seller and pickup address; state machines in Section 5.1 |
| Payments | Launch | RBI-authorised aggregator with split settlement and delayed release; webhooks are the source of truth |
| Ledger and settlement | Launch | Double-entry, append-only, integer paise, reversals only |
| Tax and invoicing | Launch | Per seller segment: tax invoice (A), bill of supply (B), simple invoice without GST (C) `[VERIFY — lawyer/CA]`; GST by HSN and place of supply; intra-state lock for Segments B and C; gapless numbering per GSTIN (or per enrolment number) per financial year; credit notes; platform fee invoices; TCS and TDS; e-invoice (IRN) for qualifying B2B sellers via a GSP |
| Trust guarantee engine | Launch | Turns public promises into timed rules with automatic compensation, caps and cost recovery (Section 5.6) |
| Delivery promise engine | Launch (heuristic), Wave 1 (learned) | Promise = prep time (hours for ready stock; lead time and queue for made-to-order) + seller cut-off + transit per mode (SELF and HYPERLOCAL same day or slot; COURIER D+1 to D+5). Date or slot only at launch; confidence shown only after enough history |
| Seller receivables and deposits | Launch | Tracks what sellers owe Korza on self-collected COD, nets it at settlement, enforces the COD limit (Section 5.10) |
| COD risk gate | Launch | Rules in Section 5.3 |
| Fraud and risk | Launch (rules), Wave 1 (models) | Reason codes, never bare scores |
| Notifications | Launch | WhatsApp, SMS, email, push, in-app; templates per language; consent and quiet hours; fallback WhatsApp → SMS |
| Search | Launch | Postgres full-text + trigram + vector search inside Supabase; move to Typesense/Meilisearch when catalog or traffic demands |
| Compliance services | Launch | Seller identity display, policy versioning, consent ledger, grievance timers, ranking disclosure |
| AI platform | Launch (listing assistant only), Wave 1 (rest) | Model gateway, prompt registry, per-language evals, PII redaction, cost caps; speech-to-text for Hindi voice notes |
| Experimentation and analytics | Wave 1 | Feature flags, A/B tests, product analytics |

---

## 5. Key Workflows and Rules

Full step-by-step workflows for every role are in Competitive Strategy Part 2 (Sections 5 to 9), corrected in `01-platform-requirements-baseline.md`. The rules below are binding for the build.

### 5.1 State machines

**Shipment (shared start, then one path per delivery mode)**

Shared: `pending_payment → confirmed → seller_accepted → [in_production → ready (made-to-order only)] → packed`

| Mode | Path after `packed` |
|---|---|
| SELF | `out_for_delivery (seller) → delivered` |
| HYPERLOCAL | `partner_booked → partner_assigned → picked_up → out_for_delivery → delivered` |
| PICKUP | `ready_for_pickup → picked_up_by_customer` |
| COURIER | `ready_to_ship → picked_up → in_transit → out_for_delivery → delivered` |

Branches: `payment_failed`; `cancelled` (before handover, including auto-cancel at the seller cut-off); `capacity_rejected` (made-to-order); `partner_unavailable → partner_booked (fallback) | mode_changed`; `delivery_failed → out_for_delivery | returned_to_seller` (SELF, HYPERLOCAL) or `rto_initiated → rto_in_transit → rto_received → rto_delivered` (COURIER); `pickup_expired → cancelled`; `lost_in_transit`; `damaged_in_transit`; `delivered_disputed`; `settlement_eligible` (set by the scheduler after the return window closes with no open claim; feeds the weekly settlement run). Order-level states are derived from shipment states `[TBD — define in 05 §19]`.

**Return:** `return_requested → pickup_scheduled (seller | partner) or dropoff_pending (shop) → return_picked_up → qc_passed → refunded`. Branches: `pickup_rejected`, `qc_failed_claim`, `return_cancelled`, `not_returnable` (custom or perishable, change-of-mind reason). Exchange (Wave 1) adds a linked forward shipment.

**Seller:** `applied → kyc_pending → approved → live → warned → on_hold → suspended → closed`. On `closed`: payouts stop, open orders finish, receivable is settled, then the deposit balance is refunded.

**Seller COD status (separate flag):** `cod_off (no deposit) → cod_on → cod_paused (limit reached or debt older than 7 days) → cod_on (cleared)`; `cod_blocked` by admin.

Only listed transitions are allowed; each writes an event row with actor, time and reason. A mixed order has one status per seller shipment.

### 5.2 Checkout and payment

1. Cart revalidates price, stock or capacity, and serviceability.
2. Delivery mode, fee and promise are fixed per shop (Section 5.9); a hyperlocal quote older than ~10 minutes is refreshed.
3. Order created as `pending_payment`; stock (or a made-to-order capacity slot) reserved for 15 minutes.
4. Payment intent with idempotency key; the gateway webhook (signature verified, deduped by event ID) confirms capture.
5. **Late capture:** if payment succeeds after the reservation expired, re-reserve if stock exists, otherwise auto-refund and tell the customer.
6. **Debited but no capture event:** query the gateway status first; refund only if it is truly not captured.
7. Confirmation on web, SMS and WhatsApp; the seller gets a WhatsApp alert with Accept/Reject.
8. Hyperlocal partners are booked only after the seller marks the order `packed` (not at checkout), so made-to-order items are not booked early.

### 5.3 COD gate (evaluated in this order, all values in config)

| Check | Result |
|---|---|
| Pincode not COD-enabled | Hide COD and say why |
| Made-to-order or customised item | Prepaid only, or a part-prepaid advance (config) |
| SELF delivery and the seller's COD status is not `cod_on` (no deposit, limit reached, or debt overdue) | No COD for that shop; offer prepaid, or HYPERLOCAL with partner-collected COD if the partner supports it `[VERIFY — vendor]` |
| SELF delivery and order value would take the seller's open COD exposure above their COD limit | No COD for that shop |
| Order value above pincode cap | Offer part-prepaid or prepaid only |
| Risk score high, or address-quality score low | Prepaid only, or confirmation required |
| Trusted customer | COD with no confirmation step |
| Everyone else | COD with WhatsApp/OTP pre-dispatch confirmation; COD fee shown up front |
| Open unconfirmed COD orders above the per-customer cap | Block new COD orders (stops stock hoarding) |

Prepaid nudges (small discount or free delivery) are tested against blanket blocks.

### 5.4 Cancellation, returns and refunds

| Situation | Outcome |
|---|---|
| Customer cancels before `ready_to_ship` | Free; stock released; prepaid refunded to source |
| Seller cancels (stock-out) | Refund plus goodwill credit if promise broken; counts against seller |
| Refused at door / RTO | Courier: prepaid refund fires on `rto_received` (courier scan-in). SELF and HYPERLOCAL: refund fires when the item is back with the seller (seller confirmation, or automatically after 24 h) |
| Store pickup not collected | Auto-cancel after N days (config); prepaid refunded; restocking fee only if shown before checkout `[TBD — confirm with client]` |
| Made-to-order cancelled by customer | Free before `in_production`; after that only per the listing's cancellation terms shown before checkout |
| Seller misses the "ready by" date | Customer may cancel free with full refund; delivery after the stated date cannot be refused a refund under consumer law |
| Return within window | Refund **sent** within 24 h of verified pickup; "expected in account by" date shown |
| Trusted customer, low-risk item | Instant refund before pickup up to a limit; platform carries the risk and recovers on valid claims |
| COD order refund | To verified UPI or bank (penny-drop) captured at return request, or to wallet credit |

### 5.5 Disputes

Customer raises; clear cases (scan history, photos, rules) resolve automatically in the customer's favour; for SELF "not received" claims, a valid customer OTP with GPS within ~200 m of the address resolves in the seller's favour unless other evidence contradicts it, and no OTP resolves in the customer's favour at the seller's cost; otherwise the seller has 48 hours to respond; admin decides; the customer is paid first and cost is allocated (seller, courier, customer or platform per the cost-bearer table in Part 2 Section 8.5). One appeal per party.

### 5.6 Trust guarantee engine

| Rule | Trigger | Action | Cost bearer |
|---|---|---|---|
| Refund after pickup | Verified return pickup | Refund within 24 h; alert at 18 h | Platform first, recovered later |
| Non-delivery | Promised date + N days (suggest 2; same-day orders: next day) with no `delivered` | Refund or wallet credit; investigation opened | Platform first, then whoever delivered: seller (SELF), partner (HYPERLOCAL), courier (COURIER) |
| Late delivery | Delivered later than promise by a set time | Small wallet credit | Platform first, then whoever delivered |
| Photo match | Item clearly differs from listing photos, or fragile item arrives broken | Refund or replacement | Seller (or the carrier for transit breakage with pack-proof photo) |
| Seller stock-out | Seller cancels after confirmation | Refund plus goodwill credit | Seller |
| Refund failure | Gateway refund fails | Retry, then alternate route and message | Platform |

Controls: per-customer and daily caps, a fraud check before every automatic payout, a monthly cost report against budget `[TBD — confirm with client]`, legal-approved promise wording.

### 5.7 Settlement

1. **Weekly** scheduler collects eligible orders: delivered, return window closed, no open claim.
2. Engine nets each order with the fee configuration in force on the order date, then **nets the seller's open COD receivable** (Section 5.10) against the payout.
3. **Hold-limit rule:** any split approaching **day 40** from the transaction is released even if its return window is still open; the remaining return risk is kept as a **seller reserve** withheld from the next payouts. With a 21-day lead-time cap, normal orders release well before this.
4. Preview shows exceptions (negative balances, holds, reserves, large changes).
5. Maker prepares; checker approves; release instruction goes to the payment aggregator's delayed-split API **before its hold limit** (Cashfree: 45 days from transaction `[VERIFY — vendor]`).
6. Confirmations arrive by webhook; failures retry, then go to a finance queue.
7. Statements publish to the seller panel; accounting export runs.

**Payout wording:** "paid in the weekly run after the return window closes", never "paid in 2 to 3 days" alone. Faster release for verified sellers in good standing is an option for Wave 1.

### 5.9 Delivery-mode selection and seller self-delivery rules

**Selection at checkout (per seller shipment):**

1. Out of city → COURIER (All-India phase only; Segment A sellers only; perishables never).
2. In city, inside the seller's self-delivery zone and self-delivery on → offer SELF.
3. Otherwise → HYPERLOCAL quote; fall back to the second provider if the first cannot serve.
4. No provider can serve → offer a later slot, or PICKUP.
5. PICKUP is always offered when the seller enables it (no delivery fee).
6. The customer sees one recommended option per shop and can switch to the others offered.

**Delivery fees (customer pays):** HYPERLOCAL = live partner quote plus a small buffer, in distance bands; SELF = seller's band fee within Korza's cap; COURIER = weight and zone slab; PICKUP = free. Shown per shop on the first checkout screen. A seller may fund "free delivery above ₹X from this shop", charged to the seller's payout. GST treatment of delivery fees (Korza's own service for HYPERLOCAL and COURIER, part of the seller's supply for SELF) `[VERIFY — lawyer/CA]`.

**Seller self-delivery rules:**

- Cut-off time per seller; orders not dispatched by the deadline are auto-cancelled and counted.
- Seller marks "out for delivery" with an ETA; customer sees the ETA and a masked call button.
- Proof: customer OTP + GPS + time stamp; photo above a value threshold or when handed to someone else.
- SLA ladder: warning → fee per breach → self-delivery switched off (orders go HYPERLOCAL, fee difference charged to the seller) → suspension.
- Food delivered by sellers follows the hygiene SOP (FSSAI advisory covers delivery staff).

### 5.10 Seller-collected COD and security deposit

When the seller delivers a COD order, the seller collects the cash. Korza's commission, fees, GST on fees, TCS (Segments A and B) and TDS become a **seller receivable**.

1. **Deposit to turn on COD:** a seller must pay a refundable **security deposit** before self-delivered COD is allowed. Amount per tier, for example ₹2,000 to ₹5,000 `[TBD — confirm with client]`, paid by UPI. Prepaid orders and HYPERLOCAL/COURIER orders do not need a deposit.
2. **COD limit:** open COD exposure (cash the seller has collected but not yet netted, plus open SELF COD orders) may not exceed the limit, by default **deposit + the seller's pending prepaid payouts**, within a cap set by admin.
3. **Netting:** each weekly settlement nets the receivable from prepaid payouts.
4. **Pause:** if the receivable exceeds the limit, or any part is older than 7 days, COD for that seller is paused (status `cod_paused`) until it is cleared by netting, a top-up, or a UPI payment to Korza.
5. **Forfeit:** debt older than N days (config, e.g. 30) is recovered from the deposit (maker-checker); the seller must top up to resume COD.
6. **Refund:** on account closure, after open orders, return windows and claims end, the remaining deposit is refunded to the verified bank account.
7. **Accounting:** the deposit is a liability to the seller in the ledger, held in a separate Korza bank account; it is not customer money and does not pass through the aggregator's escrow. GST and accounting treatment of deposits and forfeitures, and whether interest is owed, `[VERIFY — lawyer/CA]`.
8. **Later option:** weekly UPI AutoPay or e-NACH sweep of the receivable.

Worked ledger example (₹1,050 COD order delivered by the seller): seller receivable ₹100.40 = commission 80 (8% product rate) + GST on commission 14.40 + TCS 5 + TDS 1; netted from the next prepaid payout. Detail: `04-local-maker-model-analysis.md` Section 7.

### 5.8 Background jobs (owned by the worker service unless noted)

Reservation sweeper (every minute, pg_cron); outbox relay; notification dispatcher; seller accept timer and IVR escalation; dispatch cut-off auto-cancel; made-to-order "ready by" recalculation; hyperlocal booking and fallback; hyperlocal and courier tracking poller; pickup-expiry timer; COD receivable ageing and COD pause/resume; day-40 split release check; Segment C turnover monitor; NDR timers; trust-engine timers; settlement run; gateway, courier-COD and ledger reconciliation (daily); GSTIN re-check (monthly); licence-expiry alerts; prior-price snapshot; search index updates; retention and erasure jobs; grievance timers; compliance calendar reminders.

---

## 6. Business Model

### 6.1 Who pays Korza

| Stream | Phase | Note |
|---|---|---|
| Commission, a percentage per product | Launch | Each product has its own rate (Section 6.2); shown to the seller before publishing and in the calculator. No monthly plan, no closing fee |
| Delivery fee (paid by the customer) | Launch | HYPERLOCAL: partner quote plus a small buffer (the margin is a revenue line); COURIER: weight and zone slab; SELF: goes to the seller; PICKUP: free |
| COD handling fee | Launch `[TBD]` | Small and shown up front; must fit the bundled-fee limits |
| Platform fee to customer | `[TBD — confirm with client]` | Must appear on the first checkout screen |
| Sponsored listings | Wave 2 | Labelled, budget caps for small sellers |
| Seller services: paid photography, packaging kits, GST and Udyam registration help | Wave 1-2 | At or near cost at first |
| Membership, warranty and finance referral | Later | FDI rules apply if there is foreign investment `[VERIFY — lawyer/CA]` |

**Decided:** the customer pays delivery. Sellers may fund a free-delivery threshold for their shop.

### 6.2 Commission model (decided 7 December 2026)

Korza charges sellers a **percentage commission per product**; each product can have a different rate. There is no monthly plan and no closing fee unless the client adds one later.

**How a product's rate is set**

1. **Rate lookup, in order:** product override → category default (optionally by price band) → platform default. Variants inherit the product's rate.
2. **Who sets it:** Korza admins only (`fees.edit`), with maker-checker for overrides. Sellers cannot change their own rate. A seller may request a different rate with a reason; admin approves or declines.
3. **Shown before publishing:** the seller sees the rate and take-home on the listing form, in the profit calculator and on the live listing in the panel. The seller agreement says rates are per product and how they are set.
4. **Bulk tools:** set or change rates by category, brand, seller, tag or uploaded sheet, with a preview of affected listings.
5. **Changes are effective-dated:** an increase on a live listing takes effect only after a notice period (for example 14 days `[TBD — confirm with client]`), with a WhatsApp and panel notice and before/after take-home; a decrease can apply at once. Every change is logged.
6. **Snapshotted on the order:** each order item stores the rate in force when the order was placed; later changes never affect it.
7. **Base:** commission is a percentage of the item's selling price **excluding GST** (the customer's delivery fee is excluded) `[TBD — confirm with client]`. Rates are stored in basis points (800 = 8%) and amounts in paise, rounded half-up per order item.
8. **Promotions:** a temporary lower rate (for example 0% for a new seller's first 3 months, or for a festival) is an effective-dated override with an end date, not a separate pricing model. Whether to offer one is `[TBD — confirm with client]`.
9. **Guardrails:** a minimum and maximum rate per category (config); an alert when one seller's rates differ widely from the category default, so rates stay fair and explainable.

### 6.3 Worked seller payout (illustrative rate; amounts stored in paise)

Segment A seller, prepaid order, HYPERLOCAL delivery, product commission rate 8%. The customer also pays a delivery fee (say ₹60) to Korza; it is not part of the seller's payout.

| Line | ₹ |
|---|---|
| Customer pays for the item (item 1,000 + 5% GST 50) | 1,050.00 |
| Commission 8% of 1,000 (this product's rate) | −80.00 |
| GST 18% on the commission | −14.40 |
| GST TCS 0.5% of 1,000 | −5.00 |
| Income-tax TDS 0.1% of 1,000 | −1.00 |
| **Net payout** | **949.60** |

The seller remits the ₹50 output GST; the ₹14.40 is input credit; the ₹5 TCS appears in the seller's GST cash ledger. A Segment C seller charges no GST and has no TCS deducted; TDS still applies above the ₹5 lakh exemption. Rates, the TDS base and the GST treatment of the delivery fee `[VERIFY — lawyer/CA]`.

### 6.4 Platform money flow

1. Customer pays through the payment aggregator; funds sit in the aggregator's escrow, never in Korza's own account.
2. Korza's ledger records the order; the aggregator holds the seller's share under delayed split.
3. At settlement, Korza instructs release to the seller; Korza's commission and fees settle to Korza.
4. Refunds go to the original method. COD money flows: **seller-delivered COD** stays with the seller and Korza's share becomes a seller receivable (Section 5.10); **courier or partner COD** flows carrier → Korza's account → seller via the ledger (outside escrow).
5. Delivery fees collected from customers pay the hyperlocal partner or courier invoices; SELF delivery fees are passed to the seller.
6. Security deposits sit in a separate Korza account as a liability to sellers.
7. Payment gateway fees are an expense line in the ledger.

### 6.5 Unit economics (required before build freeze)

A per-order model per delivery mode with: fee revenue; delivery fee collected vs partner cost (hyperlocal roughly ₹40-80 per drop, so average order value around ₹800+ or slot batching is needed); gateway MDR (cards about 2%, UPI per current rules `[VERIFY — vendor]`); SMS/WhatsApp/IVR; support; COD fee, RTO loss and unrecovered COD receivables; promise payouts; abuse losses; KYC, maps and AI costs; field-agent cost per active seller; demand-generation cost per order; hosting. Illustrative gross take on a ₹1,000 item at an 8% product rate is ₹80 before costs, plus any delivery-fee margin; model the blended rate across the product mix.

---

## 7. Data, Integrations and Systems of Record

### 7.1 Systems of record

| Data | Source of truth | Others read via |
|---|---|---|
| Users, roles, sessions | Supabase Auth + `identity` schema | Access-token claims |
| Products, listings, prices | `catalog`, `pricing` schemas | Search index (derived) |
| Stock and reservations | `inventory` schema | Cart, storefront |
| Orders and shipments | `oms` schema | Seller panel, admin, notifications |
| Money (including seller receivables and deposits) | `ledger` schema (double-entry) | Every money screen; payment aggregator is the source for captures and settlements |
| Shipment tracking | Seller delivery-mode actions, partner and courier events normalised into `logistics` | OMS |
| Made-to-order capacity | `inventory` schema (capacity slots) | Promise engine, storefront |
| Tax documents | `tax` schema | Seller panel, GSP |
| Consent and policy acceptance | `compliance` schema | Notifications, CRM |

### 7.2 Third-party integrations (launch unless noted)

| Purpose | Primary pick | Alternative | Approval or contract needed |
|---|---|---|---|
| Payments + split settlement | Cashfree Easy Split | Razorpay Route | PA onboarding, Rs 40 lakh turnover test or self-declaration, Payer-Payee Transparency declaration `[VERIFY — vendor]` |
| Seller payouts | Payment aggregator release; Cashfree Payouts for adjustments | RazorpayX | Payout account KYC |
| KYC APIs | Surepass or Signzy | IDfy, Digio | API contract; Aadhaar via vendor's UIDAI arrangement only |
| E-sign | Digio or Signzy | | Contract |
| GSP (e-invoice, GSTR-8, e-way bill) | ClearTax or Masters India | Cygnet, IRIS | Contract, GST credentials |
| Accounting export | Zoho Books | Tally | |
| SMS (OTP, transactional) | MSG91 | Route Mobile, Kaleyra | **TRAI DLT** entity, headers, templates |
| WhatsApp | Meta Cloud API direct | Gupshup, Interakt | **Meta business verification**, template approval |
| Email | AWS SES (Mumbai) | Resend, Postmark | SPF, DKIM, DMARC |
| Push | FCM | OneSignal | |
| Hyperlocal delivery | Porter Enterprise API | Shadowfax (secondary); Shiprocket Quick | Enterprise contract (minimum trips), rate card, COD support, OTP delivery, liability for loss and damage `[VERIFY — vendor]` |
| Courier aggregator (All-India) | Shiprocket or NimbusPost | Delhivery direct; ClickPost later | KYC, rate cards, COD remittance terms |
| Udyam / enrolment number checks | GSP (GSTN API) for enrolment numbers; Udyam via KYC vendor `[VERIFY — vendor]` | | |
| Maps and geocoding | Google Places/Geocoding (checkout) | Ola Maps, Mappls | Billing account |
| Call masking / IVR | Exotel | Knowlarity, MyOperator | Virtual numbers; TRAI 1601 series |
| Support desk | Freshdesk/Freshchat | Zoho Desk, Chatwoot (self-hosted) | |
| LLM (Launch for listing assistant) | Claude Sonnet 5.5 / Haiku 5.5 via Bedrock India profile | Gemini Flash | DPA; India-region availability `[VERIFY — vendor]` |
| Speech (Launch for voice-to-listing) | Sarvam | IndicWhisper self-hosted, Bhashini | DPA |
| Grievance | NCH Convergence Programme | | CEO/MD undertaking; no public API |
| Errors and monitoring | Sentry + OpenTelemetry | Grafana Cloud, SigNoz | 180-day India log storage |
| Product analytics and flags | PostHog (self-hosted, India) | GrowthBook, Unleash | |
| Status page / on-call | Better Stack | incident.io | |
| Edge security | Cloudflare (WAF, bot, Turnstile) | AWS WAF | |

Full vendor research, prices and lead times: `02-tech-research.md`.

---

## 8. Non-Functional Requirements

### 8.1 Compliance (India)

All dates mean these apply on launch day. Confirm every row with a lawyer and CA.

| Topic | Requirement | Product impact |
|---|---|---|
| Consumer Protection (E-Commerce) Rules 2020 + **Amendment Rules 2026 (in force 1 Jan 2027)** | Prior price; ranking parameters and paid labels; yearly dark-pattern self-audit with displayed certificate; platform and seller identity displays; seller named on invoice at same prominence; no bundled unrelated fees; NCH partnership; copy of recorded complaint; grievance officer (48 h acknowledge, 1 month resolve) | Sections 4.1, 4.3 compliance centre, 5.4 |
| Dark-pattern guidelines 2023 | 13 patterns banned (drip pricing, false urgency, basket sneaking and others) | Checkout rules, audit before launch |
| Legal Metrology | Mandatory disclosures; searchable country-of-origin filter | Listing fields, search filter |
| DPDP Act 2023 + Rules 2025 (core duties from ~13 May 2027) | Notice, consent, rights requests, retention, security; breach intimation without delay and detailed report within 72 h | Privacy centre, consent ledger, breach runbook |
| CERT-In Directions 2022 | Report incidents within 6 hours; keep logs 180 days in India | Logging design, incident runbook |
| GST | Operator registration; TCS 0.5% and GSTR-8 monthly; seller invoices; e-invoice for qualifying sellers; e-way bills | Tax module, GSP |
| GST: unregistered and composition sellers (Notifications 34/2023 and 37/2023-CT) | Unregistered sellers below the threshold may sell through an e-commerce operator **within their own state** with an enrolment number; no TCS is collected for them but supplies are reported in GSTR-8; composition sellers are also intra-state only `[VERIFY — lawyer/CA]` | Segment model, intra-state lock, turnover monitor, forced registration before the threshold |
| Income-tax | TDS 0.1% on sellers (Section 393(1), Income-tax Act 2025) on gross sales **including cash the seller collects directly** (self-delivered COD); individuals/HUFs up to ₹5 lakh a year with PAN/Aadhaar exempt; 5% without PAN; Form 26Q | Ledger tracks gross sales per PAN including seller-collected cash; TDS recovered from payouts |
| Seller identity on listings (2026 amendment) | GSTIN, or Udyam number where there is no GSTIN | Udyam mandatory for Segment C |
| Food (FSSAI) | Registration or licence per seller by turnover; label rules for packaged food; hygiene for food delivery staff | Category gate (Wave 1), licence verification, expiry alerts |
| Cosmetics, toys (BIS), other regulated goods | Licences or certification most small makers lack | Categories gated until verification exists |
| GI and craft claims | "GI", "handloom" and similar claims need certificates | Claims blocked without uploaded proof |
| Security deposits from sellers | Treatment of refundable deposits and forfeitures (GST, accounting, any interest) | Ledger design `[VERIFY — lawyer/CA]` |
| RBI PA Directions 2025 | Do not hold customer funds; aggregator escrow; COD outside escrow | Payment design |
| RBI PPI rules | Wallet limited to closed-loop store credit | Wallet scope |
| RBI Digital Lending Directions 2025 | No wallet-based BNPL; EMI only via the aggregator | Payment options |
| FDI marketplace rules | If foreign investment: no inventory ownership | Business model `[TBD — confirm with client]` |
| TRAI DLT and calling rules | Registered SMS templates; correct number series for service calls | Notifications |
| Category licences | FSSAI, BIS, EPR and others per category | KYC document rules |
| IT Act intermediary duties | Terms, privacy policy, takedown handling | Legal desk |
| Gig and platform workers | Code on Social Security; state laws (Rajasthan 2023 and others) | Korza engages no riders; confirm Korza is not treated as an aggregator of gig workers when it books hyperlocal partners `[VERIFY — lawyer/CA]` |
| Data shared with sellers (DPDP) | Sellers who deliver see customer name, phone (masked) and address | Minimum data, only for the order and only until delivery; data-use terms in the seller agreement |

### 8.2 Performance and scalability

| Target | Value |
|---|---|
| Product page and search, server time p95 | < 300 ms |
| Checkout API p95 (excluding gateway) | < 800 ms |
| Storefront Core Web Vitals on mid-range Android over 4G | LCP < 2.5 s, INP < 200 ms, CLS < 0.1 |
| Sale-day headroom | Load-tested at 10× normal peak with a spike profile, at least 3 weeks before launch and before each sale |
| Low-end support | Usable on 2 GB RAM Android devices and slow networks; low-data mode |

### 8.3 Security

- **Authorization in the database:** Postgres row-level security on every exposed table. Clients **never** write to money, stock, order-status or ledger tables directly; those changes go only through Postgres functions (RPC) or the worker, which check permissions and ownership.
- Supabase Auth with OTP rate limits (5-minute life, 3 tries, 30 s resend, 5/hour per number, plus device, IP and ASN limits), +91 allowlist, Turnstile, and SMS-pumping alerts on sent-vs-verified ratio.
- Admin 2FA, short sessions, optional IP allow-list; maker-checker on high-risk actions; typed confirmation for dangerous actions.
- No card data stored (aggregator tokenisation); KYC documents and bank details in a private bucket, encrypted; phone numbers masked between parties.
- Service-role keys only on the server (worker, Edge Functions); never in a client bundle.
- OWASP Top 10, Semgrep, Trivy, Dependabot/Renovate, gitleaks in CI; CERT-In empanelled pen test before launch and yearly.
- Audit log for every privileged write; logs carry a request ID and no personal data.

### 8.4 Privacy

Consent ledger (purpose, timestamp, channel, notice version, withdrawal); marketing consent separate and unticked; data export and erasure as tracked jobs; retention schedule (keep invoices, ledger and tax records as the law requires `[VERIFY — lawyer/CA]`); personal data stripped before any AI call; processor DPAs with every vendor; no third-party ad pixels without consent.

### 8.5 Localisation and accessibility

English and Hindi at launch for all customer and seller surfaces; all strings translatable from day one; never build sentences by joining fragments; transliteration for search. WCAG 2.1 AA basics: contrast, labels, keyboard use, screen readers, font scaling. Indian number formatting (₹1,05,000); IST display, UTC storage; financial year 1 April to 31 March.

### 8.6 Responsive design

- Storefront and seller panel: mobile-first; most sellers work from a phone. Seller delivery mode works on a low-end Android phone in sunlight with one hand: large buttons, OTP pad, retry queue for poor network.
- Admin tables: a real table from `md` up and a card list on small screens.
- Labels print on A4 and 4×6 thermal (courier only; SELF and PICKUP need no label).

### 8.7 Reliability and recovery

99.9% monthly availability for storefront and checkout; RPO ≤ 5 minutes (Supabase point-in-time recovery enabled); RTO ≤ 1 hour; quarterly restore test; day-one runbooks for gateway outage, OTP outage, hyperlocal provider outage (switch provider or move to slots), courier outage, price/stock bug, data breach, sale-day control room.

### 8.8 Observability

Structured logs with request IDs across storefront, Edge Functions and worker; alerts on payment success rate, order rate, error rate, queue lag, SLA breaches, refund-promise timers; business dashboards from one metrics layer.

### 8.9 SEO

Server-rendered product and category pages; clean URLs; structured data (Product, Offer, Review, BreadcrumbList); sitemaps; canonical tags for variants; fast image delivery.

---

## 9. Data Integrity Rules (binding)

1. Money is a double-entry, append-only ledger in integer paise; corrections are reversing entries.
2. Idempotency keys with unique constraints on every payment, refund, payout and webhook.
3. Stock reserve by atomic conditional update; a check constraint keeps stock ≥ 0.
4. State change and its event are written in one transaction (outbox); a relay publishes them.
5. Order, cancellation and return flows are sagas with compensations.
6. Price, discount split, tax rate, HSN, fee config version and seller are snapshotted on every order item.
7. Gapless invoice numbering per seller GSTIN per financial year (max 16 characters).
8. Webhooks are the payment source of truth; success screens are informational.
9. Every rule (fees, windows, caps, TCS/TDS rates, thresholds) lives in effective-dated config.
10. Daily reconciliation: gateway vs payments, ledger vs payouts, courier COD vs delivered, hyperlocal invoices vs bookings, seller COD receivables vs SELF COD deliveries, deposits vs the deposit bank account, stock vs movements; any mismatch opens a finance ticket.
11. Every delivery-mode change and every proof of delivery (OTP check, GPS, photo) is stored as an event; proof cannot be edited after submission.

---

## 10. Release Plan

Durations are estimates to validate in sprint planning `[TBD — confirm with client]`.

| Phase | Window (estimate) | Scope | Exit gate |
|---|---|---|---|
| **Phase 0: setup, approvals and demand validation** | Weeks 0 to 4. Approvals and demand validation run in parallel with build; **engineering starts at W2, after the platform gates G1-G5 and the hosting proof of concept are decided** (ARCHITECTURE.md §5, PHASES.md) | Company, GST, DLT, Meta verification, PA onboarding and written answers, KYC/GSP contracts, **Porter and Shadowfax contracts**, trademark, unit-economics model per delivery mode, legal decisions (Section 11); **waitlist and pre-launch social campaign; choose 3-4 hero categories; seller-success team hired or contracted** | All long-lead approvals submitted; hero categories chosen |
| **Pre-launch seller cohort** | Last 6-8 weeks of build | Field onboarding of 50-100 hand-picked sellers in clusters; first listings; seller training on delivery mode | ≥ 50 live sellers with ≥ 5 listings each `[TBD]` |
| **Launch (MVP), one city** | About 22 to 26 weeks of build | Everything marked Launch in Section 4: storefront, seller panel with delivery mode, admin, SELF + HYPERLOCAL + PICKUP, deposits and COD receivables, Launch-wave categories | Launch checklist (10.1) complete |
| **Wave 1** | Launch to month 3 | Wallet, rewards, Q&A, natural-language search, AI review summary, Hindi assistant, exchange, more seller WhatsApp actions, seller analytics, fraud models, customer native apps, packaging kits; **packaged food category (FSSAI)** | Refunds within 24 h ≥ 98%; payouts match to the paisa; first-sale rate on target |
| **Wave 2** | Months 3 to 6 | Visual search, size and fit, ads v1, price history badges, personalisation, seller pricing suggestions; perishables if the food wave holds | Repeat rate and seller retention rising |
| **All-India shipping** | After the Wave 1 gate | Courier aggregator, labels, NDR, courier COD remittance, out-of-state rules for Segment A sellers, "ships within [state] only" for B and C | Positive contribution margin per order in the launch city |
| **Later** | Months 6 to 12+ | Second city, membership, B2B, ONDC (catalog and logistics), live commerce, gated categories (cosmetics, toys) when verification exists | Network runs without founders in the loop |

### 10.1 Launch checklist

- [ ] Company, GST (e-commerce operator) and TCS registration
- [ ] Payment aggregator live with split settlement; refund and delayed-release flows tested end to end
- [ ] DLT entity, headers and templates approved; WhatsApp templates approved
- [ ] Terms, privacy notice, returns, shipping, seller policy, grievance officer page published and versioned
- [ ] Categories with HSN, GST rates, return windows and fees configured
- [ ] Serviceable and COD pincodes configured; Porter and Shadowfax connected with fallback tested; seller delivery mode tested on low-end phones; store pickup tested
- [ ] Deposit collection, COD limit, netting and COD pause tested end to end; deposit bank account opened
- [ ] Segment A/B/C invoicing, intra-state lock, Segment C GSTR-8 reporting and TDS on seller-collected cash tested with the CA
- [ ] Seller agreement covers self-delivery duties, customer-data use, deposit terms and the SLA ladder
- [ ] Pre-launch seller cohort live; demand campaign running
- [ ] Dark-pattern self-audit done and certificate displayed; prior-price service live
- [ ] NCH Convergence Programme application filed
- [ ] DPDP notices, consent ledger, erasure jobs and breach runbook ready; CERT-In point of contact named
- [ ] Pen test passed; load test at 10× peak passed
- [ ] Monitoring, alerts, backups, PITR and restore test done
- [ ] Seller onboarding guide and Academy basics; support team, SLAs and escalation ready
- [ ] Named owners: grievance officer, privacy lead, finance compliance, incident on-call

---

## 11. Known Gaps and Open Questions

**Decided by the client (7 December 2026):**

| Topic | Decision |
|---|---|
| Who can sell | Open to all sellers (makers, shopkeepers, resellers, brands); Verified Maker badge separates makers |
| Who pays delivery | The customer |
| How Korza charges sellers | Percentage commission, set per product (Section 6.2) |
| New-seller COD (seller-delivered) | Refundable security deposit required |
| Maximum made-to-order lead time | 21 days at launch |
| Own rider fleet | No, in any phase |
| Seller eligibility | GST-registered, composition and enrolled unregistered sellers (Segments A, B, C) `[VERIFY — lawyer/CA]` |

**Still open** `[TBD — confirm with client]`:

1. Launch city (Kota, confirmed 2026-12-21) and the **3-4 hero categories** for launch.
2. **Commission details:** default rate per category, min/max range, notice period for increases, commission base (excluding GST assumed), whether new sellers get a 0% introductory period; COD fee; customer platform fee.
3. **Field team:** budget for 2-4 field agents (seller success) in the launch city.
4. Security deposit amounts and tiers; COD limit cap; forfeit period.
5. Self-delivery fee cap per distance band; free-delivery threshold rules.
6. COD policy: caps by pincode and value, prepaid incentive, partial COD, advance for made-to-order.
7. Trust promise wording, caps, monthly budget and who funds it; wording of the 24-hour refund when sellers verify pickups.
8. Return windows per category and who pays reverse delivery.
9. Payment partner choice after written answers from Cashfree and Razorpay.
10. Support model: in-house or outsourced, hours, languages.
11. Named owners for grievance, privacy, finance compliance and on-call.
12. Year-one volume forecast; running-cost and demand-generation budget.
13. Investor and FDI status.
14. Brand, domain and legal entity name.

Known product risks: demand (sellers without buyers); fake "delivered" marks by self-delivering sellers (mitigated by OTP, GPS, disputes and the SLA ladder); unrecovered COD receivables (mitigated by deposit, limit and pause); Hindi/Hinglish quality (search, AI, speech) unproven until the eval set is built; hyperlocal provider coverage and pricing in the launch city; aggregator hold limits vs made-to-order (day-40 rule); DPDP and the 2026 e-commerce amendment both apply at launch. Full risk table: `04-local-maker-model-analysis.md` Section 11.

---

## 12. Out of Scope / Explicit Non-Goals (launch)

- No own rider fleet, rider app, hubs or route optimisation, in any phase.
- No dark stores or quick commerce (10-minute delivery).
- No cross-shop consolidation of a mixed cart into one delivery.
- No made-to-order lead times above 21 days.
- No out-of-state selling for Segment B and C sellers.
- No own payment aggregator, wallet licence, lending book or BNPL.
- No gift cards, membership or subscribe-and-save at launch.
- No customer native apps at launch (Wave 1); the storefront is a PWA.
- No inventory-owned (first-party) selling.
- No ONDC integration at launch (catalog fields kept ONDC-mappable).
- No live commerce, creator storefronts or B2B wholesale.
- No pan-India shipping at launch; courier shipping comes in the All-India phase once the city economics hold.
- No food, cosmetics, toys or other licensed categories at launch (category waves in Section 10).
- No AI that writes reviews; AI listing text always needs seller approval; AI never assigns HSN.

---

## 13. System Design (binding for every task)

The full high-level design (HLD) and low-level design (LLD) live in **`05-system-design.md`**. They are binding: every feature, fix and task must follow them, and a PR that changes a rule or a flow updates that document in the same PR. This PRD wins on product scope and business rules; `05-system-design.md` wins on architecture, data design, flows and engineering conventions.

**HLD summary**

| Area | Decision |
|---|---|
| Shape | Modular monolith: one Supabase Postgres (Mumbai, PITR), one schema per module (Section 3 of 05), only `api` views/RPCs exposed; boundaries enforced by DB roles and dependency-cruiser |
| Compute placement | Reads via RLS views; every money/stock/status change in a `security definer` RPC; webhooks and short provider calls in Edge Functions; outbound, long and scheduled work in the Node worker on ECS Fargate; pg_cron only as a trigger |
| Async | Transactional outbox table → relay → pgmq lanes (payments, orders, delivery, notify, index, ai, settlement, recon) → idempotent consumers with inbox table; DLQ on `read_ct`; at-least-once |
| Reads | CQRS-lite: denormalised storefront and search documents and seller rollups fed by the outbox; read replica for admin/BI; caches and replicas never decide money, stock or status |
| Caching | Cloudflare CDN → Next.js Cache Components with tag invalidation from outbox events → Valkey (rate limits, quotes, locks) → Postgres truth |
| Search | Postgres hybrid (FTS + trigram + pgvector BGE-M3) fused with RRF, Hinglish normalisation; Typesense/Meilisearch only on measured triggers |
| Frontend | Next.js 16 static shells with streamed dynamic parts (per-route table in 05 §8); JS budgets; offline-first seller delivery mode with an IndexedDB outbox |
| Integrations | One adapter library (timeouts, jittered retries, retry budget, idempotency keys, breakers with real fallbacks); webhook verify → persist → 200 → process; daily reconciliation |
| Spikes | Waiting Room → token buckets → checkout concurrency cap → hot-SKU gate; bulkheads and a fixed degradation order via kill switches |
| Reliability | SLOs with multi-burn-rate alerts; OpenTelemetry across all tiers to an India collector; PITR, restore drills, DR copy in Hyderabad |

**LLD summary:** double-entry ledger with deferred balance check and two-phase (pending) entries; idempotency-key table with request hash and stored response; transition tables + one transition RPC per state machine with version checks; orchestrated sagas with deadlines; conditional-update stock reservation with CHECK constraint and capacity slots; gapless invoice counters per issuer per FY; effective-dated rates with exclusion constraints; paise/bps arithmetic with largest-remainder allocation and one fee engine (SQL) mirrored in TS with parity tests; immutable order-item snapshots; append-only audit log.

**Design Rules D1–D18** (05 §0) and the **Definition of Done** (05 §35) apply to every task.

---

## Appendix A — Technical Map (for engineers)

### A.1 Stack

| Layer | Choice |
|---|---|
| Customer storefront | **Next.js** (App Router, server rendering, cache tags), TypeScript, Tailwind, shadcn/ui, next-intl; installable PWA |
| Seller and admin panels | **Vite + React + TypeScript + Tailwind + shadcn/ui** (same family as Doctylia), TanStack Router and Query |
| Seller delivery mode | Part of the seller PWA: Geolocation API, camera capture, IndexedDB retry queue for proof events, Web Push |
| Mobile (Wave 1) | React Native + Expo (customer apps); seller Android app only if the PWA falls short |
| Backend platform | **Supabase** in `ap-south-1` (Mumbai), Pro plan or higher with PITR: Postgres + RLS, Auth (Send SMS hook, custom access-token hook), Storage, Edge Functions, pg_cron, pgmq (Queues), pg_net |
| Business logic | **Postgres functions (RPC)** for every money, stock and status change; **Edge Functions** (Deno) for webhooks and short integrations (Edge Functions are limited to 400 s wall clock, 2 s CPU, 256 MB on paid plans) |
| Worker service | **Node.js + TypeScript** service on AWS ECS Fargate (Mumbai): outbox relay, queue consumers, settlement, reconciliation, courier polling, notification dispatch, scheduled jobs that exceed Edge Function limits. Connects to Postgres directly or in session mode (not transaction mode) |
| Search | Postgres full-text + `pg_trgm` + `pgvector` (hybrid) at launch; Typesense or Meilisearch later |
| Extensions | `pg_trgm`, `pgvector`, `pg_partman` (ledger and events), `pg_cron`, `pgmq`, `pg_net`; **PostGIS** for self-delivery zones, distance bands and GPS proof checks `[VERIFY — vendor]` |
| Media | Supabase Storage (public product media through an image CDN/transform; private KYC and invoice buckets) |
| Hosting | Storefront on a host with a Mumbai region `[VERIFY — vendor]`; panels as static builds behind CloudFront or Cloudflare |
| Repo | Turborepo + pnpm monorepo |
| Testing | Vitest, Playwright, k6, Supabase local stack + pgTAP for RLS and RPC tests |
| CI/CD | GitHub Actions; Supabase migrations applied by CI; preview environments |
| Environments | `local` (Supabase CLI), `staging` and `production` as separate Supabase projects in Mumbai |

### A.2 Supabase usage rules

1. Schemas per module: `identity`, `catalog`, `pricing`, `inventory`, `cart`, `oms`, `payments`, `ledger`, `tax`, `logistics`, `returns`, `reviews`, `support`, `compliance`, `notify`, `config`, `audit`. Only `api` views/RPCs are exposed to clients.
2. RLS on every exposed table; ownership checks in policies (a seller sees only their own rows).
3. Clients may read through RLS but write money, stock, order status and ledger only through RPC functions (`security definer`, explicit permission checks, idempotency keys).
4. Schema truth is `supabase/migrations/`; generated types are never hand-edited.
5. The same permission map is shared by panels, RPC checks and Edge Functions (one source file, generated into each).
6. No Supabase Realtime or Edge Functions on critical money paths without idempotency and retries.
7. Keep the schema portable (no lock-in to Supabase-only features in money tables) so a move to RDS remains a `pg_dump`.

### A.3 Repository layout

```
apps/
  storefront/      Next.js customer site
  seller/          Vite seller panel (PWA, includes delivery mode)
  admin/           Vite admin panel
  worker/          Node worker (queues, cron, settlement, reconciliation, provider booking)
  customer-app/    Expo customer apps (Wave 1)
packages/
  ui/              shared shadcn components and design tokens
  shared/          types, permission map, validation (zod), money and tax helpers
  i18n/            translation catalogues (en, hi)
supabase/
  migrations/      schema truth
  functions/       Edge Functions (webhooks, auth hooks, integrations)
  tests/           pgTAP tests for RLS and RPC
  seed/            seed data (roles, chart of accounts, transitions, config keys)
tests/             e2e, load, property, chaos, recon, ai (cross-system)
scripts/           codegen and repo checks
infra/             deployment definitions [TBD tool]
```

Full map and rules: `STRUCTURE.md`. Additional packages: `adapters` (provider library, server only) and `db-types` (generated).

### A.4 Edge Functions (launch)

`auth-send-sms` (DLT SMS + WhatsApp fallback), `auth-custom-claims`, `pa-webhook` (payments, refunds, settlements, deposit payments), `hyperlocal-webhook` (Porter, Shadowfax), `courier-webhook` (All-India), `delivery-quote` (hyperlocal quotes for checkout), `whatsapp-webhook`, `kyc-callback`, `gsp-callback`, `create-payment-order`, `nch-intake` (email/manual path).

### A.5 Core tables (by module)

- **identity:** user_profile, role, permission, user_role, device, staff_membership
- **parties:** seller (tax_segment, enrolment_number, udyam_number, cod_status), seller_warehouse, seller_document, seller_bank_account, seller_maker_verification, seller_delivery_settings, self_delivery_zone (PostGIS polygon), customer_profile, customer_address
- **catalog:** category (wave, required_licences), attribute, product, sku (stock_type, lead_time_days, handling_flags), customisation_field, listing, listing_card (denormalised read model), brand, media, hsn_rate (effective-dated)
- **pricing:** price, price_history, commission_rate (scope: product | category | price band | platform; rate_bps; effective_from, effective_to), commission_rate_request, coupon, coupon_redemption, promotion
- **inventory:** stock, reservation, stock_movement, capacity_plan, capacity_slot
- **cart:** cart, cart_item
- **oms:** order, order_item (customisation values, commission_rate_bps snapshot), shipment (delivery_mode, promise_at, slot), shipment_item, shipment_event, cancellation
- **payments:** payment_intent, payment_attempt, refund, webhook_event, webhook_event_key
- **trust:** `[TBD]` table list (guarantee rules, promise breaches, compensations, caps). Not defined yet; DBSCHEMA.md has no DDL for it until the client confirms the guarantee rules (PRD §11)
- **ledger:** account (was ledger_account), account_balance, journal_entry, journal_key, journal_line, settlement_run, payout, hold, seller_reserve, seller_receivable, security_deposit, deposit_movement, recon_run, recon_break
- **tax:** invoice, invoice_line, credit_note, tcs_record, tds_record
- **logistics:** pincode, serviceability, delivery_fee_band, provider_account, provider_quote, provider_booking, delivery_proof (otp_verified, gps point, photo, timestamp), pickup_code, courier_account, awb, tracking_event, ndr_case, cod_remittance
- **growth:** field_visit, seller_cohort, first_sale_tracker
- **returns:** return_request, qc_result, claim, dispute
- **reviews:** review, question, answer
- **support:** ticket, message, grievance, sla_timer
- **compliance:** policy_version, policy_acceptance, consent_record, dark_pattern_audit, ranking_version
- **platform:** config_value (key, value, effective_from), feature_flag, aggregate_counter, outbox_event, inbox, idempotency_key
- **audit:** audit_log (partitioned), masked_key
- **notify:** see DBSCHEMA.md §22 (notification_log lives here, per 05 §3)
- **search:** see DBSCHEMA.md §22 (query_log)

### A.6 Core events

`seller.kyc_approved`, `seller.maker_verified`, `seller.cod_paused`, `seller.cod_resumed`, `deposit.received`, `deposit.forfeited`, `deposit.refunded`, `receivable.created`, `receivable.netted`, `listing.published`, `price.changed`, `stock.changed`, `capacity.full`, `order.placed`, `payment.captured`, `payment.failed`, `shipment.accepted`, `shipment.in_production`, `shipment.packed`, `shipment.partner_booked`, `shipment.mode_changed`, `shipment.ready_for_pickup`, `shipment.picked_up_by_customer`, `shipment.picked_up`, `shipment.out_for_delivery`, `shipment.delivered`, `shipment.delivery_failed`, `shipment.rto_received`, `order.cancelled`, `return.requested`, `return.picked_up`, `return.qc_passed`, `refund.sent`, `promise.breached`, `cod.remitted`, `settlement.completed`, `grievance.received`, `policy.accepted`, `consent.changed`. Each event carries ID, timestamp, actor and version.

---

## Appendix B — Phase Snapshot

| Area | Phase |
|---|---|
| Storefront (shops and maker stories, search, product page, cart, checkout with delivery options, orders, returns, reviews, help, privacy centre) | Launch |
| Seller panel (assisted KYC, segments, listings with stock types and customisation, photo/voice-to-listing, capacity, pricing helper, calculator, orders, delivery mode, deposit and COD account, returns, weekly payouts, appeals, staff) | Launch |
| Admin panel (A1 to A14 equivalents, delivery exceptions desk, category waves, seller success console, compliance centre, trust engine, finance with receivables and deposits, fraud rules) | Launch |
| Delivery: SELF, HYPERLOCAL (Porter, Shadowfax), PICKUP | Launch |
| WhatsApp alerts, Accept/Reject, confirmations | Launch |
| AI (assistant, review summary, NL search), wallet, rewards, customer apps, packaged food | Wave 1 |
| Ads, visual search, personalisation, perishables | Wave 2 |
| Courier shipping, NDR, courier COD remittance | All-India |
| Second city, membership, B2B, ONDC, gated categories | Later |
| Own riders, rider app, hubs | Not planned |

## Appendix C — Glossary

**AWB:** courier tracking number. **COD:** cash on delivery. **COD receivable:** what a seller owes Korza after collecting COD cash themselves. **Enrolment number:** GST ID for an unregistered seller selling through an e-commerce operator. **HYPERLOCAL / SELF / PICKUP / COURIER:** the four delivery modes. **Made-to-order:** made after the order, with a lead time. **Udyam:** MSME registration number. **DLT:** TRAI's registry for business SMS. **GSP:** GST Suvidha Provider (API access to GST systems). **HSN:** product tax classification code. **IRN:** e-invoice reference number. **MDR:** merchant discount rate (gateway fee). **NCH:** National Consumer Helpline. **NDR:** non-delivery report (failed attempt). **PA:** payment aggregator. **PITR:** point-in-time recovery. **PPI:** prepaid payment instrument. **RLS:** row-level security. **RPC:** Postgres function called from the client. **RTO:** return to origin. **TCS/TDS:** tax collected/deducted at source.

## Appendix D — References

- Earlier docs: Role Research; Module Specification and System Design; Competitive Feature Strategy Parts 1 and 2.
- `01-platform-requirements-baseline.md`, `02-tech-research.md` (vendor sources and verification backlog), `04-local-maker-model-analysis.md` (local seller model, delivery modes, money flows, strategy, sources).
- Doctylia PRD (structure and Supabase conventions).
- Supabase docs: [Send SMS hook](https://supabase.com/docs/guides/auth/auth-hooks/send-sms-hook), [custom access-token hook](https://supabase.com/docs/guides/auth/auth-hooks/custom-access-token-hook), [Edge Function limits](https://supabase.com/docs/guides/functions/limits), [regions](https://supabase.com/docs/guides/platform/regions), [connection pooling](https://supabase.com/docs/guides/database/connecting-to-postgres/pooling-and-limits), [pg_cron](https://supabase.com/docs/guides/cron/quickstart), [pg_partman](https://supabase.com/docs/guides/database/extensions/pg_partman).
- Reference marketplace engines reviewed: [Mercur](https://github.com/mercurjs/mercur) (Medusa-based; free core pays sellers via Stripe Connect, vendor KYC in the paid edition), Bagisto, Vendure. None covers Indian GST, COD, UPI or couriers.
- PRD structure references: [Simtech sample marketplace requirements](https://simtechdev.com/wp-content/uploads/2025/12/Sample-Requirements-Document-for-Marketplace-Development.pdf), [Elogic ecommerce requirements guide](https://elogic.co/blog/how-to-write-an-ecommerce-website-requirements-specification-document-tips-tricks-and-best-practices).

This PRD should be updated when the client decides the Section 11 items, when vendor answers arrive, and when each phase ships.
