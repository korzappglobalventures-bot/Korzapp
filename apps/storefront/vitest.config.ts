import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Pure-helper tests only (URL parsing, cursor trail, money conversion). No DOM, no network.
export default defineConfig({
  // The home sections are .tsx: compile JSX with the automatic runtime (tsconfig keeps "preserve" for Next).
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: {
      // Next's bundler resolves this to the package's own no-op for a server bundle; Vitest has no
      // "react-server" condition, so without this alias it hits the package's throwing default export.
      "server-only": fileURLToPath(new URL("./node_modules/server-only/empty.js", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
