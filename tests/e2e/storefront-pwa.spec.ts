import { expect, test, type Page } from "@playwright/test";

// Storefront PWA basics against a production build (`next build && next start`, port 3101): a valid
// manifest with reachable icons, a worker that controls the page, and proof that only static files
// are ever cached (never pages, API or Supabase responses, so no stale price or stock).
// What Playwright cannot check: the real browser "Install" click and the beforeinstallprompt flow.

async function controlled(page: Page) {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 15_000 })
    .toBe(true);
}

async function cachedUrls(page: Page): Promise<Record<string, string[]>> {
  return page.evaluate(async () => {
    const out: Record<string, string[]> = {};
    for (const name of await caches.keys()) {
      out[name] = (await (await caches.open(name)).keys()).map((r) => r.url);
    }
    return out;
  });
}

test.describe("storefront PWA basics", () => {
  test("serves a valid manifest with reachable icons", async ({ page, request, baseURL }) => {
    await page.goto("/");
    const href = await page.locator('link[rel="manifest"]').getAttribute("href");
    expect(href).toBeTruthy();
    const res = await request.get(new URL(href!, baseURL).toString());
    expect(res.ok()).toBe(true);
    const manifest = await res.json();
    expect(manifest).toMatchObject({
      name: "Korzapp",
      short_name: "Korzapp",
      display: "standalone",
      start_url: "/",
      scope: "/",
      background_color: "#FBFAF7",
      theme_color: "#284CAC",
    });
    const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === "maskable")).toBe(true);
    for (const icon of manifest.icons as { src: string; type: string }[]) {
      const r = await request.get(new URL(icon.src, baseURL).toString());
      expect(r.ok(), icon.src).toBe(true);
      expect(r.headers()["content-type"]).toContain(icon.type);
    }
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#284CAC");
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  });

  test("Chromium reports no installability errors", async ({ page }) => {
    await controlled(page);
    // The same check DevTools' Application > Manifest panel runs (Lighthouse 13 dropped its PWA audits).
    const cdp = await page.context().newCDPSession(page);
    const { installabilityErrors } = (await cdp.send("Page.getInstallabilityErrors")) as {
      installabilityErrors: { errorId: string }[];
    };
    expect(installabilityErrors.map((e) => e.errorId)).toEqual([]);
  });

  test("serves the worker uncached and the offline page", async ({ request }) => {
    const sw = await request.get("/sw.js");
    expect(sw.ok()).toBe(true);
    expect(sw.headers()["content-type"]).toContain("javascript");
    expect(sw.headers()["cache-control"]).toContain("no-cache");
    expect((await request.get("/offline.html")).ok()).toBe(true);
  });

  test("a failed navigation shows the offline page, never a cached page", async ({
    page,
    context,
  }) => {
    await controlled(page);
    await context.setOffline(true);
    await page.goto("/search?q=rice").catch(() => undefined);
    await expect(page.getByRole("heading", { name: "You are offline" })).toBeVisible();
    await context.setOffline(false);
  });

  test("only static files are ever stored in a cache", async ({ page }) => {
    await controlled(page);
    // Browse so pages, RSC and data requests happen, then look at what was stored.
    await page.goto("/search?q=rice");
    await page.goto("/cart");
    await page.evaluate(async () => {
      for (const p of ["/api/search?q=rice", "/cart?_rsc=x"]) await fetch(p).catch(() => undefined);
    });
    const caches = await cachedUrls(page);
    const all = Object.values(caches).flat();
    expect(all.length).toBeGreaterThan(0);
    const origin = new URL(page.url()).origin;
    for (const name of Object.keys(caches)) expect(name).toMatch(/^korza-(static|images)-/);
    for (const url of all) {
      const u = new URL(url);
      expect(u.origin, url).toBe(origin);
      expect(u.pathname, url).toMatch(
        /^\/(_next\/static\/|offline\.html$|pwa-|maskable-|apple-touch-|demo\/|.*\.(png|jpe?g|webp|svg|avif)$)/,
      );
      expect(u.pathname, url).not.toMatch(
        /^\/(api|auth|rest|cart|checkout|orders|search|p|c)(\/|$)/,
      );
    }
  });
});
