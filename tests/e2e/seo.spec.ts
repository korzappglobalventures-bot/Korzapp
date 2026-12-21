import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// SEO: sitemap.xml, robots.txt and the head tags of the public pages. Product and category URLs
// come from the live catalogue (the hosted dev database), so this spec lives in
// playwright.cod.config.ts. Everything works signed out. URLs are compared by path only: the
// origin is SITE_URL, which may differ from the server the test talks to.

const pathOf = (href: string | null) => (href ? new URL(href).pathname + new URL(href).search : "");

async function sitemapPaths(request: APIRequestContext): Promise<string[]> {
  const res = await request.get("/sitemap.xml");
  expect(res.ok()).toBe(true);
  const xml = await res.text();
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => pathOf(m[1] ?? null));
}

async function head(page: Page) {
  const meta = (sel: string) =>
    page
      .locator(sel)
      .first()
      .getAttribute("content", { timeout: 3_000 })
      .catch(() => null);
  return {
    title: await page.title(),
    description: await meta('meta[name="description"]'),
    canonical: pathOf(
      await page
        .locator('link[rel="canonical"]')
        .first()
        .getAttribute("href", { timeout: 5_000 })
        .catch(() => null),
    ),
    hreflang: Object.fromEntries(
      await page
        .locator('link[rel="alternate"][hreflang]')
        .evaluateAll((els) =>
          els.map((e) => [e.getAttribute("hreflang"), e.getAttribute("href")] as const),
        )
        .then((pairs) => pairs.map(([k, v]) => [k, pathOf(v)] as const)),
    ),
    ogTitle: await meta('meta[property="og:title"]'),
    ogImage: await meta('meta[property="og:image"]'),
    twitterCard: await meta('meta[name="twitter:card"]'),
    robots: await meta('meta[name="robots"]'),
  };
}

async function jsonLdTypes(page: Page): Promise<string[]> {
  const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
  const types: string[] = [];
  for (const b of blocks) {
    const data = JSON.parse(b);
    for (const node of data["@graph"] ?? [data]) types.push(node["@type"]);
  }
  return types;
}

test.describe("robots.txt and sitemap.xml", () => {
  test.slow();

  test("robots.txt allows the shop, hides private routes and names the sitemap", async ({
    request,
  }) => {
    const res = await request.get("/robots.txt");
    expect(res.ok()).toBe(true);
    const txt = await res.text();
    expect(txt).toMatch(/User-Agent: \*/i);
    for (const p of ["/cart", "/checkout", "/orders", "/account", "/hi/cart", "/hi/orders"]) {
      expect(txt).toContain(`Disallow: ${p}`);
    }
    expect(txt).toMatch(/Sitemap: https?:\/\/[^\s]+\/sitemap\.xml/);
  });

  test("sitemap.xml lists real public pages in both languages, none of the private ones", async ({
    request,
  }) => {
    const res = await request.get("/sitemap.xml");
    expect(res.headers()["content-type"]).toContain("xml");
    const xml = await res.text();
    expect(xml).toContain("<urlset");
    expect(xml).toContain('hreflang="hi"');
    expect(xml).toContain('hreflang="x-default"');

    const paths = await sitemapPaths(request);
    for (const p of ["/", "/hi", "/terms", "/hi/terms", "/about"]) expect(paths).toContain(p);
    expect(paths.some((p) => p.startsWith("/p/"))).toBe(true);
    expect(paths.some((p) => p.startsWith("/hi/p/"))).toBe(true);
    expect(paths.some((p) => p.startsWith("/c/"))).toBe(true);
    for (const p of paths) {
      expect(p).not.toMatch(/^(\/hi)?\/(cart|checkout|orders|account|pay|login|search)(\/|$)/);
    }
    expect(new Set(paths).size).toBe(paths.length);
  });
});

test.describe("head tags", () => {
  test.slow();

  test("home, a legal page, a category and a product carry title, canonical, hreflang and social tags", async ({
    page,
    request,
  }) => {
    const paths = await sitemapPaths(request);
    const product = paths.find((p) => p.startsWith("/p/"));
    const category = paths.find((p) => p.startsWith("/c/"));
    expect(product, "the dev catalogue needs a product").toBeTruthy();
    expect(category, "the dev catalogue needs a category").toBeTruthy();

    for (const base of ["/", "/terms", category!, product!]) {
      const hi = base === "/" ? "/hi" : `/hi${base}`;
      for (const [url, self] of [
        [base, base],
        [hi, hi],
      ] as const) {
        await page.goto(url, { waitUntil: "domcontentloaded" });
        const h = await head(page);
        const ctx = `${url}: ${JSON.stringify(h)}`;
        expect(h.title.length, ctx).toBeGreaterThan(3);
        expect(h.description?.length ?? 0, ctx).toBeGreaterThan(10);
        expect(h.canonical, ctx).toBe(self);
        expect(h.hreflang["en"], ctx).toBe(base);
        expect(h.hreflang["hi"], ctx).toBe(hi);
        expect(h.hreflang["x-default"], ctx).toBe(base);
        expect(h.ogTitle, ctx).toBeTruthy();
        expect(h.ogImage, ctx).toMatch(/^https?:\/\//);
        expect(h.twitterCard, ctx).toMatch(/^summary/);
        expect(h.robots ?? "", ctx).not.toMatch(/noindex/);
        expect(await page.locator("html").getAttribute("lang")).toBe(
          url.startsWith("/hi") ? "hi" : "en",
        );
      }
    }
  });

  test("titles use the site template, except the home page", async ({ page, request }) => {
    const product = (await sitemapPaths(request)).find((p) => p.startsWith("/p/"))!;
    await page.goto(product, { waitUntil: "domcontentloaded" });
    expect(await page.title()).toMatch(/ \| Korzapp$/);
    await page.goto("/terms", { waitUntil: "domcontentloaded" });
    expect(await page.title()).toMatch(/ \| Korzapp$/);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(await page.title()).not.toMatch(/\| Korzapp$/);
  });

  test("structured data: site-wide Organization and WebSite, one Product, a BreadcrumbList", async ({
    page,
    request,
  }) => {
    const paths = await sitemapPaths(request);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(await jsonLdTypes(page)).toEqual(expect.arrayContaining(["Organization", "WebSite"]));

    await page.goto(
      paths.find((p) => p.startsWith("/p/"))!,
      { waitUntil: "domcontentloaded" },
    );
    const productTypes = await jsonLdTypes(page);
    expect(productTypes.filter((t) => t === "Product")).toHaveLength(1);
    expect(productTypes.filter((t) => t === "BreadcrumbList")).toHaveLength(1);

    await page.goto(
      paths.find((p) => p.startsWith("/c/"))!,
      { waitUntil: "domcontentloaded" },
    );
    expect((await jsonLdTypes(page)).filter((t) => t === "BreadcrumbList")).toHaveLength(1);
  });

  test("private and search pages are kept out of the index", async ({ page }) => {
    for (const url of ["/cart", "/search", "/login", "/hi/cart"]) {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      const robots = await page.locator('meta[name="robots"]').first().getAttribute("content");
      expect(robots ?? "", url).toMatch(/noindex/);
    }
  });
});
