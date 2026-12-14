import { defineConfig } from "vitest/config";

// Pure-helper tests only (URL parsing, cursor trail, money conversion). No DOM, no network.
export default defineConfig({
  // The home sections are .tsx: compile JSX with the automatic runtime (tsconfig keeps "preserve" for Next).
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
