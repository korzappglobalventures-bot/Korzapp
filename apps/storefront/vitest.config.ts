import { defineConfig } from "vitest/config";

// Pure-helper tests only (URL parsing, cursor trail, money conversion). No DOM, no network.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
