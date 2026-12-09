// Runs on staged files only, via .husky/pre-commit. See docs/RULES.md section 13
// (never skip hooks) and docs/DEPENDENCIES.md. Scoped broadly now since apps/packages
// hold no source yet; narrow per-workspace if a task ever needs app-specific lint rules.
import { defineConfig } from "lint-staged/config";

export default defineConfig({
  "*.{ts,tsx,js,jsx,mjs,cjs}": ["eslint --fix", "prettier --write"],
  "*.{json,md,mdx,yml,yaml,css}": "prettier --write",
  // *.sql is intentionally not formatted here: Prettier has no built-in SQL parser.
  // Add prettier-plugin-sql (or sql-formatter) before enabling this, per docs/DBSCHEMA.md
  // section 2 migration conventions.
});
