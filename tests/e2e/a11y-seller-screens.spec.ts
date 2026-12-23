import { test } from "@playwright/test";
import { checkScreen, SELLER_VIEWPORT, type ScreenCase } from "./helpers/a11y-signed-in";
import {
  earnings,
  emptyTrend,
  ordersPage,
  orderItem,
  product,
  productsEmpty,
  sellerBase,
  trend,
} from "./helpers/fixtures-seller";
import { registerAuditCapture } from "./helpers/audit-capture";

// UI audit: no-op unless AUDIT_RUN is set (tools/ui-audit).
registerAuditCapture();

const SCREENS: ScreenCase[] = [
  {
    name: "dashboard",
    path: "/",
    fixtures: {
      ...sellerBase,
      seller_orders: ordersPage([orderItem(1)]),
      seller_products: { ...productsEmpty, items: [product(1)], counts: { published: 1 } },
      seller_earnings: earnings,
      seller_sales_trend: trend,
    },
  },
];

for (const lang of ["en", "hi"] as const) {
  for (const c of SCREENS) {
    test(`seller ${c.name} (${lang})`, async ({ page }) => {
      await checkScreen(page, { app: "seller", lang, viewport: SELLER_VIEWPORT }, c);
    });
  }
}
void emptyTrend;
