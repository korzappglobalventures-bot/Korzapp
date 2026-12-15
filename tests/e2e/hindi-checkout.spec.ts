import { expect, test, type Page } from "@playwright/test";

// The Hindi purchase path on a phone: sign in, product, cart, COD checkout, order page, all under /hi
// and with the Hindi labels (packages/i18n/locales/hi). The English twin is cod-checkout.spec.ts.
// Sandbox test number and OTP only. The product title is English because the dev demo seed has no Hindi title.
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const OTP = "123456";

test.use({ viewport: { width: 360, height: 800 } });

/** Fails on an untranslated message key such as "checkout.title" or on Hindi pages left in English chrome. */
async function expectCleanHindi(page: Page) {
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const raw = text.match(
    /\b(?:orders|checkout|catalog|account|auth|common)\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/g,
  );
  expect(raw, `untranslated keys on ${page.url()}`).toBeNull();
  expect(text, `no Devanagari text on ${page.url()}`).toMatch(/[ऀ-ॿ]/);
}

test.describe.serial("COD checkout in Hindi, end to end", () => {
  test("customer signs in, adds to cart and places a COD order, all in Hindi", async ({ page }) => {
    test.slow();
    await page.goto("/hi/login", { waitUntil: "networkidle" });
    const phoneField = page.getByLabel("मोबाइल नंबर");
    await expect(async () => {
      await phoneField.fill(CUSTOMER_PHONE);
      await expect(phoneField).toHaveValue(CUSTOMER_PHONE, { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await page.getByRole("button", { name: "कोड भेजें" }).click();
    await page.getByLabel("6 अंकों का कोड").fill(OTP);
    await page.getByRole("button", { name: "जाँचें और आगे बढ़ें" }).click();
    await expect(page).toHaveURL(/\/account/);

    // Empty cart first (earlier runs leave items behind).
    await page.goto("/hi/cart");
    const clear = page.getByRole("button", { name: "कार्ट खाली करें" });
    await expect(clear.or(page.getByText("आपका कार्ट खाली है"))).toBeVisible();
    if (await clear.isVisible()) {
      await clear.click();
      await expect(page.getByText("आपका कार्ट खाली है")).toBeVisible();
    }

    await page.goto("/hi");
    await expect(page.getByText("Brass Diya Set of 4").first()).toBeVisible();
    await expectCleanHindi(page);

    await page.goto("/hi/p/demo-brass-diya-set");
    await expect(page.getByRole("heading", { name: "Brass Diya Set of 4" })).toBeVisible();
    await page.getByRole("button", { name: "कार्ट में जोड़ें" }).first().click();
    // The message is drawn twice (desktop panel and mobile bar); only one is visible at 360 px.
    await expect(
      page.locator("span:visible", { hasText: /कार्ट में जोड़ दिया गया/ }).first(),
    ).toBeVisible();
    await expectCleanHindi(page);

    await page.goto("/hi/cart");
    await expect(page.getByRole("heading", { name: "आपका कार्ट" })).toBeVisible();
    await expectCleanHindi(page);
    await page.getByRole("link", { name: "चेकआउट पर जाएँ" }).click();
    await expect(page.getByRole("heading", { name: "चेकआउट" })).toBeVisible();

    // Add an address when the account has none (the English spec usually saved one already).
    const name = page.getByLabel("पूरा नाम");
    const place = page.getByRole("button", { name: "ऑर्डर दें" });
    await expect(name.or(place)).toBeVisible();
    if (await name.isVisible()) {
      await name.fill("Test Customer");
      await page.getByLabel("मोबाइल नंबर").fill("9876543210");
      await page.getByLabel("मकान, फ़्लैट या इमारत और सड़क").fill("12 Gandhi Nagar, Station Road");
      await page.getByLabel("शहर या कस्बा").fill("Jaipur");
      await page.getByLabel("राज्य").selectOption("08");
      await page.getByLabel("पिन कोड").fill("302001");
      await page.getByRole("button", { name: "पता सहेजें और इसका उपयोग करें" }).click();
    }
    await expect(place).toBeEnabled();
    await expect(page.getByText("डिलीवरी पर नकद भुगतान").first()).toBeVisible();
    await expectCleanHindi(page);
    await place.click();

    // Order page: confirmed, with an order number, still under /hi.
    await expect(page).toHaveURL(/\/hi\/orders\/[0-9a-f-]{36}/);
    await expect(page.getByText(/KZ-[0-9A-F]+/i).first()).toBeVisible();
    await expectCleanHindi(page);
  });
});
