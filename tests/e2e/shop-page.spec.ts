import { expect, test } from "@playwright/test";

// Public shop pages (migration 0100, DBSCHEMA C-105), against the dev demo seed (sellers "Rangoli
// Home Studio" and "Annapurna Pantry", both approved, no profile text, no Verified Maker row).
// Guards: the seller name on the product page links to the shop; the shop shows name, city and
// products; no badge without a verification row; an unknown or malformed slug is a 404 with the same
// body; "Report this shop" opens the grievance form prefilled; the sitemap lists the shop; the
// title never claims "handmade". No sign-in needed.

const SHOP = "/shop/demo-rangoli-home-studio";

test.describe("shop page", () => {
  test.slow();

  test("shows the shop, its city and products, and no badge without verification", async ({
    page,
  }) => {
    await page.goto(SHOP, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: "Rangoli Home Studio" })).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.getByText("Based in Jaipur")).toBeVisible();
    await expect(page.getByText("Verified Maker")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "The maker's story" })).toBeVisible();
    await expect(page.getByText("This shop has not shared its story yet.")).toBeVisible();
    await expect(page.locator("a[href^='/p/']").first()).toBeVisible();
    expect(await page.title()).toBe("Rangoli Home Studio - Jaipur | Korzapp");
    const description = await page
      .locator('meta[name="description"]')
      .first()
      .getAttribute("content");
    expect(`${await page.title()} ${description}`).not.toMatch(/handmade|made locally/i);
    expect(await page.getByRole("heading", { level: 1 }).count()).toBe(1);
    const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
    expect(text.match(/\bshop\.[a-zA-Z]+\b/g), "untranslated keys").toBeNull();
  });

  test("the Hindi page renders", async ({ page }) => {
    await page.goto(`/hi${SHOP}`, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: "Rangoli Home Studio" })).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.getByRole("heading", { name: "कारीगर की कहानी" })).toBeVisible();
  });

  test("the seller name on the product page links to the shop", async ({ page }) => {
    await page.goto("/p/demo-brass-diya-set", { waitUntil: "networkidle" });
    const link = page.locator("a[href^='/shop/']").first();
    await expect(link).toBeVisible({ timeout: 45_000 });
    const href = await link.getAttribute("href");
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  // Like the product and category pages, the shop streams its body, so the status line is already sent
  // when notFound() runs: every case below is the same page (the "could not find" view, noindex).
  test("an unknown, a malformed and a too-short slug all show the same not-found page", async ({
    page,
  }) => {
    const seen: string[] = [];
    for (const slug of ["no-such-shop-anywhere", "Bad%20Slug!!", "ab"]) {
      await page.goto(`/shop/${slug}`, { waitUntil: "networkidle" });
      await expect(page.getByText("We could not find that page")).toBeVisible({ timeout: 45_000 });
      await expect(page.getByText("The maker's story")).toHaveCount(0);
      await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute(
        "content",
        /noindex/,
      );
      seen.push((await page.locator("main").innerText()).replace(/\s+/g, " "));
    }
    expect(new Set(seen).size).toBe(1);
  });

  test("Report this shop opens the grievance form prefilled", async ({ page }) => {
    await page.goto(SHOP, { waitUntil: "networkidle" });
    await page.getByRole("link", { name: "Report this shop" }).click();
    await expect(page).toHaveURL(/\/grievance\?category=seller/);
    await expect(page.locator("select[name='category']")).toHaveValue("seller", {
      timeout: 45_000,
    });
    await expect(page.locator("textarea[name='message']")).toHaveValue(/Rangoli Home Studio/);
    await expect(page.locator("textarea[name='message']")).toHaveValue(
      /\/shop\/demo-rangoli-home-studio/,
    );
  });

  test("the sitemap lists the shop in both languages", async ({ request }) => {
    const xml = await (await request.get("/sitemap.xml")).text();
    expect(xml).toContain("/shop/demo-rangoli-home-studio");
    expect(xml).toContain("/hi/shop/demo-rangoli-home-studio");
  });
});
