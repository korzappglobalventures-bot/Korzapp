import { defineConfig, devices } from "@playwright/test";

// Returns live check against hosted DEV. The dev servers are started by hand (storefront 3100, seller and admin
// on E2E_SELLER_URL / E2E_ADMIN_URL, worker running). Run: pnpm exec playwright test -c playwright.returns.config.ts
export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/returns-live.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 300_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  outputDir: "test-results/returns",
  use: {
    baseURL: "http://localhost:3100",
    trace: "off",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
  },
});
