import { expect, test, type Page } from "@playwright/test";

// Buy again and the "what happens next" line (storefront, migration 0065 adds sku_id to api.get_my_order).
// Places one COD order with two products from the dev demo seller (Brass Diya Set x2, and the one-of-a-kind
// Sheesham Elephant, of which the seed holds exactly one), then:
//   1. the elephant is now reserved by that order, so "Buy again" must ADD the diyas and SKIP the elephant
//      with a visible reason, never silently;
//   2. after the order is cancelled (stock released) "Buy again" from the order page adds both;
//   3. the orders-list button works too, and the detail page says what happens next, in English and Hindi.
// The signed-out (guest cart) branch has no entry point on these pages (orders need sign-in); the guest add
// path itself is covered by guest-cart.spec.ts and the decision logic by buy-again-core.test.ts.
// Sandbox test number and OTP as in the other specs. The order is cancelled at the end so reruns start clean.
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const OTP = "123456";
const DIYA = "Brass Diya Set of 4";
const ELEPHANT = "Hand-carved Sheesham Wood Elephant";

/** Fails when a page shows an untranslated message key such as "orders.next.placed". */
async function expectNoRawKeys(page: Page) {
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const raw = text.match(
    /\b(?:orders|checkout|catalog|account|auth|common)\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/g,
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

async function addProduct(page: Page, slug: string) {
  await page.goto(`/p/${slug}`);
  await page.getByRole("button", { name: "Add to cart" }).first().click();
  await expect(page.getByText(/Added to cart/).first()).toBeVisible();
}

async function ensureAddress(page: Page, name: string, line1: string) {
  const radio = page.getByRole("radio", { name: new RegExp(name) });
  const full = page.getByLabel("Full name");
  await expect(
    page.getByText(/You have no saved address yet|Choose where to deliver this order/).first(),
  ).toBeVisible();
  if (await radio.count()) return;
  if (!(await full.isVisible()))
    await page.getByRole("button", { name: "Add a new address" }).click();
  await full.fill(name);
  await page.getByLabel("Mobile number").fill("9876543210");
  await page.getByLabel("House, flat or building and street").fill(line1);
  await page.getByLabel("City or town").fill("Jaipur");
  await page.getByLabel("State").selectOption("08");
  await page.getByLabel("PIN code").fill("302001");
  await page.getByRole("button", { name: "Save and use this address" }).click();
  await expect(radio).toBeVisible();
}

test.describe.serial("buy again, end to end", () => {
  let orderUrl = "";

  test("an order with two products is placed and says what happens next", async ({ page }) => {
    await signIn(page);
    await emptyCart(page);
    await addProduct(page, "demo-brass-diya-set");
    await page.goto("/cart");
    await page.getByRole("button", { name: `Increase quantity of ${DIYA}` }).click();
    await expect(
      page.getByRole("group", { name: new RegExp(DIYA) }).getByText("2", { exact: true }),
    ).toBeVisible();
    await addProduct(page, "demo-sheesham-wood-elephant");
    await page.goto("/cart");
    await expect(page.getByText(ELEPHANT).first()).toBeVisible();
    await page.getByRole("link", { name: "Proceed to checkout" }).click();
    await ensureAddress(page, "BA Home", "3 Buy Again Road");
    await page.getByRole("radio", { name: /BA Home/ }).check();
    await page.getByRole("button", { name: "Place order" }).click();

    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}/);
    orderUrl = page.url().split("?")[0] ?? "";
    // plain-language status and a "what happens next" line, no enum values, no raw keys
    const next = page.getByTestId("order-next");
    await expect(next).toContainText("What happens next:");
    await expect(next).not.toContainText(/seller_accepted|pending_payment|confirmed_/);
    await expectNoRawKeys(page);
  });

  test("buy again adds what is available and names what was skipped, and why", async ({ page }) => {
    test.skip(orderUrl === "", "no order was placed");
    await signIn(page);
    await emptyCart(page);

    // from the orders list
    await page.goto("/orders");
    await page
      .getByRole("button", { name: /^Buy again: order / })
      .first()
      .click();
    await expect(page).toHaveURL(/\/cart/);
    // some items were skipped, so this is the "info" notice (role=status)
    const notice = page.getByRole("status").filter({ hasText: "from your past order" });
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("These items were not added:");
    await expect(notice).toContainText(`${ELEPHANT}: Out of stock right now`);
    // the cart holds the diyas with the ordered quantity, and not the elephant
    await expect(page.getByText(DIYA).first()).toBeVisible();
    await expect(
      page.getByRole("group", { name: new RegExp(DIYA) }).getByText("2", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("group", { name: new RegExp(ELEPHANT) })).toHaveCount(0);
    await expectNoRawKeys(page);

    // the notice can be dismissed
    await notice.getByRole("button", { name: "Dismiss" }).click();
    await expect(notice).toHaveCount(0);
  });

  test("after the order is cancelled the stock is back: buy again from the order page adds both", async ({
    page,
  }) => {
    test.skip(orderUrl === "", "no order was placed");
    await signIn(page);
    await page.goto(orderUrl);
    await page.getByRole("button", { name: "Cancel order" }).click();
    await page.getByRole("button", { name: "Yes, cancel order" }).click();
    await expect(page.getByText(/has been cancelled/).first()).toBeVisible();
    // the cancelled order says what happens next, calmly
    await expect(page.getByTestId("order-next")).toContainText("cancelled");

    await emptyCart(page);
    await page.goto(orderUrl);
    await page.getByRole("button", { name: /^Buy again: order / }).click();
    await expect(page).toHaveURL(/\/cart/);
    await expect(page.getByText("Nothing from that order")).toHaveCount(0);
    await expect(page.getByText(DIYA).first()).toBeVisible();
    await expect(page.getByText(ELEPHANT).first()).toBeVisible();
    await expect(page.getByText("These items were not added:")).toHaveCount(0);
    await emptyCart(page);
  });

  test("the same pages read in Hindi", async ({ page }) => {
    test.skip(orderUrl === "", "no order was placed");
    await signIn(page);
    await page.goto(`/hi${new URL(orderUrl).pathname}`);
    await expect(page.getByTestId("order-next")).toContainText("आगे क्या होगा:");
    await expect(page.getByRole("button", { name: /^दोबारा ख़रीदें: ऑर्डर / })).toBeVisible();
    await expectNoRawKeys(page);
  });
});
