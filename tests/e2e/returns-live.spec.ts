import { expect, test, type Page } from "@playwright/test";

// Returns live check, runbook docs/runbooks/returns-live-check.md (hosted DEV only, never production).
// Needs: the dev returns seed (supabase/seed/dev_returns_config.sql) switched on BEFORE the order is placed,
// the storefront with PAYMENTS_MOCK_ENABLED=1, the worker running (it pays the mock refund), the dev demo seed.
// URLs: E2E_SELLER_URL (default 5174, set it when Windows reserves that port), E2E_ADMIN_URL.
const CUSTOMER_PHONE = "9999900002";
const SELLER_PHONE = "9999900001";
const OTP = "123456";
const SELLER_URL = process.env["E2E_SELLER_URL"] ?? "http://localhost:5174";
const PRODUCT_SLUG = "demo-brass-diya-set";

// A 1x1 PNG, enough for the photo pickers.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const photo = { name: "proof.png", mimeType: "image/png", buffer: PNG };

async function signIn(page: Page, url: string, phone: string) {
  await page.goto(url, { waitUntil: "networkidle" });
  const phoneField = page.getByLabel("Mobile number");
  await expect(async () => {
    await phoneField.fill(phone);
    await expect(phoneField).toHaveValue(phone, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(OTP);
  await page.getByRole("button", { name: "Verify and continue" }).click();
}

async function placePaidOrder(page: Page): Promise<{ orderUrl: string; orderNo: string }> {
  await page.goto("/cart");
  const clear = page.getByRole("button", { name: "Clear cart" });
  await expect(clear.or(page.getByText("Your cart is empty"))).toBeVisible();
  if (await clear.isVisible()) {
    await clear.click();
    await expect(page.getByText("Your cart is empty")).toBeVisible();
  }
  await page.goto(`/p/${PRODUCT_SLUG}`);
  await page.getByRole("button", { name: "Add to cart" }).first().click();
  await expect(page.getByText(/Added to cart/).first()).toBeVisible();
  await page.goto("/cart");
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
  await page.getByLabel("Pay online (test mode)").check();
  await page.getByRole("button", { name: "Place order and pay" }).click();
  await expect(page).toHaveURL(/\/pay\/[0-9a-f-]{36}/);
  await page.getByRole("button", { name: /^Pay .* \(test\)$/ }).click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}/);
  const heading = await page.getByRole("heading", { level: 1 }).first().innerText();
  const orderNo = /KZ-[0-9A-F]+/i.exec(heading)?.[0] ?? "";
  expect(orderNo).not.toBe("");
  return { orderUrl: page.url(), orderNo };
}

/** Seller: accept, pack with a photo, dispatch. */
async function sellerShip(page: Page, orderNo: string) {
  await signIn(page, `${SELLER_URL}/login`, SELLER_PHONE);
  await page
    .getByRole("link", { name: /orders/i })
    .first()
    .click();
  await page.getByText(orderNo).first().click();
  await page.getByRole("button", { name: "Accept order" }).click();
  await expect(page.getByText(/Order accepted/).first()).toBeVisible();
  const start = page.getByRole("button", { name: "Start making it" });
  if (await start.isVisible().catch(() => false)) await start.click();
  const ready = page.getByRole("button", { name: "Mark as ready" });
  if (await ready.isVisible().catch(() => false)) await ready.click();
  await page.locator('input[type="file"]').first().setInputFiles(photo);
  await page.getByRole("button", { name: /Save pack photo|Replace pack photo/ }).click();
  await expect(page.getByText(/pack photo is saved/i)).toBeVisible();
  await page.getByRole("button", { name: "Mark as packed" }).click();
  await page
    .getByRole("button", { name: /Out for delivery|Dispatch/ })
    .first()
    .click();
}

test.describe.serial("returns live check, Part A: a delivered order", () => {
  test("order placed, shipped and delivered", async ({ browser }) => {
    const customer = await (await browser.newContext()).newPage();
    await signIn(customer, "/login", CUSTOMER_PHONE);
    const { orderUrl, orderNo } = await placePaidOrder(customer);
    console.log("ORDER", orderNo, orderUrl);

    const seller = await (await browser.newContext()).newPage();
    await sellerShip(seller, orderNo);

    await customer.goto(orderUrl);
    const code =
      (
        await customer
          .getByText(/\b\d{6}\b/)
          .first()
          .innerText()
      ).match(/\d{6}/)?.[0] ?? "";
    expect(code).toHaveLength(6);

    await seller.getByLabel(/Delivery code|Pickup code/).fill(code);
    await seller.getByRole("button", { name: /Confirm delivery|Confirm pickup/ }).click();
    await expect(seller.getByText("Delivered").first()).toBeVisible();
    await customer.goto(orderUrl);
    await expect(customer.getByText("Delivered").first()).toBeVisible();
  });
});
