# Storefront (customer site) backlog

Working list for `apps/storefront` (the Korza customer site), written 2026-12-11. It measures what is built against
`03-PRD.md` §4.1 (Customer storefront), then lists extra ideas and a suggested order. It is a planning aid, not a
spec: scope decisions stay in the PRD, and anything marked `[TBD]` there stays a question until the client answers.
Update the status column in the same change that builds an item.

## 1. Built (2026-12-11)

OTP sign-in (en, hi) · home with categories and a product grid · category pages · product page (gallery, variants,
seller identity with GSTIN, stock badges, structured data) · cart with live price and stock re-checks · checkout
(address book, COD, test-mode online payment) · orders list and detail (cancel before the seller accepts, "Pay now",
refund status).

## 2. Left in the PRD §4.1 Launch list

| Area | What is missing | Buildable now? | Status |
|---|---|---|---|
| Search | Built (0048-0050): header box with autocomplete, `/search` with filters (category, price, country of origin, in stock), sort, keyset paging, "How we rank" placeholder. **Left:** brand and rating filters (no data), pincode serviceability, "Did you mean", vector search, real ranking text | Phase 2 items blocked on data | partly built |
| Guest cart | Cart needs a login; PRD says browsing is open and buying needs OTP, so a guest cart merged on sign-in (`merge_guest_cart` in DBSCHEMA §10) | Built on branch `feat/guest-cart` (0053, C-53..C-55): add to cart signed out, cart page, sign in to checkout, merge notice. Left: Turnstile on guest cart creation (no keys), per-IP limit at the edge | built, pending apply |
| Order tracking | No timeline from the recorded shipment events; no invoice download (seller named as prominently as Korza); no "change address once before dispatch" | Timeline yes; invoice needs a PDF renderer | open |
| Account and privacy centre | Only a stub: profile, address book page, "log out everywhere", marketing-consent toggles, data export, erasure, account deletion (DPDP) | Mostly yes | open |
| Legal pages and footer | No footer links: Terms, Privacy, Return and refund policy, Shipping, grievance officer page (48 h acknowledgement, DESIGN 6.2) | Structure and form yes; legal text from client/lawyer | open |
| Help and support | No help centre, no ticket on an order | Yes (ticket tables not built) | open |
| Home page | Only a product grid: banners, deals, recently viewed, shop pages and maker stories, "shops near you" | Recently viewed and banners yes; shop pages need a public store read (see §5) | open |
| Product page | Prior price (needs price history), delivery options with promise date, return terms in plain words, customisation fields, reviews | Partly | open |
| Reviews and ratings | Verified buyers only; needs orders to reach `delivered` (order lifecycle not built) | After delivery exists | blocked |
| Returns, exchange | Reason, photos, pickup slot, refund date; return window and rules are `[TBD]` | Not yet | blocked |
| Pincode serviceability | Pincode set early, deliverability and promise on every listing; the served-pincode list needs the client | Structure only | blocked |
| Wishlist, save for later | Not built | Yes (small table) | open |
| Installable PWA | The seller app has it, the storefront does not | Yes | open |

## 3. Ideas beyond the PRD list

1. **"Buy again"** on past orders: cheap and high value.
2. **Clearer order status copy**, so a customer always knows what happens next.
3. **Trust signals**: Verified Maker badge and maker story on the product page (DESIGN 6.5); needs the seller store profile.
4. **SEO**: sitemap, robots, social-share images, English and Hindi language alternates.
5. **Speed and accessibility pass**: product images are plain `<img>` today (real sizing, LCP), axe on the storefront
   pages, real Lighthouse targets (the CI budget job has no meaningful thresholds yet).
6. **More browser tests**: Hindi flow, mobile viewport, accessibility checks on storefront pages.
7. **Back-in-stock "notify me"**: record the interest now, send later when SMS/WhatsApp exists.

## 4. Suggested order

1. Search with filters (biggest gap).
2. Order timeline and tracking.
3. Guest cart with merge on sign-in.
4. Account page and address book.
5. Footer, policy and grievance pages.
6. SEO, then PWA and speed.

## 5. Working split and dependencies

- **Split:** the storefront UI pages are one person's lane; the database functions and pgTAP tests each page needs
  (search, timeline, guest-cart merge, consent and erasure) are the other's. Agree the exact function signature first,
  then work in parallel. Never edit the same files at the same time.
- **Shop pages** need a **public** store lookup (anyone can read a store's name, logo and story). Migration 0043 only
  has `get_my_store` and `update_store_profile` for the owner, so the seller-module owner must add a public read.
- **Seller app routes** belong to the seller-module owner: storefront work never touches them.
- **Blocked on the client or others** (do not build yet): real payments (Cashfree keys), real SMS/WhatsApp (DLT, MSG91),
  GST and fee engine (CA), the full order state machine (`[TBD]` states), the served-pincode list, legal text.
