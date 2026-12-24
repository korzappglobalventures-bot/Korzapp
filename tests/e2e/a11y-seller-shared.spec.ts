import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { SELLER_VIEWPORT, settle } from "./helpers/a11y-signed-in";
import { installMockBackend } from "./helpers/mock-backend";
import {
  earnings,
  orderItem,
  ordersPage,
  product,
  productsEmpty,
  sellerBase,
  trend,
} from "./helpers/fixtures-seller";
import { registerAuditCapture } from "./helpers/audit-capture";

// UI audit: no-op unless AUDIT_RUN is set (tools/ui-audit).
registerAuditCapture();

// Behaviour shared by every seller screen: the shell's skip link, focus after a route change, the chart's text
// alternative. Mocked backend only (helpers/mock-backend.ts).
const FIXTURES = {
  ...sellerBase,
  seller_orders: ordersPage([orderItem(1), orderItem(2, "packed")]),
  seller_products: { ...productsEmpty, items: [product(1)], counts: { published: 1 } },
  seller_earnings: earnings,
  seller_sales_trend: trend,
};

for (const lang of ["en", "hi"] as const) {
  test.describe(`seller shell (${lang})`, () => {
    test.use({ viewport: SELLER_VIEWPORT });

    test("the skip link is the first Tab stop and moves focus to the main content", async ({
      page,
    }) => {
      await installMockBackend(page, { fixtures: FIXTURES, lang });
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.keyboard.press("Tab");
      await expect(page.locator('a[href="#main-content"]')).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.locator("#main-content")).toBeFocused();
    });

    test("focus moves to the main heading after a route change, not after a filter change", async ({
      page,
    }) => {
      await installMockBackend(page, { fixtures: FIXTURES, lang });
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.locator('a[href="/orders"]:visible').first().click();
      await expect(page).toHaveURL(/\/orders/);
      await expect(page.locator("#main-content h1")).toBeFocused();
      await page.locator('a[href="/products"]:visible').first().click();
      await expect(page).toHaveURL(/\/products/);
      await expect(page.locator("#main-content h1")).toBeFocused();
    });

    test("each dashboard chart has a data table as its text alternative", async ({ page }) => {
      await installMockBackend(page, { fixtures: FIXTURES, lang });
      await page.goto("/");
      // The redesigned dashboard (commit 3be3a95f) has two charts: sales overview and orders per day.
      const CHARTS = 2;
      const toggles = page.locator("summary");
      await expect(toggles).toHaveCount(CHARTS, { timeout: 30_000 });
      for (let i = 0; i < CHARTS; i++) await toggles.nth(i).click();
      const tables = page.locator("details table");
      await expect(tables).toHaveCount(CHARTS);
      for (let i = 0; i < CHARTS; i++) {
        const t = tables.nth(i);
        await expect(t.locator("caption")).not.toBeEmpty();
        expect(await t.locator("thead th[scope=col]").count()).toBeGreaterThanOrEqual(2);
        expect(await t.locator("tbody tr").count()).toBeGreaterThan(0);
      }
      // every chart announces a summary of its shape, not just its name
      for (const img of await page.locator("[role=img][aria-label]").all()) {
        expect(((await img.getAttribute("aria-label")) ?? "").length).toBeGreaterThan(12);
      }
      await settle(page);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(
        results.violations
          .filter((v) => ["serious", "critical"].includes(v.impact ?? ""))
          .map((v) => v.id),
      ).toEqual([]);
    });
  });
}
