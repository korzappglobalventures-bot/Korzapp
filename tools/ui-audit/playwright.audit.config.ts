import { defineConfig } from "@playwright/test";

// UI audit capture (tools/ui-audit/ENGINE-PLAN.md). One Playwright project per app. Seller and admin run on their
// own Vite dev servers against the MOCKED backend (tests/e2e/helpers/mock-backend.ts: fake Supabase address, no
// database). The storefront runs a production build (`next start`) against hosted dev, read only.
//
//   node tools/ui-audit/run.mjs --apps seller,admin,storefront [--only id1,id2] [--run name]
//
// Ports are their own (3600, 5374, 5375) so an audit never shares a server or a result folder with a test run.
const AUDIT_APPS = (process.env["AUDIT_APPS"] ?? "storefront,seller,admin").split(",");
const FAKE_SUPABASE_ENV = {
  VITE_SUPABASE_URL: "http://127.0.0.1:54321",
  VITE_SUPABASE_PUBLISHABLE_KEY: "e2e-fake-publishable-key",
};
const PORT = {
  storefront: Number(process.env["AUDIT_STOREFRONT_PORT"] ?? 3600),
  seller: Number(process.env["AUDIT_SELLER_PORT"] ?? 5374),
  admin: Number(process.env["AUDIT_ADMIN_PORT"] ?? 5375),
};

export default defineConfig({
  testDir: ".",
  testMatch: ["capture.spec.ts", "signin.setup.ts"],
  fullyParallel: true,
  workers: Number(process.env["AUDIT_WORKERS"] ?? 3),
  timeout: 120_000,
  reporter: [["line"]],
  outputDir: `../../test-results/ui-audit`,
  use: { browserName: "chromium", trace: "off" },
  projects: [
    ...(AUDIT_APPS.includes("storefront")
      ? [
          {
            name: "storefront-signin",
            testMatch: "signin.setup.ts",
            use: { baseURL: `http://localhost:${PORT.storefront}` },
          },
        ]
      : []),
    ...AUDIT_APPS.map((app) => ({
      name: app,
      testMatch: "capture.spec.ts",
      use: { baseURL: `http://localhost:${PORT[app as keyof typeof PORT]}` },
      ...(app === "storefront" ? { dependencies: ["storefront-signin"] } : {}),
    })),
  ],
  webServer: [
    ...(AUDIT_APPS.includes("storefront")
      ? [
          {
            command: `pnpm --filter @korza/storefront exec next start -p ${PORT.storefront}`,
            url: `http://localhost:${PORT.storefront}/`,
            reuseExistingServer: false,
            timeout: 120_000,
          },
        ]
      : []),
    ...(AUDIT_APPS.includes("seller")
      ? [
          {
            command: `pnpm --filter @korza/seller exec vite --port ${PORT.seller} --strictPort --bypass-lock`,
            url: `http://localhost:${PORT.seller}/login`,
            reuseExistingServer: false,
            env: FAKE_SUPABASE_ENV,
            timeout: 120_000,
          },
        ]
      : []),
    ...(AUDIT_APPS.includes("admin")
      ? [
          {
            command: `pnpm --filter @korza/admin exec vite --port ${PORT.admin} --strictPort --bypass-lock`,
            url: `http://localhost:${PORT.admin}/login`,
            reuseExistingServer: false,
            env: FAKE_SUPABASE_ENV,
            timeout: 120_000,
          },
        ]
      : []),
  ],
});
