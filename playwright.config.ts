import { defineConfig, devices } from "@playwright/test";

// M1 walking-skeleton end-to-end tests (docs/PHASES.md 5.3). They drive the real storefront (3100) and
// seller app (5174) against the hosted DEV Supabase project, signing in with the sandbox test numbers
// (OTP 123456, auth-send-sms sandbox provider). Run: pnpm run test:e2e. Existing dev servers are reused.
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  outputDir: "test-results",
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
