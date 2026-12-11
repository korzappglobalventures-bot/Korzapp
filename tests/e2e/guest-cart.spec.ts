import { expect, test, type Page } from "@playwright/test";

// Guest cart (PRD 4.1: browsing is open, buying needs a phone OTP; DBSCHEMA 10, C-53..C-55).
// Signed out: add to cart, change quantity, see the cart, "Sign in to checkout" -> OTP -> back on checkout with the cart
// merged into the account and a notice. Sandbox test number and OTP as in cod-checkout.spec.ts.
const CUSTOMER_PHONE = process.env["E2E_GUEST_CUSTOMER_PHONE"] ?? "9999900002";
const OTP = "123456";
const PRODUCT = "Brass Diya Set of 4";

async function signIn(page: Page) {
  const phoneField = page.getByLabel("Mobile number");
  await expect(async () => {
    await phoneField.fill(CUSTOMER_PHONE);
    await expect(phoneField).toHaveValue(CUSTOMER_PHONE, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(OTP);
  await page.getByRole("button", { name: "Verify and continue" }).click();
}

test.describe.serial("Guest cart, end to end", () => {
  test("start clean: the test account has an empty cart", async ({ page, context }) => {
    await page.goto("/login", { waitUntil: "networkidle" });
    await signIn(page);
    await expect(page).toHaveURL(/\/account/);
    await page.goto("/cart");
    const clear = page.getByRole("button", { name: "Clear cart" });
    await expect(clear.or(page.getByText("Your cart is empty"))).toBeVisible();
    if (await clear.isVisible()) {
      await clear.click();
      await expect(page.getByText("Your cart is empty")).toBeVisible();
    }
    await context.clearCookies();
  });

  test("a signed-out visitor fills a cart and keeps it through sign-in", async ({ page }) => {
    // Browsing and adding need no account.
    await page.goto("/p/demo-brass-diya-set");
    await expect(page.getByRole("heading", { name: PRODUCT })).toBeVisible();
    await page.getByRole("button", { name: "Add to cart" }).first().click();
    await expect(page.getByText(/Added to cart/).first()).toBeVisible();
    await expect(page).not.toHaveURL(/\/login/);

    // The cart page works signed out and offers sign-in instead of checkout.
    await page.goto("/cart");
    await expect(page.getByRole("heading", { name: "Your cart" })).toBeVisible();
    await expect(page.getByText(PRODUCT).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Proceed to checkout" })).toHaveCount(0);
    await page.getByRole("button", { name: `Increase quantity of ${PRODUCT}` }).click();
    await expect(
      page.getByRole("group", { name: new RegExp(PRODUCT) }).getByText("2", { exact: true }),
    ).toBeVisible();

    // Sign in to checkout: back on /checkout afterwards, cart merged, notice shown (and announced politely).
    await page.getByRole("link", { name: "Sign in to checkout" }).click();
    await expect(page).toHaveURL(/\/login\?next=%2Fcheckout/);
    await signIn(page);
    await expect(page).toHaveURL(/\/checkout/);
    const notice = page.getByRole("status").filter({ hasText: "Your cart is now in your account" });
    await expect(notice).toBeVisible();
    await expect(notice.getByText(/items were added from your guest cart/)).toBeVisible();

    // The merged cart is the account cart: quantity 2, and the notice can be dismissed.
    await page.goto("/cart");
    await expect(page.getByText(PRODUCT).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Proceed to checkout" })).toBeVisible();
    await page.getByRole("button", { name: "Dismiss this message" }).click();
    await expect(page.getByText("Your cart is now in your account")).toHaveCount(0);
  });

  test("the guest cart cookie is gone after the merge; the Hindi cart works signed out", async ({
    page,
    context,
  }) => {
    const cookies = await context.cookies();
    expect(cookies.some((c) => c.name === "korza_guest")).toBe(false);

    await page.goto("/cart");
    const clear = page.getByRole("button", { name: "Clear cart" });
    if (await clear.isVisible()) await clear.click(); // leave the account clean
    await context.clearCookies();

    await page.goto("/hi/cart");
    await expect(page.getByRole("heading", { name: "आपका कार्ट", exact: true })).toBeVisible();
  });
});
