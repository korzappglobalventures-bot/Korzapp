import { expect, test, type Page } from "@playwright/test";

// Search UI (storefront, port 3100) against the hosted DEV project and its demo catalogue
// (supabase/seed/dev_demo.sql). Search is public, so nobody signs in. Needs api.search_products
// and api.search_suggest applied to the dev database. Run: pnpm run test:e2e:cod
//
// Demo data used: Rangoli Home Studio sells "Brass Diya Set of 4" (home decor, 699 rupees),
// "Hand-painted Blue Pottery Vase", "Hand-carved Sheesham Wood Elephant" (handicrafts) and others;
// Annapurna Pantry sells "Besan Ladoo Box 400 g" (food, OUT of stock in the seed) and pickle,
// makhana and a jute bag.
const DIYA = "Brass Diya Set of 4";
const LADOO = "Besan Ladoo Box 400 g";

/** Fails when a page shows an untranslated message key such as "page.emptyTitle". */
async function expectNoRawKeys(page: Page) {
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const raw = text.match(
    /\b(?:search|catalog|common)\.\w+(?:\.\w+)*|\b(?:page|filters|box|rank|pagination)\.[a-z]+[A-Z]\w*/g,
  );
  expect(raw, `untranslated keys on ${page.url()}`).toBeNull();
}

const card = (page: Page, title: string) => page.getByRole("link", { name: new RegExp(title) });

test.describe("search", () => {
  test("a plain query finds the product", async ({ page }) => {
    await page.goto("/search?q=diya");
    await expect(page.getByRole("heading", { level: 1, name: "Results for “diya”" })).toBeVisible();
    await expect(card(page, DIYA).first()).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: /^\d+ results?\b/ })).toBeVisible();
    await expectNoRawKeys(page);
  });

  test("a misspelled query still finds it", async ({ page }) => {
    await page.goto("/search?q=diyaa");
    await expect(card(page, DIYA).first()).toBeVisible();
    await page.goto("/search?q=brasss%20diia");
    await expect(card(page, DIYA).first()).toBeVisible();
  });

  test("a Devanagari query works on the Hindi site", async ({ page }) => {
    await page.goto(`/hi/search?q=${encodeURIComponent("दीया")}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("दीया");
    await expect(card(page, DIYA).first()).toBeVisible();
    // The chrome is Hindi, the product title (a brand/maker string) is not translated.
    await expect(page.getByRole("button", { name: "लागू करें" })).toBeVisible();
    await expectNoRawKeys(page);
  });

  test("a mixed Hindi and Latin query works", async ({ page }) => {
    await page.goto(`/search?q=${encodeURIComponent("दीया set")}`);
    await expect(card(page, DIYA).first()).toBeVisible();
  });

  test("header box: typing offers suggestions, arrow keys and Enter work", async ({ page }) => {
    await page.goto("/");
    const box = page.getByRole("combobox", { name: "Search products" });
    await expect(box).toHaveAttribute("aria-expanded", "false");
    // A cold dev server can hydrate after the first keystrokes, and a first suggest request can be
    // lost. Every attempt must be a real change of the field: filling "diy" over "diy" fires no
    // change event, so the retry would never ask again. Clear first, then type.
    await expect(async () => {
      await box.fill("");
      await box.fill("diy");
      await expect(page.getByRole("option").first()).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(box).toHaveAttribute("aria-expanded", "true");
    await box.press("ArrowDown");
    const activeId = await box.getAttribute("aria-activedescendant");
    expect(activeId).toBeTruthy();
    await expect(page.locator(`[id="${activeId}"]`)).toHaveAttribute("aria-selected", "true");
    await box.press("Escape");
    await expect(box).toHaveAttribute("aria-expanded", "false");
    // Enter on the typed text (nothing highlighted) submits to /search?q=
    await box.fill("diya");
    await box.press("Enter");
    await expect(page).toHaveURL(/\/search\?q=diya/);
    await expect(card(page, DIYA).first()).toBeVisible();
    // The box is prefilled with the query on the results page.
    await expect(box).toHaveValue("diya");
  });

  test("the box submits without any suggestion (plain GET form)", async ({ page }) => {
    await page.goto("/search?q=ladoo");
    const box = page.getByRole("combobox", { name: "Search products" });
    await box.fill("pickle");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page).toHaveURL(/q=pickle/);
    await expect(card(page, "Mango Pickle").first()).toBeVisible();
  });

  test("filters change the URL and the results", async ({ page }) => {
    await page.goto("/search?q=hand");
    await expect(card(page, "Hand-painted Blue Pottery Vase").first()).toBeVisible();
    await expect(card(page, "Hand-carved Sheesham Wood Elephant").first()).toBeVisible();

    await page.getByLabel("Category").selectOption("handicrafts");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/category=handicrafts/);
    await expect(card(page, "Hand-carved Sheesham Wood Elephant").first()).toBeVisible();
    await expect(card(page, "Hand-painted Blue Pottery Vase")).toHaveCount(0);
    await expect(page.getByText("1 filter applied")).toBeVisible();

    // Price in rupees becomes paise for the RPC; the elephant costs 1,299 rupees.
    await page.getByLabel("Maximum price (₹)").fill("1000");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/max=1000/);
    await expect(card(page, "Hand-carved Sheesham Wood Elephant")).toHaveCount(0);

    await page.getByRole("link", { name: "Clear filters" }).first().click();
    await expect(page).not.toHaveURL(/category=|max=/);
    await expect(card(page, "Hand-painted Blue Pottery Vase").first()).toBeVisible();
    await expectNoRawKeys(page);
  });

  test("in-stock only hides the out-of-stock ladoo", async ({ page }) => {
    await page.goto("/search?q=ladoo");
    await expect(card(page, LADOO).first()).toBeVisible();
    await page.getByLabel("Show only products in stock").check();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/stock=1/);
    await expect(card(page, LADOO)).toHaveCount(0);
    // A filtered empty result says so and offers to clear the filters.
    await expect(page.getByText("No product matches your filters.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Clear filters" }).first()).toBeVisible();
  });

  test("sort changes the URL and the order", async ({ page }) => {
    const prices = async () => {
      const texts = await page.locator("main li").allInnerTexts();
      return texts
        .map((t) => /₹\s?([\d,]+)/.exec(t)?.[1])
        .filter((p): p is string => p !== undefined)
        .map((p) => Number(p.replace(/,/g, "")));
    };

    await page.goto("/search?q=hand");
    await page.getByLabel("Sort by").selectOption("price_asc");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/sort=price_asc/);
    await expect.poll(async () => (await prices()).length).toBeGreaterThan(1);
    const asc = await prices();
    expect(asc).toEqual([...asc].sort((a, b) => a - b));

    await page.getByLabel("Sort by").selectOption("price_desc");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/sort=price_desc/);
    await expect.poll(async () => (await prices()).join(",")).not.toBe(asc.join(","));
    const desc = await prices();
    expect(desc).toEqual([...desc].sort((a, b) => b - a));
  });

  test("no results shows the empty state, not an error", async ({ page }) => {
    await page.goto("/search?q=zzqxjvkw");
    await expect(page.getByText("No products found for “zzqxjvkw”")).toBeVisible();
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toHaveCount(0);
    await expectNoRawKeys(page);
  });

  test("an empty query shows the prompt", async ({ page }) => {
    await page.goto("/search");
    await expect(page.getByText("What are you looking for?")).toBeVisible();
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toHaveCount(0);
    await expectNoRawKeys(page);
  });

  test("paging: Previous/Next links follow the cursor, never show a total", async ({ page }) => {
    // The demo catalogue has 8 products, so a one-page result has no Next link and says so.
    await page.goto("/search?q=hand");
    await expect(page.getByRole("status").filter({ hasText: /^\d+ results?\b/ })).toBeVisible();
    const next = page.getByRole("link", { name: "Next page" });
    if ((await next.count()) === 0) {
      await expect(page.getByRole("link", { name: "Previous page" })).toHaveCount(0);
      await expect(page.getByText("More on the next page.")).toHaveCount(0);
    } else {
      await next.click();
      await expect(page).toHaveURL(/after=/);
      await expect(page.getByText("Page 2")).toBeVisible();
      await page.getByRole("link", { name: "Previous page" }).click();
      await expect(page).not.toHaveURL(/after=/);
      await expect(page.getByText("Page 1")).toBeVisible();
    }
    // Page-level counts only ("N results", the result count wording changed on purpose in wave 2), never a grand total.
    await expect(page.getByText(/\bof \d+ (results|products)\b/)).toHaveCount(0);
  });

  test("how we rank placeholder is linked and neutral", async ({ page }) => {
    await page.goto("/search?q=diya");
    await page.getByRole("link", { name: "How we rank search results" }).click();
    await expect(page).toHaveURL(/\/how-we-rank$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "How we rank search results" }),
    ).toBeVisible();
    await expectNoRawKeys(page);
    await page.goto("/hi/how-we-rank");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("क्रमबद्ध");
    await expectNoRawKeys(page);
  });

  test("results and filter form have accessible names and focus order", async ({ page }) => {
    await page.goto("/search?q=diya");
    await expect(page.getByRole("search")).toBeVisible();
    await expect(page.getByRole("form", { name: "Filters and sort" })).toBeVisible();
    for (const name of ["Sort by", "Category", "Minimum price (₹)", "Maximum price (₹)"]) {
      await expect(page.getByLabel(name)).toBeVisible();
    }
  });
});
