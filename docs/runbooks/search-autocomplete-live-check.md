# Search box, autocomplete and results: manual check list (hosted dev only)

Purpose: click through the header search box, its suggestions, and the `/search` page once in a real browser.
Source: migrations `0048` to `0055`, `0140` to `0142`, `0155`, `0156` (DBSCHEMA C-44 to C-56, C-140 to C-142, C-155, C-156), `apps/storefront/src/features/search` (`search-box.tsx`, `results-view.tsx`, `filter-panel.tsx`, `search-help.tsx`), strings in `packages/i18n/locales/{en,hi}/search.json`. Written from the code; **not run in a browser by the author.**
There is NO customer "search history" feature; the server only keeps a private query log (see section I).

What it does:
- The header box suggests as you type (needs 2 or more characters, waits 250 ms, at most about 8 suggestions: kinds Search, Category, Product). Suggestions are an extra: if they fail, none show and the search still works.
- Enter or a click on a suggestion opens `/search?q=...`. The page has filters (category, price, origin, rating, brand when brands exist, "deliverable to my pincode only"), sort (most relevant, price both ways, newest, customer rating), paging, and help on an empty result (spelling suggestions, "N products match without your filters", category links).
- Hindi, Hinglish and English spellings meet (for example "pital" and "पीतल").

## Before you start

1. Storefront running (`pnpm run dev`, `http://localhost:3100`). The search migrations are applied on hosted dev.
2. Know the demo product titles first (open `/` and look): the examples below use words like "brass", "diya", "pital"; replace them with real titles from your data. Hosted dev may hold more products than the 8 demo ones.
3. Try it signed out and signed in; the box is the same.

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. Suggestions

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Click the header box, type 1 character. | No suggestion list. | |
| A2 | Type 2 more characters of a real product word (for example "bra"). | After a short pause (about a quarter second) a list appears with kind tags (Search, Category, Product). | |
| A3 | Type a word that matches nothing ("zzzqq"). | No list, no error. | |
| A4 | Keep typing quickly. | The list does not flicker with old answers; the latest typing wins. | |
| A5 | Press ArrowDown and ArrowUp. | The highlight moves; focus stays in the input. | |
| A6 | With one highlighted, press Enter. | Opens `/search` for that suggestion. | |
| A7 | With none highlighted, type "brass" and press Enter. | Opens `/search?q=brass`. | |
| A8 | Open the list, press Escape. | The list closes; the typed text stays. | |
| A9 | Click a suggestion with the mouse. | Opens its search (the list does not close before the click lands). | |
| A10 | Click elsewhere on the page with the list open. | The list closes. | |
| A11 | Type 100+ characters. | No crash; the query is cut to 100 characters. | |

## B. Spellings that should meet

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | Search "pital" and "पीतल" (and "brass"). | Brass products show for each; results are similar. | |
| B2 | Search a Hinglish word from the synonym list (for example "kaju", "pooja thali"). | Matching products show. | |
| B3 | Search the same word in capitals and with extra spaces. | Same results. | |
| B4 | Type a Hindi word and look at the suggestions. | Suggestions appear for Devanagari too. | |

## C. The results page

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | Search a common word. | Cards with title, price, photo (stars if reviewed, Verified Maker mark where applicable); a count or summary. | |
| C2 | Press a card. | The product page opens. | |
| C3 | Use "Filters and sort": pick a category. | Results narrow; the URL changes; "1 filter applied". | |
| C4 | Set a minimum and maximum price. | Only products in range; a hint shows the price range of the matches. | |
| C5 | Rating filter (1 to 4 stars and up). | Only products with a published rating at or above it. | |
| C6 | Brand filter. | Shown only when brands exist; filters correctly. | |
| C7 | Each sort option. | Order changes as named (price low to high, newest, rating, most relevant). | |
| C8 | "Clear filters". | Back to all results. | |
| C9 | Copy the URL into a new tab. | The same results and filters (state lives in the URL). | |
| C10 | Scroll to the end and use the next-page control. | The next results load without repeating or skipping items. | |

## D. Pincode

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | Enter a pincode in the box on the page. | Cards say whether the shop delivers there; the header shows "Deliver to {pincode}". | |
| D2 | Tick "Only products that can be delivered to {pincode}". | Products that cannot be delivered disappear. | |
| D3 | Use a pincode no shop serves. | The list may be empty with a help block (see E). | |

## E. Empty result and help

| # | Do | Expect | Result |
|---|---|---|---|
| E1 | Search a word with a typo ("braas"). | "Did you mean:" with a corrected word; pressing it searches that. | |
| E2 | Apply filters that exclude everything. | "N products match "{query}" without your filters" and a way to remove them. | |
| E3 | Search a word that exists nowhere. | An empty state with category links ("Or browse a category"). | |

## F. Hindi and accessibility

| # | Do | Expect | Result |
|---|---|---|---|
| F1 | Switch the storefront to Hindi. | Box label, suggestion tags, filters and help are in Hindi (a draft wording). | |
| F2 | Screen reader or the page's hidden status text: type until suggestions show. | It announces how many suggestions are available and to use the arrow keys. | |
| F3 | Keyboard only through the whole flow. | Nothing is unreachable; focus is always visible. | |
| F4 | 360 px wide window. | The box and list fit; the list scrolls inside itself; no sideways overflow. | |

## G. Speed

| # | Do | Expect | Result |
|---|---|---|---|
| G1 | DevTools Network, type 6 characters at normal speed. | Only a few suggest calls (one per pause, not one per key); older calls are cancelled. | |
| G2 | Slow 4G, open `/search?q=brass`. | Results appear; note how long. | |

## H. Failure

| # | Do | Expect | Result |
|---|---|---|---|
| H1 | DevTools, block the request `/api/search/suggest` and type. | No list, no error banner; pressing Enter still searches. | |

## I. The private query log (nothing a customer sees)

| # | Do | Expect | Result |
|---|---|---|---|
| I1 | Search 30 times quickly (reload `/search?q=brass`). | After a limit the page still answers; searches stop being logged (the log has a per-person rate limit from migration `0052`). | |
| I2 | (Staff, SQL Editor) `select count(*) from search.query_log where at > now() - interval '1 hour';` | Your searches are there. Query text can hold personal data: it must never be shown anywhere. | |
| I3 | (Only on a throwaway account) delete the account, then run the same query for that user. | That user's rows have an empty query and no user id (the erasure step). | |

## What to report back

- Any search that returned nothing although a product with that word exists (give the word and the product).
- Any spelling that did not meet (Hindi, Hinglish, English).
- Any suggestion that opened a result that did not match it.
- How long the first suggestion took on a slow connection.

## Known limits (not bugs)

No customer search history or "recent searches"; no vector or AI search; "did you mean" is spelling help only; ranking is relevance only (the optional weights for stock, rating, recency and delivery have no approved rows); the query log keeps 90 days.
