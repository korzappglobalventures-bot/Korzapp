import { expect, test, type Page } from "@playwright/test";

// Order tracking (migration 0059): place a COD order, read the timeline built from real events, change the
// delivery address once, open the printable invoice. Sandbox test numbers only (OTP 123456, auth-send-sms
// sandbox provider). Self-contained on purpose. The two saved addresses it needs are named "OT Home" and
// "OT Spare" and are reused on every run (the account keeps at most 10 addresses).
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const OTP = "123456";

/** Fails when a page shows an untranslated message key such as "orders.timeline.heading". */
async function expectNoRawKeys(page: Page) {
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const raw = text.match(
    /\b(?:orders|checkout|catalog|account|auth|common)\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/g,
  );
  expect(raw, `untranslated keys on ${page.url()}`).toBeNull();
}

async function signIn(page: Page, phone: string) {
  await page.goto("/login", { waitUntil: "networkidle" });
  const phoneField = page.getByLabel("Mobile number");
  // A cold dev server can hydrate after the first keystrokes and reset the field: retry until it sticks.
  await expect(async () => {
    await phoneField.fill(phone);
    await expect(phoneField).toHaveValue(phone, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(OTP);
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page).toHaveURL(/\/account/);
}

/** Adds a saved address on the checkout page unless one with this name is already listed. */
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

test.describe.serial("order tracking, end to end", () => {
  let orderUrl = "";

  test("timeline from real events, one address change, then the invoice", async ({ page }) => {
    await signIn(page, CUSTOMER_PHONE);

    await page.goto("/cart");
    const clear = page.getByRole("button", { name: "Clear cart" });
    await expect(clear.or(page.getByText("Your cart is empty"))).toBeVisible();
    if (await clear.isVisible()) {
      await clear.click();
      await expect(page.getByText("Your cart is empty")).toBeVisible();
    }
    await page.goto("/p/demo-block-print-cushion");
    await page.getByRole("button", { name: "Add to cart" }).first().click();
    await expect(page.getByText(/Added to cart/).first()).toBeVisible();
    await page.goto("/cart");
    await page.getByRole("link", { name: "Proceed to checkout" }).click();
    await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();

    await ensureAddress(page, "OT Spare", "1 Spare Road");
    await ensureAddress(page, "OT Home", "2 Home Road");
    await page.getByRole("radio", { name: /OT Home/ }).check();
    await expect(page.getByRole("button", { name: "Place order" })).toBeEnabled();
    await page.getByRole("button", { name: "Place order" }).click();

    // ---- timeline ----
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}/);
    orderUrl = page.url().split("?")[0] ?? "";
    const progress = page.getByRole("heading", { name: "Order progress" });
    await expect(progress).toBeVisible();
    const steps = page.getByRole("list").filter({ hasText: "Order placed" }).getByRole("listitem");
    await expect(steps).toHaveCount(7);
    await expect(steps.filter({ hasText: "Order placed" })).toContainText(/\d{4}/); // a real date
    await expect(steps.filter({ hasText: "Order confirmed" })).toContainText(/\d{4}/);
    // nothing is invented: steps without an event read "Not yet" and carry no date
    for (const name of ["Packed", "Shipped", "Out for delivery", "Delivered"]) {
      const item = steps.filter({ hasText: name });
      await expect(item).toContainText("Not yet");
      await expect(item).not.toContainText(/\d{4}/);
    }
    await expect(steps.filter({ hasText: "Accepted by the seller" })).toHaveAttribute(
      "aria-current",
      "step",
    );
    await expectNoRawKeys(page);

    // ---- one address change ----
    const addressSection = page.getByRole("region", { name: "Delivery address" });
    await expect(addressSection.getByText("2 Home Road")).toBeVisible();
    await page.getByRole("button", { name: "Change delivery address" }).click();
    await expect(page.getByText("To change the delivery state, contact support.")).toBeVisible();
    await page.getByRole("button", { name: "Keep current address" }).click();
    await expect(page.getByRole("button", { name: "Change delivery address" })).toBeVisible();
    await page.getByRole("button", { name: "Change delivery address" }).click();
    await page.getByRole("radio", { name: /OT Spare/ }).check();
    await expectNoRawKeys(page);
    await page.getByRole("button", { name: "Use this address" }).click();
    await expect(page.getByText("Your delivery address has been changed.")).toBeVisible();
    await expect(addressSection.getByText("1 Spare Road")).toBeVisible();
    await expect(page.getByText(/You changed the delivery address on/)).toBeVisible();
    // once only: the button is gone, also after a reload
    await expect(page.getByRole("button", { name: "Change delivery address" })).toHaveCount(0);
    await page.goto(orderUrl);
    await expect(addressSection.getByText("1 Spare Road")).toBeVisible();
    await expect(page.getByRole("button", { name: "Change delivery address" })).toHaveCount(0);
    await expectNoRawKeys(page);
  });

  test("the invoice names the seller as prominently as Korzapp and prints cleanly", async ({
    page,
  }) => {
    test.skip(orderUrl === "", "no order was placed");
    await signIn(page, CUSTOMER_PHONE);
    await page.goto(orderUrl);
    await page.getByRole("link", { name: "View invoice" }).click();
    await expect(page).toHaveURL(/\/invoice$/);
    await expect(
      page.getByRole("heading", { level: 1, name: /Tax invoice|Bill of supply|Invoice/ }),
    ).toBeVisible();
    await expect(page.getByText("Sold by")).toBeVisible();
    await expect(page.getByText(/GSTIN \/ registration/)).toBeVisible();
    await expect(page.getByText(/Invoice no\. /)).toBeVisible();
    await expect(page.getByText(/Tax values on this invoice are provisional/)).toBeVisible();
    // the seller's name and the marketplace name use the same heading size
    const sizes = await page.evaluate(() => {
      const bold = [...document.querySelectorAll("article p.text-xl")] as HTMLElement[];
      return bold.map((e) => getComputedStyle(e).fontSize + "/" + getComputedStyle(e).fontWeight);
    });
    expect(sizes.length).toBe(2);
    expect(sizes[0]).toBe(sizes[1]);
    await expectNoRawKeys(page);

    // print: the shop chrome and the print button are hidden, the invoice stays
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("navigation")).toBeHidden();
    await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeHidden();
    await expect(page.getByText("Sold by")).toBeVisible();
  });

  test("the order page reads in Hindi", async ({ page }) => {
    test.skip(orderUrl === "", "no order was placed");
    await signIn(page, CUSTOMER_PHONE);
    await page.goto(orderUrl.replace("/orders/", "/hi/orders/"));
    await expect(page.getByRole("heading", { name: "ऑर्डर की प्रगति" })).toBeVisible();
    await expect(page.getByText("अभी नहीं").first()).toBeVisible();
    await expectNoRawKeys(page);
  });
});
