# UI audit inventory (storefront, seller, admin)

Built from the route files on 2026-12-23. This is the list of everything to inspect and improve. It has
three parts: A. what is checked on every screen (the audit dimensions), B. every screen of the three apps,
C. the shared building blocks. Part D counts the work. Nothing here is fixed yet.

## A. Audit dimensions (what is checked, on every screen)

Each line is one check family. The engine turns the machine-checkable ones into rules; the rest go to a
reviewer (a Claude worker looking at the screenshot).

### A1. Lists and pagination
- Page size is sensible; "next / previous" or "show more" is used consistently for the same kind of list.
- The page says where you are ("Page 2", "21 to 40 of 130", or a plain count); no count claims more than is loaded.
- The last page, an empty page and a page past the end behave (no blank screen, no stuck button).
- Filters, sort and page survive reload, back and forward; changing a filter returns to page 1.
- The scroll position after "next" lands at the top of the list; a failed "show more" says so and can retry.
- Admin queues: total, filters, sort and keyset paging match across desks.

### A2. Page layout and grids
- Content width, side gutters and vertical rhythm are the same on comparable pages.
- Columns collapse in a sensible order at 360, 390, 768, 1024, 1280, 1536 px; no horizontal scroll at any width.
- Two-column pages (product, order, cart) keep the main action visible; side panels do not push content off screen.
- Sticky bars (header, bottom nav, cart bar, action bars) do not cover content, focus or the last row.
- Card sizes, grid gaps and image shapes are uniform inside one list.
- Page works at 200% zoom and with large system text.

### A3. Headings, titles, breadcrumbs, back links
- One h1 per page, in the same place; heading levels do not skip.
- Page title says what the screen is; browser tab title matches.
- Breadcrumb or back link on every detail page, in the same place, a big enough target, and it goes where it says.
- Section headers: same size, weight and spacing for the same level everywhere.

### A4. Buttons and actions
- One primary action per view; its place is consistent (form footers, dialog footers, page headers).
- Button order in a footer is the same everywhere (primary side, cancel side), and on mobile the primary is reachable with a thumb.
- Destructive actions are separated, named in plain words and confirmed; they are not styled like the primary.
- Labels say the action ("Send question", not "Submit"); same action, same word, in both languages.
- Loading, disabled and success states exist and keep the button width (no jumping).
- Icon-only buttons have a name; icon plus text lines up; touch targets meet 44/48 px.
- Links that look like buttons and buttons that look like links are used correctly.

### A5. Forms
- Label above field, hint under it, error under it (or one summary at the top for long forms), same everywhere.
- Required and optional are marked the same way; field order follows how people think.
- Input types and keyboards fit the data (phone, pincode, amount, email); autofill hints are set.
- Fields are grouped and sized by the length of the data (a pincode field is not full width).
- Validation timing (on submit, not while typing the first time) and error wording are consistent.
- Multi-step forms show where you are, keep what was typed, and say what happens next.
- After success there is a clear confirmation and the next step; after failure nothing typed is lost.

### A6. Tables and dense data (mostly admin)
- Numbers right-aligned, text left, dates in one format; units in the header.
- Header stays visible when scrolling; wide tables scroll inside their box on small screens.
- Row actions in one place; the whole row or one link is the open target, not both.
- Column order and names match across similar desks (orders, returns, support).
- Long cells truncate with a way to read all of it; empty cells show a dash, not a blank.
- Status columns use the shared status chip with the same colours and words.

### A7. Dialogs, sheets and drawers
- Right size for the content; scrolls inside when tall; bottom sheet on phones where it helps.
- Title says the decision; footer buttons in the standard order; Escape and the close button both work.
- Focus goes in, stays in, and returns to the opener; the page behind does not scroll.
- Reason fields: required or optional is stated; the error is next to the field.

### A8. Content formatting
- Money: ₹ with Indian digit grouping (₹1,23,456), two decimals only where paise matter, never raw paise.
- Dates and times: day month year in en-IN / hi-IN, IST, relative time where it helps, never US order or ICU `long`.
- Numbers, percentages, quantities, weights and sizes: same style, plural forms correct in both languages.
- Phone, pincode, address blocks, order and invoice numbers, UTR and reference ids: one display pattern each; long ids shortened with the full value on demand.
- Truncation: single-line ellipsis vs wrap decided per element; very long words and names do not break the layout.
- Status labels, chips and badges: sentence case, plain words, no raw codes (`kyc_pending`) anywhere.
- Lists of items inside text ("2 items from 1 shop") read naturally.

### A9. Text and copy
- Plain words, short sentences; the same thing has the same name everywhere (see `docs/HINDI-GLOSSARY.md`).
- Errors say what happened and what to do next; empty states say why it is empty and what to do.
- No raw message keys, `undefined`, `[object Object]`, error codes or developer words on screen.
- Capitalisation and punctuation rules are the same in every app (title case vs sentence case, full stops).
- Hindi: same meaning as English, no overflow, line height and font good, mixed Latin and Devanagari in one line looks right.
- Placeholders are examples, not instructions; helper text is not repeated by the label.

### A10. States
- Loading: skeleton has the shape of the final content and does not make the page jump; spinners only inside buttons.
- Empty, error, forbidden, offline, partial data, stale data, not found: each exists and looks designed.
- Success feedback after every write, in the same style (inline message or toast, one rule).

### A11. Navigation and chrome
- Header, footer, bottom nav, side nav: same items in the same order, active state visible, badges correct.
- Language switch, account menu, cart link, notification bell: place, size, label.
- Deep links, tab order, skip link; 404 and error pages inside the normal chrome.

### A12. Images and media
- Fixed aspect ratios so nothing jumps; placeholders for missing pictures; alt text says something useful.
- Gallery behaviour on phone (swipe, thumbnails); logos and avatars crop the same way; no stretched pictures.

### A13. Visual consistency
- Colour, radius, border, shadow, spacing and type scale come from tokens; no one-off values.
- Cards, chips, badges, alerts and icons look the same everywhere; icon sizes follow the text.
- Light, dark (admin follows the system) and the seller outdoor/delivery theme.

### A14. Print and downloads
- Invoice, shipping label, CSV sample sheets, exported files: layout, page breaks, fonts, units, dates.

### A15. Realistic data
- Zero, one, many, the page boundary (exactly 1 page, exactly 2), very long names, very long Hindi text, large amounts, unicode, missing optional fields.

### A16. Page feel
- Layout shift, jumpy skeletons, tap delay, optimistic updates, scroll restore after back.

## B. Screens

Counts: storefront 32, seller 29, admin 43 routes. 104 in total. "States" are the variants worth a capture.

### B1. Storefront (`apps/storefront`, 32 routes, English and Hindi)

Discovery
- `/` home: banner strip, category tiles, rails (deals, collections, recently viewed), trust strip. States: with and without CMS content, signed in and out.
- `/search`: box and suggestions, filter panel (sheet on phone), applied chips, sort, results grid, keyset paging, empty and "did you mean", pincode box. States: many results, one, zero, filtered to zero, last page.
- `/c/[slug]`: breadcrumb, subcategory chips, grid, numbered paging. States: page 1, middle, last, empty category, unknown (404).
- `/p/[slug]`: gallery, price block, variants, add to cart, delivery and pincode, return terms, seller block, reviews, Q&A. States: in stock, out, made to order, with and without reviews, customisation fields, long title, no photo, signed in as buyer.
- `/shop/[slug]`: shop header, story, products, sort, next page. States: with and without logo, story, products.

Buying
- `/cart`: lines with photos, quantity, remove, coupon box, summary, bottom bar on phone. States: empty, one shop, several shops, price changed, signed out, coupon applied and refused.
- `/checkout`: address step, delivery per shop with slots, payment choice, coupon, place button (two places). States: no address, new address form, blocked shop, COD refused, prepaid closed, error.
- `/pay/[orderId]`: mock pay and Razorpay pay pages. States: pending, success, failed.

Account
- `/login`: phone, OTP, errors, resend timer.
- `/account`, `/account/addresses`, `/account/wishlist`, `/account/notifications`, `/account/privacy`, `/account/returns`, `/account/returns/[id]`. States: empty and populated; export and erasure panels; return timeline.

Orders
- `/orders` (list, buy again), `/orders/[id]` (timeline, courier and rider blocks, delivery code, change address, raise ticket, start return), `/orders/[id]/invoice` (print layout).

Help and information
- `/help`, `/help/new`, `/help/tickets/[id]`, `/grievance`, `/grievance/status`, `/terms`, `/privacy`, `/returns`, `/shipping`, `/about`, `/contact`, `/how-we-rank`. Legal pages: long text formatting, headings, dates (en-IN / hi-IN), table of contents, draft banner.

System
- Not-found, error view, `/missing`, offline, install banner, site notice banner, header and footer on every page, language switch.

### B2. Seller app (`apps/seller`, 29 routes, English and Hindi, 360 px first)

Entry and onboarding
- `/login`; `/onboarding` (create store); `/onboarding/status` (five steps: details, bank, pickup, documents, submit; status after submit).

Daily work
- `/` dashboard (stat cards, chart, to-do, delivery-agent variant); `/orders` list (tabs, cards, paging); `/orders/[shipmentId]` (accept, produce, pack with photo, dispatch, courier panel, rider panel, delivery code, invoice link); `/invoices/[shipmentId]` and `/labels/[shipmentId]` (print).
- `/products` list (filters, status chips, paging), `/products/new`, `/products/[id]` (photos, variants, stock, price, customisation, attributes, send for review, pause, archive), `/products/import` (bulk upload with row results).
- `/returns`, `/returns/[id]`; `/reviews` (reply, answer); `/support`, `/support/[id]`; `/coupons`, `/coupons/new`, `/coupons/[id]`.

Money and settings
- `/payments` (tabs: balance, statement, settlement request, COD, deposit, bank change, activity), `/earnings`, `/notifications`, `/more`.
- `/settings/store`, `/settings/delivery` (zones, slots, cut-off, fees), `/settings/maker`, `/settings/commission`, `/settings/messages`.

System
- Header with bell and language, bottom nav (Home, Orders, Products, Payments, More), delivery-agent shell, empty states, skeletons, error, offline.

### B3. Admin app (`apps/admin`, 43 routes, English first, Hindi where strings exist, laptop and tablet)

Entry
- `/login`, `/mfa/enroll`, `/mfa/verify`, `/` dashboard (queues, charts, shortcuts).

Queues and desks (list plus detail where one exists)
- Orders (`/orders`, `/orders/[id]` with override dialogs), Returns (`/returns`, `/returns/[id]`), Support (`/support`, `/support/[id]`), Grievances (`/grievances`, `/grievances/[id]`), Delivery exceptions (`/delivery-exceptions`, `/delivery-exceptions/[id]`, courier and rider desks), Trust (`/trust`, `/trust/[id]`), Customers (`/customers`, `/customers/[id]`).
- Sellers (`/sellers`, `/sellers/[id]`, funnel), KYC (`/kyc`, `/kyc/[id]` with document preview), Maker verifications (`/maker-verifications`, `/maker-verifications/[id]`), Moderation (`/moderation`, `/moderation/[id]`), Reviews (`/reviews`), Brands (`/brands`).

Catalogue and growth
- Catalog governance (`/catalog-governance`), Catalog waves (`/catalog-waves`, `/catalog-waves/[id]`), Search synonyms (`/search-synonyms`), CMS (`/cms`), Content (`/content`), Coupons (`/coupons`), Fees (`/fees`), Flags (`/flags`).

Money, compliance, platform
- Finance (`/finance`, many tabs: settlements, refunds, reconciliation, disputes, linked accounts, transfers, go-live, alerts), Reports (`/reports`), Compliance (`/compliance`), Audit (`/audit`), Notifications (`/notifications`), Admin users (`/admin-users`).

System
- Shell (side nav, header, account menu), dialogs (about 26 files), tables (about 25 files), empty, error, forbidden, loading.

## C. Shared building blocks (fix once, fixes everywhere)

`packages/ui`: Button, Card, Alert, Dialog, AlertDialog, Sheet, Field, Input, Textarea, Label, DigitsInput, Skeleton,
Spinner, icons; product blocks: AppShell, AppHeader, BottomNav, SideNav, AuthShell, PhoneOtpForm, Breadcrumb,
PaginationNav, ProductCard, ProductGrid, ProductCardSkeleton, PriceBlock, StockBadge, StatusChip, Gallery,
SellerBlock, VerifiedMakerBadge, EmptyState, SectionHeader, CategoryTiles, Chips, BrandMark, charts.
Tokens: `packages/ui/src/styles/globals.css` (light, dark, outdoor). Formatting helpers: `formatPaise`, `formatDateTime`,
`formatRelative`, `legal-date`. Message files: `packages/i18n/locales/{en,hi}`.

## D. Size of the work

| | Routes | Languages | Widths | States per screen | Captures (about) |
|---|---|---|---|---|---|
| Storefront | 32 | 2 | 360, 768, 1280 | 4 | 770 |
| Seller | 29 | 2 | 360, 768 | 6 | 700 |
| Admin | 43 | 1 (Hindi spot checks) | 1280, 768 | 6 | 520 |
| Total | 104 | | | | about 2,000 |

Roughly 20 check families (A1 to A16 split further) times about 2,000 captures. Most checks are automatic; the rest
are a reviewer reading the screenshot.
