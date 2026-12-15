import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Shared by the accessibility specs. WCAG 2.0 to 2.2 level A and AA rules (docs/DESIGN.md section
// 3.5 targets 2.1 AA, with 2.2 target size and focus not obscured where cheap). Serious and critical
// findings fail the test; lesser ones are printed in the report so they stay visible.
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const BLOCKING = new Set(["serious", "critical"]);

export const MOBILE_VIEWPORT = { width: 360, height: 800 };

/**
 * `known`: axe rule ids that are an OPEN, recorded finding on that page. They are reported as a
 * "known-a11y" annotation instead of failing, so the rest of the page stays guarded. Each entry needs
 * its reason next to it, and goes when the finding is fixed.
 */
export type A11yPage = { name: string; path: string; known?: string[] };

/** `/x` in English and `/hi/x` in Hindi (English is unprefixed, docs/05 section 8.6). */
export function localised(path: string, lang: "en" | "hi"): string {
  if (lang === "en") return path;
  return path === "/" ? "/hi" : `/hi${path}`;
}

export function defineAxeTests(pages: A11yPage[]) {
  test.use({ viewport: MOBILE_VIEWPORT });
  for (const lang of ["en", "hi"] as const) {
    for (const p of pages) {
      test(`${p.name} (${lang}) has no serious or critical accessibility violations`, async ({
        page,
      }) => {
        await expectAccessible(page, localised(p.path, lang), lang, p.known ?? []);
      });
    }
  }
}

export async function expectAccessible(
  page: Page,
  url: string,
  lang: "en" | "hi",
  known: string[] = [],
) {
  test.slow();
  const response = await page.goto(url, { waitUntil: "networkidle" });
  expect(response?.ok(), `${url} should load`).toBe(true);
  await expect(page.locator("html")).toHaveAttribute("lang", lang);
  // The page has to be fully drawn before axe reads it.
  await expect(page.locator("main, [role='main']").first()).toBeVisible({ timeout: 45_000 });
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const blocking = results.violations.filter(
    (v) => BLOCKING.has(v.impact ?? "") && !known.includes(v.id),
  );
  for (const v of results.violations.filter((x) => known.includes(x.id))) {
    test.info().annotations.push({ type: "known-a11y", description: `${v.id} on ${url}` });
  }
  for (const v of results.violations.filter((x) => !BLOCKING.has(x.impact ?? ""))) {
    test.info().annotations.push({
      type: "a11y-minor",
      description: `${v.id} (${v.impact}) x${v.nodes.length} on ${url}`,
    });
  }
  expect(
    blocking.map(
      (v) => `${v.id} [${v.impact}] ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`,
    ),
    `accessibility violations on ${url}`,
  ).toEqual([]);
}
