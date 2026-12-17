import { expect, test, type Page } from "@playwright/test";

// Razorpay Standard Checkout in TEST mode against hosted dev (docs/runbooks/razorpay-test-mode-checklist.md). Run by hand through
// playwright.cod.config.ts; CI never runs it. SKIPS CLEANLY unless RAZORPAY_KEY_ID is in the environment (the owner has set the secrets,
// deployed `create-payment-order` and `pa-webhook`, applied 0184 and approved the `payments.pa_provider` = "razorpay" row). Only a test key
// (rzp_test_...) is accepted. Sandbox test numbers only; the demo seed supplies a seller and products.
const KEY = process.env["RAZORPAY_KEY_ID"] ?? "";
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const OTP = "123456";

test.skip(!KEY, "RAZORPAY_KEY_ID is not set: the Razorpay test-mode checklist has not been done");
test.skip(KEY !== "" && !KEY.startsWith("rzp_test_"), "only a Razorpay TEST key may be used here");

async function signIn(page: Page) {
  await page.goto("/login", { waitUntil: "networkidle" });
  const phone = page.getByLabel("Mobile number");
  await expect(async () => {
    await phone.fill(CUSTOMER_PHONE);
    await expect(phone).toHaveValue(CUSTOMER_PHONE, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(OTP);
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page).toHaveURL(/\/account/);
}

/** Puts the first product in the cart, places a PREPAID order and lands on the pay page. */
async function toPayPage(page: Page) {
  await page.goto("/search?q=a", { waitUntil: "networkidle" });
  await page.getByRole("link").filter({ hasText: /₹/ }).first().click();
  await page
    .getByRole("button", { name: /Add to cart/i })
    .first()
    .click();
  await page.goto("/checkout", { waitUntil: "networkidle" });
  await page.getByRole("radio", { name: /Pay online/i }).check();
  await page.getByRole("button", { name: /Place order/i }).click();
  await expect(page).toHaveURL(/\/pay\//);
}

/** Checkout runs in Razorpay's own frame; we only drive the test instruments. */
function checkoutFrame(page: Page) {
  return page.frameLocator("iframe.razorpay-checkout-frame");
}

test.describe("Razorpay test mode", () => {
  test("a successful test payment confirms the order", async ({ page }) => {
    await signIn(page);
    await toPayPage(page);
    await page.getByRole("button", { name: /^Pay/ }).click();
    const f = checkoutFrame(page);
    await f.getByText(/UPI/i).first().click();
    await f.getByPlaceholder(/UPI ID|@/i).fill("success@razorpay");
    await f
      .getByRole("button", { name: /Pay|Verify/i })
      .first()
      .click();
    // The page only says paid after the DATABASE says paid (fast path or webhook).
    await expect(page).toHaveURL(/\/orders\/.*paid=1/, { timeout: 90_000 });
  });

  test("a failed test payment leaves the order waiting and offers Pay again", async ({ page }) => {
    await signIn(page);
    await toPayPage(page);
    await page.getByRole("button", { name: /^Pay/ }).click();
    const f = checkoutFrame(page);
    await f.getByText(/UPI/i).first().click();
    await f.getByPlaceholder(/UPI ID|@/i).fill("failure@razorpay");
    await f
      .getByRole("button", { name: /Pay|Verify/i })
      .first()
      .click();
    await expect(page.getByText(/did not go through|Nothing was charged/i).first()).toBeVisible({
      timeout: 90_000,
    });
    await expect(page.getByRole("button", { name: /^Pay/ })).toBeVisible();
  });

  test("closing the payment window keeps the order waiting", async ({ page }) => {
    await signIn(page);
    await toPayPage(page);
    await page.getByRole("button", { name: /^Pay/ }).click();
    await checkoutFrame(page).locator("body").waitFor();
    await page.keyboard.press("Escape");
    await page
      .getByRole("button", { name: /yes|close|cancel/i })
      .first()
      .click()
      .catch(() => {});
    await expect(page.getByText(/You closed the payment window/i)).toBeVisible({ timeout: 30_000 });
  });
});
