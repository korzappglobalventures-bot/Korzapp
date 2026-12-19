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

## What to report back

- Any product that was viewed for several seconds but did not appear.
- Whether the rail ever flashed or moved the page.
- What G1 showed (it tells us if the idle wait is too eager for fast taps).

## Known limits (not bugs)

Signed-in only; no guest history; no time expiry; the retention period is `[TBD, client]`; a product that cannot be bought any more is hidden from the rail, not deleted from the history.
