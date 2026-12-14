import { expect, test, type Page } from "@playwright/test";

// Wishlist / save for later (migration 0068, DBSCHEMA C-69). Against the dev demo seed:
//   Brass Diya Set of 4            one variant, in stock        -> "Move to cart" works
//   Natural Jute Shopping Bag      one variant, in stock        -> "Move to cart" works
//   Block Print Cotton Cushion     two variants                 -> "Choose options" (the customer picks), no move
//   Besan Ladoo Box 400 g          one variant, stock 0         -> shown as out of stock, no move
// Covers: a signed-out tap sends the visitor to sign in (nothing is saved for a guest); the heart is a real toggle
// button (aria-pressed) on the product page and on cards, and survives a reload; the list shows live state; moving to the
// cart goes through the real add path and removes only what moved; remove; Hindi. Other customers' lists and privileges
// are covered by supabase/tests/growth/001_wishlist.test.sql.
// Sandbox test number and OTP as in the other specs. The list and the cart are emptied at the end so reruns start clean.
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const OTP = "123456";
const DIYA = "Brass Diya Set of 4";
const JUTE = "Natural Jute Shopping Bag";
const CUSHION = "Block Print Cotton Cushion Cover";
const LADOO = "Besan Ladoo Box 400 g";

/** Fails when a page shows an untranslated message key such as "wishlist.page.title". */
async function expectNoRawKeys(page: Page) {
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const raw = text.match(
    /\b(?:wishlist|orders|checkout|catalog|account|auth|common)\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/g,
  );
  expect(raw, `untranslated keys on ${page.url()}`).toBeNull();
}

async function signIn(page: Page) {
  await page.goto("/login", { waitUntil: "networkidle" });
  const phoneField = page.getByLabel("Mobile number");
  await expect(async () => {
    await phoneField.fill(CUSTOMER_PHONE);
    await expect(phoneField).toHaveValue(CUSTOMER_PHONE, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(OTP);
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page).toHaveURL(/\/account/);
}

async function emptyCart(page: Page) {
  await page.goto("/cart");
  const clear = page.getByRole("button", { name: "Clear cart" });
  await expect(clear.or(page.getByText("Your cart is empty"))).toBeVisible();
  if (await clear.isVisible()) {
    await clear.click();
    await expect(page.getByText("Your cart is empty")).toBeVisible();
  }
}

async function emptyWishlist(page: Page) {
  await page.goto("/account/wishlist");
  await expect(page.getByRole("heading", { name: "Your wishlist" })).toBeVisible();
  const removes = page.getByRole("button", { name: /^Remove / });
  const empty = onScreen(page, "Nothing saved yet");
  await expect(removes.first().or(empty)).toBeVisible();
  let left = await removes.count();
  while (left > 0) {
    await removes.first().click();
    left -= 1;
    await expect(removes).toHaveCount(left); // the page re-renders without it before the next click
  }
  await expect(empty).toBeVisible();
}

/** Text that is on screen: the router keeps the previous page in the DOM, hidden. */
const onScreen = (page: Page, text: string) => page.getByText(text).locator("visible=true");

/** The card heart for a product on a listing page (home). */
const cardHeart = (page: Page, title: string) =>
  page.getByRole("button", { name: `Save ${title} to your wishlist` }).first(); // the "Recently viewed" rail may repeat a card

async function saveFromCard(page: Page, title: string) {
  const heart = cardHeart(page, title);
  await expect(heart).toBeVisible();
  await expect(heart).toHaveAttribute("aria-pressed", "false");
  await heart.click();
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  // wait for the server to confirm before moving on: leaving the page would cancel a save still in flight
  await expect(heart.locator("xpath=../span[@role='status']")).toHaveText(
    "Saved to your wishlist.",
  );
}

test.describe.serial("wishlist, end to end", () => {
  test("a signed-out visitor is sent to sign in, and nothing is saved for a guest", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const heart = cardHeart(page, DIYA);
    await expect(heart).toHaveAttribute("aria-pressed", "false");
    await heart.click();
    await expect(page).toHaveURL(/\/login\?next=%2F$/);
    await expectNoRawKeys(page);
  });

  test("the heart is an accessible toggle on the product page and survives a reload", async ({
    page,
  }) => {
    await signIn(page);
    await emptyWishlist(page);
    await page.goto("/p/demo-brass-diya-set", { waitUntil: "networkidle" });
    const heart = page.getByRole("button", { name: "Save for later" });
    await expect(heart).toHaveAttribute("aria-pressed", "false");
    await heart.click();
    await expect(heart).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("status").filter({ hasText: "Saved to your wishlist." }),
    ).toBeAttached();

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: "Save for later" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // the same product on a card is pressed too, and the toggle works from the card
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(cardHeart(page, DIYA)).toHaveAttribute("aria-pressed", "true");
    await cardHeart(page, DIYA).click();
    await expect(cardHeart(page, DIYA)).toHaveAttribute("aria-pressed", "false");
    await expectNoRawKeys(page);
  });

  test("the list shows live state and only offers what can really happen", async ({ page }) => {
    await signIn(page);
    await emptyWishlist(page);
    await page.goto("/", { waitUntil: "networkidle" });
    for (const title of [DIYA, JUTE, CUSHION, LADOO]) await saveFromCard(page, title);

    await page.goto("/account/wishlist");
    await expect(onScreen(page, "4 saved items")).toBeVisible();
    await expect(page.getByRole("link", { name: "Your wishlist" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // one variant, in stock: can move
    await expect(page.getByRole("button", { name: `Move ${DIYA} to cart` })).toBeVisible();
    // two variants: the customer picks on the product page
    await expect(page.getByRole("link", { name: `Choose options for ${CUSHION}` })).toBeVisible();
    await expect(page.getByRole("button", { name: `Move ${CUSHION} to cart` })).toHaveCount(0);
    // out of stock: shown as such, with no move button, still removable
    await expect(page.getByRole("button", { name: `Move ${LADOO} to cart` })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: `Remove ${LADOO} from your wishlist` }),
    ).toBeVisible();
    await expect(page.getByText("Out of stock").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Move all available to cart" })).toBeVisible();
    await expectNoRawKeys(page);
  });

  test("move one item to the cart: it goes through the real add path and leaves the list", async ({
    page,
  }) => {
    await signIn(page);
    await emptyCart(page);
    await page.goto("/account/wishlist");
    await page.getByRole("button", { name: `Move ${DIYA} to cart` }).click();
    await expect(page).toHaveURL(/\/cart/);
    await expect(page.getByText(DIYA).first()).toBeVisible();
    await expect(page.getByText("1 item from your wishlist is in your cart.")).toBeVisible();
    await expect(onScreen(page, JUTE)).toHaveCount(0);

    await page.goto("/account/wishlist");
    await expect(page.getByRole("button", { name: `Move ${DIYA} to cart` })).toHaveCount(0);
    await expect(page.getByRole("button", { name: `Move ${JUTE} to cart` })).toBeVisible();
    await expect(onScreen(page, "3 saved items")).toBeVisible();
  });

  test("move all available: only what can be bought moves, the rest stays", async ({ page }) => {
    await signIn(page);
    await emptyCart(page);
    await page.goto("/", { waitUntil: "networkidle" });
    await saveFromCard(page, DIYA); // jute, cushion and ladoo are already saved
    await page.goto("/account/wishlist");
    await page.getByRole("button", { name: "Move all available to cart" }).click();
    await expect(page).toHaveURL(/\/cart/);
    await expect(page.getByText(DIYA).first()).toBeVisible();
    await expect(page.getByText(JUTE).first()).toBeVisible();
    await expect(page.getByText("2 items from your wishlist are in your cart.")).toBeVisible();
    await expect(onScreen(page, CUSHION)).toHaveCount(0);
    await expect(onScreen(page, LADOO)).toHaveCount(0);

    await page.goto("/account/wishlist");
    await expect(onScreen(page, "2 saved items")).toBeVisible();
    await expect(page.getByRole("link", { name: `Choose options for ${CUSHION}` })).toBeVisible();
    await expect(
      page.getByRole("button", { name: `Remove ${LADOO} from your wishlist` }),
    ).toBeVisible();
  });

  test("remove works, and the page reads in Hindi", async ({ page }) => {
    await signIn(page);
    await page.goto("/hi/account/wishlist");
    await expect(page.getByRole("heading", { name: "आपकी विशलिस्ट" })).toBeVisible();
    await expect(page.getByRole("link", { name: `${CUSHION} के विकल्प चुनें` })).toBeVisible();
    await expectNoRawKeys(page);

    await page.goto("/account/wishlist");
    await page.getByRole("button", { name: `Remove ${LADOO} from your wishlist` }).click();
    await expect(
      page.getByRole("button", { name: `Remove ${LADOO} from your wishlist` }),
    ).toHaveCount(0);
    await expect(onScreen(page, "1 saved item")).toBeVisible();

    await emptyWishlist(page);
    await expect(onScreen(page, "Nothing saved yet")).toBeVisible();
    await emptyCart(page);
  });
});
