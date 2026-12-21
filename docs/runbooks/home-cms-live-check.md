# Home page banners and collections: manual check (hosted dev only)

Purpose: click through the Home page CMS once in a real browser. Admin builds banners and collections; the storefront home page (`/`) shows them.
Source: migration `0092` (DBSCHEMA C-94), `apps/admin/src/features/cms`, `apps/storefront/src/features/home-cms`. Written from the code; **not run in a browser by the author.**

## Before you start

1. Start storefront (`http://localhost:3100`) and admin (`http://localhost:5175`) with `pnpm run dev`.
2. Admin account needs `cms.edit` (held by `super_admin` and `catalog_moderator`, NOT `ops_admin`; test number 9999900003 cannot open it) and 2FA. Without the key the sidebar does not show Home page.
3. Dev demo data exists (`supabase/seed/dev_demo.sql`): 8 live products. A collection shows only products that are live now (published, priced, in stock).
4. A banner picture: JPG or PNG about 3:1 (e.g. 1600x600). The browser shrinks it to WebP under 1 MiB.
5. Migration `0218` (banner picture copies; renumbered from 0215) must be applied first. For an instant refresh after a save, set `VITE_STOREFRONT_URL=http://localhost:3100` in `apps/admin/.env.local` and restart admin; storefront allows the dev admin origin by default (`HOME_REVALIDATE_ORIGINS`).
6. Without that, the home page is cached for about a minute. After a change in admin, wait 1 to 2 minutes and reload before calling it a bug.

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. Banners

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Admin, Home page, add a banner: picture, English alt "Diwali sale", label, link `/search`. Save. | It appears in the banner list (not live yet). | |
| A2 | Make it Active. | Marked active. | |
| A3 | Storefront `/` (instant when refresh is set up, otherwise wait up to 2 min). | Banner at the top, label bottom left, no layout jump when the page loads. | |
| A4 | Click the banner. | Goes to `/search`. An `https://` link opens as an external link. | |
| A5 | Add 2 more banners, activate all. | Arrows appear; each press shows the next banner; swipe works at 360 px width. | |
| A6 | Wait on the page. | No autoplay: banners do not change by themselves. | |
| A7 | Change the banner order in admin. | Storefront follows the new order after the cache minute. | |
| A8 | Deactivate one. | It leaves the storefront. | |
| A9 | Give one an end date a few minutes ahead and another a start date tomorrow. | First shows until it ends; second is not shown yet. | |
| A10 | Deactivate all. | No banner, no empty box, no error on `/`. | |
| A11 | Switch storefront to Hindi. | Hindi alt and label where filled, English otherwise. | |
| A12 | Try to save: no picture; no English alt; link `abc`; link `javascript:alert(1)`. | Each refused with a clear message. | |
| A14 | In DevTools Network, look at the banner picture request on a 360 px window and on a wide window. | A picture with variants: about 640 px file on the phone size, larger on desktop. An older banner shows one file. | |
| A13 | Try to activate more than 10 banners. | A "too many" answer (default limit 10). | |

## B. Collections and Deals

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | Admin, add a collection: English title "Festive picks", kind Curated. Save. | Listed (not active). | |
| B2 | Open it, use the product picker to add 3 or 4 products. Save. | Products listed in order. | |
| B3 | Reorder the products. Save. | New order kept. | |
| B4 | Activate it. | Marked active. | |
| B5 | Storefront `/` (wait up to 2 min). | A rail with the title and the product cards in the admin order. | |
| B6 | Click a card. | The product page opens. | |
| B7 | Add a second collection, kind Deals ("Diwali deals"), with products, activate. | Its title shows a small "Deals" badge. Prices are the normal prices: Deals is only a label, there is no discount logic. | |
| B8 | Reorder the two collections in admin. | Rails follow the new order. | |
| B9 | Deactivate one. | Its rail leaves the storefront. | |
| B10 | Activate a collection that has NO products. | No rail and no empty title on the storefront. | |
| B11 | Pause or archive one product of a rail in the seller app. | It leaves the rail by itself; if it was the last one, the whole rail leaves. | |
| B12 | Try to put more than 24 products in one collection. | A "collection full" answer (default limit 24). | |
| B13 | Put the same product in two collections. | It shows in both rails. | |
| B14 | Switch storefront to Hindi. | Hindi collection title where filled, English otherwise; card words in Hindi. | |

## C. Speed and accessibility (quick)

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | DevTools, Network, reload `/`. | One home content call feeds all rails (no call per rail). | |
| C2 | Same, throttle to "Slow 4G", look at the banner. | Note how long the banner picture takes (one size is sent to every screen; idea: sized variants). | |
| C3 | Keyboard only: Tab to the banner arrows and a card. | A visible focus ring; arrows work with Enter. | |
| C4 | Phone-size window (360 px). | Nothing overflows sideways; arrows are large enough to tap. | |

## What to report back

- How long after an admin save the storefront changed (tells us if a tag revalidation on save is needed).
- Any active collection or banner that did not show.
- How the banner picture felt on slow network (tells us if sized variants are worth building).

## Known limits (not bugs)

No autoplay; Deals has no price or timer logic; collection pages, banner analytics, outbox-driven revalidation and a sweep of unused banner pictures are not built (CLAUDE.md, Home page CMS).
