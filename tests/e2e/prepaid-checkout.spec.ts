import { expect, test, type Page } from "@playwright/test";

// Prepaid checkout on the MOCK payment provider, end to end (written, not yet run by the author).
// REQUIREMENTS (dev servers only):
//   * the storefront server runs with PAYMENTS_MOCK_ENABLED=1 (apps/storefront/.env.local; see .env.example),
//     otherwise the "Pay online (test mode)" option and the /pay page do not exist;
//   * the database is the dev one (platform.config_value env.name="dev" marker present) with migration 0041 applied
//     and the dev demo seed loaded, otherwise api.dev_simulate_payment raises dev_only.
// Sandbox test numbers only; OTP 123456 is accepted by the auth-send-sms sandbox provider.
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const OTP = "123456";
const PRODUCT_SLUG = "demo-blue-pottery-vase";
const PRODUCT_TITLE = "Hand-painted Blue Pottery Vase";

/** Fails when a page shows an untranslated message key such as "checkout.pay.title". */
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

/** Empty the cart, add the vase, open checkout, make sure an address exists, choose Pay online (test mode). */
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
  await expect(page.getByText(/You pay online now/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Place order and pay" })).toBeEnabled();
  await expectNoRawKeys(page);
}

test.describe.serial("prepaid checkout on the mock provider", () => {
  test("customer pays online (test mode) and the order is confirmed", async ({ page }) => {
    await signIn(page, "/login", CUSTOMER_PHONE);
    await expect(page).toHaveURL(/\/account/);
    await prepareOnlineCheckout(page);

    await page.getByRole("button", { name: "Place order and pay" }).click();

    // The test payment page: clearly marked, amount and order number shown.
    await expect(page).toHaveURL(/\/pay\/[0-9a-f-]{36}/);
    await expect(page.getByText("TEST MODE", { exact: true })).toBeVisible();
    await expect(page.getByText(/KZ-[0-9A-F]+/i).first()).toBeVisible();
    await expectNoRawKeys(page);

    await page.getByRole("button", { name: /^Pay .* \(test\)$/ }).click();

    // Paid: the order page shows Confirmed.
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}/);
    await expect(page.getByText("Confirmed", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Paid online")).toBeVisible();
    await expectNoRawKeys(page);
  });

  test("a failed test payment leaves the order awaiting payment", async ({ page }) => {
    await signIn(page, "/login", CUSTOMER_PHONE);
    await expect(page).toHaveURL(/\/account/);
    await prepareOnlineCheckout(page);

    await page.getByRole("button", { name: "Place order and pay" }).click();
    await expect(page).toHaveURL(/\/pay\/[0-9a-f-]{36}/);
    const payUrl = page.url();
    // The page streams in behind a skeleton: wait for the order number before reading it.
    const orderLine = page.getByText(/KZ-[0-9A-F]+/i).first();
    await expect(orderLine).toBeVisible();
    const orderNo = /KZ-[0-9A-F]+/i.exec((await orderLine.textContent()) ?? "")?.[0] ?? "";
    expect(orderNo).not.toBe("");

    await page.getByRole("button", { name: "Fail this payment (test)" }).click();

    // Inline failure message, still on the pay page, still payable.
    await expect(page.getByText("The test payment failed")).toBeVisible();
    await expect(page).toHaveURL(payUrl);
    await expect(page.getByRole("button", { name: /^Pay .* \(test\)$/ })).toBeEnabled();
    await expectNoRawKeys(page);

    // The order is not confirmed: the order page still shows it as waiting. The order status chip reads
    // "Awaiting confirmation" and the shipment chip reads "Awaiting payment" (labels live in orders.json).
    const orderId = /\/pay\/([0-9a-f-]{36})/.exec(payUrl)?.[1] ?? "";
    await page.goto(`/orders/${orderId}`);
    await expect(page.getByText(orderNo).first()).toBeVisible();
    await expect(page.getByText("Awaiting payment", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Pay now (test mode)" })).toBeVisible();
    await expect(page.getByText("Confirmed", { exact: true })).toHaveCount(0);
    await expectNoRawKeys(page);
  });
});
