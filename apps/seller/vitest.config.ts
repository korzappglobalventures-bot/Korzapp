import { defineConfig } from "vitest/config";

// Component and guard tests run in jsdom. The route-generator and Tailwind plugins from
// vite.config.ts are left out on purpose: tests import route modules directly. The Supabase env
// values are fake; every test mocks the client, so nothing reaches a network.
export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    env: {
      VITE_SUPABASE_URL: "http://localhost:54321",
      VITE_SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
    },
    restoreMocks: true,
    setupFiles: ["./src/test/setup.ts"],
  },
});
