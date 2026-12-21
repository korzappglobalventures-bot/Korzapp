import { expect, test, type Page } from "@playwright/test";

// Seller PWA basics against a production build (`vite preview`): installable manifest, app shell
// offline, and proof that no Supabase or API response is ever put in a cache.

const EN_TITLE = "Sign in with your mobile number";
const SUPABASE_HOST = "127.0.0.1:54321"; // the fake VITE_SUPABASE_URL from playwright.config.ts

async function activeWorker(page: Page) {
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1, name: EN_TITLE })).toBeVisible();
  // Wait until the worker controls the page, so the next load is served by it.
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

test.describe("seller PWA basics", () => {
  test("serves a valid manifest with reachable icons", async ({ page, request, baseURL }) => {
    await page.goto("/login");
    const href = await page.locator('link[rel="manifest"]').getAttribute("href");
    expect(href).toBeTruthy();
    const manifest = await (await request.get(new URL(href!, baseURL).toString())).json();

    expect(manifest).toMatchObject({
      name: "Korzapp Seller",
      short_name: "Korzapp",
      display: "standalone",
      start_url: "/",
      background_color: "#FBFAF7",
      theme_color: "#284CAC",
    });
    const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === "maskable")).toBe(true);
    for (const icon of manifest.icons as { src: string; type: string }[]) {
      const res = await request.get(new URL(icon.src, baseURL).toString());
      expect(res.ok(), icon.src).toBe(true);
      expect(res.headers()["content-type"]).toContain(icon.type);
    }
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#284CAC");
  });

  test("the app shell loads offline, including a deep link", async ({ page, context }) => {
    await activeWorker(page);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: EN_TITLE })).toBeVisible();
    // A deep link is a navigation the network cannot answer: the shell boots and routes it.
    await page.goto("/orders");
    await expect(page).toHaveURL(/\/login\?next=%2Forders$/);
    await expect(page.getByRole("heading", { level: 1, name: EN_TITLE })).toBeVisible();
  });

  test("no Supabase or API response is ever stored in a cache", async ({ page }) => {
    await activeWorker(page);
    const seen: string[] = [];
    page.on("request", (r) => seen.push(`${r.method()} ${r.url()}`));

    // A real call to the (fake, unreachable) Supabase host: sign-in posts to /auth/v1/otp.
    await page.getByLabel("Mobile number").fill("9876543210");
    await page.getByRole("button", { name: "Send code" }).click();
    await expect.poll(() => seen.some((u) => u.includes(SUPABASE_HOST))).toBe(true);
    // Same-origin API-looking paths too, as GET and POST.
    await page.evaluate(async () => {
      for (const path of ["/rest/v1/orders", "/auth/v1/user", "/functions/v1/x"]) {
        await fetch(path).catch(() => undefined);
        await fetch(path, { method: "POST", body: "{}" }).catch(() => undefined);
      }
    });

    const caches = await cachedUrls(page);
    const all = Object.values(caches).flat();
    expect(all.length).toBeGreaterThan(0);
    for (const url of all) {
      expect(url, url).not.toContain(SUPABASE_HOST);
      expect(url, url).not.toMatch(/\/(rest|auth|functions|storage|realtime|rpc|api)\//);
    }
    // Only our own caches exist, and only same-origin URLs are in them.
    for (const name of Object.keys(caches)) expect(name).toMatch(/^korza-(shell|images)-/);
    const origin = new URL(page.url()).origin;
    for (const url of all) expect(new URL(url).origin).toBe(origin);
  });

  test("the precache holds the shell and the worker itself is not in it", async ({ page }) => {
    await activeWorker(page);
    const urls = Object.entries(await cachedUrls(page))
      .filter(([name]) => name.startsWith("korza-shell-"))
      .flatMap(([, list]) => list.map((u) => new URL(u).pathname));
    expect(urls).toContain("/index.html");
    expect(urls.some((u) => u.startsWith("/assets/") && u.endsWith(".js"))).toBe(true);
    expect(urls).not.toContain("/sw.js");
  });
});
