// Enforces 05-system-design.md section 3 (boundaries) and section 34. Not yet run: dependency-cruiser is not installed
// until repo scaffold task P0-16 (PHASES.md). Verify on first run and tune the baseline.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    { name: "no-circular", severity: "error", from: {}, to: { circular: true } },
    {
      name: "apps-do-not-import-apps",
      comment: "Apps share code only through packages/*.",
      severity: "error",
      from: { path: "^apps/([^/]+)/" },
      to: { path: "^apps/", pathNot: "^apps/$1/" },
    },
    {
      name: "packages-do-not-import-apps",
      severity: "error",
      from: { path: "^packages/" },
      to: { path: "^apps/" },
    },
    {
      name: "worker-module-only-via-index",
      comment: "A worker module is imported only through its index.ts (05 section 3).",
      severity: "error",
      from: { path: "^apps/worker/src/([^/]+)/" },
      to: {
        path: "^apps/worker/src/[^/]+/",
        pathNot: [
          "^apps/worker/src/$1/",
          "^apps/worker/src/[^/]+/index\\.ts$",
          "^apps/worker/src/core/",
        ],
      },
    },
    {
      name: "adapters-not-from-clients",
      comment: "Browser apps never import provider adapters (secrets, server only).",
      severity: "error",
      from: { path: "^apps/(storefront|seller|admin|customer-app)/" },
      to: { path: "^packages/adapters/" },
    },
    {
      name: "no-hand-edit-generated",
      comment: "Generated folders are written only by scripts/codegen.",
      severity: "warn",
      from: { path: "^packages/db-types/" },
      to: { path: "^apps/" },
    },
  ],
  options: {
    tsConfig: { fileName: "tsconfig.base.json" },
    doNotFollow: { path: "node_modules" },
    exclude: { path: "(^|/)(dist|\\.next|\\.turbo)/" },
  },
};
