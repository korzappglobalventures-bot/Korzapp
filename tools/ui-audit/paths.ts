import { resolve } from "node:path";

// Shared paths. Playwright runs from the repo root (tools/ has no package.json, so no import.meta here).
export const AUDIT_OUT = resolve("tools", "ui-audit", "out");
/** The signed-in hosted-dev test customer, saved by signin.setup.ts for storefront captures marked `customer`. */
export const CUSTOMER_STATE = resolve(AUDIT_OUT, ".customer-state.json");
