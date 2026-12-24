// Runs the UI audit end to end: capture (Playwright), rules, gallery.
//
//   node tools/ui-audit/run.mjs --apps seller,admin,storefront [--only <id or id prefix>,...] [--run name] [--workers n]
//
// The storefront project serves the LAST production build (`next start`): run
// `pnpm --filter @korza/storefront exec next build` first when storefront code changed.
// Output: tools/ui-audit/out/<run>/ (screenshots, facts, findings.md, findings.json, index.html). out/ is not committed.
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (name, fallback) =>
  args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback;
const run = opt("run", new Date().toISOString().slice(0, 16).replace(/[-:T]/g, ""));
const env = {
  ...process.env,
  AUDIT_APPS: opt("apps", "storefront,seller,admin"),
  AUDIT_ONLY: opt("only", ""),
  AUDIT_RUN: run,
  AUDIT_WORKERS: opt("workers", "3"),
};
const root = join(import.meta.dirname, "..", "..");
const step = (cmd, cmdArgs) => {
  const r = spawnSync(cmd, cmdArgs, {
    cwd: root,
    env,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  return r.status ?? 1;
};

console.log(
  `UI audit run "${run}" for ${env.AUDIT_APPS}${env.AUDIT_ONLY ? ` (only ${env.AUDIT_ONLY})` : ""}`,
);
const captureStatus = step("pnpm", [
  "exec",
  "playwright",
  "test",
  "-c",
  "tools/ui-audit/playwright.audit.config.ts",
]);
if (captureStatus !== 0)
  console.log("Some captures failed (a screen that could not be drawn); rules run on the rest.");
step("node", ["tools/ui-audit/rules.mjs", "--run", run]);
step("node", ["tools/ui-audit/report.mjs", "--run", run]);
process.exitCode = captureStatus;
