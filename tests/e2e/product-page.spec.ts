import { expect, test, type Page } from "@playwright/test";

// Product page information blocks (migration 0069, DBSCHEMA C-73), against the dev demo seed:
//   demo-brass-diya-set   ready stock, seller delivers (SELF), one price row  -> delivery modes, no prior price
//   demo-besan-ladoo-box  ready stock, handling flag perishable               -> perishable returns line
// What this guards is the absence of claims the product cannot back yet: no promise date, no delivery
// fee, no return window in days, no prior price without history. The return-terms text is the PRD
// position only, one neutral "being prepared" line (decision D3, no draft banner) and the link to /returns.
// No sign-in needed.

const DIYA = "/p/demo-brass-diya-set";
const LADOO = "/p/demo-besan-ladoo-box";

async function expectNoRawKeys(page: Page) {
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const raw = text.match(/\bproduct\.[a-zA-Z]+\b/g);
  expect(raw, `untranslated keys on ${page.url()}`).toBeNull();
}

const deliverySection = (page: Page) => page.locator("section[aria-labelledby='delivery-heading']");
const returnsSection = (page: Page) => page.locator("section[aria-labelledby='returns-heading']");

test.describe("product page information", () => {
  test.slow();

  test("delivery shows modes only, never a date or a fee", async ({ page }) => {
    await page.goto(DIYA, { waitUntil: "networkidle" });
    const d = deliverySection(page);
    await expect(d.getByRole("heading", { name: "Delivery options" })).toBeVisible({
      timeout: 45_000,
    });
    await expect(d.getByText("The seller delivers to your door.")).toBeVisible();
    await expect(
      d.getByText(/delivery timing and delivery area are not available yet/i),
    ).toBeVisible();
    const text = await d.innerText();
    expect(text).not.toMatch(
      /arriv|deliver(ed|y) by|get it by|tomorrow|today|tonight|within|\bin \d/i,
    );
    expect(text).not.toMatch(/[₹]|\bRs\b|\bfree\b/i);
    await expectNoRawKeys(page);
  });

  test("return terms state the PRD position, no window in days, no draft banner, and link", async ({
    page,
  }) => {
    await page.goto(DIYA, { waitUntil: "networkidle" });
    const r = returnsSection(page);
    await expect(r.getByRole("heading", { name: "Returns" })).toBeVisible({ timeout: 45_000 });
    await expect(r.getByText(/faulty, not as described, or arrives late/i)).toBeVisible();
    await expect(r.getByText("The full return and refund policy is being prepared.")).toBeVisible();
    await expect(r.getByText(/placeholder|^Draft:/i)).toHaveCount(0);
    await expect(r.getByRole("link", { name: "Read the full returns policy" })).toHaveAttribute(
      "href",
      /\/returns$/,
    );
    const text = await r.innerText();
    expect(text).not.toMatch(/\b\d+\s*[- ]?\s*(days?|hours?|दिन)\b/i);
    // A ready, non-perishable item makes no change-of-mind claim at all.
    expect(text).not.toMatch(/cannot be returned for change of mind/i);
    await expectNoRawKeys(page);
  });

  test("a perishable item says it cannot be returned for change of mind", async ({ page }) => {
    await page.goto(LADOO, { waitUntil: "networkidle" });
    await expect(
      returnsSection(page).getByText("Perishable items cannot be returned for change of mind."),
    ).toBeVisible({ timeout: 45_000 });
  });

  test("no prior price without price history", async ({ page }) => {
    await page.goto(DIYA, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText(/lowest price in the 30 days/i)).toHaveCount(0);
  });

  test("Hindi", async ({ page }) => {
    await page.goto(`/hi${DIYA}`, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "डिलीवरी के विकल्प" })).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.getByRole("heading", { name: "रिटर्न" })).toBeVisible();
    await expectNoRawKeys(page);
  });
});
