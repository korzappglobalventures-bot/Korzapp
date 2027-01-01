import { defineConfig } from "@playwright/test";

// Accessibility and keyboard specs for the SIGNED-IN seller and admin screens. They run against a MOCKED backend
// (tests/e2e/helpers/mock-backend.ts): the apps are started here with a fake Supabase address and key, and every
// request to it is answered by Playwright route interception. No hosted project, no database, no secrets, so
// this config runs in CI. Own dev servers on 5274 (seller) and 5275 (admin), never reused, so the fake env is
// always the one in force. Run: pnpm run test:e2e:signed-in
const FAKE_SUPABASE_ENV = {
  VITE_SUPABASE_URL: "http://127.0.0.1:54321",
  VITE_SUPABASE_PUBLISHABLE_KEY: "e2e-fake-publishable-key",
};

// Ports and the app to start can be overridden so several runs can work side by side on one machine.
const SELLER_PORT = Number(process.env["E2E_SELLER_PORT"] ?? 5274);
const ADMIN_PORT = Number(process.env["E2E_ADMIN_PORT"] ?? 5275);
const ONLY = process.env["E2E_ONLY"]; // "seller" | "admin" | unset = both

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env["CI"],
  retries: process.env["CI"] ? 1 : 0,
  workers: process.env["CI"] ? 2 : undefined,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [
    ["list"],
    [
      "html",
      { open: "never", outputFolder: `playwright-report/signed-in-${SELLER_PORT}-${ADMIN_PORT}` },
    ],
  ],
  outputDir: `test-results/signed-in-${SELLER_PORT}-${ADMIN_PORT}`,
  use: { browserName: "chromium", trace: "retain-on-failure" },
  projects: [
    {
      name: "seller-signed-in",
      testMatch: "**/a11y-seller-*.spec.ts",
      testIgnore: "**/a11y-seller-live.spec.ts",
      use: { baseURL: `http://localhost:${SELLER_PORT}` },
    },
    {
      name: "admin-signed-in",
      testMatch: ["**/a11y-admin-*.spec.ts", "**/admin-seller-invite.spec.ts"],
      use: { baseURL: `http://localhost:${ADMIN_PORT}` },
    },
  ],
  webServer: [
    ...(ONLY === "admin"
      ? []
      : [
          {
            command: `pnpm --filter @korza/seller exec vite --port ${SELLER_PORT} --strictPort --bypass-lock`,
            url: `http://localhost:${SELLER_PORT}/login`,
            reuseExistingServer: false,
            env: FAKE_SUPABASE_ENV,
            timeout: 120_000,
          },
        ]),
    ...(ONLY === "seller"
      ? []
      : [
          {
            command: `pnpm --filter @korza/admin exec vite --port ${ADMIN_PORT} --strictPort --bypass-lock`,
            url: `http://localhost:${ADMIN_PORT}/login`,
            reuseExistingServer: false,
            // VITE_SELLER_URL: the seller app's address that the invitation message on /sellers/new carries (fake, never opened)
            env: { ...FAKE_SUPABASE_ENV, VITE_SELLER_URL: "http://seller.example.test" },
            timeout: 120_000,
          },
        ]),
  ],
});
