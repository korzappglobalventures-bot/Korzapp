import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Signed-out half of the login smoke test, for the seller and admin apps (Playwright projects of
// the same names). Nothing here reaches Supabase. Touch targets: 48 px seller, 44 px admin
// (docs/DESIGN.md section 1.5).

const EN_TITLE = "Sign in with your mobile number";
const HI_TITLE = "अपने मोबाइल नंबर से साइन इन करें";
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const heightOf = async (locator: ReturnType<Page["locator"]>) =>
  (await locator.boundingBox())?.height ?? 0;

async function violations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  return results.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`,
  );
}

test.describe("signed-out login", () => {
  test("/ sends a signed-out visitor to /login and remembers where they were going", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login\?next=%2F$/);
    await expect(page.getByRole("heading", { level: 1, name: EN_TITLE })).toBeVisible();
  });

  test("the phone step has touch-friendly controls", async ({ page }, testInfo) => {
    const minimum = testInfo.project.name === "seller" ? 48 : 44;
    await page.goto("/login");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    expect(await heightOf(page.getByLabel("Mobile number"))).toBeGreaterThanOrEqual(minimum);
    expect(await heightOf(page.getByText("+91", { exact: true }))).toBeGreaterThanOrEqual(minimum);
    expect(await heightOf(page.getByRole("button", { name: "Send code" }))).toBeGreaterThanOrEqual(
      minimum,
    );
  });

  test("an invalid number shows an inline error and keeps focus in the field", async ({ page }) => {
    await page.goto("/login");
    const phone = page.getByLabel("Mobile number");
    await phone.fill("12345");
    await page.getByRole("button", { name: "Send code" }).click();

    await expect(page.getByRole("alert")).toContainText("Enter a 10-digit Indian mobile number");
    await expect(phone).toHaveAttribute("aria-invalid", "true");
    await expect(phone).toBeFocused();
    // Still on the phone step: no code was requested.
    await expect(page.getByRole("heading", { level: 1, name: EN_TITLE })).toBeVisible();
  });

  test("the skip link is the first Tab stop and moves focus to the main landmark", async ({
    page,
  }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#main-content")).toBeFocused();
  });

  test("has no WCAG 2.2 AA violations in English", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { level: 1, name: EN_TITLE })).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
});

test.describe("seller language toggle", () => {
  test("switches to Hindi, sets <html lang>, and has no WCAG 2.2 AA violations", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "seller", "Admin is English only.");
    await page.goto("/login");
    await page.getByRole("button", { name: /हिन्दी/ }).click();

    await expect(page.getByRole("heading", { level: 1, name: HI_TITLE })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "hi");
    expect(await violations(page)).toEqual([]);
  });
});

test.describe("admin language", () => {
  test("is English only: no language toggle", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "admin", "Seller has a language toggle.");
    await page.goto("/login");
    await expect(page.getByRole("heading", { level: 1, name: EN_TITLE })).toBeVisible();
    await expect(page.getByRole("button", { name: /हिन्दी|Language/ })).toHaveCount(0);
  });
});
