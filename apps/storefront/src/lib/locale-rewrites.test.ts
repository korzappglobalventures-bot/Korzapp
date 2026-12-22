// Guard: every page under app/[locale] must have an English (unprefixed) rewrite in next.config.ts. English URLs have no locale
// prefix, and the rewrite list is kept by hand; a page added without its line answers 404 in English while /hi/... works
// (/account/returns, /account/returns/:id and /account/notifications were missed that way until 2026-12-21).
import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

const appDir = join(import.meta.dirname, "..", "app", "[locale]");

// Pages no visitor asks for by URL, so they need no English rewrite. /missing is the proxy's rewrite target for an unknown
// category, shop or product (src/proxy.ts, DBSCHEMA C-220, C-221); the proxy names /en/missing itself.
const INTERNAL_ONLY = new Set(["/missing"]);

/** Route patterns ("/orders/:id") of every page.tsx below app/[locale]; route groups like (shop) are dropped. */
function localeRoutes(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) localeRoutes(full, out);
    else if (name === "page.tsx") {
      const segs = relative(appDir, dir)
        .split(sep)
        .filter((s) => s !== "" && !/^\(.*\)$/.test(s))
        .map((s) => s.replace(/^\[(.+)\]$/, ":$1"));
      out.push("/" + segs.join("/"));
    }
  }
  return out;
}

describe("English locale rewrites", () => {
  it("cover every page under app/[locale]", async () => {
    const rewrites = await nextConfig.rewrites!();
    const list = (Array.isArray(rewrites) ? rewrites : rewrites.beforeFiles) ?? [];
    const sources = new Set(list.map((r) => r.source));
    const missing = localeRoutes(appDir).filter(
      (route) => !sources.has(route) && !INTERNAL_ONLY.has(route),
    );
    expect(missing).toEqual([]);
  });
});
