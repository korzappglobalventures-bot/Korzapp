// @ts-check
// Root ESLint flat config (ESLint 9, flat config format). Required for lint-staged
// (see lint-staged.config.js) to run on any staged .ts/.tsx/.js/.jsx file.
//
// This is a repo-wide baseline only. apps/storefront should additionally layer
// `eslint-config-next` (already installed) once it has real source files — Next.js's
// flat-config preset needs FlatCompat and is easiest to add per-app at that point.
// Not yet wired: Next.js-specific rules, Storybook, Playwright test globals.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/.turbo/**",
      "**/.husky/**",
      "**/coverage/**",
      "packages/db-types/src/**", // generated, never hand-edited (docs/RULES.md section 13)
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  jsxA11y.flatConfigs.recommended,
  {
    files: ["**/*.{js,jsx,mjs,cjs,ts,tsx}"],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      // Warn, don't block, until real modules exist to tune these per docs/RULES.md.
      "@typescript-eslint/no-unused-vars": "warn",
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
);
