# Recently viewed: manual check list (hosted dev only)

Purpose: click through "Recently viewed" once in a real browser.
Source: migration `0078` (DBSCHEMA C-81), `apps/storefront/src/features/recently-viewed`. Written from the code; **not run in a browser by the author.**

What it does:
- Signed-in customers only. Opening a product page records it in the customer's history (a hidden recorder, runs when the browser is idle, at the latest after 3 seconds; leaving the page before that cancels it).
- Home `/` shows a "Recently viewed" rail. A product page shows "You also looked at" (the product being viewed is left out). Both have a "Clear history" button.
- Cap per customer: 50 products (config row `recently_viewed.max_items` changes it; no row = 50). No expiry by time (the retention period is a client decision, PHASES 15 #33).
- Signed-out visitors see nothing and nothing is recorded (a guest history is only a backlog idea).
- English and Hindi.

## Before you start

1. Storefront running (`pnpm run dev`, `http://localhost:3100`). Migration `0078` is applied on hosted dev.
2. Sign in as test customer 9999900002 (OTP `123456`). Hosted dev has the 8 demo products (`supabase/seed/dev_demo.sql`).
3. Use a customer whose history you do not mind clearing.

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. Empty history

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Signed in with an empty history, open `/`. | No "Recently viewed" rail and no empty box. | |

## B. Building a history

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | Open product P1 (`/p/<slug>`), stay about 5 seconds. | Page behaves normally; nothing new is visible. | |
| B2 | Open P2 and P3 the same way. | Same. | |
| B3 | Go to `/`. | A "Recently viewed" rail with P3, P2, P1 (newest first). | |
| B4 | Look at a card. | Title, price, photo (and stars if it has reviews); click opens the product page. | |
| B5 | Open P2 again, wait 5 seconds, go to `/`. | P2 is first and appears only once (no duplicate). | |

## C. The product page rail

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | Open P1. | "You also looked at" with the other products; P1 itself is not in it. | |
| C2 | Open a product you have never viewed while others are in the history. | The rail shows the history; the new product is not in it either. | |

## D. Clearing

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | On `/` press "Clear history". | The rail disappears at once. | |
| D2 | Reload `/` and open a product page. | No rail on either. | |
| D3 | Open a product and wait 5 seconds, then `/`. | A new history starts with that one product. | |

## E. Signed out and sign in

| # | Do | Expect | Result |
|---|---|---|---|
| E1 | Sign out. Open `/` and a product page. | No rail on either. | |
| E2 | While signed out, open 2 products, then sign in. | Those 2 are NOT in the history (nothing is recorded for guests). | |

## F. Unavailable products

| # | Do | Expect | Result |
|---|---|---|---|
| F1 | Put a product in the history, then pause or archive it in the seller app. | It leaves the rail by itself (the rail shows only products that can be bought now). | |
| F2 | Do that to every product in the history. | The whole rail disappears. | |

## G. Timing and speed

| # | Do | Expect | Result |
|---|---|---|---|
| G1 | Open a product and leave within about half a second, then check `/`. | It may not be in the history: the recorder waits for the browser to be idle and leaving cancels it. Note what you see. | |
| G2 | DevTools Network, reload `/` signed in. | The page shell appears first; the rail joins after, without the page jumping. | |
| G3 | Click the wishlist heart right after the product page opens. | The heart responds at once; the history write does not queue in front of it. | |

## H. Hindi

| # | Do | Expect | Result |
|---|---|---|---|
| H1 | Switch the storefront to Hindi, open `/`. | The rail heading and "Clear history" are in Hindi (a draft wording). | |

## I. Cap (needs a dev config row)

| # | Do | Expect | Result |
|---|---|---|---|
| I1 | Ask for a small dev config row `recently_viewed.max_items` = 3 (an approved global row), then view 5 different products. | Only the last 3 stay in the rail. (Without a row the cap is 50, which is too many to click through.) | |

## J. Privacy

| # | Do | Expect | Result |
|---|---|---|---|
| J1 | `/account/privacy`, ask for a data export. | The export includes the recently viewed list. | |
| J2 | (Only on a throwaway dev account) delete the account. | The history is removed with the account. | |

## K. Performance check

These show the optimizations working (the design is described in the header of migration `0078`: a static page with a private Suspense hole, an idle-time recorder, one row per product, a 60-second bump skip, a cap of 50, an index in rail order, a 12-card rail, no cache for personal data). Nothing here changes data except K6 and K7, which are rolled back. Write the numbers down; there is no benchmark yet, so these first runs are the baseline.

### K-A. In the browser (DevTools)

| # | Do | Expect | Result / numbers |
|---|---|---|---|
| K1 | Network tab, hard reload `/` signed OUT. | No call that mentions recently viewed or `recently_viewed_products`. The page HTML does not wait for any history. | |
| K2 | Same, signed IN with a history. | The page shell (banner, rails) arrives first; the history rail streams in after. Note the time of the HTML response and the time the rail appears (Performance tab, or watch the page). | HTML: ___ ms, rail visible at: ___ ms |
| K3 | Open a product page, Performance tab, record 5 seconds. | The history write (a POST from the page) happens AFTER the first paint and after the main content, not before. It is one request. | write at ___ ms |
| K4 | Open the same product again within 60 seconds, watch the Network tab. | The page still sends one write (the page cannot know); then open `/`: the order did not change (the database skipped the bump, K6 shows how to confirm). | |
| K5 | Lighthouse (mobile, Slow 4G) on `/` signed in, then signed out. | Compare Largest Contentful Paint: signed in should be within about the same range as signed out (the rail must not delay LCP). | LCP in: ___ s, out: ___ s |

### K-B. In the database (SQL Editor, hosted DEV, read-only)

Replace `<USER_ID>` with the customer's id (`select user_id from identity.user_profile where phone_e164 = '+919999900002';` or from the admin Customers screen). Do not use a real customer's id on production.

**K6. How many rows, and does one row per product hold?**
```sql
select count(*) as rows_total, count(distinct product_id) as distinct_products
  from growth.recently_viewed_item where user_id = '<USER_ID>';
```
Expect `rows_total = distinct_products` (never a duplicate) and at most 50 (or the `recently_viewed.max_items` row). Then open one product, wait 5 seconds, open it again within 60 seconds and run:
```sql
select product_id, viewed_at from growth.recently_viewed_item where user_id = '<USER_ID>' order by viewed_at desc limit 3;
```
Expect the second view did not change `viewed_at` (the 60-second skip); after 60 seconds a new view does.

**K7. Does the rail query use the index, and how fast is it? (rolled back)**
```sql
begin;
explain (analyze, buffers)
  select product_id from growth.recently_viewed_item
   where user_id = '<USER_ID>' order by viewed_at desc, product_id desc limit 12;
rollback;
```
Expect "Index Scan ... recently_viewed_item_user_recent" (not "Seq Scan" on a table with many rows) and an execution time of a few milliseconds. Write the time down. On a small dev table the planner may still pick a Seq Scan because it is cheaper; to be sure, add `set local enable_seqscan = off;` before the explain and check the index name appears.

**K8. The whole rail function as the customer (rolled back)**
```sql
begin;
select set_config('request.jwt.claims', json_build_object('sub', '<USER_ID>', 'role', 'authenticated')::text, true);
set local role authenticated;
explain (analyze) select api.recently_viewed_products(12, null);
rollback;
```
Expect an execution time well under 100 ms on dev. Note it. This includes the live price and stock join (`search.live_rows`), so it is the real cost of the rail.

**K9. Size and growth**
```sql
select pg_size_pretty(pg_total_relation_size('growth.recently_viewed_item')) as size,
       (select count(*) from growth.recently_viewed_item) as rows_all,
       (select max(c) from (select count(*) c from growth.recently_viewed_item group by user_id) x) as most_for_one_user;
```
Expect `most_for_one_user` not above the cap (50 unless the config row says otherwise). If it is above, the pruning on write is not working: report it.

**K10. Cap pruning (needs the dev config row from I1)**
With `recently_viewed.max_items` = 3, view 5 different products, then run K6. Expect exactly 3 rows left and they are the 3 newest.

### What the numbers tell us

- K2 and K5 far apart (rail slows LCP): the rail should be moved lower or loaded after the page is interactive.
- K7 shows a Seq Scan with the switch off: the index is wrong; report it.
- K8 over about 100 ms on a small table: `search.live_rows` is the cost, not the history table; check the search checklist's speed section.
- K9 above the cap: pruning bug.

## What to report back

- Any product that was viewed for several seconds but did not appear.
- Whether the rail ever flashed or moved the page.
- What G1 showed (it tells us if the idle wait is too eager for fast taps).
- The numbers from section K (the first runs are the baseline).

## Known limits (not bugs)

Signed-in only; no guest history; no time expiry; the retention period is `[TBD, client]`; a product that cannot be bought any more is hidden from the rail, not deleted from the history.
