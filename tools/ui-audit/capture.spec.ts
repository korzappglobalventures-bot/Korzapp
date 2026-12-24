import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { installMockBackend } from "../../tests/e2e/helpers/mock-backend";
import { CLS_INIT, collectFacts } from "./facts";
import { CUSTOMER_STATE } from "./paths";
import { LANGS, MANIFEST, MIN_TARGET, VIEWPORTS, type App, type Lang } from "./manifest";

// One test per manifest entry x language x width. Writes <out>/<app>/<id>/<lang>.<width>.png and .json.
// Never fails on a finding: it only records. It fails only when the screen cannot be drawn at all.
const RUN = process.env["AUDIT_RUN"] ?? "latest";
// Playwright runs from the repo root (tools/ has no package.json, so no import.meta here).
const OUT = resolve("tools", "ui-audit", "out", RUN);
const ONLY = (process.env["AUDIT_ONLY"] ?? "").split(",").filter(Boolean);

const localised = (app: App, path: string, lang: Lang) =>
  app === "storefront" && lang === "hi" ? (path === "/" ? "/hi" : `/hi${path}`) : path;

for (const entry of MANIFEST) {
  if (ONLY.length && !ONLY.some((o) => entry.id === o || entry.id.startsWith(`${o}.`))) continue;
  for (const lang of entry.langs ?? LANGS[entry.app]) {
    for (const vp of entry.viewports ?? VIEWPORTS[entry.app]) {
      test(`${entry.id} ${lang} ${vp.name}`, async ({ browser, baseURL }, info) => {
        test.skip(info.project.name !== entry.app, "other app");
        // A fresh context per capture: signed out, or the saved test-customer session.
        const context = await browser.newContext({
          baseURL,
          viewport: { width: vp.width, height: vp.height },
          ...(entry.customer ? { storageState: CUSTOMER_STATE } : {}),
        });
        const page = await context.newPage();
        await page.addInitScript(CLS_INIT);

        const pageErrors: string[] = [];
        const consoleErrors: string[] = [];
        page.on("pageerror", (e) => pageErrors.push(e.message.slice(0, 200)));
        page.on("console", (m) => {
          if (m.type() === "error" && !/Failed to load resource/.test(m.text()))
            consoleErrors.push(m.text().slice(0, 200));
        });

        const mock =
          entry.app === "storefront"
            ? null
            : await installMockBackend(page, {
                fixtures: entry.fixtures ?? {},
                lang: entry.app === "seller" ? lang : undefined,
                aal: entry.aal,
                signedOut: entry.signedOut,
              });

        const res = await page.goto(localised(entry.app, entry.path, lang), {
          waitUntil: "domcontentloaded",
        });
        await expect(page.locator(entry.ready ?? "main, [role='main']").first()).toBeVisible({
          timeout: 45_000,
        });
        if (entry.holdLoading) {
          // A held request (`hold()` in pass2/shared.ts) never answers: the network never goes idle, so wait for the
          // shell and the skeleton to draw and capture the screen WHILE it is still loading.
          await page.waitForTimeout(1_500);
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(300);
        } else {
          await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(600);
        }

        const facts = await page.evaluate(collectFacts);
        const dir = join(OUT, entry.app, entry.id);
        mkdirSync(dir, { recursive: true });
        const base = join(dir, `${lang}.${vp.name}`);
        await page.screenshot({ path: `${base}.png`, fullPage: true });
        writeFileSync(
          `${base}.json`,
          JSON.stringify(
            {
              entry: {
                id: entry.id,
                app: entry.app,
                path: entry.path,
                note: entry.note,
                ...(entry.holdLoading ? { holdLoading: true } : {}),
              },
              lang,
              viewport: vp,
              minTarget: MIN_TARGET[entry.app],
              status: res?.status() ?? null,
              pageErrors,
              consoleErrors,
              unmocked: mock?.unmocked ?? [],
              facts,
            },
            null,
            1,
          ),
        );
        await context.close();
      });
    }
  }
}
