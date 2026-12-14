import { expect, test, type Page } from "@playwright/test";

// Product customisation fields (migration 0079, DBSCHEMA C-82), end to end. Written, not yet run by the author.
// REQUIREMENTS (dev servers only): migration 0079 applied; supabase/seed/dev_demo.sql then supabase/seed/dev_demo_customised.sql loaded
// (the product "Personalised Name Plate": engraving = required text up to 12 characters, +Rs 50; finish = optional choice, Gold polish +Rs 100);
// the storefront runs with PAYMENTS_MOCK_ENABLED=1 (a customised item is prepaid only and the real gateway is not built).
// Covers: the product page checks the inputs before adding; the price shown includes the extras; the cart and checkout show what was
// chosen; cash on delivery is off for a customised cart; the mock payment completes and the order page shows the frozen choices; Hindi.
// Server-side validation, the price delta, the frozen snapshot and the COD refusal are covered by supabase/tests/catalog/009_customisation_fields.test.sql.
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const OTP = "123456";
const SLUG = "demo-personalised-name-plate";
const TITLE = "Personalised Name Plate";

/** Fails when a page shows an untranslated message key such as "checkout.customise.heading". */
async function expectNoRawKeys(page: Page) {
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const raw = text.match(
    /\b(?:orders|checkout|catalog|account|auth|common|pay)\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/g,
  );
  expect(raw, `untranslated keys on ${page.url()}`).toBeNull();
}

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

async function emptyCart(page: Page) {
  await page.goto("/cart");
  const clear = page.getByRole("button", { name: "Clear cart" });
  await expect(clear.or(page.getByText("Your cart is empty"))).toBeVisible();
  if (await clear.isVisible()) {
    await clear.click();
    await expect(page.getByText("Your cart is empty")).toBeVisible();
  }
}

test.describe.serial("customisation fields", () => {
  test("the product page checks the inputs, shows the price with extras, and adds the customised line", async ({
    page,
  }) => {
    await signIn(page);
    await emptyCart(page);
    await page.goto(`/p/${SLUG}`);
    await expect(page.getByRole("heading", { name: TITLE })).toBeVisible();
    await expect(page.getByRole("group", { name: "Make it yours" })).toBeVisible();
    await expect(page.getByText(/paid online \(no cash on delivery\)/)).toBeVisible();

    // nothing is sent while a required field is empty or too long
    const add = page.getByRole("button", { name: "Add to cart" }).first();
    await add.click();
    await expect(page.getByText("This is needed before you can add the item.")).toBeVisible();
    const engraving = page.getByLabel(/Name to engrave/);
    await engraving.fill("Asha Devi Sharma");
    await add.click();
    await expect(page.getByText("Use at most 12 characters.")).toBeVisible();
    await expect(page.getByText(/Added to cart/)).toHaveCount(0);

    // valid values: the price follows the choices (799 + 50 + 100)
    await engraving.fill("Asha");
    await page.getByLabel(/Finish/).selectOption("Gold polish");
    await expect(page.getByText(/Your price with these options: ₹949/)).toBeVisible();
    await add.click();
    await expect(page.getByText(/Added to cart/).first()).toBeVisible();
    await expectNoRawKeys(page);

    // the cart shows what was chosen, at the price with extras
    await page.goto("/cart");
    await expect(page.getByText("Name to engrave: Asha")).toBeVisible();
    await expect(page.getByText(/Finish: Gold polish/)).toBeVisible();
    await expect(page.getByText(/₹949/).first()).toBeVisible();
    await expectNoRawKeys(page);
  });

  test("checkout turns cash on delivery off and the mock payment confirms the order with the frozen choices", async ({
    page,
  }) => {
    await signIn(page);
    await page.goto("/cart");
    await expect(page.getByText("Name to engrave: Asha")).toBeVisible();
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

    await expect(page.getByLabel("Cash on delivery")).toBeDisabled();
    await expect(page.getByLabel("Pay online (test mode)")).toBeChecked();
    await expect(page.getByText(/paid online, so cash on delivery is off/).first()).toBeVisible();
    await expect(page.getByText("Name to engrave: Asha").first()).toBeVisible();
    await expectNoRawKeys(page);

    await page.getByRole("button", { name: "Place order and pay" }).click();
    await expect(page).toHaveURL(/\/pay\/[0-9a-f-]{36}/);
    await page.getByRole("button", { name: /^Pay .* \(test\)$/ }).click();

    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}/);
    await expect(page.getByText("Confirmed", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Name to engrave: Asha")).toBeVisible();
    await expect(page.getByText("Finish: Gold polish")).toBeVisible();
    await expect(page.getByText(/₹949/).first()).toBeVisible();
    await expectNoRawKeys(page);
  });

  test("the product page speaks Hindi", async ({ page }) => {
    await page.goto(`/hi/p/${SLUG}`);
    await expect(page.getByRole("group", { name: "अपने हिसाब से बनवाएँ" })).toBeVisible();
    await page
      .getByRole("button", { name: /कार्ट में जोड़ें/ })
      .first()
      .click();
    await expect(page.getByText("सामान जोड़ने से पहले यह भरना ज़रूरी है।")).toBeVisible();
    await expectNoRawKeys(page);
  });
});
