# Wishlist: manual check list (hosted dev only)

Purpose: click through the wishlist once in a real browser.
Source: migration `0068` (DBSCHEMA C-69), `apps/storefront/src/features/wishlist`, strings in `packages/i18n/locales/{en,hi}/wishlist.json`. Written from the code; **not run in a browser by the author.**

What it does:
- A heart on product cards and on the product page saves a product ("Save for later"). Signed-in customers only: a signed-out tap sends the person to `/login` and back to where they were.
- `/account/wishlist` lists the saved items with live price and stock. Each item can be moved to the cart or removed. "Move all available to cart" moves everything that can go in one step; items with options to choose, out of stock or no longer sold stay.
- Optional cap per customer from the config row `wishlist.max_items` (no row = no cap, a client decision). The heart then answers "Your wishlist is full".
- Included in the privacy data export and removed when the account is erased. English and Hindi.

## Before you start

1. Storefront running (`pnpm run dev`, `http://localhost:3100`). Migration `0068` is applied on hosted dev.
2. Test customer 9999900002 (OTP `123456`). Demo products from `supabase/seed/dev_demo.sql` (8 products from 2 shops). Know which demo product has variants or options (it shows "Choose options" instead of "Move to cart").
3. Use a customer whose wishlist you do not mind emptying.

Write for each line: OK, DIFFERENT (copy the exact text), or FAIL (message and time).

## A. Signed out

| # | Do | Expect | Result |
|---|---|---|---|
| A1 | Signed out, tap the heart on a product card. | Goes to the login page; after signing in you return to the page you were on. | |
| A2 | Open `/account/wishlist` signed out. | Sent to login, then back to the wishlist. | |

## B. Saving

| # | Do | Expect | Result |
|---|---|---|---|
| B1 | Signed in, open `/account/wishlist` first. | "Nothing saved yet" with "Browse products". | |
| B2 | On a card in the product list tap the heart. | The heart fills at once and "Saved to your wishlist." is announced (screen-reader text; watch the heart). | |
| B3 | Open that product's page. | The heart there is already filled. | |
| B4 | Save 2 more products (one from each demo shop, one on a product page). | Each heart fills. | |
| B5 | Reload a list page. | The saved hearts stay filled (from the stored list, not only the screen). | |
| B6 | Tap a filled heart. | It empties; "Removed from your wishlist." | |
| B7 | Tap the heart twice quickly. | Ends in one clear state (saved or not) and the page does not show an error. | |

## C. The wishlist page

| # | Do | Expect | Result |
|---|---|---|---|
| C1 | Open `/account/wishlist`. | Title "Your wishlist", "3 saved items" (the real count), newest saved first. | |
| C2 | Look at a row. | Title, photo, live price, "In stock" or "Out of stock". | |
| C3 | Press "Move to cart" on a simple product. | It goes to the cart (cart count rises) and leaves the wishlist. | |
| C4 | A product with options shows "Choose options". | It opens the product page, nothing is moved. | |
| C5 | Press "Remove" on one row. | The row leaves; "Removed from your wishlist." | |
| C6 | Save 3 or more simple products, press "Move all available to cart". | They all go to the cart; items with options, out of stock or no longer sold stay (the hint under the button says so). | |
| C7 | If there are more than one page of saved items, press "Show more". | The next items load; "Back to newest saved" returns to the top. | |

## D. Products that change

| # | Do | Expect | Result |
|---|---|---|---|
| D1 | Save a product, then pause or archive it in the seller app. | Its row shows "No longer available" with only "Remove". | |
| D2 | Make a saved product out of stock in the seller app. | "Out of stock", and it is not moved by "Move all available". | |
| D3 | Change a saved product's price in the seller app. | The wishlist shows the new price (it is live, not frozen). | |

## E. Cart interplay

| # | Do | Expect | Result |
|---|---|---|---|
| E1 | Move an item that is already in the cart. | No broken state: the quantity or the existing line is handled and the item leaves the wishlist. | |
| E2 | Signed out, save is not possible; sign in with items already in a guest cart. | The guest cart merges as before; the wishlist is unaffected. | |

## F. Cap (needs a dev config row)

| # | Do | Expect | Result |
|---|---|---|---|
| F1 | Ask for a small dev config row `wishlist.max_items` = 3 (an approved global row), then save a 4th product. | "Your wishlist is full. Remove something to save more." and the heart stays empty. | |
| F2 | Remove one, save again. | It works. | |

## G. Hindi and accessibility

| # | Do | Expect | Result |
|---|---|---|---|
| G1 | Switch the storefront to Hindi, open the page and a card. | All wishlist words are in Hindi (a draft wording). | |
| G2 | Keyboard only: Tab to a heart, press Enter or Space. | It toggles; a visible focus ring; the button's name says which product. | |
| G3 | 360 px wide window. | No sideways overflow; buttons are large enough to tap. | |

## H. Privacy

| # | Do | Expect | Result |
|---|---|---|---|
| H1 | `/account/privacy`, ask for a data export. | The export lists "Your wishlist". | |
| H2 | (Only on a throwaway dev account) delete the account. | The wishlist is removed with the account. | |

## What to report back

- Any heart that did not match the stored state after a reload.
- Any row that stayed on the page after "Move to cart".
- What "Move all available" left behind and whether the hint explained it.

## Known limits (not bugs)

Signed-in only (no guest wishlist); no cap unless the config row exists (a client decision); no price-drop alerts; no sharing; the wishlist heart does not appear in the admin app.
