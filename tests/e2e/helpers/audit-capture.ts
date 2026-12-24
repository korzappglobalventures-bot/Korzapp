import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "@playwright/test";
import { CLS_INIT, collectFacts } from "../../../tools/ui-audit/facts";

/**
 * UI audit hook (tools/ui-audit/ENGINE-PLAN.md). When AUDIT_RUN is set, every test of the spec that calls this saves
 * its FINAL screen (after the case opened a dialog or submitted a form) as a screenshot plus measured facts, in the
 * same layout as tools/ui-audit/capture.spec.ts, so tools/ui-audit/rules.mjs and report.mjs read both. The signed-in
 * accessibility suite already draws every seller and admin screen in every state; this reuses it instead of a second
 * set of fixtures. Without AUDIT_RUN it does nothing.
 */
export function registerAuditCapture() {
  const run = process.env["AUDIT_RUN"];
  if (!run) return;
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(CLS_INIT);
  });
  test.afterEach(async ({ page }, info) => {
    if (info.status === "skipped" || page.isClosed()) return;
    try {
      const app = info.project.name.startsWith("seller") ? "seller" : "admin";
      const title = info.titlePath.slice(1).join(" ");
      const id = `${app}.${title}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 110);
      const lang = await page.evaluate(() => document.documentElement.lang || "en");
      const vp = page.viewportSize() ?? { width: 0, height: 0 };
      const vpName = vp.width <= 400 ? "phone" : vp.width <= 900 ? "tablet" : "laptop";
      const facts = await page.evaluate(collectFacts);
      const dir = resolve("tools", "ui-audit", "out", run, app, id);
      mkdirSync(dir, { recursive: true });
      const base = resolve(dir, `${lang}.${vpName}`);
      await page.screenshot({ path: `${base}.png`, fullPage: true });
      writeFileSync(
        `${base}.json`,
        JSON.stringify({
          entry: { id, app, path: new URL(page.url()).pathname, note: title },
          lang,
          viewport: { name: vpName, width: vp.width, height: vp.height },
          minTarget: app === "seller" ? 48 : 44,
          status: null,
          testStatus: info.status,
          pageErrors: [],
          consoleErrors: [],
          unmocked: [],
          facts,
        }),
      );
    } catch {
      // An audit capture must never change a test's result.
    }
  });
}
