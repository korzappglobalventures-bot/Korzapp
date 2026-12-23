import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { installMockBackend, type MockBackend, type MockOptions } from "./mock-backend";

// Checks shared by the seller and admin signed-in specs (docs/DESIGN.md 1.5 and 3.7). They run on screens drawn
// from the mocked backend (mock-backend.ts), so they need no database.

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
// Serious and critical fail; minor and moderate are written to the report so they stay visible.
const BLOCKING = new Set(["serious", "critical"]);

export type AppName = "seller" | "admin";
export const MIN_TARGET: Record<AppName, number> = { seller: 48, admin: 44 };
export const SELLER_VIEWPORT = { width: 360, height: 800 };
export const ADMIN_VIEWPORTS = [
  { name: "laptop", width: 1280, height: 800 },
  { name: "tablet", width: 768, height: 1024 },
] as const;

export interface ScreenCase {
  /** Short name used in the test title. */
  name: string;
  path: string;
  fixtures: MockOptions["fixtures"];
  /** Text or role that proves the screen is drawn (the main heading is checked as well). */
  ready?: (page: Page) => Locator;
  /** Put the screen in a state that changes the markup (open a dialog, submit a bad form). Runs before the checks. */
  act?: (page: Page, mock: MockBackend) => Promise<void>;
  /** axe rule ids that are an OPEN, recorded finding on this screen, with the reason beside the entry. */
  known?: string[];
  /** Skip the touch-target check for named selectors (inline links in running text, hidden file inputs). */
  targetExempt?: string[];
  /** The screen legitimately has no h1 or draws more than one (named in the report); default false. */
  headingNote?: string;
  /** The error state fixture makes the app call something that is deliberately unmocked. */
  allowUnmocked?: string[];
  aal?: "aal1" | "aal2";
}

export interface Env {
  app: AppName;
  lang: "en" | "hi";
  viewport: { width: number; height: number };
}

/** Opens the screen against the mocked backend and runs every check. */
export async function checkScreen(page: Page, env: Env, c: ScreenCase) {
  test.slow();
  await page.setViewportSize(env.viewport);
  const mock = await installMockBackend(page, {
    fixtures: c.fixtures,
    lang: env.app === "seller" ? env.lang : undefined,
    aal: c.aal,
  });
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  const response = await page.goto(c.path, { waitUntil: "domcontentloaded" });
  expect(response?.ok(), `${c.path} should load`).toBe(true);
  await expect(page.locator("html")).toHaveAttribute("lang", env.lang);
  await expect(page.locator("main, [role='main']").first()).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 45_000 });
  if (c.ready) await expect(c.ready(page)).toBeVisible({ timeout: 30_000 });
  await settle(page);
  if (c.act) {
    await c.act(page, mock);
    await settle(page);
  }

  const where = `${c.path} [${env.app} ${env.lang} ${env.viewport.width}px]`;

  // 1. axe. A sticky bar (the app header) is pinned over whatever content the test left scrolled beneath
  // it, and axe's target-size rule then reports that content as "partially obscured" by the header's
  // buttons: an artifact of the resting scroll position, not of the screen (the user scrolls the target
  // clear of the bar; focus is kept clear by scroll-padding, checked separately). Sticky elements take
  // their place in the flow, so making them `static` for the scan (static, not relative, so a `top` offset
  // is ignored) changes no layout, only the overlap.
  const unstuck = await page.evaluate(() => {
    const els = [...document.querySelectorAll<HTMLElement>("body *")].filter(
      (el) => getComputedStyle(el).position === "sticky",
    );
    for (const el of els) el.dataset.a11yUnstuck = el.style.position || "-";
    for (const el of els) el.style.position = "static";
    return els.length;
  });
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  if (unstuck)
    await page.evaluate(() => {
      for (const el of document.querySelectorAll<HTMLElement>("[data-a11y-unstuck]")) {
        const was = el.dataset.a11yUnstuck;
        el.style.position = was === "-" ? "" : (was ?? "");
        delete el.dataset.a11yUnstuck;
      }
    });
  const known = c.known ?? [];
  for (const v of results.violations.filter((x) => known.includes(x.id))) {
    test.info().annotations.push({ type: "known-a11y", description: `${v.id} on ${where}` });
  }
  for (const v of results.violations.filter((x) => !BLOCKING.has(x.impact ?? ""))) {
    test.info().annotations.push({
      type: "a11y-minor",
      description: `${v.id} (${v.impact}) x${v.nodes.length} on ${where}`,
    });
  }
  const blocking = results.violations.filter(
    (v) => BLOCKING.has(v.impact ?? "") && !known.includes(v.id),
  );
  expect(blocking.map(violationLine), `axe violations on ${where}`).toEqual([]);

  // 2. structure: one h1, no skipped levels
  if (!c.headingNote) expect(await headingProblems(page), `headings on ${where}`).toEqual([]);

  // 3. touch targets
  const small = await smallTargets(page, MIN_TARGET[env.app], c.targetExempt ?? []);
  expect(small, `touch targets under ${MIN_TARGET[env.app]} px on ${where}`).toEqual([]);

  // 4. the focus ring is visible on the first tab stops
  expect(await focusRingProblems(page), `focus ring on ${where}`).toEqual([]);

  // 5. no page script errors, no RPC without a fixture
  expect(pageErrors, `script errors on ${where}`).toEqual([]);
  expect(
    mock.unmocked.filter((n) => !(c.allowUnmocked ?? []).includes(n)),
    `RPCs with no fixture on ${where}`,
  ).toEqual([]);
  return mock;
}

/** One axe violation as one line: rule, impact, and each node (with the measured colours for contrast). */
export function violationLine(v: {
  id: string;
  impact?: string | null | undefined;
  nodes: { target: unknown[]; any: { id: string; data?: unknown }[]; failureSummary?: string }[];
}): string {
  return `${v.id} [${v.impact}] ${v.nodes.map((n) => n.target.join(" ") + contrastDetail(n)).join(" | ")}`;
}

/** For a colour-contrast node: the colours and ratio axe measured, so a failure says what to change. */
function contrastDetail(n: {
  any: { id: string; data?: unknown }[];
  failureSummary?: string | undefined;
}): string {
  const d = n.any.find((c) => c.id === "color-contrast")?.data as
    | { fgColor?: string; bgColor?: string; contrastRatio?: number; expectedContrastRatio?: string }
    | undefined;
  return d?.fgColor
    ? ` (${d.fgColor} on ${d.bgColor} = ${d.contrastRatio}, needs ${d.expectedContrastRatio})`
    : n.any.some((c) => c.id === "color-contrast") && n.failureSummary
      ? ` (${n.failureSummary.replace(/\s+/g, " ").slice(0, 160)})`
      : "";
}

/**
 * Waits for the network to go quiet and for skeletons and spinners to leave. Bounded: a loading-state case holds
 * one answer open on purpose (`never()` in mock-backend.ts), so "networkidle" can never fire there, and
 * waitForLoadState has no timeout of its own (navigationTimeout is unset), which hung such a test until the
 * test timeout.
 */
export async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.waitForTimeout(400);
}

export async function headingProblems(page: Page): Promise<string[]> {
  const levels = await page.evaluate(() => {
    const visible = (el: Element) => {
      const r = (el as HTMLElement).getBoundingClientRect();
      const s = getComputedStyle(el);
      return s.visibility !== "hidden" && s.display !== "none" && (r.width > 0 || r.height > 0);
    };
    return [...document.querySelectorAll("h1,h2,h3,h4,h5,h6,[role='heading']")]
      .filter(visible)
      .map((h) => ({
        level: h.getAttribute("aria-level")
          ? Number(h.getAttribute("aria-level"))
          : Number(h.tagName.slice(1)) || 2,
        text: (h.textContent ?? "").trim().slice(0, 40),
      }));
  });
  const problems: string[] = [];
  const h1s = levels.filter((l) => l.level === 1);
  if (h1s.length !== 1) problems.push(`expected one h1, found ${h1s.length}`);
  let prev = 0;
  for (const l of levels) {
    if (prev && l.level > prev + 1) problems.push(`h${prev} then h${l.level} ("${l.text}")`);
    prev = l.level;
  }
  return problems;
}

/** Interactive controls shorter than `min` px. Inline links inside running text are exempt (WCAG 2.5.8). */
export async function smallTargets(page: Page, min: number, exempt: string[]): Promise<string[]> {
  return page.evaluate(
    ([minPx, exemptSelectors]) => {
      const out: string[] = [];
      const sel =
        "button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=menuitem], [role=switch]";
      for (const el of document.querySelectorAll<HTMLElement>(sel)) {
        if ((exemptSelectors as string[]).some((s) => el.matches(s))) continue;
        if (el.matches(".sr-only, [hidden]") || el.closest("[aria-hidden=true], .sr-only"))
          continue;
        const style = getComputedStyle(el);
        if (style.visibility === "hidden" || style.display === "none") continue;
        // The skip link is off screen until focused.
        if (el.getAttribute("href") === "#main-content") continue;
        // Radio and checkbox: the label is the target.
        const input = el as HTMLInputElement;
        let target: HTMLElement = el;
        if (el.tagName === "INPUT" && (input.type === "checkbox" || input.type === "radio")) {
          target = (input.labels?.[0] as HTMLElement | undefined) ?? el;
        }
        if (el.tagName === "INPUT" && input.type === "file") continue;
        const r = target.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        // A link that sits inside a sentence is an inline target.
        if (el.tagName === "A" && style.display === "inline" && el.closest("p, li, dd, td, span")) {
          const parent = el.parentElement;
          if (
            parent &&
            parent.textContent &&
            parent.textContent.trim().length > (el.textContent ?? "").trim().length + 3
          )
            continue;
        }
        if (r.height + 0.5 < (minPx as number)) {
          const name = (
            el.getAttribute("aria-label") ||
            el.textContent ||
            el.getAttribute("name") ||
            ""
          )
            .trim()
            .slice(0, 30);
          out.push(
            `${el.tagName.toLowerCase()} "${name}" ${Math.round(r.width)}x${Math.round(r.height)}`,
          );
        }
      }
      return out;
    },
    [min, exempt] as const,
  );
}

/** Tabs through the first controls and checks each shows an outline or ring. */
export async function focusRingProblems(page: Page, stops = 6): Promise<string[]> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    window.scrollTo(0, 0);
  });
  const problems: string[] = [];
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      // The skip link is invisible until focused; appearing is its focus indicator.
      if (el.getAttribute("href") === "#main-content") return null;
      // A date or time input whose inner segment holds focus is reported as activeElement but matches no :focus
      // rule, so no style can draw a ring on it; Chromium highlights the segment itself instead. Not a finding.
      if (!el.matches(":focus")) return null;
      const s = getComputedStyle(el);
      const outline =
        s.outlineStyle !== "none" &&
        parseFloat(s.outlineWidth) >= 2 &&
        s.outlineColor !== "rgba(0, 0, 0, 0)";
      const ring = s.boxShadow !== "none" && /\d/.test(s.boxShadow);
      const name = (el.getAttribute("aria-label") || el.textContent || el.tagName)
        .trim()
        .slice(0, 30);
      return { ok: outline || ring, name: `${el.tagName.toLowerCase()} "${name}"` };
    });
    if (info && !info.ok) problems.push(info.name);
  }
  return problems;
}

/**
 * The dialog rule (docs/DESIGN.md 3.7): focus moves into the dialog, Tab stays inside it, Escape closes it and
 * focus returns to the control that opened it.
 */
export async function expectDialogBehaviour(page: Page, opener: Locator, dialog: () => Locator) {
  await opener.focus();
  await opener.press("Enter");
  const d = dialog();
  await expect(d).toBeVisible();
  const inside = () =>
    page.evaluate(() => !!document.activeElement?.closest("[role=dialog], [role=alertdialog]"));
  await expect.poll(inside).toBe(true);
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    expect(await inside(), `Tab ${i + 1} left the dialog`).toBe(true);
  }
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Shift+Tab");
    expect(await inside(), "Shift+Tab left the dialog").toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(d).toBeHidden();
  await expect(opener).toBeFocused();
}
