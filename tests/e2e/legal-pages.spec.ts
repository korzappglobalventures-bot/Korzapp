import { expect, test, type Page } from "@playwright/test";

// Footer, policy placeholders, and grievance intake (migration 0064). Grievance submit and status
// lookup hit the real hosted dev database (api.submit_grievance / api.grievance_status), so this
// spec lives in playwright.cod.config.ts like the other dev-project specs. No sign-in is needed:
// every page and RPC here works for a signed-out visitor.

/** Fails when a page shows an untranslated message key such as "legal.grievance.heading". */
async function expectNoRawKeys(page: Page) {
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const raw = text.match(/\blegal\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/g);
  expect(raw, `untranslated keys on ${page.url()}`).toBeNull();
}

test.describe("footer", () => {
  // Dev mode compiles each route on its first visit ever; a brand-new route can take well over the
  // default 30s navigation timeout the first time, so this file raises both.
  test.slow();

  test("every legal/support link resolves", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const nav = page.getByRole("navigation", { name: /legal and support/i });
    await expect(nav).toBeVisible();

    const links: { name: RegExp; path: string; heading: RegExp }[] = [
      { name: /terms of use/i, path: "/terms", heading: /terms of use/i },
      { name: /privacy policy/i, path: "/privacy", heading: /privacy policy/i },
      { name: /shipping policy/i, path: "/shipping", heading: /shipping policy/i },
      { name: /return and refund policy/i, path: "/returns", heading: /return and refund policy/i },
      { name: /grievance officer/i, path: "/grievance", heading: /raise a grievance/i },
      { name: /^contact us$/i, path: "/contact", heading: /contact us/i },
      { name: /about us/i, path: "/about", heading: /about korza/i },
    ];

    for (const link of links) {
      await page.goto("/", { waitUntil: "networkidle" });
      await nav.getByRole("link", { name: link.name }).click();
      await page.waitForLoadState("networkidle");
      await expect(page).toHaveURL(new RegExp(`${link.path}$`));
      await expect(page.getByRole("heading", { level: 1, name: link.heading })).toBeVisible({
        timeout: 45_000,
      });
      await expectNoRawKeys(page);
    }
  });

  test("the return and refund link opens a public policy page, with a link to the customer's own returns", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const nav = page.getByRole("navigation", { name: /legal and support/i });
    await nav.getByRole("link", { name: /return and refund policy/i }).click();
    await expect(page).toHaveURL(/\/returns$/, { timeout: 45_000 });
    await expect(page.getByRole("link", { name: /your returns/i })).toHaveAttribute(
      "href",
      /\/account\/returns$/,
    );
  });

  test("unpublished pages say only that they are being prepared: no internal wording, no invented date", async ({
    page,
  }) => {
    await page.goto("/about", { waitUntil: "networkidle" });
    await expect(page.getByRole("status").filter({ hasText: /being prepared/i })).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.getByText(/placeholder|lawyer|last updated/i)).toHaveCount(0);
  });

  test("the contact page links to help and to the grievance form", async ({ page }) => {
    await page.goto("/contact", { waitUntil: "networkidle" });
    await expect(page.getByRole("link", { name: /open the grievance form/i })).toHaveAttribute(
      "href",
      /\/grievance$/,
    );
    await expect(
      page.getByRole("main").getByRole("link", { name: /help and support/i }),
    ).toBeVisible();
  });
});

test.describe("grievance", () => {
  test.slow();

  test("submit a grievance, then check its status by reference and contact", async ({ page }) => {
    const contact = `pgtap-e2e-${Date.now()}@korza.test`;

    await page.goto("/grievance", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: /raise a grievance/i })).toBeVisible({
      timeout: 45_000,
    });

    await page.getByLabel(/your name/i).fill("Playwright Tester");
    await page.getByLabel(/phone number or email/i).fill(contact);
    await page.getByLabel(/what is this about/i).selectOption("other");
    await page
      .getByLabel(/tell us what happened/i)
      .fill("End-to-end test grievance, please ignore.");
    await page.getByRole("button", { name: /submit grievance/i }).click();

    await expect(page.getByText(/grievance received/i)).toBeVisible();
    const referenceText = await page.getByText(/your reference number is/i).innerText();
    const match = referenceText.match(/GRV-\d{4}-\d{6}/);
    expect(match, "a reference number was shown").not.toBeNull();
    const reference = match?.[0] ?? "";
    await expectNoRawKeys(page);

    await page.getByRole("link", { name: /check the status of a grievance/i }).click();
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveURL(/\/grievance\/status$/);
    await page.getByLabel(/reference number/i).fill(reference);
    await page.getByLabel(/phone number or email used/i).fill(contact);
    await page.getByRole("button", { name: /check status/i }).click();

    await expect(page.getByText(/^received$/i)).toBeVisible();
    await expectNoRawKeys(page);
  });

  test("an unknown reference number does not leak whether it exists", async ({ page }) => {
    await page.goto("/grievance/status", { waitUntil: "networkidle" });
    await page.getByLabel(/reference number/i).fill("GRV-2026-999999");
    await page.getByLabel(/phone number or email used/i).fill("nobody@korza.test");
    await page.getByRole("button", { name: /check status/i }).click();
    await expect(page.getByText(/could not find a grievance/i)).toBeVisible();
  });
});

test.describe("Hindi locale", () => {
  test.slow();

  test("the footer and grievance page render in Hindi", async ({ page }) => {
    await page.goto("/hi", { waitUntil: "networkidle" });
    const nav = page.getByRole("navigation", { name: "कानूनी और सहायता लिंक" });
    await expect(nav).toBeVisible();
    await nav.getByRole("link", { name: "शिकायत अधिकारी" }).click();
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveURL(/\/hi\/grievance$/);
    await expect(page.getByRole("heading", { level: 1, name: "शिकायत दर्ज करें" })).toBeVisible({
      timeout: 45_000,
    });
  });
});
