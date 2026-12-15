import { defineConfig } from "@playwright/test";

// End-to-end tests (docs/05-system-design.md section 36). For now only the signed-out half of the
// login flow runs: it needs no hosted project, because /login and the redirect from / read the
// session from local storage and never reach Supabase. The Supabase values below are fake on
// purpose; if a test ever contacted them it would fail loudly instead of touching a real project.
const FAKE_SUPABASE_ENV = {
  VITE_SUPABASE_URL: "http://127.0.0.1:54321",
  VITE_SUPABASE_PUBLISHABLE_KEY: "e2e-fake-publishable-key",
};

const PWA_SPEC = "**/pwa.spec.ts";
const STOREFRONT_PWA_SPEC = "**/storefront-pwa.spec.ts";
const A11Y_STATIC_SPEC = "**/a11y-static.spec.ts";
// Signed-in seller and admin screens (mocked backend, own config: playwright.signed-in.config.ts) and the live
// seller smoke (playwright.cod.config.ts). Neither belongs to the signed-out projects below.
const SIGNED_IN_SPECS = ["**/a11y-seller-*.spec.ts", "**/a11y-admin-*.spec.ts"];
// These specs need real dev servers and the dev Supabase project: playwright.cod.config.ts.
const DEV_PROJECT_SPECS = [
  "**/cod-checkout.spec.ts",
  "**/prepaid-checkout.spec.ts",
  "**/cancel-order.spec.ts",
  "**/refund-order.spec.ts",
  "**/search.spec.ts",
  "**/guest-cart.spec.ts",
  "**/order-tracking.spec.ts",
  "**/legal-pages.spec.ts",
  "**/account.spec.ts",
  "**/buy-again.spec.ts",
  "**/wishlist.spec.ts",
  "**/support.spec.ts",
  "**/product-page.spec.ts",
  "**/seo.spec.ts",
  "**/reviews.spec.ts",
  "**/recently-viewed.spec.ts",
  "**/a11y-catalog.spec.ts",
  "**/hindi-checkout.spec.ts",
  "**/seller-bulk-import.spec.ts",
  "**/seller-bulk-import-speed.spec.ts",
  "**/checkout-zones.spec.ts",
];
const MOBILE_VIEWPORT = { width: 360, height: 800 };

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  forbidOnly: !!process.env["CI"],
  retries: process.env["CI"] ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: { browserName: "chromium", viewport: MOBILE_VIEWPORT, trace: "retain-on-failure" },
  projects: [
    {
      name: "seller",
      testIgnore: [
        PWA_SPEC,
        STOREFRONT_PWA_SPEC,
        A11Y_STATIC_SPEC,
        ...SIGNED_IN_SPECS,
        ...DEV_PROJECT_SPECS,
      ],
      use: { baseURL: "http://localhost:5174" },
    },
    {
      name: "admin",
      testIgnore: [
        PWA_SPEC,
        STOREFRONT_PWA_SPEC,
        A11Y_STATIC_SPEC,
        ...SIGNED_IN_SPECS,
        ...DEV_PROJECT_SPECS,
      ],
      use: { baseURL: "http://localhost:5175" },
    },
    // The seller PWA only exists in a production build, so it runs against `vite preview`.
    { name: "pwa", testMatch: PWA_SPEC, use: { baseURL: "http://localhost:4174" } },
    // The storefront worker only registers in a production build: `next start` on 3101. It needs
    // the storefront env (apps/storefront/.env.local) for the build; it reads only static files.
    {
      name: "storefront-pwa",
      testMatch: STOREFRONT_PWA_SPEC,
      use: { baseURL: "http://localhost:3101" },
    },
    // axe on the storefront pages that read no data, in English and Hindi, on the same production
    // server as the PWA project (port 3101). The data pages are in a11y-catalog.spec.ts (cod config).
    {
      name: "storefront-a11y",
      testMatch: A11Y_STATIC_SPEC,
      use: { baseURL: "http://localhost:3101" },
    },
  ],
  // Started on demand. An already running dev server is reused (it keeps your own env, which is
  // fine for these tests); a server Playwright starts gets the fake env above.
  webServer: [
    {
      command:
        "pnpm --filter @korza/storefront exec next build && pnpm --filter @korza/storefront exec next start -p 3101",
      url: "http://localhost:3101/offline.html",
      reuseExistingServer: false,
      timeout: 600_000,
    },
    {
      // Always a fresh production build, so the service worker under test matches the source.
      command:
        "pnpm --filter @korza/seller exec vite build && pnpm --filter @korza/seller exec vite preview --port 4174 --strictPort",
      url: "http://localhost:4174/login",
      reuseExistingServer: false,
      env: FAKE_SUPABASE_ENV,
      timeout: 180_000,
    },
    {
      command: "pnpm --filter @korza/seller dev",
      url: "http://localhost:5174/login",
      reuseExistingServer: true,
      env: FAKE_SUPABASE_ENV,
      timeout: 120_000,
    },
    {
      command: "pnpm --filter @korza/admin dev",
      url: "http://localhost:5175/login",
      reuseExistingServer: true,
      env: FAKE_SUPABASE_ENV,
      timeout: 120_000,
    },
  ],
});
