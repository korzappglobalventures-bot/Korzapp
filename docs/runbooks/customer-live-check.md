# Customer (storefront): manual check list (hosted dev only)

Purpose: walk the whole customer side once in a real browser, from the home page to a delivered order, a return, a support ticket and the privacy centre. It is the overview; the deeper flows have their own lists (see the end).
Source: `apps/storefront/src/app/[locale]/(shop)/*` (home, `c/`, `p/`, `shop/`, `search`, `cart`, `checkout`, `pay`, `orders`, `account/*`, `help/*`, `grievance/*`, `returns`, footer pages, `how-we-rank`), `login`, `features/*`, strings `packages/i18n/locales/{en,hi}/{catalog,search,checkout,orders,returns,reviews,wishlist,account,privacy,support,legal,notifyPrefs,pwa}.json`. Written from the code; **not run in a browser by the author.**

The storefront at a glance: header (logo, search box, "Deliver to {pincode}", cart, account), the home page (banners, collections and Deals, recently viewed for a signed-in customer, fresh products), categories, shop pages, product pages, search, cart, checkout, orders, account (details, addresses, wishlist, returns, message settings, privacy), help and tickets, grievance, policy pages, and a footer on every page. English and Hindi. Installable as a phone app (PWA).

## Before you start

1. `pnpm run dev`: storefront `http://localhost:3100` (seller 5174 and admin 5175 to cause changes). Demo data (`supabase/seed/dev_demo.sql`): 8 products from 2 shops.
2. Test customer 9999900002 (OTP `123456`); a never-used test number for first-time paths (see the sign-up list). Use a private window for the signed-out parts.
3. Only test numbers get SMS in the sandbox; the only online payment is the dev test page.
4. For the money and delivery parts keep a seller window (9999900001) open.

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. Home and browsing (signed out first)

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Open `/`. | Header, banners (if any), collections and a "Deals" label where set, "Fresh from local makers" products; no signed-in-only rails. Details: `home-cms-live-check.md`. | |
| A2 | Open a category from the header or a product card. | `/c/{slug}` with the count of products, a grid, sort or paging, delivery words when a pincode is set. | |
| A3 | Open a shop page `/shop/{slug}`. | Logo, name, city, Verified Maker badge only if approved, the maker's story as plain text, the shop's products, a "Report this shop" link. | |
| A4 | A category with no products. | A friendly empty state, no error. | |
| A5 | A wrong address `/p/not-a-product`, `/c/nope`, `/shop/nope`. | One calm "not found" page each, with a way home. | |

## B. Search

(Full list: `search-autocomplete-live-check.md`.)

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | Type 2 or more characters in the header box. | Suggestions after a short pause; Enter opens `/search`. | |
| B2 | Search "pital", "पीतल" and "brass". | Brass products for all three. | |
| B3 | Use filters and sort; copy the URL into a new tab. | Same results (state is in the URL). | |
| B4 | A typo ("braas"). | "Did you mean" with a corrected word. | |

## C. Product page

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | Open a product. | Title, photos with a gallery, price with MRP, "Sold by {shop}" linking to the shop, details, stock state. | |
| C2 | A product whose price came down. | "Lowest price in the 30 days before this price: ₹…" (the prior price line). | |
| C3 | The Delivery section. | The delivery options the shop offers; "delivers to your pincode?" with a pincode box (it informs only, never blocks Add to cart). | |
| C4 | The Returns section. | Perishable and made-to-order notes, "If an item is faulty... you are still covered", the window ("to be confirmed" until set), a link to the policy. | |
| C5 | A customised product. | "Make it yours" fields with a counter; the price with your options; the note that it is paid online and not returnable for a change of mind. | |
| C6 | Reviews and questions (below the product). | Rating summary, reviews with "Verified purchase", questions and answers; writing needs sign in. | |
| C7 | Out of stock product. | "Out of stock"; Add to cart is disabled with a clear reason. | |
| C8 | Share or reload the URL. | Same page; the page title and description are sensible (SEO). | |
| C9 | Heart (save for later). | Signed out goes to login and back; signed in fills at once (see `wishlist-live-check.md`). | |
| C10 | Wait 5 seconds on a product while signed in, then open home. | The product is in "Recently viewed" (see `recently-viewed-live-check.md`). | |

## D. Reviews and questions (signed in)

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | A product you bought and received. | You can write a review (rating, title, words, language); it is "waiting to be checked" and appears after approval. | |
| D2 | A product you did not buy. | The review form is blocked with a reason ("You have already reviewed..." or not eligible). | |
| D3 | Edit your review; delete it. | An edit goes back to waiting; a delete is soft and the purchase stays "already reviewed". | |
| D4 | Report someone else's review. | Accepted once per version of the words; it never hides the review. | |
| D5 | Ask a question; answer another's. | "Thank you. Your question will appear here once it has been checked." | |

## E. Cart, checkout, payment, orders

| # | Do | Expect | Result |
|---|---|---|---|
| E1 | Cart as a guest, then sign in. | The cart is kept and merged with a notice. Full list: `cart-live-check.md`. | |
| E2 | Checkout with COD and with the test online payment. | Four steps, totals consistent. Full list: `checkout-live-check.md`. | |
| E3 | Orders list, the order page, cancel, change address, invoice, buy again. | Full list: `orders-live-check.md`. | |
| E4 | Delivery code. | A 6-digit code is on the order page once it is out for delivery; never sent by SMS. | |

## F. Returns

| # | Do | Expect | Result |
|---|---|---|---|
| F1 | A delivered order inside its window (returns switched on). | A "Return or exchange" button; choose items, quantity, reason, photos (a fault needs one), pickup or drop-off. | |
| F2 | After sending. | A short code, status "return requested", a pickup code after the seller accepts, and the refund shown with the amount once the check passes. Full list: `returns-live-check.md`. | |
| F3 | Account, Your returns, and `/returns`. | The list; `/returns` goes to Account, Your returns (or to sign in and back). | |

## G. Account

| # | Do | Expect | Result |
|---|---|---|---|
| G1 | `/account`. | Your mobile number ("cannot be changed here"), name (up to 80 characters), email ("Not verified", nothing is sent to it), Save. | |
| G2 | Addresses. | Add, edit, make default, delete with a confirm, at most 10; optional "Pin my delivery spot". | |
| G3 | Wishlist. | Items with live price and stock, Move to cart, Remove. | |
| G4 | Message settings (`/account/notifications`). | Per channel choices (for example WhatsApp offers) save with "Saving…"; legally required messages cannot be turned off; nothing is sent by SMS or WhatsApp in the sandbox. | |
| G5 | Sign out; "sign out everywhere". | Signed out here, or on every device with a new OTP needed. | |

## H. Privacy centre (`/account/privacy`)

| # | Do | Expect | Result |
|---|---|---|---|
| H1 | Consent switches. | Each shows On or Off and "Saving…"; the change is remembered after reload. | |
| H2 | Ask for a copy of your data. | "We are preparing your file. This page shows it here when it is ready."; status Waiting, then Ready with a download that works once and expires (needs the worker running). | |
| H3 | A second request soon after. | "You asked for a copy recently. You can ask again after {time}." | |
| H4 | Delete the account (a THROWAWAY number only). | A warning of what is removed (name, email, phone, addresses, cart, recently viewed...), a cooling-off period (default 7 days on dev), and you are signed out everywhere; an open order or return blocks erasure with a reason. | |
| H5 | Cancel the deletion during the cooling-off. | It can be cancelled before the day. | |

## I. Help, grievance and policy pages

| # | Do | Expect | Result |
|---|---|---|---|
| I1 | `/help`. | "What do you need help with?" with categories (order, payment and refund, account...), FAQs when staff have published some, "Raise a formal grievance". | |
| I2 | Signed out. | "Sign in to raise a ticket or see your earlier ones." | |
| I3 | Signed in, "Raise a ticket" (or from an order, "About order {number}"). | A form with a category, your words; after sending the ticket page with the thread, status, reply box. | |
| I4 | A staff reply (admin Support). | It shows in the thread; the status "Waiting for your reply"; you can reply. | |
| I5 | `/grievance`: name, contact, category, words. | "We will acknowledge this by {date}" and a way to check the status at `/grievance/status`; too many tries gives a wait message. The grievance officer's real name is not shown yet. | |
| I6 | Footer: Terms, Privacy, Returns and refund, Shipping, Grievance officer, How we rank, Contact, About. | Every link opens; the policy pages are placeholders (structure only, no legal text) unless staff have published text (Terms, Privacy, Shipping). | |
| I7 | `/how-we-rank`. | A plain explanation of ranking (relevance only today; a draft wording). | |

## J. Language, phone app and offline

| # | Do | Expect | Result |
|---|---|---|---|
| J1 | Switch English and Hindi on several pages (home, product, cart, checkout, orders, account). | All words switch; numbers and prices stay correct; Hindi is a draft wording. | |
| J2 | On a phone or a narrow window, open the browser menu and look for "Add to home screen" or the app's own prompt. | "Add Korza to your home screen" can be shown or dismissed ("Not now"); on iPhone the Share hint shows. | |
| J3 | Go offline in DevTools and open a page you have not visited. | An offline page, not the browser's dinosaur. | |
| J4 | A new version is deployed while the page is open. | "New version available. Reload to update." | |

## K. Quality, speed and access

| # | Do | Expect | Result |
|---|---|---|---|
| K1 | 360 px window through A to I. | One column; nothing overflows sideways; buttons at least tap size. | |
| K2 | Keyboard only through search, a product, the cart and checkout. | Everything reachable; focus visible; the skip link works. | |
| K3 | Slow 4G on `/`, a product and `/search`. | Content appears quickly (the page shell first); note the times. | |
| K4 | Screen reader pass on the product page and the cart. | Headings, buttons and prices are named; status changes (cart updated, saved) are announced. | |
| K5 | `/sitemap.xml` and `/robots.txt`. | Open and sensible; product, category and shop URLs listed; no private page listed. | |
| K6 | A private page signed out (`/account`, `/orders`). | Sent to login, never shows data. | |
| K7 | One customer's order or ticket opened by another (change the id). | "Not found", never the other customer's data. | |

## What to report back

- Any page that showed another person's data, or a private page without sign in.
- Any total, price or stock that differed between the product page, cart, checkout and order.
- Any word that is not translated or shows a raw key.
- The exact text of any message not in this list.
- Which pages felt slow on a phone.

## Known limits (not bugs)

The legal and policy pages are placeholders until the client and counsel supply text; GST on invoices is a placeholder (zero); no real SMS or WhatsApp (sandbox) and no real online payment (test page only); no guest wishlist or guest recently viewed; the grievance officer's real name and the complainant's copy by message are not built; review photos are not accepted; return windows and refund rules come from client decisions still pending; the Hindi is a draft.

## Related lists

`signup-live-check.md`, `login-otp-live-check.md`, `search-autocomplete-live-check.md`, `home-cms-live-check.md`, `wishlist-live-check.md`, `recently-viewed-live-check.md`, `cart-live-check.md`, `checkout-live-check.md`, `orders-live-check.md`, `returns-live-check.md`, `mock-payment-test-journey.md`.
