import { test } from "@playwright/test";
import { checkScreen, SELLER_VIEWPORT, type Env, type ScreenCase } from "./helpers/a11y-signed-in";
import { sellerBase } from "./helpers/fixtures-account";
import { failWith } from "./helpers/mock-backend";
import { registerAuditCapture } from "./helpers/audit-capture";

// UI audit: no-op unless AUDIT_RUN is set (tools/ui-audit).
registerAuditCapture();

// Wave 3, lane 3D: the seller's read-only licence checklist (/settings/licences), English and Hindi at 360 px.

const row = (over: Record<string, unknown> = {}) => ({
  code: "fssai",
  name: "FSSAI",
  required: true,
  required_count: 2,
  categories: ["Food"],
  status: "missing",
  number: null,
  expires_on: null,
  entered_at: null,
  verified_at: null,
  ...over,
});

const env = (lang: "en" | "hi"): Env => ({ app: "seller", lang, viewport: SELLER_VIEWPORT });

const cases: ScreenCase[] = [
  {
    name: "licences list",
    path: "/settings/licences",
    fixtures: {
      ...sellerBase,
      seller_my_licences: {
        checklist: [
          row(),
          row({
            code: "bis",
            name: "BIS",
            status: "verified",
            number: "R-123",
            verified_at: "2026-12-01T10:00:00Z",
          }),
          row({
            code: "toys",
            name: "Toys",
            status: "expired",
            number: "T-9",
            expires_on: "2026-11-30",
          }),
          row({ code: "x", name: "Other", required: false, status: "unverified", number: "A1" }),
        ],
      },
    },
  },
  {
    name: "licences empty",
    path: "/settings/licences",
    fixtures: { ...sellerBase, seller_my_licences: { checklist: [] } },
  },
  {
    name: "licences error",
    path: "/settings/licences",
    fixtures: { ...sellerBase, seller_my_licences: failWith(500, "boom") },
    allowUnmocked: [],
  },
];

for (const lang of ["en", "hi"] as const) {
  test.describe(`seller licences (${lang})`, () => {
    for (const c of cases) {
      test(c.name, async ({ page }) => {
        await checkScreen(page, env(lang), c);
      });
    }
  });
}
