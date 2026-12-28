# Korzapp — Feature List by Role

**Project:** Korza, a local multi-vendor marketplace for India
**Document purpose:** a complete, role-wise inventory of everything built so far, for client review and billing.
**Source:** the code in `apps/`, `packages/`, `supabase/` and the project documents in `docs/` (checked 2026-12-28).

**Launch scope confirmed by the owner (2026-12-21):** one launch city, **Kota, Rajasthan**, plus its surrounding pincodes, then all-India shipping later. Seller onboarding now enforces this (the business-details form and the server both refuse a state other than Rajasthan / a city other than Kota). The 3–4 hero categories for launch are still `[TBD — confirm with client]`.

---

## 0. How to read this document

### Status legend

| Mark | Meaning |
|---|---|
| ✅ | Built and covered by automated tests. Works against the development database. |
| 🟡 | Built, but it runs on a **sandbox or mock** (payments, SMS, rider partner, courier partner), or it is **switched off until the client approves a setting** (a config row). The code is done; a client or third-party input is still needed to turn it on. |
| ⛔ | **Not built.** Listed so the client can see the boundary of the work. |

### Where each role lives

| Role | Who they are | Where the features live |
|---|---|---|
| **1. Customer** | The shopper | Storefront web app, `apps/storefront` (Next.js; English and Hindi) |
| **2. Seller** | A shop owner or the owner's staff | Seller app, `apps/seller` (mobile-first web app / PWA; English and Hindi) |
| **3. Admin (Staff)** | Korza's own team (ops, finance, moderators, support, compliance, field agents, super admin) | Admin app, `apps/admin` (desktop web app, two-factor sign-in) |
| **4. Delivery** | The seller's delivery agent, plus the rider/courier side of delivery | A restricted view inside the seller app, plus the "Delivery exceptions" desk in admin, plus the rider- and courier-partner integration in the worker |
| **5. Platform (shared)** | Not a person, the engine behind all four roles | `supabase/` (database, 280+ migrations, Edge Functions), `apps/worker` (background jobs), `packages/*` |

> The client's note says four roles: storefront, seller, admin and delivery. This document follows that. Section 5 covers the shared platform, because many features (money, search, notifications, privacy) serve all four roles and cannot be attributed to just one.

### Size of the work, in numbers

| Item | Count |
|---|---|
| Database migrations | 222 files (numbered `0001` to `0283`; some numbers were renumbered or merged along the way) |
| Database test files (pgTAP) | 195 files, well over 3,000 assertions |
| Unit / component test files (TypeScript) | about 278 files |
| Browser end-to-end specs (Playwright) | 42 specs (buying, search, reviews, returns, bulk upload, accessibility and more) |
| Customer storefront pages | about 36 routes |
| Seller app screens | about 37 routes |
| Admin app screens | about 50 routes |
| Edge Functions | 18 folders (12 deployed or written with code; 6 are placeholders, see §5.4) |
| Languages | English and Hindi across all three apps |

### A brand and redesign pass (2026-12-21 to 2026-12-28)

Separate from any single database change, every app went through a visual and usability pass to the "Korzapp" brand: a shared UI foundation (`packages/ui`), a consistent page frame and loading/empty/error/forbidden states on every desk, shared form controls with feedback shown next to the button that caused it, status chips and small state machines (settlement requests, tickets, reviews, COD), role-aware navigation, and a light/dark/"same as this device" theme switch in admin (light by default). The seller app's Dashboard, Orders, Products, Payments, Earnings, Delivery settings, Returns, Coupons, Store profile, Verified Maker and the More hub were each redesigned to one consistent look; the admin Listing Review (moderation) screen became a two-column desktop workspace; the seller product page became a wider two-column layout with a mobile progress bar. First-load JavaScript on the storefront's home, category, search and shop pages is now under 170 KB; a real HTTP 404 was added for an unknown shop, product or category; an automated accessibility suite runs across all three signed-in apps (contrast, tap-target size, focus and tab order). This pass touched almost every screen named below but changed no business rule; it is called out here once instead of on every row.

---

# 1. CUSTOMER (Storefront)

App: `apps/storefront`. Mobile-first, English and Hindi, installable as a PWA.

## 1.1 Sign-in and identity

| # | Feature | What it does | Where |
|---|---|---|---|
| 1.1.1 | Phone-number OTP login | Sign in with a mobile number and a one-time code. No passwords. | `/login`, `features/auth` |
| 1.1.2 | Login role gate | A signed-in user is routed to the right app for their role. | storefront + `auth-custom-claims` Edge Function |
| 1.1.3 | 🟡 Real SMS delivery | OTP works on a sandbox SMS provider (test numbers, fixed code). Real SMS waits on DLT registration and the MSG91 keys. | `auth-send-sms` Edge Function |
| 1.1.4 | Sign-out and session handling | Secure cookie session, server-side checks. | `features/auth` |
| 1.1.5 | Header shows the sign-in state | "Sign in" link, or an account menu with Orders and Sign out, once signed in. | header |

## 1.2 Home page

| # | Feature | What it does | Where |
|---|---|---|---|
| 1.2.1 | Home banners | Banner strip managed from the admin CMS, with responsive image copies (640/1280 px) and an instant refresh after a save. An empty or failed CMS read renders nothing. | `/`, `features/home-cms` |
| 1.2.2 | Curated collections and "Deals" rails | Ordered product lists (a collection can be labelled Deals), with a "See all" link into a full collection page. | `/`, `features/home-cms` |
| 1.2.3 | Recently viewed rail | Shows the customer's last viewed products (signed in only), with one-button Clear history. | `/`, `features/recently-viewed` |
| 1.2.4 | Language switch | English / Hindi toggle in the header. | `features/catalog/language-switch.tsx` |
| 1.2.5 | Site notice banner | A maintenance or notice banner that staff can switch on; also shown on the sign-in page. | `features/site-notice` |
| 1.2.6 | Header pincode | Shows "Deliver to {pincode}" or "Add pincode" on every shop page. | `features/search/header-pincode.tsx` |

## 1.3 Browse and search

| # | Feature | What it does | Where |
|---|---|---|---|
| 1.3.1 | Category pages | Product lists per category with sort and paging. | `/c/[slug]` |
| 1.3.2 | Search box with autocomplete | Type-ahead suggestions in the header. | `features/search/search-box.tsx` |
| 1.3.3 | Full search page | Results with filters, sorting and keyset paging (no page-skipping glitches). | `/search` |
| 1.3.4 | Hinglish and Hindi search | The query is normalised across Latin, Hinglish and Devanagari spellings (for example "pital" and "पीतल"). | database `search` schema |
| 1.3.5 | Hybrid ranking | Full-text plus fuzzy (trigram) matching, merged by reciprocal rank fusion. | database `search` schema |
| 1.3.6 | Hindi synonyms | About 160 synonym rows (dry fruits, household words, materials, clothing, jewellery, puja, colours, phrases). Measured on a 354-query test set: quality score (NDCG@10) rose from 0.74 to 0.92 and zero-result searches fell from 5.4% to 0%. | migrations `0154`, `0155` |
| 1.3.7 | Filters | Price, category, rating (1 to 4 stars and up), brand (shown only when brands exist), **diet, gender and material** (from the category attribute data, now also on category and shop pages, not just search), "deliverable to my pincode only". | `features/search/filter-panel.tsx`, migrations `0283`, `0285` |
| 1.3.8 | Sort options | Relevance, price, newest, rating. | `/search` |
| 1.3.9 | Spelling help and zero-result help | On an empty result: corrected spellings, "this query finds N products without your filters", or category links. | `features/search/search-help.tsx` |
| 1.3.10 | Pincode delivery labels | Each product card says whether the shop delivers to the visitor's pincode (cookie or default address). Informs only, never blocks. | cards, category, shop, wishlist pages |
| 1.3.11 | Verified Maker mark on cards | A badge on cards from one batched read per list. Dark until staff approve a maker. | `features/catalog/card-marks.ts` |
| 1.3.12 | Star ratings on cards | Shown only for products with published reviews. | `features/catalog/rated-product-list.tsx` |
| 1.3.13 | "How we rank" page | Public explanation of ranking (legal requirement), en and hi. Text is a draft until the client and counsel approve it. | `/how-we-rank` |
| 1.3.14 | 🟡 Relevance reranking | Four ranking signals (stock, rating, recency, delivery) are built; weights are client-approved settings and **none is set yet**, so ranking is relevance only. | migration `0142` |
| 1.3.15 | ⛔ Vector / AI search, "did you mean" beyond spelling help | Decision written; not built (Wave 1). | PRD |

## 1.4 Product page

| # | Feature | What it does | Where |
|---|---|---|---|
| 1.4.1 | Gallery with responsive images | Photos served in 640 px, 1280 px and original sizes (`srcset`). Image bytes were cut by 74 to 90 percent in tests. | `/p/[slug]`, migration `0117` |
| 1.4.2 | Price, variants and stock | Variant (SKU) picker, live price, in-stock state. | `/p/[slug]` |
| 1.4.3 | Prior-price line | Shows the earlier price (reads the real price history, a legal need for "dark pattern" compliance). | migration `0069` |
| 1.4.4 | Delivery section | Which delivery modes the shop offers and its fee, and whether it delivers to the visitor's pincode, with a pincode box. | `features/search/product-delivery.tsx`, migration `0222` |
| 1.4.5 | Return terms block | Return policy positions (window shows as "to be confirmed" until the client decides). | `/p/[slug]` |
| 1.4.6 | Product details section | Every category attribute the seller filled in (veg mark, flavour, material, fabric, gender and more), with Hindi labels and Hindi words for the choices; the shop's verified FSSAI number for packaged food. | `features/catalog/product-attributes.ts`, migrations `0276`–`0280` |
| 1.4.7 | Seller name link and shop rating | Links to the shop page; shows the shop's rating. | `/p/[slug]`, migration `0223` |
| 1.4.8 | Customisation fields | Seller-defined text and choice fields (for example "name to engrave"); price delta added live; frozen on the order. Prepaid only. | migration `0083`, `features/cart/customisation.ts` |
| 1.4.9 | Reviews and ratings | Rating summary, written reviews, seller replies, helpful votes. | `features/reviews`, migration `0225` |
| 1.4.10 | Questions and answers | Ask the seller a question; the seller answers publicly. | `features/reviews` |
| 1.4.11 | Wishlist heart | Add or remove from wishlist. | cards and product page |
| 1.4.12 | "You also looked at" rail | Recently-viewed products near the product. | `features/recently-viewed` |
| 1.4.13 | Add to cart and Buy now | Works without signing in (see guest cart); Buy now adds to the existing cart and goes straight to checkout. | `features/cart/add-to-cart-panel.tsx` |
| 1.4.14 | ⛔ Promise delivery date | Not built; the fee is shown, the date is not. | backlog |

## 1.5 Shop (seller storefront) page

| # | Feature | What it does | Where |
|---|---|---|---|
| 1.5.1 | Public shop page | Logo, name, city, Verified Maker badge, maker story, rating, pickup hours, product grid with sort and paging. | `/shop/[slug]`, migration `0234` |
| 1.5.2 | Privacy by design | Never shows the grievance contact, seller ID or street address; unknown and hidden shops give the same real "not found" (HTTP 404). | migration `0100` |
| 1.5.3 | "Report this shop" link | Opens the grievance form pre-filled. | `/shop/[slug]` → `/grievance` |
| 1.5.4 | SEO rules | Shops with no products are noindex; sitemap lists shops that have products; a real 404 for an unknown shop, product or category. | `lib/seo.ts` |

## 1.6 Cart

| # | Feature | What it does | Where |
|---|---|---|---|
| 1.6.1 | Guest cart | Add to cart without signing in. Server-side guest cart with limits (lines, retention, create rate). | `/cart`, migration `0054`, `0058` |
| 1.6.2 | Cart merge after login | The guest cart merges into the account cart after OTP, with a notice. | `features/cart/guest-merge.ts`, `merge-notice.tsx` |
| 1.6.3 | Quantity change, remove, line totals | Standard cart editing. | `/cart` |
| 1.6.4 | Coupon box | Enter a coupon code in cart and checkout; shows the discount. | `features/cart/coupon-box.tsx` |
| 1.6.5 | Customisation values in the cart | Shows chosen engraving or option and its price delta. | cart |
| 1.6.6 | Coupon rate-limit protection | Code-guessing is rate limited (signed in and guest). | migration `0164` |
| 1.6.7 | Cart warnings | Plain-language notice when a shop's category was switched off or its home delivery is paused for the day. | migration `0224` |

## 1.7 Checkout and payment

| # | Feature | What it does | Where |
|---|---|---|---|
| 1.7.1 | Address step | Pick or add an address (state list, pincode). | `/checkout`, `address-section.tsx` |
| 1.7.2 | "Pin my delivery spot" | Optional GPS pin from the browser. Skippable. Evidence only for delivery. | `address-pin.ts`, migration `0091` |
| 1.7.3 | Delivery step per shop | For each shop in the cart: choose the delivery mode (seller's own delivery, store pickup, rider or courier where offered), see why a shop cannot deliver, choose a delivery slot. | `delivery-panel.tsx`, migration `0109` |
| 1.7.4 | Delivery fee at checkout | The seller's delivery fee (zone fee, flat fee, free-above rule) is added to the total. Fee is 0 today because no seller has set one. | migration `0118` |
| 1.7.5 | Rider delivery option | Offered only when every switch and partner condition is met. Fee = partner's quote plus buffer, capped. COD refused for rider delivery. Nothing is offered today. | migration `0173` |
| 1.7.6 | 🟡 Courier delivery option | Offered only when the cart's weight is known and the route is serviceable on the mock courier; COD refused. **Built on a mock courier only; nothing is offered until the dev seed is run.** | migration `0211` |
| 1.7.7 | Cash on Delivery (COD) | Place an order and pay on delivery. | `place_order` RPC, `/checkout` |
| 1.7.8 | 🟡 Prepaid (online) payment | Full flow exists but runs on a **dev-only mock payment provider**. The Razorpay pay page and callback are built; no real Razorpay call has been made. | `/pay/[orderId]`, `razorpay-pay-client.tsx` |
| 1.7.9 | Prepaid blocked message | Disables the online choice and names the shops that cannot take prepaid yet. | `prepaid-blocked.test.ts` |
| 1.7.10 | Order summary and coupon discount | Totals with item value, delivery, discount. | `/checkout` |
| 1.7.11 | Safe retries | Placing an order twice by accident does not double-charge or double-order (idempotent). | `place_order` |
| 1.7.12 | Kill switches | Staff can switch off checkout, COD, or prepaid; the storefront respects them. | migrations `0119`, `0120`, `0189` |
| 1.7.13 | ⛔ Real payment gateway live | Needs the client's payment partner approval (Razorpay chosen; see §5.2). | PHASES |

## 1.8 Orders and tracking

| # | Feature | What it does | Where |
|---|---|---|---|
| 1.8.1 | Orders list | All the customer's orders with status; each card names the first item with its photo. | `/orders` |
| 1.8.2 | Order detail | Items, address, payment state, shipments per shop, "what happens next" line. | `/orders/[id]` |
| 1.8.3 | Order timeline | Step-by-step history shown by delivery stage, not a generic "Confirmed" (placed, accepted, packed, dispatched, delivered). | `order-timeline.tsx`, migration `0059` |
| 1.8.4 | Delivery code | A 6-digit code shown to the customer to give the delivery person at the door. Never sent in a message. | `delivery-codes.tsx`, migration `0071` |
| 1.8.5 | Rider tracking block | Shows rider name (first name only), stage and times for rider deliveries. | `rider-tracking-view.tsx` |
| 1.8.6 | 🟡 Courier NDR block | When a courier delivery attempt fails, the customer answers a question (no free text) about what to do next. Mock courier only. | migration `0212` |
| 1.8.7 | Change address before dispatch | One address change allowed before the order is dispatched. | `change-address.tsx` |
| 1.8.8 | Cancel order | Cancel before dispatch; stock and money are released/refunded. | `cancel-order.tsx` |
| 1.8.9 | Pay now | Pay an order that is waiting for payment. | `pay-now.tsx` |
| 1.8.10 | Refund status | Shows refund progress with auto-refresh. | `refund-auto-refresh.tsx` |
| 1.8.11 | Buy again | One-click reorder from the orders list or order page (single or whole order). | `buy-again-*.tsx` |
| 1.8.12 | Printable invoice | Gapless-numbered invoice for the order, with the full delivery address and a translated delivery-charge line. (GST is a placeholder of 0 until the CA confirms the rules.) | `/orders/[id]/invoice` |
| 1.8.13 | Customisation shown on the order | Chosen values and price deltas. | order pages |
| 1.8.14 | Slot shown on the order | The delivery slot the customer chose. | order pages |
| 1.8.15 | In-app inbox | Order-related notices collected in one inbox, with mark-as-read. | `/account/inbox`, migration `0220` |

## 1.9 Returns

| # | Feature | What it does | Where |
|---|---|---|---|
| 1.9.1 | 🟡 Ask for a return | Pick items and quantities of a delivered shipment, give a reason, upload photos, choose pickup or drop-off. **Off until the client approves the return window and reason codes.** | `features/returns`, migration `0121` |
| 1.9.2 | Return status page | Follows the return through seller decision, pickup code, quality check and refund. | `/account/returns/[id]` |
| 1.9.3 | Return list | All the customer's returns. | `/account/returns` |
| 1.9.4 | Cancel a return request | Withdraw before pickup. | `cancel-return.tsx` |
| 1.9.5 | Pickup code and handover | Customer shows a code to the pickup person; proof of handover recorded. | migration `0132` |
| 1.9.6 | Refund with credit note | Refund computed per line with exact rounding; a zero-tax credit note is created and can be viewed from the order. | migrations `0133`, `0134`, `0221` |
| 1.9.7 | Public returns policy page | Plain, neutral wording on what a return needs. | `/returns` |
| 1.9.8 | ⛔ COD returns | Written plan only; answers "manual required". | `docs/RETURNS-COD-PLAN.md` |

## 1.10 Account, privacy and notifications

| # | Feature | What it does | Where |
|---|---|---|---|
| 1.10.1 | Account home | Profile and links to account areas. | `/account` |
| 1.10.2 | Address book | Add, edit, delete, set default; optional delivery pin. | `/account/addresses` |
| 1.10.3 | Wishlist | Saved products; move to cart (single or bulk) and remove. Signed-in only. | `/account/wishlist` |
| 1.10.4 | Privacy centre | Consent ledger, **export my data** (a file prepared by the worker), **erase my account** with a cooling-off period. | `/account/privacy`, migration `0064` |
| 1.10.5 | Message preferences | Choose which messages and channels (SMS, WhatsApp) the customer receives. | `/account/notifications` |
| 1.10.6 | Recently viewed: clear history | One button. | home rail |
| 1.10.7 | Data export covers everything | Orders, addresses, reviews, wishlist, browsing, returns, credit notes, rider and courier deliveries, consent, staff access history. | export function |

## 1.11 Help, support and legal

| # | Feature | What it does | Where |
|---|---|---|---|
| 1.11.1 | Help centre and FAQs | Staff-edited, versioned FAQs and legal pages. | `/help` |
| 1.11.2 | Raise a support ticket | From the help page or an order page; follow the thread, reply, and attach up to 3 pictures on the first message. | `/help/new`, `/help/tickets/[id]`, migration `0226` |
| 1.11.3 | Grievance form | Statutory grievance with tracking number; rate limited. | `/grievance` |
| 1.11.4 | Grievance status check | Track a grievance by number. | `/grievance/status` |
| 1.11.5 | Footer landmark | Terms, Privacy, Returns, Shipping, Grievance officer, How we rank, Contact, About, in en and hi, on every page. | footer |
| 1.11.6 | Policy pages | Terms, Privacy, Shipping, Returns, About, Contact, Grievance redressal policy. **Publishing system and pages are built; the legal text is written only where noted.** Staff publish versioned text through the admin Content desk, a different person per publish. | `/terms`, `/privacy`, `/shipping`, `/returns`, `/about`, `/contact`, `/grievance`, migration `0207` |

## 1.12 Quality: speed, access, SEO, PWA

| # | Feature | What it does |
|---|---|---|
| 1.12.1 | Korzapp brand and redesign | The storefront was restyled to the Korzapp brand (teal tokens): header, home, search and category, product page, cart and checkout. |
| 1.12.2 | Speed pass | First-load JavaScript is now under 170 KB on home, category, search and shop; i18n messages are precompiled (no ICU parsing in the browser); the review and Q&A forms load only on first use. |
| 1.12.3 | Accessibility | Automated axe checks in English and Hindi at 360 px width on static and catalog pages, plus a signed-in accessibility suite across cart, checkout and account pages (contrast, tap-target size, focus order). |
| 1.12.4 | SEO | `sitemap.xml`, `robots.txt`, canonical links, English/Hindi alternate links, Open Graph and Twitter cards, Organization / WebSite / Breadcrumb structured data, and a real HTTP 404 for an unknown shop, product or category. |
| 1.12.5 | PWA | Installable on a phone, install banner, service worker rules. |
| 1.12.6 | Hindi-first checkout | Whole COD purchase tested in Hindi. |
| 1.12.7 | Performance budgets in CI | Report-only first-load size and Lighthouse budgets. |

---

# 2. SELLER (Seller app)

App: `apps/seller`. Mobile-first with a bottom bar (Home, Orders, Products, Payments, More — Deliveries instead of Products/Payments for a delivery-agent-only sign-in). English and Hindi.

## 2.1 Sign-in, onboarding and KYC

| # | Feature | What it does | Where |
|---|---|---|---|
| 2.1.1 | Phone-OTP login | Same login as customers; role-gated to seller roles. | `/login` |
| 2.1.2 | Self-serve "Create your store" | Any signed-in number can start a seller application and becomes the owner. | `/onboarding` |
| 2.1.3 | Launch-city restriction | The business-details form (and the server) now accept only Rajasthan as the state and Kota as the city, matching the client's confirmed launch city. | migration `0275` |
| 2.1.4 | Five-step application | **Business details**, **Bank account** (typed twice, encrypted before it leaves the browser's request), **Pickup address**, **Documents** (upload), **Consent and submit**, with a step indicator, Back/Continue, "Save and continue" on a phone, and resume at the first unfinished step. | `/onboarding/status` |
| 2.1.5 | Encrypted PAN and bank | PAN and bank numbers are stored as ciphertext (envelope encryption); only last four digits are shown. Dev key only until the client sets up KMS. | `encrypt-kyc-field` Edge Function |
| 2.1.6 | Document upload | Private bucket; documents are viewable by staff only through short-lived signed links. | `kyc-documents` bucket |
| 2.1.7 | Application status page | Shows the review state and what staff asked for ("more information needed"). | `/onboarding/status` |
| 2.1.8 | Staff-assisted onboarding | A field agent can create the seller account on the seller's behalf, from an admin screen built for the purpose. | `create-seller-auth-user` Edge Function, admin `/sellers/new` |
| 2.1.9 | 🟡 Real KYC verification partners | Only manual staff review exists; no automatic PAN/GST/bank checks. | adapters (stubs) |

## 2.2 Dashboard

| # | Feature | What it does | Where |
|---|---|---|---|
| 2.2.1 | Home dashboard | Today's numbers, orders waiting, quick links; redesigned to the Korzapp brand. | `/` |
| 2.2.2 | Sales trend charts | Lazy-loaded charts of sales over time. | `features/dashboard/trend` |
| 2.2.3 | Notification bell | In-app notifications for new orders, review, return, coupon and approval decisions. | `/notifications`, migration `0070` |

## 2.3 Products and catalog

| # | Feature | What it does | Where |
|---|---|---|---|
| 2.3.1 | Product list | Search, status filters, thumbnails. | `/products` |
| 2.3.2 | Create / edit a product | Title, description, category, HSN, brand, and the **category-specific attribute fields** the client set up for each category (required ones block submit); a wider two-column layout with a mobile progress bar that jumps back to Publish. | `/products/new`, `/products/$productId` |
| 2.3.3 | Category tree and attributes | 44 categories in a client-reviewed tree (18 top-level groups, jewellery alone has 8 sub-categories), with close to 200 attribute rows: diet/veg mark, flavour, material, fabric, gender, net quantity, shelf life, manufacturer details, warranty, box contents and more, each with an example placeholder and a Hindi label and Hindi choice words. | seed + migrations `0276`–`0283` |
| 2.3.4 | Variants (SKUs) | Several sizes/colours per product, each with price, stock, and now size/pack, colour and a free-text option, parcel dimensions, and a barcode. | `sku-section.tsx` |
| 2.3.5 | Price and stock editing | Change price; set stock; made-to-order lead time and daily capacity; low-stock alerts and auto-pause at zero; private cost price and an estimated profit shown only to the seller. | migrations `0230`, `0231`, `0237` |
| 2.3.6 | Product photos | Upload several, reorder, set main, replace, remove. The browser makes 640 and 1280 px copies. A photo is required to submit. | `image-section.tsx` |
| 2.3.7 | Send for review | Product goes to the moderation queue before it is live. | product detail |
| 2.3.8 | Pause, resume, archive | A resumed product goes back through review (a bypass was fixed in `0079`); a 2-minute "Undo" on a pause or archive puts the product back exactly as it was, only if nothing else changed it meanwhile. | product detail, migration `0284` |
| 2.3.9 | Delete a never-used draft | Hard delete only for a draft/rejected product with no orders or stock. | migration `0081` |
| 2.3.10 | Bulk upload (CSV) | Sheet with row checks (including names already used in the shop, overlong descriptions and the pickup address), error report, Stop button, sample sheet, brand and barcode columns; creates drafts through the normal rules. About 0.8 s per row. | `/products/import` |
| 2.3.11 | Brand picker | Pick a brand or add "my brand" (private, unverified, capped per seller); rename or delete a brand that is still only the seller's own. | `brand-picker.tsx`, migrations `0177`, `0235` |
| 2.3.12 | Customisation fields | Define text or choice fields per product with optional price delta. Limits are developer defaults. | `customisation-section.tsx` |
| 2.3.13 | Commission line and take-home | Shows the commission rate in force and what the seller keeps. | `commission-line.tsx` |
| 2.3.14 | Request a lower commission rate | Owner requests a lower product rate; staff decide. | `rate-request-form.tsx`, migration `0131` |
| 2.3.15 | Shop licences | The owner enters the shop's FSSAI number (needed before a packaged-food category can be submitted) from one screen; staff verify it. | `/settings/licences`, migration `0279` |
| 2.3.16 | ⛔ Photo quality checks | Not built. | backlog |

## 2.4 Orders and fulfilment

| # | Feature | What it does | Where |
|---|---|---|---|
| 2.4.1 | Orders list | Status filters, order cards. | `/orders` |
| 2.4.2 | Order detail | Items, customer delivery address, payment mode, COD cash to collect, slot, customisation, delivery fee, expected delivery window. | `/orders/$shipmentId`, migration `0236` |
| 2.4.3 | Accept / reject order | With a reason when rejecting. | order actions |
| 2.4.4 | Production steps | Start production, mark ready (made-to-order items). | order actions |
| 2.4.5 | Pack and send panel | Pack photo proof (private bucket), mark packed, dispatch for own delivery, store pickup or courier. | `fulfilment-panel.tsx` |
| 2.4.6 | Delivery confirmation | Seller enters the customer's 6-digit code at the door; GPS and optional photo recorded as evidence; wrong codes lock after tries. | `delivery-confirm.tsx`, migrations `0071`, `0088`, `0091` |
| 2.4.7 | Report delivery failed / retry | If delivery fails, report it and retry. | order actions |
| 2.4.8 | Invoice view and shipping label | Printable invoice for each shipment; a printable courier label. | `/invoices/$shipmentId`, `/labels/$shipmentId` |
| 2.4.9 | Rider booking panel | Watch a rider booking, cancel, rebook (when rider delivery is switched on). | `rider-booking.tsx` |
| 2.4.10 | 🟡 Rider (HYPERLOCAL) delivery | Whole chain is built and proven on a **mock rider partner**. Porter / Shadowfax real calls are not written (their contract is needed). | migrations `0171` to `0199` |
| 2.4.11 | 🟡 Courier delivery | Seller sees the waybill and a printable label for a courier shipment, plus test buttons to walk it through its stages. **Built end to end on a mock courier only.** The real Shiprocket adapter is not written (every wire field is a placeholder); nothing is offered to a customer until the dev seed is run. | migrations `0211`–`0213` |

## 2.5 Delivery settings

| # | Feature | What it does | Where |
|---|---|---|---|
| 2.5.1 | Delivery modes | Switch own delivery and store pickup on or off. | `/settings/delivery` |
| 2.5.2 | Flat fee and free-above amount | Delivery charge rules (capped by a client setting if one exists). | migration `0061` |
| 2.5.3 | Pincode zones | Up to 20 zones with a pincode list and a per-zone fee. | migration `0082` |
| 2.5.4 | Cut-off time and slots | A cut-off time and up to 6 delivery slots, plus pickup hours for Store pickup. | migrations `0082`, `0234` |
| 2.5.5 | Holiday mode | Pause all deliveries for a shop over a date range. | migration `0233` |
| 2.5.6 | Sticky save bar | Shown only once the delivery settings form has unsaved changes. | delivery settings screen |
| 2.5.7 | ⛔ Zones on a map, distance bands | Not built. | backlog |

## 2.6 Money

| # | Feature | What it does | Where |
|---|---|---|---|
| 2.6.1 | Earnings view | Read-only earnings, estimated commission, per order; a performance page over the shop's own orders. | `/earnings`, `/performance`, migration `0232` |
| 2.6.2 | Payments screen | Balance, statement (with a CSV download and "Question this line" into a prefilled support ticket), settlement request (shown right under the balance on a phone), COD cash account, security deposit. | `/payments` |
| 2.6.3 | Bank change after approval | New account stays pending until a finance checker verifies it. | migration `0080` |
| 2.6.4 | Payout proof and audit history | Seller sees activity history. | payments tabs |
| 2.6.5 | Route-managed sellers | Explains held funds for sellers on the future split-payment model. | migration `0189` |
| 2.6.6 | 🟡 Automated payout | **Not built.** Every transfer is recorded by hand with its UTR reference (maker and checker are different people). A "test payout" button exists on the dev project only, gated behind a dev marker. | PHASES, migration `0214` |

## 2.7 Shop profile and trust

| # | Feature | What it does | Where |
|---|---|---|---|
| 2.7.1 | Store profile | Shop name, logo upload, description, maker story, city, pickup hours. | `/settings/store`, migration `0234` |
| 2.7.2 | Verified Maker request | Apply for the badge with photos, workshop point, video link. Staff review; badge expires and renews. | `/settings/maker` |
| 2.7.3 | Commission requests | Pending and past rate requests. | `/settings/commission` |
| 2.7.4 | Message preferences | Which notices the seller receives. | `/settings/messages` |
| 2.7.5 | Seller agreement | Read-only view of the agreement text under More. | More hub |

## 2.8 Reviews, Q&A, returns, support, coupons

| # | Feature | What it does | Where |
|---|---|---|---|
| 2.8.1 | Reviews | See customer reviews; reply once. | `/reviews` |
| 2.8.2 | Q&A | Answer customer questions; the seller's own screen now also shows published answers under each question. | `/reviews`, migration `0272` |
| 2.8.3 | Returns inbox | See return requests; accept or reject with a reason; confirm handover; quality check with restock; ask a rider for pickup (when enabled). | `/returns`, `/returns/$returnId` |
| 2.8.4 | Support tickets | Raise a ticket to Korza staff and reply. | `/support` |
| 2.8.5 | Shop coupons | Owner creates percentage or amount coupons: draft, submit, withdraw, pause, resume, end, duplicate, delete; a category and product picker to scope one; see redemptions. Needs staff approval unless the client enables self-serve. | `/coupons` |
| 2.8.6 | Notifications | Bell and full list (new order, review, return, coupon decision, maker status). | `/notifications` |

## 2.9 Seller-side quality

| # | Feature | What it does |
|---|---|---|
| 2.9.1 | Korzapp brand and redesign | Products, Payments, Earnings, Delivery settings, Returns, Coupons, Store profile, Verified Maker and More were each redesigned to one consistent dashboard look, with shared form controls and feedback shown by the button that caused it. |
| 2.9.2 | PWA | Installable; offline rules; mobile bottom navigation (role-aware: a delivery-agent sign-in sees a Deliveries tab instead of Products and Payments). |
| 2.9.3 | Hindi interface | Full Hindi strings with a glossary. Native-speaker review still pending. |
| 2.9.4 | Accessibility | Automated axe tests across seller screens, including a signed-in suite checking contrast, tap-target size and focus order. |

---

# 3. ADMIN (Staff app)

App: `apps/admin`. Sign-in uses phone OTP **plus a second factor (authenticator app)**. Every sensitive action needs a permission key that is checked on the server, not just hidden in the menu. Light theme by default, with a switch to dark or to following the device.

## 3.1 Staff roles in the system (draft names; the client confirms the role matrix)

`super_admin`, `ops_admin`, `catalog_moderator`, `finance_maker`, `finance_checker`, `support_agent`, `compliance_officer`, `field_agent`.

## 3.2 Access and security

| # | Feature | What it does | Where |
|---|---|---|---|
| 3.2.1 | Two-factor sign-in | Enrol and verify an authenticator; enforced server-side. | `/mfa/enroll`, `/mfa/verify`, migration `0040` |
| 3.2.2 | Staff access management | Request a grant (exact phone), second person approves, invited person activates within 3 days, suspend, restore, remove; last super admin is protected. | `/admin-users`, migration `0112` |
| 3.2.3 | Role and permission matrix | Read-only view of the draft matrix. | `/admin-users` |
| 3.2.4 | Audit log | Search of who did what. | `/audit` |
| 3.2.5 | Permission-aware menu | Menu groups and entries show only what the person may use; one consistent name for each desk across the side nav, its heading and its dashboard tile. | `nav-config.ts` |
| 3.2.6 | Theme switch | Light by default; one header button cycles light, dark, and "same as this device". | `features/shell/theme.tsx` |

## 3.3 Overview and reports

| # | Feature | What it does | Where |
|---|---|---|---|
| 3.3.1 | Dashboard | Queue counts, an operations trend chart, and home cards for support, grievances, payout requests and maker requests waiting on staff. | `/` |
| 3.3.2 | Reports | Orders, supply and service reports over three windows (IST, April financial year), CSV export, "no data yet" instead of zeros. | `/reports`, migration `0125` |

## 3.4 Orders, returns and delivery

| # | Feature | What it does | Where |
|---|---|---|---|
| 3.4.1 | Orders list and detail | Search and filter, seller filter, order, shipment, payment, slot, delivery fee and timeline; real order overrides (cancel, fix the address, change the delivery mode) with a required reason and an audit row. | `/orders`, migrations `0208`, `0240` |
| 3.4.2 | Returns queue | Staff queue with overrule, claim decisions on failed checks, overdue-refund flag, seller filter. | `/returns`, migrations `0121`, `0135`, `0209` |
| 3.4.3 | Delivery exceptions desk | Two real conditions: delivery failed and delivery code locked; retry delivery; unlock code; staff can view the delivery-proof photo. | `/delivery-exceptions`, migrations `0107`, `0242` |
| 3.4.4 | Rider delivery section | Provider health, bookings, rebook, read-only settings, and a **switch-on checklist**. | `/delivery-exceptions`, migrations `0182`, `0191` |
| 3.4.5 | Return pickups by rider | Read-only pickup section on a return and a table in the rider desk; stuck-pickup alert. | migrations `0195`, `0198`, `0199` |
| 3.4.6 | 🟡 Courier delivery desk | A read-only view of courier shipments, waybills and NDR cases, inside the Delivery exceptions screen. **Mock courier only; no real Shiprocket account exists.** | migrations `0211`–`0213` |

## 3.5 Sellers, catalog and listings

| # | Feature | What it does | Where |
|---|---|---|---|
| 3.5.1 | Seller directory | Search, filters, status, counts, application and maker history; opening writes an audit row. Funnel panel (KYC submitted → approved → first listing → live → first sale). | `/sellers`, migrations `0111`, `0114` |
| 3.5.2 | Assisted onboarding | A field agent starts a seller application on the seller's behalf from an admin screen. | `/sellers/new` |
| 3.5.3 | Close or delete a seller | With reason and confirmation. | `/sellers/$sellerId`, migration `0176` |
| 3.5.4 | KYC queue and review | See details, bank, pickup address, each document in-page through a short-lived signed link, advisory pre-check ticks, then approve / reject / ask for information with confirmation. | `/kyc`, `/kyc/$sellerId`, migration `0243` |
| 3.5.5 | Verified Maker reviews | Queue, evidence viewer, approve, reject, revoke (maker-checker rules). | `/maker-verifications` |
| 3.5.6 | Listing moderation | A two-column desktop workspace: a photo showcase with full-size zoom, product and variant details on the left, the decision panel and shop licence checklist in a sticky right rail; approve, reject with reason, photo review. | `/moderation` |
| 3.5.7 | Catalog governance | Categories (44, in a client-reviewed tree with Hindi names and Hindi attribute labels/choices), attributes with a seller-form preview, HSN rates with a different-person approval, banned keywords and a staff takedown, duplicate-product flags, the per-seller licence checklist and FSSAI numbers, brand rename / merge / delete. | `/catalog-governance`, `/brands`, migrations `0128`, `0129`, `0185`, `0250`–`0257`, `0279`–`0282` |
| 3.5.8 | Catalog waves | Read-only counts and audit history by category. | `/catalog-waves` |
| 3.5.9 | Field-visit log | A field agent's own list of sellers and visit pages, separate from the general seller directory. | `/field-visits`, migrations `0244`, `0271` |

## 3.6 Money and pricing

| # | Feature | What it does | Where |
|---|---|---|---|
| 3.6.1 | Settlement queue | Approve, reject, mark processing, record payout with UTR; maker and checker must differ; a payout-mode switch and a shop's deposit history. | `/finance`, migrations `0073`, `0074` |
| 3.6.2 | COD remittance and reconcile | Record and reconcile COD cash. | `/finance` |
| 3.6.3 | Netting and security deposits | Manual bookkeeping with maker-checker. | `/finance` |
| 3.6.4 | Bank account check | Verify a seller's bank. | `/finance` |
| 3.6.5 | Payout proof upload | Attach proof to a payout. | migration `0080` |
| 3.6.6 | Finance audit history | Read-only history; a shop search by name for finance roles. | `/finance`, migration `0274` |
| 3.6.7 | Refunds tab | Record a manual refund (maker), confirm (different checker), release after float. | migration `0183` |
| 3.6.8 | Fees (commission engine) | Rate rows with category and price bands, maker-checker approval, notices for increases, guardrails, seller requests, bulk rate batches (cap 500). Every rate in force is still the 1% default. | `/fees`, migrations `0130`, `0131`, `0143` |
| 3.6.9 | Coupons desk | Create, edit a draft, start, second-person approval, pause, resume, end, copy, delete draft; redemptions and history; abuse-signals panel; seller coupons can be approved, rejected, paused (staff hold). | `/coupons`, migrations `0160` to `0164` |
| 3.6.10 | Linked accounts tab | Seller payment accounts for the Razorpay split model. | `/finance`, migration `0197` |
| 3.6.11 | Reconciliation, Disputes, Held and transfers, Alerts, Go-live tabs | Break lists, notes, dispute evidence pack, held transfers, unreadable-message alert, go-live readiness checks. **All run against the mock; no real Razorpay call has ever been made.** | `/finance`, migrations `0192` to `0205` |
| 3.6.12 | Platform config desk | A searchable, maker-checker view over every technical config value (caps, limits, defaults) instead of asking a developer to change one. | `/config`, migration `0241` |
| 3.6.13 | ⛔ Automated settlement run, GST on commission, TCS/TDS posting | Not built; waits on the CA's rules. | PHASES |

## 3.7 Customers, trust and compliance

| # | Feature | What it does | Where |
|---|---|---|---|
| 3.7.1 | Customers directory | Search by name prefix, number lookups (audited and rate limited); phone masked; no addresses, payment or review text shown. | `/customers`, migration `0127` |
| 3.7.2 | Trust and safety cases | Staff-opened case desk: exact phone lookup, flag, freeze COD, suspend reviews, lift, dismiss, note required. Enforced by database triggers. | `/trust`, migration `0206` |
| 3.7.3 | Grievance workbench | Queue and detail, acknowledge, investigate, resolve, reject, escalate, assign to a named colleague, scope pills, overdue clocks, recorded breaches, banner. | `/grievances`, migrations `0087`, `0099` |
| 3.7.4 | SLA breach recorder | A 5-minute job records statutory-clock breaches as insert-only evidence. | migration `0099` |
| 3.7.5 | Compliance desk | Overview counts, erasure and export requests (masked), consent counts, dark-pattern audit register with PDF reports (13 patterns). | `/compliance`, migration `0116` |
| 3.7.6 | Kill switches and flags | Switch off checkout, COD, prepaid, a shop's COD or self delivery, site notice; one person plus a required reason; version check; audit row. | `/flags`, migrations `0119`, `0120` |

## 3.8 Support, reviews and content

| # | Feature | What it does | Where |
|---|---|---|---|
| 3.8.1 | Support tickets | Queue, thread, internal notes, assign to me or a colleague, status, priority, seller filter; pictures on the first message, shown to seller and admin. | `/support`, migrations `0076`, `0086`, `0210`, `0270` |
| 3.8.2 | Reviews moderation | Publish or reject pending; reported reviews tab (keep or remove); remove a published review. | `/reviews`, migrations `0077`, `0106` |
| 3.8.3 | Content pages | Six legal pages, en and hi, versioned; a different person publishes. FAQs. | `/content`, migration `0207` |
| 3.8.4 | Home CMS | Banners (with responsive picture copies) and an instant storefront refresh after a save; collections with a product picker; order; activate; en/hi. | `/cms`, migrations `0092`, `0215`, `0218` |
| 3.8.5 | Search synonyms desk | List, add, edit, delete with a reason, tick as checked, preview how many products match, "try a search" box, CSV round trip with a review plan, restore a change from its history. | `/search-synonyms`, migrations `0181`, `0245` |
| 3.8.6 | Notifications desk | Read-only view of message jobs and logs (no message text). | `/notifications`, migration `0150` series |

---

# 4. DELIVERY

Delivery is spread over several places. This section gathers it in one list.

## 4.1 Delivery agent (a person employed by the seller)

The role `seller_delivery_agent` has a restricted view of the seller app: **no prices, no earnings, no products, no payments**.

| # | Feature | What it does | Where |
|---|---|---|---|
| 4.1.1 | Agent-only login and screens | The seller app detects "this user is only a delivery agent", shows a dedicated Deliveries tab in the bottom bar instead of Products and Payments, hides those screens, and shows a deliveries-only dashboard and a note under More. | migrations `0102`, `0273` |
| 4.1.2 | Delivery list | Sees only shipments at the delivery stages, with COD cash to collect but no item prices. | migration `0089` |
| 4.1.3 | Dispatch | Can dispatch a packed shipment. | migration `0090` |
| 4.1.4 | Confirm delivery with code | Types the 6-digit customer code on a dedicated numeric keypad; wrong codes lock. | migration `0071` |
| 4.1.5 | GPS evidence | Location is recorded with the confirmation as evidence (never blocks delivery; verdict hidden from the agent). | migration `0091` |
| 4.1.6 | Photo proof | Optional photo of the handover. | migration `0088` |
| 4.1.7 | Report delivery failed and retry | If the customer is unavailable. | order actions |
| 4.1.8 | Blocked from seller-only actions | Cannot accept, reject, start production, pack, read earnings, edit products or read reviews and support. Verified in database tests. | migrations `0089`, `0090`, `0093`, `0096`, `0098` |
| 4.1.9 | ⛔ Dispatch for agents | Whether an agent may dispatch is a client decision `[TBD]`. | PHASES |

## 4.2 Rider (hyperlocal) delivery

| # | Feature | What it does | Where |
|---|---|---|---|
| 4.2.1 | Provider tables | Provider accounts, quotes, bookings, event de-duplication, tracking events. | migration `0171` |
| 4.2.2 | Booking lifecycle | Book, cancel, rebook (at most 2 attempts per shipment), poll status, webhook intake. | `0172`, worker `book-shipments`, `poll-bookings` |
| 4.2.3 | Mock partner | A mock rider partner lets the whole chain be tested. | worker adapters |
| 4.2.4 | Porter and Shadowfax adapters | Stubs. Porter adapter has timeout, failure mapping and webhook rules tested on a fake contract; **no real call exists** until Porter's written contract arrives. | `porter-adapter.ts` |
| 4.2.5 | Quote and fee at checkout | Fare plus buffer, capped; shown to the customer. | migration `0173` |
| 4.2.6 | Books and fee posting | Rider fee credited to the platform; partner charge posted once on delivery. | migration `0174` |
| 4.2.7 | Customer tracking, seller panel, admin desk | See sections 1.8, 2.4 and 3.4. | migration `0182` |
| 4.2.8 | Return pickup by rider | Seller asks for a rider for a return; staff view; stuck alert. | `0194`, `0195`, `0198` |
| 4.2.9 | Privacy hooks | Export and erasure of rider data; raw partner event purge (retention client-set). | `0186`, `0190` |
| 4.2.10 | Switch-on checklist and runbook | Admin card and `docs/runbooks/hyperlocal-switch-on.md`. | `0191` |
| 4.2.11 | 🟡 Status | Seeded **off**: nothing is offered until the client approves the settings and a real partner account exists. | |

## 4.3 Courier (Shiprocket / NimbusPost) — 🟡 built on a mock courier

| # | Feature | What it does | Where |
|---|---|---|---|
| 4.3.1 | Courier tables | Courier accounts, waybills (AWBs), courier events, NDR (failed-delivery) cases. | migration `0211` |
| 4.3.2 | Checkout offer | Offered only when the cart's weight is known and the drop route is serviceable (the mock rule: a pincode ending in 1 is unserviceable); COD refused. | migration `0211` |
| 4.3.3 | Mock lifecycle | A background job walks a booked courier shipment through its stages by the last digit of the drop pincode; a failed attempt opens a question to the customer with no free text; no answer in time returns the parcel; a dev-only "Advance now" button moves a shipment forward on demand for testing. | migration `0212` |
| 4.3.4 | Fee and books | The courier's delivery fee is the platform's revenue, not the seller's; the partner's own charge is booked once, when the shipment is delivered; the seller sees a fee of 0. | migration `0213` |
| 4.3.5 | Screens | Seller order panel with the waybill and a printable label and the test buttons; customer order block with the failed-delivery answer; admin Courier delivery desk inside Delivery exceptions. | seller, storefront, admin |
| 4.3.6 | ⛔ Real courier (Shiprocket) calls | Needs a Shiprocket (or NimbusPost) account and contract; only a contract stub exists with every wire field null. Nothing is offered to a real customer until the owner runs the dev courier seed. | `shiprocket-contract.ts` |

---

# 5. PLATFORM (shared engine)

## 5.1 Database domains (Supabase / Postgres)

| Domain | What it covers |
|---|---|
| platform | Config values (no business number is hard-coded), feature flags, audit, outbox events, storage sweep |
| identity | Users, roles, permissions, staff membership, two-factor rules |
| parties | Sellers, customers, applications, addresses, delivery offers, licences |
| catalog | Categories, attributes, products, variants, brands, photos, barcodes |
| pricing | Prices, price history, commission engine, coupons |
| inventory | Stock and reservations |
| cart and oms | Cart, orders, shipments, state machines, invoices |
| payments | Payment intents, refunds, linked accounts, transfers, disputes, reconciliation |
| ledger | Double-entry books (balanced entries, gapless invoice numbers) |
| tax | Tax and HSN data (GST is a placeholder) |
| logistics | Delivery proof, rider bookings, courier bookings, tracking |
| returns | Returns, evidence, quality checks, credit notes |
| reviews and growth | Reviews, Q&A, wishlist, recently viewed, CMS |
| search | Search read model, synonyms, query log, attribute facets |
| support, trust, compliance, notify | Tickets, grievances, cases, consent, export, erasure, notifications |

Security: row-level security, a single `api` RPC layer, audit rows for sensitive reads, maker-checker on money, two-factor on staff permissions.

## 5.2 Payments (Razorpay plan; mock provider live)

| Slice | What is built | Real call made? |
|---|---|---|
| S1 | Provider client, webhook receiver, signed-request checks | No |
| S2 | Checkout order creation and pay page | No |
| S3 | Real refunds, refund waiting for float, manual refund desk | No |
| S4 / S4a | Linked accounts, KYC decrypt service, KMS envelope | No |
| S5 / S5a | Held transfers, release, payout mode, eligibility sweep | No |
| S6 | Settlement-report reconciliation, 14 break types | No |
| S7 | Disputes intake and posting | No |
| S8 | Go-live checks and cutover runbook | No |

Blocked on the client: Razorpay Route eligibility, test keys, AWS KMS setup, and decisions listed in `docs/PHASES.md` §15.

## 5.3 Worker (background jobs, `apps/worker`)

Outbox relay, notification planner and dispatcher, data-export runner, storage orphan sweep (dry-run by default, 7 buckets), rider booking/quote/poll jobs, courier mock-advance job, raw-event purge, return pickups, refund executor, open-intent poller, seller link job, payments webhook consumer, delivery webhook consumer, health endpoint.

## 5.4 Edge Functions

| Function | State |
|---|---|
| `auth-send-sms`, `auth-custom-claims` | Deployed (sandbox SMS) |
| `encrypt-kyc-field`, `kyc-document-url`, `create-seller-auth-user`, `maker-evidence-url` | Deployed to dev |
| `dev-otp-signin` | Deployed to dev, dev project only — any phone signs in with code 123456; must be removed before launch |
| `delivery-proof-url`, `razorpay-link-seller` | Written, not yet deployed |
| `hyperlocal-webhook`, `pa-webhook`, `create-payment-order` | Written; deployed to dev; no real partner traffic |
| `courier-webhook`, `gsp-callback`, `kyc-callback`, `nch-intake`, `whatsapp-webhook`, `delivery-quote` | Placeholders, not built |

## 5.5 Notifications

Outbox, planner, dispatcher with retry and dead letters, 60 draft templates (15 keys, English and Hindi, SMS and WhatsApp), consent gate, masked log. 🟡 **Only a sandbox provider exists and nothing is sent by default.** Real MSG91 / WhatsApp need DLT registration and keys.

## 5.6 Privacy and compliance

Consent ledger, data export, erasure with cooling-off, DPDP hooks in every feature that stores personal data, grievance officer contact setting, statutory SLA clocks, dark-pattern audit register, insert-only breach evidence.

## 5.7 Engineering quality

Monorepo with enforced import rules, pinned dependencies, CI checks for duplicate migrations, schema drift fingerprint, secret scan, size budgets, property tests for the fee engine against Postgres, a shared UI foundation (`packages/ui`) and an internal UI-audit tool used to find and track visual/usability gaps across all three apps, load/chaos/AI test folders (planned), and runbooks in `docs/runbooks/` (switch-on, KMS, manual refunds, Razorpay cutover, returns live check, staff live check, ranking weights, delivery test journey).

---

# 6. What is NOT done yet (so the scope is clear)

| Area | Why |
|---|---|
| Real online payments and automatic seller payouts | Waiting on the payment partner approval (Razorpay) and the client's decisions. |
| Real SMS / WhatsApp | Waiting on DLT registration and MSG91 keys. |
| GST on commission, TCS, TDS, final invoice tax | Waiting on the CA's rounding and rate decisions. |
| Real legal text (terms, privacy, returns, shipping, seller agreement) | To be supplied by the client and counsel. |
| Real Porter/Shadowfax and Shiprocket/NimbusPost calls | Rider and courier delivery are built end to end on mocks; need partner accounts and contracts to go live. |
| Customer mobile app (Expo) | Wave 1, not started (`apps/customer-app` is a README). |
| Wave 1 and Wave 2 features (wallet, AI search, visual search, personalisation, ads) | Later phases. |
| Observability collector, load test, chaos drills, penetration test | Operational hardening before launch. |
| Production hosting move (dev database is in Seoul; target is Mumbai) | Pending client decision. |
| Launch categories (3–4 hero categories beyond the full tree already built) | Client decision; the tree itself supports every category. |
| Live checks with real staff, and browser runs of some newer screens (returns, coupons, seller coupons, trust desk, courier) | Covered by database and component tests; manual browser runs still to do. |

---

# 7. Billing summary by module (for the client)

| Module | Roles served | Status |
|---|---|---|
| Authentication, roles, permissions, two-factor | All | ✅ (real SMS 🟡) |
| Seller onboarding and KYC (now Kota, Rajasthan only) | Seller, Admin | ✅ |
| Catalog, listings, moderation, bulk upload, photos, category tree and attributes | Seller, Admin, Customer | ✅ |
| Search (Hindi / Hinglish, filters including diet/gender/material, help, synonyms desk) | Customer, Admin | ✅ |
| Storefront (home, product, shop, cart, wishlist, SEO, PWA, Korzapp brand) | Customer | ✅ |
| Checkout (COD, delivery modes, zones, slots, fees, coupons, customisation) | Customer, Seller | ✅ |
| Prepaid payments | Customer, Seller, Admin | 🟡 mock; Razorpay built, not live |
| Orders, tracking, cancel, change address, invoice, buy again | Customer, Seller, Admin | ✅ |
| Seller fulfilment and own/pickup delivery with code and proof | Seller, Delivery | ✅ |
| Rider (hyperlocal) delivery | Customer, Seller, Admin, Delivery | 🟡 mock partner, switched off |
| Courier delivery | Customer, Seller, Admin, Delivery | 🟡 mock courier, switched off until the dev seed runs |
| Returns and refunds | Customer, Seller, Admin | 🟡 off until client settings; no real gateway refunds |
| Reviews and Q&A | Customer, Seller, Admin | ✅ |
| Seller money (earnings, payments, settlement, deposits, bank change) | Seller, Admin | ✅ manual bookkeeping; ⛔ automated payout |
| Commission engine and fees desk | Seller, Admin | ✅ (1% placeholder rate) |
| Coupons (staff and seller) | Customer, Seller, Admin | ✅ (none created yet) |
| Support tickets and grievances | Customer, Seller, Admin | ✅ |
| Privacy centre, export, erasure, consent | Customer, Admin | ✅ |
| Compliance desk, audit log, kill switches, platform config desk | Admin | ✅ |
| Trust and safety, content pages, home CMS | Admin, Customer | ✅ |
| Notifications platform | All | 🟡 sandbox only |
| Staff access management, field-agent desks | Admin | ✅ (live two-person check pending) |
| Reports and dashboards | Seller, Admin | ✅ |
| Shop licences (FSSAI) and brand governance | Seller, Admin | ✅ |
| Hindi and English interface | All | ✅ (native review pending) |
| Accessibility, speed, SEO, visual brand pass | Customer, Seller, Admin | ✅ |
