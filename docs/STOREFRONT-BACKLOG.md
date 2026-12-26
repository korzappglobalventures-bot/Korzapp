# Storefront (customer site) backlog

Working list for `apps/storefront` (the Korza customer site), written 2026-12-11. It measures what is built against
`03-PRD.md` §4.1 (Customer storefront), then lists extra ideas and a suggested order. It is a planning aid, not a
spec: scope decisions stay in the PRD, and anything marked `[TBD]` there stays a question until the client answers.
Update the status column in the same change that builds an item.

## 1. Built (2026-12-11)

OTP sign-in (en, hi) · home with categories and a product grid · category pages · product page (gallery, variants,
seller identity with GSTIN, stock badges, structured data) · cart with live price and stock re-checks · checkout
(address book, COD, test-mode online payment) · orders list and detail (cancel before the seller accepts, "Pay now",
refund status, order timeline, address change, invoice view).

## 2. Left in the PRD §4.1 Launch list

| Area | What is missing | Buildable now? | Status |
|---|---|---|---|
| Search | Phase 1 done (0048-0052; query-log rate limit C-51, load numbers C-50 and C-52): header box with autocomplete, `/search` with filters (category, price, country of origin, in stock), sort, keyset paging, "How we rank" placeholder. **Rating filter built (0124, C-128).** **Left:** brand filter (no data), pincode serviceability, "Did you mean", vector search, real ranking text | Phase 2 items blocked on data | partly built **Phase 2 built (0140 to 0142, C-140 to C-142):** "Did you mean" and zero-result help, pincode on search (box, card words, deliverable-only filter), reranking machinery with NO weight approved (relevance only), "How we rank" page generated from approved weights; vector search decision written, not built. **Left:** pincode on category, shop and product pages and in the header, the client's weights and ranking wording (PHASES §15 #72, #73), brand filter, sort by rating. |
| Guest cart | Cart needs a login; PRD says browsing is open and buying needs OTP, so a guest cart merged on sign-in (`merge_guest_cart` in DBSCHEMA §10) | Built (0054, 0058, C-54, C-55, C-59): add to cart signed out, cart page, sign in to checkout, merge notice. Left: Turnstile on guest cart creation (no keys), per-IP limit at the edge | done |
| Order tracking | Built (0059, C-62): timeline from recorded shipment events, one address change before dispatch (same state only), printable invoice at `/orders/{id}/invoice`. Still missing: events for shipped (courier, hyperlocal) and delivered (no writer, see §8), live partner tracking link, ETA and masked call, pickup code | Seller module for the missing events | partly built |
| Account and privacy centre | Only a stub: profile, address book page, "log out everywhere", marketing-consent toggles, data export, erasure, account deletion (DPDP) | Mostly yes | open |
| Legal pages and footer | Built (0064, C-63): footer landmark with links to Terms, Privacy, Return and refund policy, Shipping, Grievance officer, How we rank, Contact, About, in en/hi, on every storefront page. `/terms`, `/privacy`, `/returns`, `/shipping`, `/about`, `/contact` are placeholder pages (draft banner, heading, "Last updated" from a hardcoded version constant in `apps/storefront/src/features/legal/version.ts`, SEO title/description/canonical) -- **no legal text has been written**, see "Placeholder pages" below. `/grievance` (form -> reference number, 48 h/1 month deadlines from the database) and `/grievance/status` (reference + contact -> status and dates only) are built against `api.submit_grievance` / `api.grievance_status`. **Left, see "Deferred from the grievance migration" below:** the staff grievance workbench, attachment upload, the complainant's copy of the recorded complaint, and the grievance officer's real name/contact and rate-limit numbers (`[TBD]`, config rows) | Done for this task's scope | done |
| Help and support | **Built (0076, C-76):** `/help` (draft categories, contact and grievance links, your tickets with older-page link), `/help/new` (prefilled from an order via "Problem with this order? Raise a ticket" on the order page), `/help/tickets/{id}` (thread, reply box), en/hi, footer link, sitemap. Staff (admin `/support`) and seller (`/support`) screens are built (C-79), and a ticket can be assigned to a named colleague (0086, C-88). Still missing: the human chat, the resolution bot, attachments, the ticket SLA breach sweeper (waits on the `[TBD]` SLA hours; `support.sla_breach` already accepts tickets, C-102), ticket text in data export and erasure, categories and SLA hours from the client. | Yes | partly done |
| Shop pages and maker stories | **Built (0100, C-105):** `/shop/{slug}` (en and hi): logo, name, city, Verified Maker badge, description, maker story, products with sort and next page, report link; the product page seller name links to it; sitemap lists shops that have products. Left: see §12. | Done | built |
| Home page | **Partly done.** Built: **recently viewed** (0078, C-81): a "Recently viewed" rail on the home page for a signed-in customer with history (hidden otherwise), a smaller "You also looked at" rail on the product page that leaves out the product being viewed, a "Clear history" button, export and erasure wired in, en and hi. Signed-in only; a guest version (cookie or local storage, needs a merge rule and a consent decision) is a backlog idea. Count cap 50 (config `recently_viewed.max_items`); the retention period is an open client / DPDP decision (PHASES §15 #33). **Banners and collections are built** (0092, C-94): staff manage them in admin `/cms` (banners with an uploaded picture, link and optional dates; curated product lists, optionally marked Deals), the home page shows a banner strip and one rail per active collection (en and hi), and an empty CMS renders nothing. Not built: a collection page or "see all" link, tag revalidation from the outbox event, banner analytics. Category tiles on the home page are the existing top-level category links. Also open: shop pages and maker stories (need a public store read, see §5), "shops near you" | Shop pages need a public store read (see §5) | partly built |
| Product page | **Partly done** (0069, C-73). Built: prior price ("lowest price in the 30 days before this price", only after a real recent drop, read from `pricing.price`; empty until prices change), delivery options as modes only (SELF, PICKUP), return terms in plain words (PRD positions only, window "to be confirmed", draft banner, link to /returns), en and hi. Not built: **delivery promise date** (needs cut-off, slots, promise engine, all `[TBD]`); **delivery fee** on the page (add it back once the fee engine charges it at checkout, so the number shown matches the charge); **return window in days** (`returns.window_days.default` `[TBD — client]`); **customisation fields** (BUILT 2026-12-14, 0083, C-99: seller screen, product-page inputs with client checks, price with extras, cart / checkout / order display, prepaid only; text and choice types only; `[VERIFY — CA]` on price-delta tax stays open; owner decided to build now, ahead of the standing recommendation to defer); reviews (blocked, no delivered orders) | Partly | open |
| Reviews and ratings | **Done** (0077, C-78): verified buyers only (eligibility from the delivered / picked-up shipment event, window `reviews.window_days` `[TBD]`, no row = no deadline), rating summary with histogram and every approved rating shown, paged review list with the seller's reply inline, write-a-review on the product page (the form only for an eligible customer, otherwise the reason in words), Q&A (ask, customer answer; published only), JSON-LD `aggregateRating` from real ratings only; en and hi. Moderation, seller reply and answer RPCs are ready for the seller and admin apps. **Follow-ups built (0105, C-109):** stars on product cards (search, category, home, wishlist, recently viewed, shop pages; one read per list, only products with published reviews), edit and delete of one's own review (per review; edit goes back to moderation), report this review (admin Reported tab; staff never see the reporter), seller in-app notification of a new review. **Left:** review photos (`media_ids` is refused), helpful votes (`helpful_count` exists with no vote table), sort by rating, seller ratings on shop pages, an automatic hide threshold for reports (`[TBD]`), the edit window (`reviews.edit_window_days` `[TBD, client]`, no row), final report-reason wording | Done for this task's scope | done |
| Returns, exchange | Reason, photos, pickup slot, refund date; return window and rules are `[TBD]` | Not yet | blocked |
| Pincode serviceability | Checkout part **built** (0109, C-114, §14): per shop, SELF only inside the seller's active zones, PICKUP when on, switch option, slot and cut-off day. **Not built:** the pincode set early with deliverability on every listing and the product page, and the client's served-pincode list | Partly | blocked **Search part built (0141, C-141):** the pincode is set on `/search`, cards say whether the shop delivers there, and a filter keeps only deliverable products. **Product page built (no migration, 2026-12-16):** the Delivery section shows "Delivers to {pincode}" (or the other three plain states) for the product's shop, with the same pincode form, in a private `<Suspense>` hole so the page stays cached; it informs and never blocks (add to cart stays; checkout enforces the rule). **Category and shop pages built (2026-12-16):** the same words on every card and the same form above the grid (`features/search/list-delivery.tsx`, one availability read per page of cards, none without a pincode; the catalogue reads stay cached). **Wishlist and home rails built (2026-12-16):** the wishlist is server-rendered like the category page (same form, one read per page). The home page stays static: the cards render without the line and `features/search/delivery-live.tsx` fills it in on the client with ONE server action (`loadDeliveryLabels`, at most 100 sellers per call) for every seller on the page; it asks only when the plain flag cookie `korza_pin` says a pincode was CHOSEN (set and cleared with the pincode cookie), so most visitors cost no request. A pincode that comes only from a signed-in customer's default address is used on search, product, category, shop and wishlist pages but not on the home rails; the home page has no form (set it on any other page). The line appears after load, so a row can grow by one line (small layout shift below the fold). **Header built (2026-12-16):** every shop page has "Deliver to {pincode}" / "Add pincode" with the same form (`features/search/header-pincode.tsx`); it comes back to the page the visitor is on (`safeReturnTo` now accepts any page of this site, never another host, `/api` or `/auth`), shows a bad-pincode error itself on pages that have no box of their own, closes on Escape and after a save. The pincode is shown from the readable cookie `korza_pin`, which now holds the six digits (PHASES §15 #82). |
| Wishlist, save for later | **Done** (0068, C-69): `growth.wishlist_item`, `api.wishlist_add/remove/list/product_ids` (authenticated only), optional cap config `wishlist.max_items` (no row = no cap, `[TBD]`). Storefront: a heart (`aria-pressed`) on every product card and on the product page, `/account/wishlist` (linked from the account nav) with live price and stock, Move to cart per item and "all available" (through the buy-again core: real add path, live stock check, the cart note says what was skipped and why), Choose options for multi-variant products, Remove (works for a delisted product); en and hi. **Product level, signed-in customers only.** Left, as ideas: a guest wishlist (needs the guest-cart merge pattern, no stated need yet), saving a specific variant, price-drop and back-in-stock alerts (PRD Wave 1, the table has a `product_id` index ready for them), sharing a list | Done for this task's scope | done |
| Installable PWA | **Done** (no migration). `src/app/manifest.ts`, icons (the seller's placeholder mark, brand `[TBD]`), hand-written `public/sw.js` with the same Cache API approach as the seller app (no new dependency; `vite-plugin-pwa` is Vite-only), install banner with iOS hint and 30-day dismissal (en, hi), `public/offline.html`. The worker caches static files only (`/_next/static`, icons, same-origin images, 30 days, 60 entries) and never pages, RSC, `/api`, Supabase, cart, price or stock. Cross-origin images (Supabase Storage) are not cached. Lighthouse 13 has no PWA category; installability is asserted with Chromium's own check in `tests/e2e/storefront-pwa.spec.ts`. Wiring Lighthouse CI is a separate task | Yes | done |

## 3. Ideas beyond the PRD list

1. ~~**"Buy again"** on past orders~~ **Done** (0065, C-65): a button on the orders list and the order page adds the order's items back through the cart's own add path (signed in), checks live stock and price, skips what cannot be bought and names each skipped item with its reason on `/cart`. A guest cart is not reachable from here: orders need sign-in, so the guest add path is the normal one (`guest-cart.spec.ts`).
2. ~~**Clearer order status copy**~~ **Done**: a plain "What happens next" line under the order status (English and Hindi), chosen from the tracking timeline's last done step (`features/orders/next-step.ts`, keys `orders.next.*` match `orders.timeline.steps.*`); payment, cancelled and refund states have their own lines.
3. **Trust signals**: **Partly done** (0100, C-105): the maker story and the Verified Maker badge are on the shop page, and the badge is on the product page seller block (the seller name links to the shop). The badge is dark until the verification workflow exists (§12). The mark on product cards (search, category, shop, recently viewed, home rails, wishlist) is built (0123, C-127).
4. ~~**SEO**~~ **Done** (no migration): `sitemap.xml` (home, footer pages, every category and product, en and hi entries with hreflang alternates, built from the cached catalogue reads, refreshed hourly), `robots.txt` (private routes and `/search` disallowed, sitemap named), `metadataBase` from the server-only `SITE_URL`, canonical and hreflang (en, hi, x-default) on every public page through `pageAlternates()` in `src/lib/seo.ts`, Open Graph and Twitter cards through `socialMeta()` (product pages use the product photos, other pages the brand icon), a `%s | Korza` title template, Organization and WebSite JSON-LD site-wide, BreadcrumbList on category and product pages (the product `Product` block was already there), `noindex` on sign-in. Check: `tests/e2e/seo.spec.ts`, `src/lib/seo.test.ts`. Left: a designed share image per page type (brand assets `[TBD]`), a category canonical that keeps `?page=n` (needs `searchParams` in `generateMetadata`, which would make the route dynamic), sitemap splitting past 50,000 URLs (`generateSitemaps`), Search Console and Bing verification once there is a domain.
5. **Speed and accessibility pass**: **Done for the storefront, with open items** (section 13): LCP image priority, layout shift, first-load JS from about 330 KB to 157 to 159 KB on home, category, search and shop (cart 167 KB, product page 168.3 KB; 2026-12-22), fonts from 415 KB to 191 KB, axe clean except one brand-colour contrast finding, report-only budgets in CI. Still open: the 170 KB JS target, resized image variants, the badge contrast.
6. **More browser tests**: **Done**: axe in English and Hindi at 360 px (`a11y-static.spec.ts` in the default config, `a11y-catalog.spec.ts` with the dev database) and a Hindi COD purchase (`hindi-checkout.spec.ts`). Still no browser test of the seller or admin apps.
7. **Back-in-stock "notify me"**: record the interest now, send later when SMS/WhatsApp exists.

## 4. Suggested order

1. ~~Search with filters~~ (phase 1 done; phase 2 below).
2. Order timeline and tracking.
3. Guest cart with merge on sign-in.
4. Account page and address book.
5. ~~Footer, policy and grievance pages~~ (done, 0064, C-63; placeholders and deferred items in §8 below).
6. SEO, then PWA and speed.

## 5. Working split and dependencies

- **Split:** the storefront UI pages are one person's lane; the database functions and pgTAP tests each page needs
  (search, timeline, guest-cart merge, consent and erasure) are the other's. Agree the exact function signature first,
  then work in parallel. Never edit the same files at the same time.
- **Shop pages**: built (0100, C-105). The public read `api.get_shop` exists next to the owner's `get_my_store`; see §12.
- **Seller app routes** belong to the seller-module owner: storefront work never touches them.
- **Blocked on the client or others** (do not build yet): real payments (Cashfree keys), real SMS/WhatsApp (DLT, MSG91),
  GST and fee engine (CA), the full order state machine (`[TBD]` states), the served-pincode list, legal text.

## 6. Search: what the owner must do (phase 1 closing)

1. **Add real Hinglish queries** to `tests/search/golden-queries.json` (what customers really type, with the product titles they should find). The current 56 were written and tuned by the same hands as the rules, so the score is optimistic.
2. **Score them** in two steps: `node tests/search/score.mjs --print-sql > tests/search/_run.sql`, run that SQL on the dev database (no `psql` here: `node apps/worker/_q.mjs tests/search/_run.sql > tests/search/_results.json` prints the one JSON line the scorer reads), then `node tests/search/score.mjs --results tests/search/_results.json`. Look at MRR, NDCG@10 and the zero-result rate; send the misses back as synonym or normaliser rules.
3. **Confirm the two `[TBD]` values** (DBSCHEMA C-51), as `platform.config_value` rows or by accepting the defaults: `search.query_log.dedupe_seconds` = 10 and `search.query_log.max_per_minute` = 600.
4. **Have a native Hindi speaker review the starter synonyms** (`search.synonym`, migration 0049) and approve or change them.
5. **Open: capacity on production compute, and the candidate window.** The 10-client "collapse" was other sessions running test suites on the same small dev instance, not a search defect (C-52 has the log evidence). Quiet-instance figure on dev compute: 5 concurrent searches about 22 searches/s, p95 about 145 ms; throughput peaks near 8 concurrent (about 27/s) and falls beyond. To decide: (a) shrink the candidate window from 1000 to 300 (saves about 35% of a call, loses recall for filtered searches), (b) re-run the ladder on the compute size you will use in production (needs a committed load window, `dev_search_load_cleanup.sql` afterwards). Do not run test suites while a load window is open.
6. **Seller onboarding write migration:** it was planned as 0048; search took 0048 to 0052 and 0055, so the seller onboarding write RPCs use **0053** (docs updated; `apps/seller` comments still say 0048 and are left alone). Guest cart takes 0054.

## 7. Before production

- **Set `SITE_URL` (SEO):** the storefront's public origin, server-only (not `NEXT_PUBLIC_`, not a secret), in the hosting environment. It defaults to `http://localhost:3100`; if it is left unset in production, every canonical, hreflang, sitemap and structured-data URL points at localhost and search engines will ignore or mis-index the site. Also confirm `robots.txt` and `/sitemap.xml` on the real domain, and replace the brand-icon share image `[TBD]`.
- **Guest cart abuse limits (C-59, deferred):** guest cart creation needs a Cloudflare Turnstile check in the add-to-cart Server Action and a per-IP limit at the edge. Until then only the global database cap guards it.
- **Three `[TBD]` guest cart values, no approved `config_value` rows seeded (built-in defaults apply):** `cart.guest_retention_days` = 7 days, `cart.guest_create_per_minute` = 120, `cart.guest_max_lines` = 50. The owner confirms them and approves rows (two-person rule). If retention changes, change `GUEST_RETENTION_DAYS` in `apps/storefront/src/features/cart/guest.ts` too.

## 7. Search: before production

Remove or review these before the first production deploy. None of them belongs in a production database or release.

| Item | What to do |
|---|---|
| `supabase/seed/dev_search_load.sql` and `dev_search_load_cleanup.sql` | Dev-only load data (30,000 products, ids `10ad…`, slugs `zzload-*`). Both refuse to run without the `env.name = dev` marker. Never run on production; keep out of any production seed path. Check `select count(*) from catalog.product where id::text like '10ad0006-%'` is 0. |
| `supabase/seed/dev_demo.sql` | Dev demo catalogue (2 sellers, 8 products) and the test-number links; dev only. |
| `search.synonym` starter rows (migration 0049, about 41 clusters) | A native Hindi speaker reviews every row; they are migration rows, not curated data. |
| `search.query_log.dedupe_seconds` (10) and `search.query_log.max_per_minute` (600) | `[TBD]` dev defaults (C-51). Confirm or add approved `platform.config_value` rows. |
| `pg_cron` jobs `search-refresh-docs` (every minute), `search-refresh-suggestions` (hourly), `search-rebuild-nightly` (03:00 IST, batched) | Confirm they exist on the production database and that the worker role can run them; replace the minute job by the outbox consumer when catalog events exist (C-47). |
| `tests/search/golden-queries.json` | Add real Hinglish queries and re-score; the current 56 were tuned together with the rules. |
| Load-test method | Needs a committed seed on a database nobody else is using; use production-size compute and a quiet instance. The scratch scripts live in `apps/worker` (`_`-prefixed, not committed). |
| `search.live_rows` approved-seller check (C-49) | Widen with the other readers when the seller `live` status gets an edge. |
| Production compute size | Re-measure the capacity ladder (C-52); the dev figures do not carry over. |

## 8. Order tracking: open items

- **No writer for shipped and delivered.** The seller RPCs of 0062 now record packed, out for delivery (SELF) and ready for pickup (PICKUP), and the timeline shows them. Shipped (courier, hyperlocal) and delivered (OTP, GPS, proof) have no writer, so they read "Not yet" with no date. They need the delivery-mode features; the storefront needs no change once the events exist (step mapping in `api.get_my_order_timeline`, 0059). Made-to-order `in_production` and `ready` are recorded but are not timeline steps.
- **`[TBD]` made-to-order states.** The address change is allowed only while a shipment is `confirmed` or `seller_accepted` (`oms.address_change_states()`). Whether `in_production` and `ready` should also allow it is not decided; adding them is a one-line change in that function.
- **`[VERIFY - CA]` address change across states.** Refused today (`state_change_not_allowed`, "contact support"); a different state changes place of supply and GST. Also: how an address change should reach an invoice already issued (today the invoice keeps the address at issue time).
- **Address book management page.** There is none: the order page offers only saved addresses in the same state, and a customer adds one during checkout. A page under Account (add, edit, delete, default) would remove that detour.
- **Prepaid invoices.** A prepaid order gets no invoice until prepaid invoicing is built; the order page says "Invoice will be available once your order is dispatched" without a time. The invoice text, numbering format and doc-type labels stay `[VERIFY - lawyer/CA]`.

## 9. Account and privacy centre: open items

- **`[TBD]` cooling-off days.** `compliance.erasure_cooling_off_days`: the code default is 7 days for development only; there is no approved config row. Confirm the value with the client.
- **`[VERIFY - CA]` retention.** How many years order and invoice records must be kept, and whether the customer name and address inside order snapshots (`ship_to`, invoice `customer_snapshot`) are anonymised when that ends. Until then they stay untouched and the privacy page only says "some order records are kept as the law requires".
- **Possible later feature: automatic deferral.** Today an erasure request is refused while an order, refund or dispute is open. A later option is to accept it and run it once those finish.
- **Email verification flow.** The email on the profile is stored unverified, never used for any message or as a login identity. Needs a verification flow before any use.
- **Push channel.** The toggle exists but is disabled: device tokens and the sender are not built.
- **Reviews and Q&A are erased and exported** (0077): the review's words and media go, the rating stays anonymised; question and answer text becomes `[removed]`. **Not built, so not erased:** support tickets, returns (the tables do not exist yet). Add their erasure steps when they are built.
- **Seller and staff accounts** cannot use customer erasure (blocker `staff_or_seller_account`): an assisted flow is needed.
- **Export size and content review.** The export contains profile, phone, addresses, orders with items, invoices and refunds, consents. Revisit when returns, reviews and tickets exist.
- **Per-user cooldown** for repeated erasure request and cancel, and audit-volume limits on download clicks, are not built.
- **Dev-only noise:** the dev server logs a `Date.now()` prerender warning on the account routes; the production build is clean.

## 10. Legal pages and grievance (0066, C-66): placeholders and open items

**Placeholder pages (no legal text written; `[Draft: legal text pending]` banner, "Last updated" from
`apps/storefront/src/features/legal/version.ts`):**

| Page | What it needs |
|---|---|
| `/terms` | Terms of use — client/lawyer text |
| `/privacy` | Privacy policy — client/lawyer text, DPDP notice language (DESIGN.md 6.3) |
| `/returns` | Return and refund policy — return window, fees, exceptions are `[TBD]`: never invented |
| `/shipping` | Shipping policy — delivery promise wording, courier terms |
| `/about` | About Korza — the client has not supplied copy |
| `/contact` | Contact us — no channels or hours yet; the page points to the grievance form for now |

**Deferred from the grievance migration (0066), not built here:**

- ~~**The staff grievance workbench.**~~ **Built (0087, C-92):** admin `/grievances` queue and detail with acknowledge, investigate, resolve, reject and escalate. C-66 had said the reject and escalate edges were already seeded; they were not, and 0087 adds them.
- ~~**SLA breach sweeper and assignment to a named colleague.**~~ **Built (0099, C-102):** a pg_cron job every 5 minutes records each breached clock once in the insert-only `support.sla_breach`, with an audit row and an outbox event; `api.grievance_assign` / `api.grievance_staff` and the scopes `mine`, `unassigned`, `breached`. The clock rules (48 h stops when the grievance leaves `received` by any edge; the one-month clock keeps running through `escalated`) are `[VERIFY, counsel]` (PHASES §15 #35). **Nobody is notified outside the admin queue:** the grievance officer has to look at the breach badge and banner on `/grievances`; no push channel exists until DLT and MSG91.
- **Attachment upload on the grievance form.** The task asked for it "if storage rules allow": a bucket
  anonymous visitors can write to, with no auth-based ownership check to gate what lands in it, is a real
  abuse vector (arbitrary file hosting, no quota per visitor). Revisit once there is a safe way to gate it
  (a human review step before a file is kept, a per-session/IP quota, or requiring sign-in for attachments).
- **The complainant's copy of the recorded complaint.** `support.grievance.copy_sent_at` exists; nothing
  sends it yet (needs working email/SMS, itself blocked on DLT/MSG91 per §5 above). The workbench (C-92) shows "not sent" and never sets `copy_sent_at` until a real send path exists.
- **Config rows, `[TBD]`, owner to confirm and approve (two-person rule):** `support.grievance_officer.name`
  and `support.grievance_officer.contact` (shown as a placeholder on `/grievance` until set);
  `support.grievance.max_per_minute` and `support.grievance.dedupe_seconds` (dev defaults 20/min and 120 s
  apply until approved rows exist).
- **`complainant_contact` is plain text, not encrypted at rest** (DBSCHEMA C-66 deviation (1)): the KEK
  pipeline this codebase uses for PAN/bank numbers was not stood up a third time for this task, and the rest
  of the schema already stores phone/email at the same sensitivity in plain text. Revisit when a generic
  PII-KEK exists.

## 11. Delivery pin on addresses (0091, C-93)

Built: an optional "Pin my delivery spot" button on the address form (checkout and `/account/addresses`, en and hi). It uses the
browser's location, says it is only valid if the customer is at the address now, can be skipped, can be removed, and checkout never
depends on it. The server action validates the point (finite, inside a box around India, not (0,0)) before the RPC; the list shows
only that a pin exists (`hasGeo`), never the coordinates. No geocoding vendor and no map library.

Not built, and open:

- **A map to drag the pin.** Needs a map library and a tile provider (PHASES P0-15 geocode bake-off). Until then the pin is the
  device's location at the moment of the tap, which is wrong when the customer is not at the address.
- **Asking for a pin at checkout, or showing "no pin" as a nudge.** Not decided; a business choice. Today nothing nags.
- **A pin added to an address after an order was placed** is not copied to that order (the order keeps what it was placed with).
- **Retention of the pin** `[TBD, client]` (PHASES §15 #34) and the dispute radius `delivery.proof_radius_m` `[TBD, client]`
  (no config row means the verdict is `not_configured`; the distance is still recorded).
- **Showing the evidence** (distance, verdict) to staff: it is in `logistics.delivery_proof` for the delivery-exceptions screen
  once that is wired to real data; no seller or customer screen shows it, on purpose.

## 12. Shop pages (0100, C-105): what is left

Built: `api.get_shop`, `api.list_shop_products`, `/shop/{slug}`, badge on the shop and product page, the "Report this shop" link (it opens `/grievance?category=seller&about=...`, prefilled; `api.submit_grievance` is not changed).

Left (no data or no decision yet):

- **Verified Maker workflow: built (0105, C-109).** A seller requests at `/settings/maker`, staff review at admin `/maker-verifications`, approving writes `parties.seller_maker_verification` and the badge on shop pages turns on (it needs the approved config row `maker.badge_validity_months`; two real staff must create it in production). Follow-ups: (a) **`maker-evidence` is NOT on the storage orphan sweep allowlist** (`0097`) and must not be added until it has its own reference rule (a file is referenced while a verification row lists it; retention of rejected requests is `[TBD]`); (b) the **Handmade / Made locally listing claim** has no listing field yet; (c) **`ops_admin` does not hold `sellers.verify_maker`** (only `super_admin` and `field_agent`), an owner RBAC decision; (d) the admin `/sellers` directory is still mock data, so the verified flag is not shown there; (e) video upload, automatic photo checks, scheduling, yearly automatic jobs and the PRD's 60-second making video `[TBD]` are not built.
- **The mark on product cards and search results: built (0123, C-127).** One batched read per list (`api.maker_marks`, same rule as `get_shop`), not a column on `search.live_rows`; cached for minutes, so a revoked badge can show for about a minute. Left: the mark on the shop page's own grid (the header carries it), the badge's contrast was not changed (brand colour is an owner decision).
- **Moderation of seller-written profile text.** None exists: a saved description or story is public at once. Today the answer is the report link; a staff takedown is an open owner decision (LAUNCH-READINESS).
- **The grievance contact** on the shop page: left off by the owner's decision (DPDP wording `[TBD]`).
- **Out of scope, no data yet:** maker photo, maker video, craft tags, GI or handloom certificates, shop location and distance, "delivers today in your area", store-pickup hours, "Shops near you" and "New makers of [city]" collections, return policy and holiday mode on the shop page.
- The shop page uses the seller's text as written and does not translate it; a store-logo orphan sweep and revalidation by outbox event (edits show within the one-minute cache) are not built.

## 13. Speed and accessibility pass (2026-12-14): what is left

**Measured** with Lighthouse CI 0.16.1 (mobile preset, simulated Slow 4G, median of 3 runs) and axe 4.14.1 against a production build, hosted dev data, demo seed. Before and after, English / Hindi:

| Page | LCP ms before | LCP after | First-load JS KB before | after | Fonts KB before | after | CLS before | after |
|---|---|---|---|---|---|---|---|---|
| Home | 5521 / 6032 | 4145 / 3751 | 331 | 206 / 231 | 415 | 191 | 0 / 0.032 | 0 / 0.032 |
| Category | 5319 / 5877 | 3988 / 4182 | 330 | 205 / 230 | 415 | 191 | 0 | 0 |
| Search | 1005 / 935 | 945 / 999 | 330 | 205 | 415 | 191 | 0 | 0 |
| Product | 5116 / 5180 | 4077 / 4223 | 335 | 210 | 250 | 178 | 0.104 / 0.109 | 0 |
| Shop | 5385 / 5391 | 3781 / 3622 | 330 | 205 / 230 | 415 | 178 / 191 | 0 | 0 / 0.001 |
| Cart | 920 / 978 | 928 / 966 | 337 | 228 | 250 | 178 | 0 / 0.072 | 0 / 0.072 |
| Login | 767 / 768 | 765 / 772 | 216 | 185 | 250 | 178 | 0 | 0 / 0.010 |

(JS and fonts are Lighthouse transfer sizes. Lighthouse performance score on the image pages went from 60 to 73 up to 78 to 88. Lab numbers on a busy Windows machine are noisy and simulated; use them to compare, not as promises. The demo images are 8 to 11 KB placeholders, so image bytes are not representative.)

**What was wrong and is fixed:** `@korza/i18n` was imported at runtime by two client components (`status-views`, `search-box`) and an error view, which put every app's messages (storefront, seller, admin: 326 KB raw, 63 KB gzip) into the browser on every shop page; `@korza/shared` pulled zod (58 KB gzip) into every page through its barrel (now `sideEffects: false`); the product-card images on home, category, search and shop were all `loading="lazy"` including the LCP one; the product page streamed in under a 384 px skeleton so the footer jumped (CLS 0.104); the fonts (see `docs/DESIGN.md` 1.6); the language switch had an `aria-label` that did not contain its visible text (serious on every Hindi page); the login brand and footer sat outside any landmark; several standalone links were under 24 px high.

**Open, decided by someone else or not built:**
- **Product badge contrast (owner decision, brand colour).** "In stock" and "Ready to ship" are `--success` text on a 10% tint: 4.27:1, the AA minimum is 4.5:1 (`#007e57` on `#e2eee7`). The nearest passing text colour is about `#007a54` (4.50:1) and `#007852` (4.63:1, about `oklch(0.50 0.12 165)`). Not changed. `a11y-catalog.spec.ts` lists it as a known finding for the product page only; remove the `known` entry when it is fixed.
- **Resized image variants: done (2026-12-15, migration 0117, DBSCHEMA C-121).** The seller's browser makes a 640 px and a 1280 px copy next to the 1600 px original (a size only when narrower than the original); the original's name lists them (`{uuid}_640-1280-1450.webp`, the flag character is `_` because Supabase Storage rejects `~`), the storefront builds `srcset` and `sizes` on the plain `img` of cards, the gallery, wishlist, recently viewed, shop pages and home rails, and every product photo upload carries `cacheControl` one year. The orphan sweep, the live guard and the storage policies treat a variant as part of its original, so the sweep warning that stood here is resolved (the sweep is still a dry run). **Measured** the same way as the table above (Lighthouse CI 0.16.1, mobile, median of 3, production build, hosted dev data) on 5 demo products carrying realistic generated photos of 1000 to 1600 px (180 to 450 KB originals, noisy test images, not real product photos); "before" is the same photos without variants:

| Page | Image KB before | after | LCP ms before | after | Lighthouse score before | after |
|---|---|---|---|---|---|---|
| Home (5 cards) | 1779 | 329 | 3123 | 2598 | 89 | 82 |
| Category (3 cards) | 973 | 172 | 5698 | 5540 | 75 | 74 |
| Product | 631 | 257 | 7939 | 5948 | 67 | 72 |

Image bytes fall by 74 to 90 percent on every page. LCP improves clearly on the product page and a little elsewhere; the score is within lab noise (home went down 89 to 82 although its images shrank, and the product page up 5), so do not read the score as a result. The other limits: the product page LCP is still 5.9 s and is not an image problem alone, the 2x phone picks the 1280 px file for the gallery (about 150 to 200 KB), and the runs are simulated Slow 4G on a busy Windows machine. **Not done:** old photos (no variants, they keep working); making variants for them means copying each original to a flagged name and updating `catalog.media` and `listing_card` of live products (a service-role script, about a day with review), or a seller replaces the photo. AVIF, a CDN and banner or logo variants are out of scope. One live finding: the first design used `~` in the name and hosted dev refused the upload ("Invalid key"); only a real upload found it. Browser proof on hosted dev: a throw-away draft product went through the real `addProductImage`, the recorded name carried the flag, the variant file answered 200, and the product and its files were deleted afterwards.
- **First-load JS 170 KB target: met on every measured page (157 to 168 KB gzip, 2026-12-22).** Second pass, see `docs/05-system-design.md` 8.2: the check stopped counting the `noModule` polyfill (38 KB no browser downloads), `@korza/ui` got `sideEffects`, and the header, install banner and error views get plain strings from the server, so next-intl is no longer in every page. Then messages were precompiled (next.config.ts, no ICU parser in the browser): product 179 to 170.1, cart 202 to 167. Then the review and Q&A forms moved to one lazily loaded module (`features/reviews/review-forms.tsx`): product 170.1 to 168.3 KB, and a signed-out visitor loads no form code. Still on every page: `tailwind-merge` (8.7 KB). Not checked live: opening the report and answer forms (hosted dev has no published review or question to open them on); the report form is covered by a component test and the same lazy path was checked live with the ask form.
- **Hindi layout shift when the font swaps** (home `/hi` 0.032, cart `/hi` 0.072, both under the 0.1 limit): `next/font` has no size-adjusted fallback for Devanagari. Moving to `font-display: optional` for Devanagari would remove it at the cost of the first view using the system font; not done.
- **Budgets are report-only** (`docs/05-system-design.md` 8.2): becomes blocking after 10 green `main` runs and one week. The CI job runs against an empty local catalogue, so image LCP is not measured there.
- **Not verified:** real-device INP (lab TBT only, 110 to 290 ms), a screen reader on Hindi pages, and the pages behind sign-in (checkout, account, orders) with axe.
- `posthog-js`, `web-vitals` and `@marsidev/react-turnstile` are listed in `apps/storefront/package.json` but imported by no storefront source file, so they cost nothing today. There is no consent question yet; decide it before the first import.

## 14. Checkout uses the seller's delivery zones, slots and cut-off (0107, C-111)

Built: `api.checkout_preview(p_address_id)` and `api.place_order(.., p_delivery)` share one rule (`parties.delivery_offer`); checkout step 2 shows, per shop, the offered options (recommended one selected, switch allowed), a slot picker for SELF (hides slots that already started, says what the cut-off does), a plain-words block for a shop that cannot deliver (with what to do) and a disabled Place order until every shop can be served; changing the address re-runs the preview and drops a mode or slot that is no longer offered; the customer's order page and the seller's order page show the slot. en and hi.
Built after that (0118, C-122, PHASES §15 #58): the delivery fee and "free above" per shop, shown in the break-up, in step 2 and in the total the customer agrees to, on the order page, the seller order and the admin order. Not built (owner decisions, PHASES §15 #38): a promise date, auto-cancel at the cut-off, zones on a map, HYPERLOCAL and COURIER, the pincode on listings and the product page. **A seller whose only mode is HYPERLOCAL cannot receive orders until HYPERLOCAL is built.** The cart page still shows no delivery information (the preview without an address is unchanged). E2E: `tests/e2e/checkout-zones.spec.ts` with `supabase/seed/dev_demo_zones.sql` (a separate shop, so the other specs are unaffected).

## 15. Admin Sellers directory (0111, C-115): what is left

Built: the read-only directory and detail on real data (DBSCHEMA C-115). Left:

- **Seller Success console (onboarding funnel).** The mock tab was deleted. A real funnel can be counted from live tables for four of five stages (KYC submitted, first listing, five or more published products, first sale); there is no lead table, so the first stage has no source. The field-agent visit log has no table at all. **Built (0114, DBSCHEMA C-118):** a read-only panel at the top of the admin Sellers screen; lead stays "not available yet" until a lead table exists, and the last two stages are not nested (share can exceed 100%). The field visit log is still not built.
- **Seller actions** (warn, hold, suspend, reinstate, close): PHASES §15 #40 and #41. Do not add edges before those are answered.
- **GST-threshold alert and seller commission override:** PHASES §15 #42.
- **Indexes for a large directory.** None added; the list is a bounded scan with keyset paging. If the seller count grows into the tens of thousands, add a trigram index on `display_name` and `slug`, a `(status, created_at, id)` index and a functional index on the pickup city, after measuring.
- **A seller's phone or email in the detail:** not shown (the KYC screen shows none either). Adding them would need its own owner decision and the audit row already written on every open.
- **Customer tickets about a seller** cannot be counted (`support.ticket.seller_id` is set only for seller-raised tickets).

## 16. Seller bulk upload: browser tests and what they found (2026-12-15)

Built: `tests/e2e/seller-bulk-import.spec.ts` (9 tests) and the report-only `seller-bulk-import-speed.spec.ts`, both through `playwright.cod.config.ts` (hosted dev, not CI). No migration. Fixed in the same change (small, in the import feature, with unit tests): the sheet check now rejects stock above 0 for a made-to-order row and above 1 for a one-of-a-kind row (mirrors `seller_set_stock`, 0057), and a made-to-order row no longer calls `setStock` (the server refuses it, so the sample sheet's own lamp row used to fail after the product, variant and price were created).

**Measured (hosted dev, one browser tab, Seoul round trips):** 50 rows 44 s (204 calls), 200 rows 159 s (800 calls): about 0.8 s per row, 0.2 s per call, 4 calls per row. 500 rows is about 7 minutes (2000 calls) with the page kept open; closing it stops the import. Nothing is changed; whether to lower the 500-row limit or batch is the owner's decision.

**Found, not changed (design questions and bugs for the owner):**
- **Re-import always duplicates.** `importId` is renewed on every file pick (`import-view.tsx` `onFile`), so the idempotency keys never repeat in practice; the same sheet imported twice, on the same page or a new visit, creates every product twice (pinned by test (g)). Option A: warn before import when the seller already has a product with the same title or variant code. Option B: derive `importId` from a hash of the file (kept for the session), so the same file is a replay; a changed file is still new products. Neither gives "update existing products", which has no spec.
- **Missing pickup address fails every row after the product exists.** Without an active pickup address `seller_set_stock` answers `no_warehouse` even for stock 0, so each row ends "failed" and leaves a draft with a variant and a price but no stock. The sheet check does not look. Cheap fix: read `get_pickup_address` on the import screen and block "Import" with the existing message.
- **A description over 5000 characters passes the sheet check and is refused by the server** (`seller_create_product`, 0057); test (c) uses it as its real "server refuses a row" case and will need another case once the preview checks it.
- **Stop is checked between rows**: the row in flight is finished, then the summary says "You stopped the import". Every product made is whole (variant and price), pinned by test (d).
- **The seller list shows stock only for `ready` variants** (0056), so a one-of-a-kind variant shows 0 in stock.
- **A login with two sellers.** On hosted dev the number 9999900001 owns Rangoli Home Studio and a second seller (`da309289`); the app always works as the first, and Settings > Delivery fails with `seller_selection_required` for it (the 0067 multi-seller question is `[TBD - client]`). The test run gave `da309289` a fake pickup address (DEMO 12 Johari Bazaar, Jaipur 302003) through `api.set_pickup_address`. The Annapurna demo seller's `owner_user_id` is not the login, so `seller_delete_product` answers `forbidden` there: do not import as 9999900002.
- **Left on hosted dev by design:** 3 archived stock-bearing drafts per run of test (a) (stock history blocks hard delete, 0081), plus 3 from an early probe run on Annapurna (archived with the app's archive RPC). Everything else is deleted.


## 17. Seller and admin accessibility pass (2026-12-15)

Mocked-backend Playwright specs (`playwright.signed-in.config.ts`, `pnpm test:e2e:signed-in`; fake Supabase URL, fake aal2 session, unmocked RPCs fail the test). axe WCAG 2.2 AA (serious and critical fail), one h1, touch targets (seller 48 px, admin 44 px through `--target-min`), focus ring, dialog keyboard. **Not in CI** (CI runs no Playwright spec, docs/05 section 36); run by hand.

- **Core set, run by default:** seller at 360 px English: dashboard, orders list, order detail (accept/reject, pack and send, code entry), notifications, payments, products list, product detail, store edit, delivery, more; Hindi: dashboard, order detail (pack, code entry), payments, product detail. Admin at 1280 px English: dashboard, orders, finance, KYC review and its confirm dialog, moderation, grievances queue and detail. Shared seller specs (skip link, route focus, chart tables) always run.
- **Everything else is `test.skip`** ("not in the core set"); run all with `E2E_SIGNED_IN_FULL=1`. Last core run: 18 passed, 13 seller focus-ring failures then fixed (global `:focus-visible` rule), re-run 15 of 15 seller specs passed.
- **Fixed:** chart text alternatives (`ChartData` table), focus to the main heading after navigation (`RouteFocus`), tab pattern, field-tied errors, h1 on detail routes, touch targets, dialog focus return on KYC confirm, grievance and delivery-exception dialogs.
- **Known contrast findings (brand colours, owner decides, not changed):** success StatusChip 4.31:1 (`#007e57` on `#e3efea`); warning chip about 3.2 to 3.3:1 (`#b67700` on `#f4edde`), seen in catalog governance and delivery exceptions.
- **Open:** 14 `test.fixme` focus-return tests (admin-users dialogs, grievance sheet, delivery-exception sheet); admin-users tabs and select have no focus ring (other chat's folder); order, customer, return, trust and catalog detail sheets have no h1 or main behind them; onboarding step buttons had one target-size warning (not re-checked); store forms do not focus the first invalid field; `<p>` in `<p>` warning on the trust screen; sellers directory name links are 19 px.
- **Not measured:** Hindi layout shift, service-worker policy, Lighthouse medians. `scripts/checks/first-load-js.mjs` is storefront only and was not run. No real screen reader or device check.

## 18. Kill switches and the site notice (0119, 0120, C-123, C-124)

Built: the site notice line above the header on every `(shop)` page (not on login and account pages, which use the separate AuthShell), and plain-words messages on checkout when staff stopped cash on delivery (for everyone, or for named shops) or all new orders (en and hi, drafts for review). Not built: the notice on login and account pages, a "your cart has an item from a switched-off category" warning in the cart (checkout refuses it), and a message on the product page when a shop's home delivery is paused. No browser E2E exists for the switches.

## 19. Real 404 for an unknown collection, and `/search?q=a` (owner decisions, 2026-12-26)

- **Collection 404: not possible with Cache Components, tested.** `/collections/{unknown}` answers HTTP 200 with the 404 view streamed after the status (`x-nextjs-postponed`), and so do `/c/{unknown}` and `/p/{unknown}`. Tried: await `params` and read the (cached) collection BEFORE the `<Suspense>`, call `notFound()`, add `generateStaticParams` with one sample id. Build passes; the sample id then prerenders a real 404, but every other id (unknown UUID or `not-a-uuid`) still got 200, because Next serves the partial-prerender shell for params it did not prerender and resolves them while streaming. A real 404 for arbitrary ids would need every active collection id listed in `generateStaticParams` (CMS data that staff change at runtime) or leaving Cache Components for this route. Not done; the change was reverted. What protects search today: the 404 view is `noindex, nofollow` (`generateMetadata`), and the sitemap lists no collection pages.
- **`/search?q=a` fixed.** A one-character query is no longer sent to the database: the page answers at once with "Type a little more" (same two-character floor as the suggest box, `isQueryTooShort`, en and hi). Measured locally after the change: about 0.5 s on a cold server.
