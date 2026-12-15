import { expect, test, type Page } from "@playwright/test";

// Checkout uses the seller's delivery zone, cut-off and slots (migration 0109). Needs supabase/seed/dev_demo_zones.sql:
// "Zone Test Studio" delivers by SELF to PIN 302001 only (with slots) and offers pickup. Sandbox test numbers only.
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const OTP = "123456";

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

/** Selects the saved address with this name, adding it first when the account does not have it yet. */
async function useAddress(page: Page, name: string, pin: string, city: string, state: string) {
  const choose = page.getByRole("radio", { name: new RegExp(name) });
  await expect(
    page.getByText(/You have no saved address yet|Choose where to deliver this order/).first(),
  ).toBeVisible();
  if (await choose.count()) {
    await choose.check();
    return;
  }
  if (!(await page.getByLabel("Full name").isVisible())) {
    await page.getByRole("button", { name: "Add a new address" }).click();
  }
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Mobile number").fill("9876543210");
  await page.getByLabel("House, flat or building and street").fill("12 Test Road");
  await page.getByLabel("City or town").fill(city);
  await page.getByLabel("State").selectOption(state);
  await page.getByLabel("PIN code").fill(pin);
  await page.getByRole("button", { name: "Save and use this address" }).click();
}

test.describe.serial("Checkout follows the shop's delivery zone", () => {
  test("a PIN code inside the zone offers home delivery with slots, an outside one blocks the shop, and the order keeps the slot", async ({
    page,
  }) => {
    await signIn(page);
    await page.goto("/cart");
    const clear = page.getByRole("button", { name: "Clear cart" });
    await expect(clear.or(page.getByText("Your cart is empty"))).toBeVisible();
    if (await clear.isVisible()) {
      await clear.click();
      await expect(page.getByText("Your cart is empty")).toBeVisible();
    }
    await page.goto("/p/demo-zone-test-lamp");
    await page.getByRole("button", { name: "Add to cart" }).first().click();
    await expect(page.getByText(/Added to cart/).first()).toBeVisible();
    await page.goto("/checkout");
    await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();

    // Outside the zone (PIN 110001): the shop offers pickup, so pickup is the only option and home delivery says why it is missing.
    await useAddress(page, "Zone Test Far", "110001", "New Delhi", "07");
    await expect(page.getByText("Zone Test Studio").first()).toBeVisible();
    await expect(page.getByText(/does not reach PIN code 110001/)).toBeVisible();
    const pickup = page.getByRole("radio", { name: /Pick up from the seller/ });
    await expect(pickup).toBeChecked();
    await expect(page.getByLabel("Delivery slot (optional)")).toHaveCount(0);

    // Inside the zone (302001): home delivery is recommended, with a slot list; switching address drops the pickup pick.
    await useAddress(page, "Zone Test Home", "302001", "Jaipur", "08");
    const self = page.getByRole("radio", { name: /Delivered to you by the seller/ });
    await expect(self).toBeChecked();
    await expect(page.getByText("Recommended")).toBeVisible();
    await expect(page.getByText(/from the next day/)).toBeVisible();

    // Pick the last slot on offer (tomorrow or later is always still ahead) and place the order.
    const slot = page.getByLabel("Delivery slot (optional)");
    const options = slot.locator("option");
    await slot.selectOption({ index: (await options.count()) - 1 });
    await expect(page.getByRole("button", { name: "Place order" })).toBeEnabled();
    await page.getByRole("button", { name: "Place order" }).click();

    // The order page shows the mode and the slot that was booked.
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}/);
    await expect(page.getByText("Delivered by the seller").first()).toBeVisible();
    await expect(page.getByText(/Delivery slot: (Morning|Evening)/)).toBeVisible();
  });
});
