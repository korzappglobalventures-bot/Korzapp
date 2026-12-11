import { expect, test, type Page } from "@playwright/test";

// Customer cancels a PAID online order and sees the refund (written, not yet run by the author).
// REQUIREMENTS (dev servers only):
//   * the storefront runs with PAYMENTS_MOCK_ENABLED=1, otherwise "Pay online (test mode)" and /pay do not exist;
//   * the dev database has migrations 0041..0045 and the dev demo seed, and the dev cron that processes mock
//     refunds is running (it settles a refund about a minute after it is created).
// Sandbox test numbers only; OTP 123456 is accepted by the auth-send-sms sandbox provider.
// Self-contained on purpose (no shared helper file).
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const OTP = "123456";
const PRODUCT_SLUG = "demo-block-print-cushion";
const PRODUCT_TITLE = "Block Print Cotton Cushion Cover";

/** Fails when a page shows an untranslated message key such as "orders.refunds.heading". */
async function expectNoRawKeys(page: Page) {
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const raw = text.match(
    /\b(?:orders|checkout|catalog|account|auth|common|pay)\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/g,
  );
  expect(raw, `untranslated keys on ${page.url()}`).toBeNull();
}

async function signIn(page: Page, url: string, phone: string) {
  await page.goto(url, { waitUntil: "networkidle" });
  const phoneField = page.getByLabel("Mobile number");
  // A cold dev server can hydrate after the first keystrokes and reset the field: retry until it sticks.
  await expect(async () => {
    await phoneField.fill(phone);
    await expect(phoneField).toHaveValue(phone, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(OTP);
  await page.getByRole("button", { name: "Verify and continue" }).click();
}

/** Empty the cart, add the cushion cover, open checkout, make sure an address exists, choose Pay online (test mode). */
async function prepareOnlineCheckout(page: Page) {
  await page.goto("/cart");
  const clear = page.getByRole("button", { name: "Clear cart" });
  await expect(clear.or(page.getByText("Your cart is empty"))).toBeVisible();
  if (await clear.isVisible()) {
    await clear.click();
    await expect(page.getByText("Your cart is empty")).toBeVisible();
  }

  await page.goto(`/p/${PRODUCT_SLUG}`);
  await expect(page.getByRole("heading", { name: PRODUCT_TITLE })).toBeVisible();
  await page.getByRole("button", { name: "Add to cart" }).first().click();
  await expect(page.getByText(/Added to cart/).first()).toBeVisible();

  await page.goto("/cart");
  await expect(page.getByRole("heading", { name: "Your cart" })).toBeVisible();
  await page.getByRole("link", { name: "Proceed to checkout" }).click();
  await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();

  const name = page.getByLabel("Full name");
  await expect(
    page.getByText(/You have no saved address yet|Choose where to deliver this order/).first(),
  ).toBeVisible();
  if (await name.isVisible()) {
    await name.fill("Test Customer");
    await page.getByLabel("Mobile number").fill("9876543210");
    await page
      .getByLabel("House, flat or building and street")
      .fill("12 Gandhi Nagar, Station Road");
    await page.getByLabel("City or town").fill("Jaipur");
    await page.getByLabel("State").selectOption("08");
    await page.getByLabel("PIN code").fill("302001");
    await page.getByRole("button", { name: "Save and use this address" }).click();
  }

  // Cash on delivery is the default; the test option is an explicit choice.
  await expect(page.getByLabel("Cash on delivery")).toBeChecked();
  await page.getByLabel("Pay online (test mode)").check();
  await expect(page.getByText("Test mode: no real money is charged.").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Place order and pay" })).toBeEnabled();
}

test("customer cancels a paid online order and the refund completes", async ({ page }) => {
  // The dev cron settles mock refunds about a minute after they are created.
  test.setTimeout(240_000);

  await signIn(page, "/login", CUSTOMER_PHONE);
  await expect(page).toHaveURL(/\/account/);
  await prepareOnlineCheckout(page);
  await page.getByRole("button", { name: "Place order and pay" }).click();

  // Pay on the test payment page.
  await expect(page).toHaveURL(/\/pay\/[0-9a-f-]{36}/);
  await expect(page.getByText("TEST MODE", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Pay .* \(test\)$/ }).click();

  // Paid: the order page shows Confirmed, with no refunds yet.
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}/);
  await expect(page.getByText("Confirmed", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Refunds" })).toHaveCount(0);

  // The seller has not accepted it, so a paid order can be cancelled; the confirmation promises a refund.
  const orderUrl = page.url().split("?")[0] ?? "";
  await page.getByRole("button", { name: "Cancel order" }).click();
  await expect(page.getByRole("heading", { name: "Cancel this order?" })).toBeVisible();
  await expect(page.getByText(/We will refund the amount you paid/).first()).toBeVisible();
  await page.getByLabel("Reason (optional)").fill("Changed my mind");
  await expectNoRawKeys(page);
  await page.getByRole("button", { name: "Yes, cancel order" }).click();

  // Cancelled state and a refund row that is on its way.
  await expect(page.getByText(/has been cancelled/).first()).toBeVisible();
  await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel order" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Refunds" })).toBeVisible();
  await expect(page.getByText("Order cancelled", { exact: true })).toBeVisible();
  await expect(page.getByText("Refund on its way", { exact: true }).first()).toBeVisible();
  await expectNoRawKeys(page);

  // The page refreshes itself every ~15 s; wait for the cron to settle the refund.
  await expect(page.getByText("Refunded", { exact: true }).first()).toBeVisible({
    timeout: 150_000,
  });
  await expect(page.getByText("Refund on its way", { exact: true })).toHaveCount(0);

  // A fresh load shows the same final state.
  await page.goto(orderUrl);
  await expect(page.getByRole("heading", { name: "Refunds" })).toBeVisible();
  await expect(page.getByText("Refunded", { exact: true }).first()).toBeVisible();
  await expectNoRawKeys(page);
});
