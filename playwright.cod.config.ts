import { defineConfig, devices } from "@playwright/test";

// M1 walking-skeleton end-to-end tests (docs/PHASES.md 5.3). They drive the real storefront (3100) and
// seller app (5174) against the hosted DEV Supabase project, signing in with the sandbox test numbers
// (OTP 123456, auth-send-sms sandbox provider). Run: pnpm run test:e2e:cod. Existing dev servers are reused.
// The signed-out smoke and PWA tests use playwright.config.ts (fake Supabase env, mobile viewport).
export default defineConfig({
  testDir: "tests/e2e",
  testMatch:
    "**/{cod-checkout,prepaid-checkout,cancel-order,refund-order,search,guest-cart,order-tracking,account,buy-again,legal-pages,wishlist,product-page,seo,support,reviews,recently-viewed,customisation,shop-page,a11y-catalog,hindi-checkout,checkout-zones,seller-bulk-import,seller-bulk-import-speed,seller-invite-live}.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report/cod" }]],
  outputDir: "test-results/cod",
  use: {
    baseURL: "http://localhost:3100",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: [
    {
      command: "pnpm --filter @korza/storefront dev",
      url: "http://localhost:3100/login",
      // The prepaid spec needs the mock payment option; an already running server must have it set too.
      env: { PAYMENTS_MOCK_ENABLED: "1" },
      reuseExistingServer: true,
      timeout: 180_000,
    },
    {
      command: "pnpm --filter @korza/seller dev",
      url: "http://localhost:5174/login",
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
});
