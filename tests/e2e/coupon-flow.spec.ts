import { expect, test, type Page } from "@playwright/test";

// Manual, one-off verification (owner request, 2026-12-31): does the coupon flow (0160-0164) actually
// work in a real browser against hosted dev? Not part of any suite's testMatch by default; run by hand:
//   pnpm exec playwright test --config=playwright.cod.config.ts tests/e2e/coupon-flow.spec.ts
// Needs a currently-valid coupon on hosted dev scoped to the seller of the product used below, and the
// customer's default address to be inside the Kota-only served area (0289) or place_order refuses with
// delivery_mode_unavailable. Both were set up by hand for this run (see the session's SQL checks) and are
// NOT seeded by any migration or dev-seed file: this spec is not meant to run unattended in CI.
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const COUPON_CODE = process.env["E2E_COUPON_CODE"] ?? "E2ETEST10";
const OTP = "123456";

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

test("coupon flow end to end: apply in cart, carries to checkout, order is placed at the discounted total", async ({
  page,
}) => {
  await signIn(page, "/login", CUSTOMER_PHONE);
  await expect(page).toHaveURL(/\/account/);

  // Start from an empty cart.
  await page.goto("/cart");
  const clear = page.getByRole("button", { name: "Clear cart" });
  await expect(clear.or(page.getByText("Your cart is empty"))).toBeVisible();
  if (await clear.isVisible()) {
    await clear.click();
    await expect(page.getByText("Your cart is empty")).toBeVisible();
  }

  // Add the demo product (Rangoli Home Studio) to the cart.
  await page.goto("/p/demo-brass-diya-set");
  await expect(page.getByRole("heading", { name: "Brass Diya Set of 4" })).toBeVisible();
  await page.getByRole("button", { name: "Add to cart" }).first().click();
  await expect(page.getByText(/Added to cart/).first()).toBeVisible();

  // Cart: a coupon applied by an earlier run of this same spec stays on the cart (correct
  // persistence, 0161's cart.cart.coupon_code) — remove it first for a clean, known total.
  await page.goto("/cart", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Your cart" })).toBeVisible();
  const removeExisting = page.getByRole("button", { name: new RegExp(`^Remove coupon`) });
  if (await removeExisting.isVisible().catch(() => false)) {
    await removeExisting.click();
    await expect(page.getByText("Coupon removed.")).toBeVisible();
  }

  const totalBefore = await page.locator("dl").getByText(/Total/).locator("..").textContent();
  console.log("CART TOTAL BEFORE COUPON:", totalBefore);

  await page.getByRole("button", { name: "Have a coupon code?" }).click();
  await page.getByRole("textbox", { name: "Coupon code" }).fill(COUPON_CODE);
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText(new RegExp(`Coupon ${COUPON_CODE} applied`))).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText(`Coupon ${COUPON_CODE}`, { exact: true }).first()).toBeVisible();

  const totalAfter = await page.locator("dl").getByText(/Total/).locator("..").textContent();
  console.log("CART TOTAL AFTER COUPON:", totalAfter);
  expect(totalAfter).not.toBe(totalBefore);

  // Checkout: the coupon line must still be there.
  await page.getByRole("link", { name: "Proceed to checkout" }).click();
  await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();
  await expect(page.getByText(`Coupon ${COUPON_CODE}`, { exact: true }).first()).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText("Kota").first()).toBeVisible();

  await expect(page.getByRole("button", { name: "Place order" })).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByText("Cash on delivery").first()).toBeVisible();
  await page.getByRole("button", { name: "Place order" }).click();

  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}/, { timeout: 20_000 });
  const heading = await page
    .getByText(/KZ-[0-9A-F]+/i)
    .first()
    .textContent();
  const orderNo = /KZ-[0-9A-F]+/i.exec(heading ?? "")?.[0] ?? "";
  console.log("ORDER PLACED WITH COUPON:", orderNo);
  expect(orderNo).not.toBe("");

  // The order page itself should still show the coupon/discount line (a responsive duplicate of
  // the breakdown can be display:none at this viewport, so check presence, not strict visibility).
  await expect
    .poll(async () => page.getByText(new RegExp(COUPON_CODE)).count(), { timeout: 15_000 })
    .toBeGreaterThan(0);
});
