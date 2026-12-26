# Korza — Design System Reference

Companion to `CLAUDE.md` (agent guidance), `03-PRD.md` (product), `ARCHITECTURE.md` (technical), `05-system-design.md` (binding engineering design) and `RULES.md` (always/never rules). This document describes **how the product must look and feel**: tokens, layout, components, iconography, per-surface identity, and the compliance rules the UI has to obey.

**Status:** the tokens in `packages/ui/src/styles/globals.css` and the shared components in `packages/ui` are built and used by all three apps; screens are being restyled to the brand in `BRAND.md`. Where this document says "planned", check the code first and correct the wording.

**Brand: Korzapp.** Brand rules (name, voice, logo, palette, imagery, motion) are in [BRAND.md](BRAND.md). The palette ("Chambal Teal on white", 2026-12-21) is a recommendation the client can still change; swapping it must stay a token-only change (Section 1.2). The logo is the client's existing logo, unchanged.

---

## 1. Design Tokens

### 1.1 Architecture: three layers, one stylesheet

Source of truth: `packages/ui/src/styles/globals.css`, shared by every app (storefront, seller, admin, customer web views). Tailwind v4 with `@theme inline`; shadcn/ui `style` and `baseColor` identical in every workspace, `iconLibrary: lucide` [V https://ui.shadcn.com/docs/monorepo].

| Layer | Examples | Rule |
|---|---|---|
| **Primitive** (raw scale) | `--k-blue-600`, `--k-space-4` | Never used in components. |
| **Semantic** (purpose) | `--background`, `--foreground`, `--primary`, `--success`, `--warning`, `--info`, `--destructive` | Flip per theme and surface. **Components use only these.** |
| **Component** (narrow) | `--price-sale`, `--promise-fast`, `--badge-cod-bg` | Only when one component needs its own token. |

- Semantic variables live in `:root` and `.dark`, then map with `@theme inline { --color-primary: var(--primary); }`, the documented pattern for runtime-themed variables [V https://tailwindcss.com/docs/theme, https://ui.shadcn.com/docs/installation/manual]. Use OKLCH values.
- Dark variant: `@custom-variant dark (&:where(.dark, .dark *));` [V https://tailwindcss.com/docs/dark-mode].
- Tailwind v4 uses an **empty `tailwind.config`** in shadcn workspaces, and the shared stylesheet registers other packages with `@source "../../../packages/ui"`; without `@source`, classes silently disappear [V https://tailwindcss.com/docs/detecting-classes-in-source-files].
- **One colour system only.** **No raw hex, no Tailwind palette colours (`blue-600`, `gray-800`) and no `style={{color}}` in components or pages.** Doctylia ended up with two live colour systems (CSS variables and a hardcoded hex scale) and several status-colour clashes; Korza forbids that from day one. CI lint enforces it [U].

### 1.2 Brand palette (BRAND.md section 6)

Roles and values. Full ramp, contrast figures and usage rules are in `BRAND.md` section 6.

| Role | Light value | Used for |
|---|---|---|
| `--primary` | teal-600 `oklch(0.52 0.10 195)` = #007A7B, 5.2:1 on white | Primary CTA, links, active nav, focus ring |
| `--primary-hover` | `oklch(0.46 0.09 195)` = #006768, 6.7:1 with white text (dark theme `oklch(0.76 0.1 195)`, outdoor `oklch(0.38 0.075 195)`) | Hover of a solid primary fill (`hover:bg-primary-hover`). Hover darkens, never lightens: `bg-primary/90` gives #198788, 4.3:1, which fails AA while the pointer is on the button |
| `--background` | white | Page canvas (like Zepto and Blinkit); photos sit on cream tiles |
| `--foreground` | ink #0B110F, 19:1 | Body text |
| `--card`, `--secondary`, `--muted`, `--border` | white, Doria cream #F8F5EC, soft grey-green | Surfaces, soft fills, dividers |
| `--success` | true green hue 150, `oklch(0.48 0.115 150)` = #1F6F38, 6.2:1 on white | Paid, delivered, refunded (kept apart from the teal brand). Darkened 2026-12-23 (wave 1, D7): chip text and icons on the 10% and 15% tints now pass 4.5:1 over white and cream (was #287C42: 4.3:1 on a tint over cream) |
| `--warning` | dark amber `oklch(0.47 0.1 62)` = #824C11, 7.0:1 on white | Pending, near-cap, expiring (readable as text). Darkened 2026-12-23 with success (5.1:1 on a 15% tint over cream) |
| `--info` | blue hue 255 | Neutral information, in-progress |
| `--destructive` | vermilion hue 28 | Errors, cancel, delete, failed; never discounts |
| `--destructive-hover` | `oklch(0.46 0.18 28)` = #A50F11, 7.9:1 with white text (dark `oklch(0.72 0.15 28)`, outdoor `oklch(0.35 0.17 28)`) | Hover of a solid destructive fill (`hover:bg-destructive-hover`) |
| `--maker` / `--maker-foreground` | marigold #EAB532 with ink text | The one accent: Verified Maker seal and similar maker marks, one per card |
| `--rating` | gold, decorative | Stars, always shown with the number |
| `--accent` | stays neutral (= `--secondary`) | Hover and selected states everywhere; do not make it a brand colour |

- **Swap test:** changing `globals.css` palette values alone must re-theme every surface (it was run on 2026-12-21: moving from the placeholder to teal needed only the token file plus the Verified Maker badge and the star colour moving to `--maker` and `--rating`). A contrast script in CI checks every foreground/background pair in both themes [U].
- **Status colours are tuned to differ in lightness as well as hue**, so success and destructive are distinguishable without hue alone. Okabe-Ito is a colour-blind-safe palette for telling *categories* apart, not for encoding meaning [V https://siegal.bio.nyu.edu/color-palette/]. Run a protanopia/deuteranopia simulator pass on badges and charts `[VERIFY]`.
- **Status never relies on colour alone** (WCAG 1.4.1): every status is **colour + icon + text label** [U].
- No `--error` alias next to `--destructive` (Doctylia had both); one name per concept.

### 1.3 Single status mapping

All status chips come from **one mapping table** in `packages/ui` (`statusMap`): `machine → status → {token, icon, label key}`, for order, shipment, return, payout, seller, KYC and COD status. A page may not define its own colours for a status. This removes the Doctylia clash where "completed" was royal in one list and success in another.

| Meaning | Token | Examples |
|---|---|---|
| Positive / done | `success` | paid, delivered, refunded, verified, KYC approved |
| Waiting / needs attention | `warning` | pending, packed awaiting pickup, near cap, draft |
| Negative | `destructive` | cancelled, failed, rejected, disputed, COD paused |
| In progress / informational | `info` | in production, out for delivery, in review |
| Neutral / inactive | `muted` | no-show, closed, expired |
| Sponsored / paid placement | dedicated `--sponsored` token + the word "Sponsored" | ads (Wave 2) |
| Test / mock mode | `warning` + flask icon | sandbox payments (internal builds only) |

Text on a chip is at least 12 px with 4.5:1 contrast. Measured 2026-12-23 (wave 1, D7): success icon or text on its 10% tint 5.4:1 over white and 4.9:1 over cream, on a 15% tint 5.0:1 and 4.5:1; warning 6.1:1 / 5.5:1 and 5.6:1 / 5.1:1. **No status uses a spinner icon** (a static spinner reads as "still loading"): waiting states use a clock, making uses a hammer. **A chip never prints a raw code:** `StatusChip` shows the translated `label`, else the app's `fallbackLabel` ("Other status"), and only as a last resort the humanised status ("Kyc pending"), never a message key.

### 1.4 Light and dark per surface

| Surface | Default | Notes |
|---|---|---|
| Storefront | **Light only at launch** | Photos and maker colours judge best on neutral light; halves QA surface |
| Seller panel | **Light**, dark optional | Sunlight and one-handed use |
| **Delivery mode** | **High-contrast "outdoor" theme** (7:1 for text and controls) | Sunlight on low-end screens; no thin grey text, no gradients, no low-opacity surfaces [U] |
| Admin | Follows system, user can switch | Long desk sessions |

- Strategy `class`-based. The `dark` class is applied to `<html>` by one `usePanelTheme` hook per panel and **removed on unmount**, so it can never leak onto the storefront (Doctylia relied on this and carried unused `dark:` styles on public pages).
- Dark values are designed with the light ones, not inverted: desaturated, lighter tonal variants, contrast tested separately [U].
- Doctylia defaulted both panels to dark. Korza does not: seller and delivery staff work outdoors, so light is the default.

### 1.5 Contrast, targets and focus

| Item | Rule |
|---|---|
| Text contrast | 4.5:1 (large text 3:1); UI boundaries and icons 3:1 |
| Delivery mode | 7:1 for primary text and controls [U] |
| Touch targets | WCAG 2.2 minimum 24×24 px [V https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/]; **Korza standard: 44 px storefront, 48 px seller panel, 56 px delivery mode primary actions, 8 px gaps** [U] |
| Focus | Visible 2 px ring, 3:1 against adjacent colours; **never hidden by sticky bars or sheets** (WCAG 2.2 Focus Not Obscured) → sticky header, buy bar and bottom nav set `scroll-padding` [V same W3C page] |
| Motion | `prefers-reduced-motion` disables parallax, hover-lift, auto-carousels and entrance animation; essential feedback stays |

### 1.6 Typography

**Primary family: Noto Sans (Latin) + Noto Sans Devanagari**, both variable, same design family, full Devanagari coverage, OFL licence [V https://fontsource.org/fonts/noto-sans-devanagari/about]. Fallback candidates: **Hind** (UI-oriented, Devanagari + Latin, Devanagari sits slightly smaller than Latin caps [V https://fonts.google.com/specimen/Hind/about]) and **Mukta** (tall x-height [V https://fontsource.org/fonts/mukta/cdn]). **Decide in a half-day bake-off on a real 2 GB Android phone** `[VERIFY]`.

| Rule | Value |
|---|---|
| Families | One family, two scripts; 2–3 weights (400, 500, 700); no display or second brand font at launch |
| Loading | `next/font` self-hosted, subsets `latin` + `devanagari`, `display: swap`, `adjustFontFallback` on by default [V https://nextjs.org/docs/app/api-reference/components/font]. **Measured 2026-12-14 (speed and accessibility pass):** the "Noto Sans" family from Google already carries a Devanagari subset (97 KB) and a latin-ext file (164 KB) that the rupee sign `₹` pulls in, and with the Latin family first in the stack the separate Noto Sans Devanagari file (118 KB, preloaded) was never used. The stack now lists `"Noto Sans Devanagari"` first (`globals.css`): its unicode-range covers only Devanagari, `₹` and a few joiners, so Hindi text and `₹` come from that one file and Latin text from Noto Sans. Fonts on the first load fell from 415 KB to 191 KB on pages with prices. |
| Budget | CSS + fonts ≤ 100 KB on first load [U]. **Not met and not reachable as written:** the Latin file (36 KB) and the Devanagari file (118 KB) are both preloaded on every page, on purpose, because every page draws Devanagari (the "हिन्दी" language switch) and `₹`; `next/font` decides preloading per layout module, so a per-locale preload is not possible without self-hosting the font files by hand. Measured: CSS 10 KB + fonts 152 KB (raw woff2, already compressed). Report-only ceilings are in `scripts/checks/perf-budgets.json`. |
| Scale (rem) | 12 / 14 / **16 body** / 18 / 20 / 24 / 30 / 36; body never below 16 px on mobile; delivery mode body 18 px minimum |
| Line height | Latin body 1.5, headings 1.2; **Hindi body ≥ 1.6, headings ≥ 1.3** via an `[lang="hi"]` rule (Devanagari needs vertical room for the headline bar and vowel marks) [U] |
| Hindi text | Never `uppercase` (no case in Devanagari), never negative letter-spacing |
| Numbers | `tabular-nums` on prices, totals, tables [V https://tailwindcss.com/docs/font-variant-numeric]; **Western digits (0–9) in Hindi UI too**, because buyers, sellers and riders read prices that way [U] |
| Money format | `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })` gives lakh/crore grouping [V MDN https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat]; confirm the exact output for `105000` and for `hi-IN` in the target runtimes `[VERIFY]` and add golden tests shared with the money formatters. Store paise, format only at the edge. Symbol `₹` (never "Rs") |
| Compact forms (1L, 1Cr) | Admin dashboards only, never prices |

### 1.7 Spacing, radius, shadow, z-index

- **Spacing:** 4 px base (4, 8, 12, 16, 24, 32, 48); Tailwind default scale, no custom spacing keys.
- **Container:** max 1280 on desktop; line length 35–60 characters on mobile, 60–75 on desktop.
- **Radius:** one `--radius` token, scaled with `calc`, as shadcn does [V]. Cards `rounded-xl`, controls `rounded-md`, pills `rounded-full`.
- **Shadow:** three elevation levels only; flat on low-end devices; no large blurred shadows on lists.
- **z-index scale:** 0 content · 10 sticky · 20 dropdown · 40 sheet · 50 modal · 60 toast.
- **Breakpoints:** 360 (design floor), 480, 768, 1024, 1280. Mobile-first. Use `dvh`, not `100vh`.

### 1.8 Motion

150–300 ms, exits _60–70% of enters, ease-out entering and ease-in leaving; animate `transform` and `opacity` only. Skeletons (not spinners) for lists and cards after 300 ms with reserved space (explicit size or aspect-ratio) so CLS stays under 0.1; spinners only inside buttons.

**Avoid on 2 GB devices:** `backdrop-filter` blur, large shadows, full-screen gradients, autoplay video, heavy Lottie, carousels with many mounted slides, animating layout properties, more than _2 animated elements per view, long lists without virtualisation (virtualise past _50 rows). A **low-data mode** (cookie or `Save-Data`) lowers image quality and disables autoplay and carousels [U].

---

## 2. Layout Conventions

### 2.1 Storefront

- **Header (built 2026-12-21, BRAND.md §8):** sticky, white; logo, "Deliver to" pincode button, search field with a leading icon, language, account and cart (the cart is the one solid teal control). Below 1024 px the search takes its own second row; at 360 px the header is two rows in English and Hindi. Orders shows from 1024 px and "Become a Seller" from 1280 px; both are always in the footer.
- **Home (built 2026-12-21):** tagline heading, CMS banner (2:1 on a phone, 3:1 from 768 px), a three-item trust strip (only promises that are true today), category tiles (`CategoryTiles`, icon chosen from words in the category name), collection rails and the product grid, each under a `SectionHeader`.
- **Search and category (built 2026-12-21):** results come first on a phone. Filters and sort sit in a native `<details>` disclosure below 1024 px (with the count of applied filters) and in a sticky sidebar from 1024 px; the same GET form is rendered in both places with different id prefixes. Applied filters show as removable chips (each link drops one filter and returns to page 1). The pincode strip collapses to one line ("Showing delivery for 324001 · Change") once a pincode is known and is hidden on an empty result. Empty states offer category tiles (no search words, no results, an empty category). Category pages show their child categories as chips (one sideways-scrolling row on a phone). Long unbroken queries wrap (`overflow-wrap:anywhere`).
- **Orders and account (built 2026-12-21):** account sections are one row of chips (sideways scroll on a phone, current one tinted). Order cards put the order number and total on one line, then the status and the two outline buttons. Order detail is two columns from 1024 px: tracking, progress, items, deliveries and returns on the left; price details (one row per line), delivery address, invoices and All orders in a sticky right column. **Routing rule:** every page under `app/[locale]` needs an English rewrite in `next.config.ts` (English is unprefixed); `src/lib/locale-rewrites.test.ts` fails when one is missing.
- **Reviews, Q&A and shop page (built 2026-12-21):** reviews and Q&A sit in their own `<Suspense>` on the product page (the photo, price and Add to cart stream first; the first page of reviews is still read up front for the structured data). Phone order: rating summary, reviews, then "Write a review"; from 1024 px the summary and the form share the left column and the reviews the right, by grid placement only. Review and question cards are rounded-2xl; seller replies and answers have a teal left edge. The shop page has a header card (logo or a round initial, name, city, maker mark, description), the maker story as a card, sort chips in one scrolling row, and product cards without the shop name or maker mark (`showSeller={false}`, which also skips the maker-mark read).
- **Help, sign-in, policy and account extras (built 2026-12-21):** help topics are an icon grid (2 per row on a phone, 3 from 768 px); sign-in centres the logo with the tagline under it (storefront only; seller and admin share `AuthShell` unchanged); empty wishlist and empty returns use `EmptyState` with an icon. Legal and grievance dates are formatted by `features/legal/legal-date.ts` (en-IN / hi-IN, "12 December 2026"), never by ICU `{date, date, long}`, which follows the translator's plain `en` tag and printed the US order.
- **Product grid:** 2 columns at 360, 3 at 768, 4–5 at 1024+. Cards keep a fixed **square** image (1:1, changed from 4:3 on 2026-12-21) and say only the exception about stock ("Out of stock"), never "In stock". Product images carry `srcset` and `sizes` when the photo has smaller copies (640 and 1280 px, DBSCHEMA C-121): `sizes` is `(min-width: 768px) 240px, 50vw` for a card and `(min-width: 768px) 560px, 100vw` for the gallery, so a 360 px phone fetches the 640 px file. If the grid columns change, change `CARD_IMAGE_SIZES` in `packages/ui` with them.
- **Product page:** gallery → price block → delivery promise → seller block → details. **Built 2026-12-21:** square gallery, sticky beside the details from 768 px; above the title a "Sold by {shop}" link with the Verified Maker mark (the only place the mark shows on this page); a rating line linking to the reviews only when published reviews exist; price with the stock badge; options, quantity, Add to cart and Save in one bordered card; then the delivery card (with the pincode check), the seller card with "Visit shop", "About this product" (description, "Made by the seller", brand and origin), and the returns card. A sold-out option says "Out of stock" on the button. The shop and reviews reads run in parallel. **Sticky bottom buy bar** on mobile (price + Add to cart + Buy now) with `safe-area-inset-bottom` padding and matching `scroll-padding-bottom`.
- **Cart and checkout (built 2026-12-21):** below 1024 px a fixed bottom bar carries the total and the next step (Proceed to checkout, Sign in to checkout, or Place order); from 1024 px that step sits in the sticky summary or the review step instead, so exactly one copy is displayed at any width (e2e specs click these by name). Place order is one render function drawn in both places, submitting the form by id with the same disabled reasons. Summaries are one row per line, sticky at `top-20` below the header. Checkout shows only the chosen saved address plus "Choose another address (n more)" (never auto-collapses: arrow keys move a radio selection). Selected address, delivery and payment options are highlighted with `has-checked:` (CSS only). The review step uses the real shop names from the delivery read. Cart lines show a photo, a product link and the shop name from `api.cart_line_cards` (0217, DBSCHEMA C-217); until that migration is applied, or if the read fails, the cart shows a bag placeholder and "Shop n".
- **Checkout:** one scrolling page with numbered sections (Address → Delivery per shop → Payment → Review). **Full price break-up visible from the first screen**, delivery fee per shop, COD fee, platform fee and taxes; **no pre-ticked add-ons** (PRD 4.1, dark-pattern rules in Section 6). A mixed cart shows one delivery card per shop.
- Pincode is set early and persists; every listing shows deliverability and promise for it.

**Admin (brand pass 2026-12-21):** the dashboard's three summary shortcuts are outline buttons (none outranks the others), and the Operations list is a grid (1 / 2 / 3 per row) instead of one long column. Everything else already used the tokens, grouped sidebar and tables. Note for test fixtures: `tests/e2e/helpers/fixtures-admin-core.ts` uses values the database never holds (`pan_card`, `bank_proof`, `gst_regular`, document status `pending`, order status `delivered`), so mocked screens show raw codes that the real app never shows.

### 2.2 Seller panel

**Built 2026-12-21 (brand pass):** the sidebar's current item is tinted teal like the bottom bar (shared `SideNav`, also the admin grouped nav); Sign out is a quiet 48 px icon button with its words from 640 px (the words stay the accessible name); the dashboard is one column on a phone and, from 768 px, three summary cards in a row with the sales and orders chart spanning the row below; catalog counts are three tiles; an order card puts its status under the number below 640 px; More is four groups (your store, sales and money, customers, settings), each a list of icon rows. Dates and times always go through `formatDateTime` / `formatRelative` with the app locale, never a bare `toLocaleString()` (the courier and rider panels printed US-style "12/19/2026, 12:06:23 PM"). A stored path with a leading slash is a demo file only the storefront serves: the seller app shows a no-photo tile for it.

Mobile-first, bottom navigation of at most five items (Orders, Catalog, Delivery, Payments, More). One large primary action per screen. Accept/Reject buttons are full width, 56 px high. Desktop adds a sidebar; the same routes and components.

### 2.3 Delivery mode (one-handed, sunlight, low-end Android)

- Primary actions sit in the **bottom third** (thumb zone): 56 px buttons, 12 px gaps.
- **OTP pad:** custom numeric pad, 4×3 grid, keys ≥ 64 px, 24 px digits, `inputMode="numeric"`, press feedback within 100 ms.
- **Sync strip** pinned at the top: Online / Offline (changes saved) / "3 pending" / "Sync now". Pending proof events are never hidden; each shows pending / sent / rejected-with-reason.
- "Arrived", "Delivered", "Failed" are large, distinct states; a confirm step only for irreversible actions.
- No gradients, no translucency, no thin grey text; icons always paired with a label.

### 2.4 Admin

- **Every list page uses the table + card pattern:** a real `<table>` inside `<Card className="hidden md:block">` plus a parallel `<div className="md:hidden space-y-2">` of cards. **No exceptions** (Doctylia exempted Appointments, Billing, Blog and Support, then drifted).
- Dense rows (40 px), sticky header, `tabular-nums`, filters stored in the URL.
- **Keyset pagination UI:** Previous / Next with a page-size selector and an estimate ("Showing 50 of _12,400"). No page-number jumper and no exact totals on large tables (matches `05-system-design.md` §8.4).
- Record detail opens in a `Sheet`; short forms in a `Dialog`; destructive or money actions in an `AlertDialog` (Section 3.7).

### 2.5 Side-by-side vs stacking

Text + image pairs on marketing and maker pages stack on small screens unless the pair is a comparison; **choose per component and write it down in the component's story**. Do not copy Doctylia's "never stack" rule: it was only partly applied there and caused regressions. Data tables always follow Section 2.4.

### 2.6 Containers and padding

Panel `main`: `p-4 md:p-6`; headers `h-14 px-4 md:px-6`. Storefront sections `container mx-auto px-4`. Do not wrap flush card chrome in extra page padding.

---

## 3. Component Patterns

Primitives are shadcn/ui in `packages/ui/src/components/ui/*`; product components in `packages/ui/src/components/product/*`. Each has one meaning, one shape and one place. Variants live in the package, not in pages.

### 3.1 Product and marketplace components

| Component | Rule |
|---|---|
| **Product card** | Image (fixed ratio, blur/dominant-colour placeholder), 2-line title, price block, delivery-promise chip, Verified Maker mark if earned. One tap target; no hover-only actions. |
| **Price block** | Selling price large; MRP struck through; **prior price (lowest in the last 30 days) shown whenever a discount is shown**; discount % only if the prior-price rule is satisfied; GST-inclusive label; `tabular-nums`. Never a struck-through price that is not a real MRP or prior price. |
| **Delivery-promise chip** | Icon + text ("Today 4–7 pm" / "Ready by 14 Dec"); one icon per mode (SELF, HYPERLOCAL, PICKUP, COURIER). **Date or slot only; no confidence % until enough per-lane history exists** (baseline §5). |
| **COD badge** | Icon + "COD available" / "Prepaid only", reason on tap; neutral colour; COD fee shown up front. |
| **Seller identity block** | Shop name, city, GSTIN **or Udyam number**, address, email, Verified Maker mark; same prominence as Korza on invoices (Section 6). |
| **Verified Maker badge** | Shape + label, not colour alone; shown only when verified; "Handmade"/"Made locally" claims require it. |
| **Stock-type badge** | Ready / One of a kind / Made to order with the "Ready by" date. |
| **Sponsored label** | The word "Sponsored" on the card and in results; never styled like an organic result or review. |
| **Maker story card** | Maker face/name, city, short story, craft tags, "How it's made" video; GI/handloom shown only with a verified certificate. |

### 3.2 Status badges

One mapping table (Section 1.3); chips are `bg-{token}/10 text-{token}` plus icon and label at ≥ 12 px. A chip never invents its own colour.

### 3.3 Empty, loading and error states

One shared `EmptyState` (icon, title, one hint line, a main action and an optional quieter `secondaryAction` such as "Clear filters"; `headingLevel` makes the title a real heading). The same family gives `ErrorState` (a failed read: role alert, outline "Try again" only when a retry can help), `ForbiddenState` (no permission: never "Try again", always a way back) and `NotFoundState` (a way back plus optional search or browse links). Failed writes use `FormMessage` next to the button, not these. Loading: skeleton after 300 ms; spinner only inside buttons. Errors say what happened and what to do next ("Payment is still processing. Check My Orders in a minute."), never "Something went wrong" alone. **Check for a query error before showing an empty state** (an empty list must never hide a failure).

### 3.4 Toasts

Auto-dismiss 3–5 s, `aria-live="polite"`, never steal focus, undo for reversible actions. Errors on money actions also show a persistent inline message, not a toast alone. **Success toasts after a write (P1, 2026-12-26):** the admin app now mounts the same `ToastProvider`, and both apps have a `useDoneToast()` helper (`features/shell/done-toast.ts`, a silent stand-in without a provider) that shows the sentence of a key in the `adminToasts` or `sellerToasts` catalogue (en and hi); the toast is called from the mutation hook's `onSuccess`, so every caller gets it. Covered: admin moderation (approve, reject, takedown, duplicate, licence), KYC, content, config, flags, staff access, support, grievances, search synonyms, fees, coupons; seller fulfilment steps, returns, coupons, store profile, holiday, pickup hours, FSSAI number, message preferences, rate requests. **Not covered on purpose:** finance and money screens (they keep the persistent inline message), reads, redirects after a create, mark as read. **Built (wave 1):** `ToastProvider` once per app (words `regionLabel`, `dismissLabel` from the app; default 5 s, pauses while pointed at or focused, above the bottom bar on phones, z 60, no animation under reduced motion) and `useToast().toast({ message, tone, action })`. **Feedback where you tapped:** the result of a form action is a `FormMessage` beside the submit button (success polite, error an alert), and a failed client check calls `focusFirstInvalid(form)` (focuses and centres the first `aria-invalid` or natively invalid control).

### 3.5 Buttons

| Variant | Use |
|---|---|
| `default` | The one primary action per view |
| `secondary`, `outline`, `ghost` | Supporting actions, filters, toolbars |
| `destructive` | Delete, cancel, reject, stop, remove, freeze: the act itself and its confirm button (fill `--destructive`, hover `--destructive-hover`) |
| `link` | In-text navigation |

**Confirmations (wave 1, T2):** every destructive or money act confirms through `ConfirmDialog` (built on `AlertDialog`): the title is a question naming the thing, the confirm button NAMES the act ("Delete product", "Reject application", never "OK" or "Yes"), `tone="destructive"` paints it red, it stays busy ("Deleting…") and the dialog stays open until the act settles; a failure shows inside the dialog. **One footer order everywhere:** Cancel first, then the act; on wide screens the act is on the right, stacked on a phone the act is on top. Archive and remove confirm too.

Heights follow Section 1.5 targets. Loading shows spinner + label ("Placing order…") and the button is `disabled`; every async action ends in success or a visible error (bounded timeouts in `RULES.md`). No marketing-only button variants in product UI.

### 3.6 Forms

- Visible labels (no placeholder-only), error under the field, validate on blur, focus the first invalid field on submit (`focusFirstInvalid`), an error summary for many errors.
- **Required and optional, one way (wave 1, T3):** required shows ` *` (hidden from screen readers; the control carries `aria-required`); optional shows the app's muted words ("(optional)") through `Field`'s `optionalLabel`, used on forms where most fields are required. One error row for every control (`FieldErrorRow`: icon + `text-sm text-destructive`, `role="alert"`, tied by `aria-describedby`).
- **One set of controls (packages/ui):** `Field` + `Input`, `Textarea`, `Select` (native select, Input's height and 16 px text, one chevron), `Checkbox` and `RadioGroup` (native, brand teal through `accent-color`, the whole row is the tap target, radios in a `fieldset` with a `legend`), `FileInput` (outline button with the app's words, the chosen file name beside it, never the browser's "No file chosen"), `MoneyInput` and `DigitsInput`. `globals.css` also turns any hand-written native checkbox or radio teal.
- **`DigitsInput`** for phone, OTP, pincode, age, integer quantity (`type="text"`, `inputMode="numeric"`, strips `\D` on type, paste and autofill). **`MoneyInput`** (built, wave 1) holds a **paise integer** (`valuePaise`, `onValuePaiseChange`), the person types rupees, ₹ sits inside the field, `inputMode="decimal"`, one decimal point and two decimals at most, `en-IN` grouping on blur ("1,05,000.50"). **Never `<input type="number">`** (accepts `e`, `+`, `-`).
- **Address form:** pincode first (triggers serviceability), then locality, house, landmark (encouraged), **pin-drop map with an explicit confirm step**, optional DIGIPIN; an inline address-quality hint ("add a landmark to speed delivery"). The map never auto-submits on move.
- **Consent controls:** unticked, one purpose per control, plain wording, withdrawal as easy as giving (Section 6).

### 3.7 Dialog, sheet, alert dialog

| Primitive | Use |
|---|---|
| `Dialog` | Short forms and confirmations |
| `Sheet` (bottom on mobile, side on desktop) | Record detail and long editors (order, return, KYC case, listing) |
| `AlertDialog` | Deletes and money-changing actions; **typed confirmation** for dangerous ones (settlement approve, forfeiture, bulk rate change) |

All Radix-based with focus trap and Escape. Maker-checker actions show who prepared and who is approving.

### 3.8 Maps, uploads, offline

- **Maps:** a static preview until the user taps, then lazy-load the interactive map; always a text address and "Open in Maps".
- **Photo capture:** `capture="environment"`, on-device compression (WebP, _1280 px), guided overlays for the four shots, a mandatory scale shot, retry queue with progress, **"Enhanced" label** on AI-cleaned photos.
- **Offline/sync indicators:** Online / Offline / Syncing N shown as icon + text; each queued proof item shows its own state.

### 3.9 Metric cards and charts

One metric-card pattern per surface, not three: a `Card` with a small tinted icon tile, uppercase 10–12 px label, `font-heading` value and an optional trend; no full-bleed gradient cards in product UI. Charts: Recharts, colours from semantic tokens only, patterns or direct labels in addition to colour, a table alternative for screen readers. One shared donut and one shared line component.

### 3.10 Avatars in lists

Initial-letter avatar `w-9 h-9 rounded-full bg-primary/10 text-primary font-bold`; maker photos where available. One style everywhere.

### 3.11 Shared building blocks (wave 1, 2026-12-23)

All in `packages/ui`; every word comes from the app as a prop (the package holds no messages).

| Block | Use it for | Rule it enforces |
|---|---|---|
| `ConfirmDialog` | Any destructive or money act | Confirm label names the act; Cancel then act, act right (wide) or on top (phone); busy and error inside |
| `Field`, `RequiredMark`, `FieldErrorRow`, `FieldHintRow` | Every labelled control | Required `*` and optional words one way; hint and error tied by `aria-describedby`; one error style |
| `Select`, `Checkbox`, `Radio`, `RadioGroup` | Choices | Native controls, Input height, brand teal, row-sized targets (`--target-min`) |
| `FileInput` | Every upload (photos, CSV, KYC, proof) | App's button words and the chosen name; no native text; `capture` for camera |
| `MoneyInput` | Every rupee amount | Paise value, rupees typed, ₹ prefix, decimal keypad, Indian grouping on blur |
| `ToastProvider` / `useToast` | Short success after an act, with Undo | Polite, never takes focus, 5 s, pauses on hover and focus |
| `FormMessage` | The result beside the button pressed | Success polite, error an alert; region always present |
| `focusFirstInvalid(form)` | After a failed client check | Focus and centre the first invalid control |
| `ErrorState`, `ForbiddenState`, `NotFoundState`, `EmptyState` | Whole-screen or section states | Retry only on a failed read; a way back on forbidden and not found; "Clear filters" as `secondaryAction` |
| `PageHeader`, `BackLink` | The top of every page | Back link above one h1 (the record name), intro capped at 70 characters, actions beside the title from 640 px; back link chevron + destination, target-sized, `asChild` for the router's link |
| `Tabs` | Sections of one page | One look; roving focus, arrows, Home/End, one tabpanel |
| `FilterPills` | Narrowing a list | Labelled group of `aria-pressed` buttons, single or multi |
| `StatusChip` (`label`, `fallbackLabel`) | Every status | No raw code or key on screen; no spinner icon |
| `formatDate`, `formatTimeRange`, `formatSlot`, `formatMoney` | Dates, slots, amounts | IST, en-IN / hi-IN, "12 Dec 2026", "12 Dec, 5–7 pm", ₹ with Indian grouping, never raw ISO |
| `toIstInputValue`, `fromIstInputValue` | `datetime-local` inputs (banner schedules) | Typed and shown in IST whatever the browser's zone |
| `addressLines(snapshot)` | Invoices, labels, order pages | Name, line 1, line 2, landmark, city, state and pincode, phone; never `Object.values` of a snapshot |
| `CodeKeypad` (wave 2) | Typing a delivery or pickup code in delivery mode | 4 x 3 pad, keys at least 64 px, 24 px digits; the display is a real text field (`inputMode="none"`) a `Field` labels; delete and clear words from the app |
| `SyncStrip`, `useOnlineStatus` (wave 2) | The top of a delivery-mode screen | Online / Offline / Syncing / "n waiting to send" as icon plus words in a polite status region; pending work never hidden; Sync now off while offline |
| `data-print="hide"` | Anything that must not print | App header, side nav, bottom nav, admin sidebar slot and toasts are marked; print is white with no shadows |

---

## 4. Iconography

**Library: `lucide-react` only** (matches shadcn `iconLibrary: lucide` [V]). One stroke width (1.5 or 2), sizes from tokens (16 / 20 / 24), no emoji as icons, no mixing filled and outline at one level. Every icon-only button has an `aria-label`. The ui-ux-pro-max skill defaults to Phosphor; **Korza does not adopt that default**.

| Context | Size | Colour |
|---|---|---|
| Nav, menu, buttons | 16–20 | `foreground` / `primary` when active |
| Status chips | 12–16 | status token |
| Empty states | 32–48 | `muted-foreground` at reduced opacity |
| Delivery mode | 24 | with a visible label always |

Logo assets: `[TBD brand]`; ship light and dark variants and swap with `dark:hidden` / `hidden dark:block`.

---

## 5. Per-Surface Visual Identity

All surfaces share **one token set and one component library**; they differ only by theme values and density, never by a separate palette.

| Surface | Mood | Default theme | Density |
|---|---|---|---|
| **Storefront** | Warm, craft-led, photo-first; calm chrome so products and makers carry the colour | Light | Comfortable |
| **Seller panel** | Practical, friendly, large targets, Hindi-first copy | Light (dark optional) | Comfortable |
| **Delivery mode** | Utilitarian, maximum contrast, minimal chrome | High-contrast outdoor | Spacious |
| **Admin** | Neutral, data-dense, auditable | System | Dense |

- **Storefront:** server-rendered with streamed dynamic parts; photo quality drives the look; maker stories and Verified Maker marks are first-class, not decoration. Language switch in the header on every page.
- **Seller panel:** WhatsApp-style simplicity for first-time sellers; voice/photo listing assistant is a prominent entry; profit calculator sits beside every price field.
- **Admin:** table + card pattern everywhere; maker-checker flows are visually explicit; audit trail one click away from any record.
- **Auth and onboarding:** global light tokens; the panel theme hook must not leave `dark` on `<html>` after sign-out `[VERIFY by test]`.

---

## 6. Compliance-Driven UI Rules (India)

These are UI **MUST / MUST NOT** rules. Research summaries came from law-firm and government summaries, not the gazette text; every item needs a lawyer's confirmation **[VERIFY — lawyer]** before launch. The yearly dark-pattern self-audit and displayed certificate required by the E-Commerce (Amendment) Rules 2026 (notified 9 Sep 2026, in force 1 Jan 2027) [V Khaitan, Chambers, India Briefing] use these rules as the audit checklist.

### 6.1 Dark patterns (CCPA Guidelines 2023, 13 patterns)

| Pattern | UI rule |
|---|---|
| False urgency / scarcity | Countdowns and "only N left" only when backed by real server stock or end times; never random or client-generated |
| Basket sneaking | No pre-added items, insurance, donations or gift wrap; add-ons unticked |
| Confirm shaming | Neutral decline wording ("No thanks"); no guilt copy |
| Forced action | No account, app install, marketing consent or extra purchase as a condition of checkout |
| Subscription trap / SaaS billing | (Later) show renewal date and price before charge; cancel in no more steps than sign-up |
| Interface interference | Accept and decline buttons have equal visual weight; no hidden or low-contrast close/cancel |
| Bait and switch | Charge the price shown; if price or stock changes, the cart says what changed |
| Drip pricing | Full break-up on the first checkout screen; no fee appears on a later step |
| Disguised advertisement | Paid placements labelled "Sponsored"; never styled as organic results or reviews |
| Nagging | Cap repeated prompts (notifications, install, rating) and honour dismissal |
| Trick question | No double negatives or reversed checkbox logic |
| Rogue malware | Not applicable to web/PWA; never bundle installs with a purchase |
| Annual audit | Documented pre-launch audit with screenshots, certificate placeholder on the compliance page, re-audit yearly and after any checkout redesign |

### 6.2 Listing and checkout disclosures

- **Seller identity on every listing:** name, address, email, and GSTIN **or** Udyam number; seller named on the invoice at the **same prominence** as Korza [V Rule 6(5)(j) summaries].
- **Pre-purchase data shown, not hidden behind a tab:** country of origin, best-before/use-before date, return and refund terms, warranty, delivery details, return shipping cost, payment modes; importer details where relevant.
- **Packaged goods:** MRP inclusive of taxes, net quantity, manufacturer/packer/importer, consumer care (Legal Metrology) `[VERIFY]` for handmade and custom items.
- **Prior price:** lowest price of the preceding 30 days shown with any discount.
- **Ranking:** a "How we rank" page lists the main factors in descending order of importance; sponsored results labelled.
- **No bundled unrelated fees** (loyalty/membership excepted).
- **Country-of-origin filter:** build at launch (sources conflict on a 1 Jul 2027 date).
- **Grievance:** officer page, 48-hour acknowledgement, one-month resolution, a copy of the recorded complaint to the complainant.
- **Custom and perishable items:** non-returnable terms shown **before** payment; "Ready by" date shown for made-to-order.

### 6.3 Privacy (DPDP Act and Rules 2025; main duties _13 May 2027)

- Standalone notice at collection in plain language, itemised data with a purpose per item, **not buried in Terms**; available in English and Hindi (Eighth Schedule languages).
- Consent specific, **unticked**, per purpose, separate from order terms; a direct withdrawal link, as easy as giving.
- Under-18 data needs verifiable guardian consent; no profiling or ad targeting of minors `[VERIFY exemptions]`.
- Privacy centre: access, export, erasure, account deletion, retention shown per purpose.

### 6.4 Accessibility

Target **WCAG 2.1 AA** (2.2 target-size and focus-not-obscured where cheap): contrast, labels, keyboard use, focus order, screen-reader names, 200% text scaling, Hindi screen-reader checks. The RPwD Act 2016 applies to private service providers but does not name WCAG; GIGW/IS 17802 binding force on private firms is unsettled `[VERIFY]`.

**Rules added by the seller and admin accessibility pass (2026-12-15), checked by `tests/e2e/a11y-*.spec.ts`:**

- **Touch target per app:** 48 px in the seller app, 44 px in admin and the storefront. Each app sets `--target-min` in its `index.css` (`3rem` seller, `2.75rem` admin); the shared `Button`, `Input` and dialog close read it, so a new control inherits the app's minimum. Links and native controls written by hand must use `min-h-12` (seller) or `min-h-11` (admin), never `md:h-9` style shrinking.
- **Chart text alternative:** every chart is `role="img"` with a one-sentence summary in its label, followed by `ChartData` (`packages/ui`): a "Show the numbers" disclosure holding a real table with a caption, column headers and one row per bar. No chart may rely on colour alone, and a chart without data prints no table.
- **Focus after navigation:** after a change of path (not of search params) focus moves to the main `h1` (`RouteFocus` in each app shell). The first page load is left alone, so the skip link stays the first Tab stop.
- **Tabs pattern:** use the shared `Tabs` (wave 1: one look in every app, a single row under a rule, the selected tab tinted teal with a 2 px teal underline and bold text, sideways scroll with the selected tab scrolled into view); a tab strip is `role="tablist"` with `role="tab"`, `aria-selected`, `aria-controls`, a `role="tabpanel"`, a roving `tabindex` and Arrow, Home and End keys (payments, finance, reviews in both apps). Filter pills that only change a list are buttons with `aria-pressed`, not tabs: use `FilterPills` (a labelled group, single or multi select, the pressed pill tinted with a check mark, optional counts).
- **One `h1` per screen**, including loading, error and not-found states (use `sr-only` when the design shows no visible title), and no skipped heading levels.
- **Dialog focus:** a dialog opened from a button returns focus to that button on close; a dialog with no trigger element (opened by code) must remember the opener and restore it.
- **Form errors** use the shared `Field`: `aria-invalid`, `aria-describedby` to the message, and `role="alert"`.

### 6.5 Trust UX

- Maker name, face, city and Verified Maker mark on the shop and listing; badge only when verified.
- Refund promise in plain words: "refund sent within 24 hours of verified pickup", plus an "expected in your account by" date; no "instant" claim for COD refunds until UPI/bank details are verified.
- COD: fee shown up front, a short reason for any confirmation step; never block or shame COD.
- **Delivery code**, not "OTP", with "share only with the person delivering"; not shown until the seller marks "arrived".
- Address quality score is internal; the customer only sees a helpful hint, never a judgement.

### 6.6 Hindi and Hinglish UX

- Language switch visible in the header on every page, persisted in the account, a cookie and the URL (`/hi/`); never reset by login or checkout.
- Search accepts Devanagari, Latin and mixed spelling, "Did you mean", brand names never translated.
- Seller voice input: a large labelled mic button with a visible recording state and a text fallback; AI drafts always need seller approval; HSN needs explicit confirmation.
- All strings in ICU messages with placeholders; **never concatenate fragments**; numbers and dates formatted at the edge; allow Hindi text expansion (no fixed-width buttons or tabs, wrap instead of truncate, test at Hindi plus 200% scaling).
- Use logical CSS properties (`ms-`, `ps-`) so a future RTL language stays cheap; RTL is not needed now.

---

## 7. Known Risks / Sharp Edges (planned state)

1. **Brand undecided `[TBD]`:** the palette is a placeholder; keep the swap a token-only change and verify with the contrast script.
2. **Devanagari details are only partly sourced:** line-heights, woff2 sizes and `next/font` subset behaviour need the real-device bake-off.
3. **`Intl` output for `hi-IN` and `105000` is unverified;** add golden tests shared with the SQL/TS money formatters.
4. **Colour-blind safety and sunlight legibility** are design judgement, not tested; run simulator and outdoor device passes.
5. **48/56 px targets and 7:1 contrast** are Korza choices above the WCAG minimum and cost space on small phones; check dense seller tables.
6. **Two theme systems drift** (the Doctylia failure): semantic tokens only, one status table, CI lint.
7. **Tailwind v4 monorepo:** a missing `@source` for `packages/ui` silently drops classes; keep every `components.json` consistent [V].
8. **Compliance wording** comes from secondary sources; rows marked `[VERIFY]` must be confirmed against the gazette before the audit certificate is published.
9. **The ui-ux-pro-max skill is app-UI oriented** and defaults to other icon sets and styles; treat it as input, not law.
10. **AI-enhanced photos** can mislead buyers; "Enhanced" label and raw photo requirement must be visible in the UI.

---

## 8. Quick map for a new contributor

| I need to… | Start here |
|---|---|
| Change a brand colour | `packages/ui/src/styles/globals.css` semantic tokens only; run the contrast script |
| Add a status chip | Add the status to `statusMap` in `packages/ui`; never colour a chip in a page |
| Add an admin list page | Table + card pattern (Section 2.4) and keyset pagination; copy a finished list page |
| Add a money or digit field | `MoneyInput` (paise) or `DigitsInput`; never `type="number"` |
| Add a storefront price | Use the price block; prior price whenever a discount shows |
| Add a delivery-mode screen | 56 px targets, outdoor theme, sync strip, label on every icon |
| Add a consent or marketing control | Unticked, one purpose, plain wording, withdrawal link (Section 6.3) |
| Add an animation | `transform`/`opacity` only, reduced-motion safe, none on low-end critical paths |
| Add a string | ICU message in `packages/i18n` (en + hi); no concatenation |
| Check compliance before release | Section 6 plus the audit checklist in `RULES.md` |

When `CLAUDE.md` and this file disagree, **this file and `RULES.md` win** for UI; `05-system-design.md` wins for architecture.

---

## Sources

[Tailwind theme](https://tailwindcss.com/docs/theme) · [dark mode](https://tailwindcss.com/docs/dark-mode) · [class detection / @source](https://tailwindcss.com/docs/detecting-classes-in-source-files) · [font-variant-numeric](https://tailwindcss.com/docs/font-variant-numeric) · [shadcn manual install](https://ui.shadcn.com/docs/installation/manual) · [shadcn monorepo](https://ui.shadcn.com/docs/monorepo) · [WCAG 2.2 what's new](https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/) · [Okabe-Ito palette](https://siegal.bio.nyu.edu/color-palette/) · [Noto Sans Devanagari](https://fontsource.org/fonts/noto-sans-devanagari/about) · [Hind](https://fonts.google.com/specimen/Hind/about) · [Mukta](https://fontsource.org/fonts/mukta/cdn) · [Next.js font API](https://nextjs.org/docs/app/api-reference/components/font) · [MDN Intl.NumberFormat](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat) · [CLDR Hindi numbers](https://www.unicode.org/cldr/charts/49/verify/numbers/hi_Latn.html) · [Mondaq on CCPA dark patterns](https://www.mondaq.com/india/consumer-trading-unfair-trading/1398262/ccpa-issues-guidelines-for-prevention-and-regulation-of-dark-patterns-2023-effective-30-november-2023) · [JSA dark patterns](https://jsalaw.com/wp-content/uploads/2023/12/JSA-Prism-Consumer-Protection-Guidelines-for-Prevention-and-Regulation-of-Dark-Patterns-20233-Final.pdf) · [Internet Freedom Foundation on the audit certificate](https://internetfreedom.in/a-certificate-is-not-compliance-and-the-e-commerce-amendment-rules-2026-forget-that/) · [Khaitan on the 2026 Amendment](https://www.khaitanco.com/sites/default/files/2026-09/Ergo_E-Commerce%20Amendment%20Rules_18%20September%202026.pdf) · [India Briefing](https://www.india-briefing.com/news/india-ecommerce-amendment-rules-2026-key-changes-47308.html/) · [Chambers](https://chambers.com/articles/india-s-new-e-commerce-rules-what-the-consumer-protection-e-commerce-amendment-rules-2026) · [PIB Legal Metrology](https://pib.gov.in/PressReleasePage.aspx?PRID=1494121) · [PIB DPDP backgrounder](https://pib.gov.in/PressReleasePage.aspx?PRID=2190655) · [Taxmann on DPDP Rule 3](https://www.taxmann.com/post/blog/privacy-notice-dpdp-act-rule-3) · [Deque on RPwD](https://www.deque.com/blog/how-the-rights-of-persons-with-disabilities-act-rpwd-impacts-digital-accessibility-in-india)
