import { defineConfig } from "@playwright/test";

// End-to-end tests (docs/05-system-design.md section 36). For now only the signed-out half of the
// login flow runs: it needs no hosted project, because /login and the redirect from / read the
// session from local storage and never reach Supabase. The Supabase values below are fake on
// purpose; if a test ever contacted them it would fail loudly instead of touching a real project.
const FAKE_SUPABASE_ENV = {
  VITE_SUPABASE_URL: "http://127.0.0.1:54321",
  VITE_SUPABASE_PUBLISHABLE_KEY: "e2e-fake-publishable-key",
};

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
    { name: "seller", use: { baseURL: "http://localhost:5174" } },
    { name: "admin", use: { baseURL: "http://localhost:5175" } },
  ],
  // Started on demand. An already running dev server is reused (it keeps your own env, which is
  // fine for these tests); a server Playwright starts gets the fake env above.
  webServer: [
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
