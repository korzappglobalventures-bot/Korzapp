import { expect, test, type Page } from "@playwright/test";

// Thin path (docs/PHASES.md 5.3): sign in with OTP -> browse -> cart -> COD checkout -> order -> seller sees it.
// Sandbox test numbers only; OTP 123456 is accepted by the auth-send-sms sandbox provider.
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const SELLER_PHONE = process.env["E2E_SELLER_PHONE"] ?? "9999900001"; // linked to Rangoli Home Studio by the dev seed
const OTP = "123456";
const SELLER_URL = "http://localhost:5174";

/** Fails when a page shows an untranslated message key such as "orders.seller.title". */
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

test.describe.serial("COD checkout, end to end", () => {
  let orderNo = "";

  test("customer browses, adds to cart and places a COD order", async ({ page }) => {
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

    // Browse: the home page lists the seeded products.
    await page.goto("/");
    await expect(page.getByText("Brass Diya Set of 4").first()).toBeVisible();
    await expectNoRawKeys(page);

    // Product page -> add to cart.
    await page.goto("/p/demo-brass-diya-set");
    await expect(page.getByRole("heading", { name: "Brass Diya Set of 4" })).toBeVisible();
    await page.getByRole("button", { name: "Add to cart" }).first().click();
    await expect(page.getByText(/Added to cart/).first()).toBeVisible();

    // Cart -> checkout.
    await page.goto("/cart");
    await expect(page.getByRole("heading", { name: "Your cart" })).toBeVisible();
    await expectNoRawKeys(page);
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

    // Review shows the full break-up and COD only; place the order.
    await expect(page.getByText("Cash on delivery").first()).toBeVisible();
    await expectNoRawKeys(page);
    await page.getByRole("button", { name: "Place order" }).click();

    // Order page: confirmed, with an order number.
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}/);
    const heading = await page
      .getByText(/KZ-[0-9A-F]+/i)
      .first()
      .textContent();
    orderNo = /KZ-[0-9A-F]+/i.exec(heading ?? "")?.[0] ?? "";
    expect(orderNo).not.toBe("");
    await expectNoRawKeys(page);

    // It also appears in the customer's order list.
    await page.goto("/orders");
    await expect(page.getByText(orderNo).first()).toBeVisible();
  });

  test("the seller sees the order in the seller app", async ({ page }) => {
    test.skip(orderNo === "", "no order was placed");
    await signIn(page, `${SELLER_URL}/login`, SELLER_PHONE);
    await page
      .getByRole("link", { name: /orders/i })
      .first()
      .click();
    await expect(page.getByText(orderNo).first()).toBeVisible();
    await expectNoRawKeys(page);
    await expect(page.getByText(/Collect .* in cash/).first()).toBeVisible();

    // Open the order and accept it: the shipment moves to "Accepted" and the buttons go away.
    await page.getByText(orderNo).first().click();
    await expectNoRawKeys(page);
    await page.getByRole("button", { name: "Accept order" }).click();
    await expect(page.getByText(/Order accepted/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Accept order" })).toHaveCount(0);
    await expect(page.getByText("Accepted", { exact: true }).first()).toBeVisible();
    await expectNoRawKeys(page);
  });
});
