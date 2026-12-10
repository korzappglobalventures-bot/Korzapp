// Runs on staged files only, via .husky/pre-commit. See docs/RULES.md section 13
// (never skip hooks) and docs/DEPENDENCIES.md. Scoped broadly now since apps/packages
// hold no source yet; narrow per-workspace if a task ever needs app-specific lint rules.
import { defineConfig } from "lint-staged/config";

// Windows limits a command line to ~8k characters, so a commit touching 100+ files made
// `eslint --fix <every file>` fail with "The command line is too long". Run each tool over
// the staged files in small batches instead (one command per batch).
const BATCH = 25;
const quote = (file) => `"${file}"`;
const inBatches = (tool) => (files) => {
  const commands = [];
  for (let i = 0; i < files.length; i += BATCH) {
    commands.push(
      `${tool} ${files
        .slice(i, i + BATCH)
        .map(quote)
        .join(" ")}`,
    );
  }
  return commands;
};

export default defineConfig({
  "*.{ts,tsx,js,jsx,mjs,cjs}": [inBatches("eslint --fix"), inBatches("prettier --write")],
  "*.{json,md,mdx,yml,yaml,css}": inBatches("prettier --write"),
  // *.sql is intentionally not formatted here: Prettier has no built-in SQL parser.
  // Add prettier-plugin-sql (or sql-formatter) before enabling this, per docs/DBSCHEMA.md
  // section 2 migration conventions.
});
