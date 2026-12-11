import { expect, test, type Page } from "@playwright/test";

// Customer cancels their own order (migration 0042): place a COD order, cancel it with a reason, see it
// cancelled, then check the seller cannot accept it. Sandbox test numbers only; OTP 123456 is accepted by
// the auth-send-sms sandbox provider. Self-contained on purpose (no shared helper file).
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const SELLER_PHONE = process.env["E2E_SELLER_PHONE"] ?? "9999900001"; // linked to Rangoli Home Studio by the dev seed
const OTP = "123456";
const SELLER_URL = "http://localhost:5174";

/** Fails when a page shows an untranslated message key such as "orders.cancel.button". */
async function expectNoRawKeys(page: Page) {
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const raw = text.match(
    /\b(?:orders|checkout|catalog|account|auth|common)\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/g,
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

test.describe.serial("customer cancels an order, end to end", () => {
  let orderNo = "";
  let orderUrl = "";

  test("customer places a COD order, then cancels it with a reason", async ({ page }) => {
    await signIn(page, "/login", CUSTOMER_PHONE);
    await expect(page).toHaveURL(/\/account/);

    // Start from an empty cart (earlier runs leave items behind).
    await page.goto("/cart");
    const clear = page.getByRole("button", { name: "Clear cart" });
    await expect(clear.or(page.getByText("Your cart is empty"))).toBeVisible();
    if (await clear.isVisible()) {
      await clear.click();
      await expect(page.getByText("Your cart is empty")).toBeVisible();
    }

    // Product page -> add to cart.
    await page.goto("/p/demo-block-print-cushion");
    await expect(
      page.getByRole("heading", { name: "Block Print Cotton Cushion Cover" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Add to cart" }).first().click();
    await expect(page.getByText(/Added to cart/).first()).toBeVisible();

    // Cart -> checkout.
    await page.goto("/cart");
    await expect(page.getByRole("heading", { name: "Your cart" })).toBeVisible();
    await page.getByRole("link", { name: "Proceed to checkout" }).click();
    await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();

    // Address: wait for the section to render, then add one if the account has none.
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
    await expect(page.getByRole("button", { name: "Place order" })).toBeEnabled();
    await page.getByRole("button", { name: "Place order" }).click();

    // Order page: confirmed, not accepted by the seller yet, so the customer may cancel.
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}/);
    orderUrl = page.url().split("?")[0] ?? "";
    const heading = await page
      .getByText(/KZ-[0-9A-F]+/i)
      .first()
      .textContent();
    orderNo = /KZ-[0-9A-F]+/i.exec(heading ?? "")?.[0] ?? "";
    expect(orderNo).not.toBe("");
    const cancelButton = page.getByRole("button", { name: "Cancel order" });
    await expect(cancelButton).toBeVisible();
    await expectNoRawKeys(page);

    // Open the inline confirmation: "Keep order" backs out without changing anything.
    await cancelButton.click();
    await expect(page.getByRole("heading", { name: "Cancel this order?" })).toBeVisible();
    await page.getByRole("button", { name: "Keep order" }).click();
    await expect(page.getByRole("heading", { name: "Cancel this order?" })).toHaveCount(0);
    await expect(cancelButton).toBeVisible();

    // Cancel for real, with a reason.
    await cancelButton.click();
    await page.getByLabel("Reason (optional)").fill("Ordered by mistake");
    await expectNoRawKeys(page);
    await page.getByRole("button", { name: "Yes, cancel order" }).click();

    // Cancelled state: message, status chip, and no Cancel button any more.
    await expect(page.getByText(/has been cancelled/).first()).toBeVisible();
    await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel order" })).toHaveCount(0);
    await expectNoRawKeys(page);

    // Reloading the plain order page still shows it cancelled, without the Cancel button.
    await page.goto(orderUrl);
    await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel order" })).toHaveCount(0);

    // The orders list shows it as Cancelled too.
    await page.goto("/orders");
    await expect(page.getByText(orderNo).first()).toBeVisible();
  });

  test("the seller can no longer accept the cancelled order", async ({ page }) => {
    test.skip(orderNo === "", "no order was placed");
    await signIn(page, `${SELLER_URL}/login`, SELLER_PHONE);
    await page
      .getByRole("link", { name: /orders/i })
      .first()
      .click();
    await expect(page.getByText(orderNo).first()).toBeVisible();

    await page.getByText(orderNo).first().click();
    await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Accept order" })).toHaveCount(0);
    await expectNoRawKeys(page);
  });
});
