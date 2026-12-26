import { test } from "@playwright/test";
import { checkScreen, SELLER_VIEWPORT, type ScreenCase } from "./helpers/a11y-signed-in";
import { delivery, pickup, store } from "./helpers/fixtures-account";
import { sellerBase } from "./helpers/fixtures-seller";
import { detailFixtures, PRODUCT_ID, SKU_ID, sku } from "./helpers/fixtures-products";
import { DELIVERY_STATES, orderDetail, SHIPMENT_ID } from "./helpers/fixtures-seller-orders-money";
import { failWith, never } from "./helpers/mock-backend";
import { gateToCore } from "./helpers/core-set";
import { registerAuditCapture } from "./helpers/audit-capture";

// UI audit: no-op unless AUDIT_RUN is set (tools/ui-audit).
registerAuditCapture();

// Core set only by default (helpers/core-set.ts); E2E_SIGNED_IN_FULL=1 runs every case.
gateToCore(["seller performance (en, phone)", "seller holiday running (en, phone)"]);

// Wave 3 lane 3B seller screens (migrations 0230 to 0237), against the MOCKED backend. Every case runs in English and
// Hindi, on a phone and wide.

const WIDE = { width: 1280, height: 900 };

const SCREENS: ScreenCase[] = [
  // ---------------------------------------------------------------- performance
  { name: "performance", path: "/performance", fixtures: { ...sellerBase }, targetExempt: [] },
  {
    name: "performance (nothing yet)",
    path: "/performance",
    fixtures: {
      ...sellerBase,
      seller_performance: {
        window_days: 30,
        from_day: "2026-11-25",
        to_day: "2026-12-24",
        orders: 0,
        delivered: 0,
        cancelled: 0,
        returns: 0,
        on_time: { available: false, delivered_with_promise: 0, on_time: null },
        reviews: { count: 0, average: null },
      },
    },
    targetExempt: [],
  },
  {
    name: "performance (error)",
    path: "/performance",
    fixtures: { ...sellerBase, seller_performance: failWith(500, "boom") },
    targetExempt: [],
  },
  {
    name: "performance (loading)",
    path: "/performance",
    fixtures: { ...sellerBase, seller_performance: never() },
    targetExempt: [],
  },
  {
    name: "performance (delivery agent)",
    path: "/performance",
    fixtures: { ...sellerBase, my_seller_access: { seller_count: 1, agent_only: true } },
    targetExempt: [],
  },
  // ---------------------------------------------------------------- holiday
  {
    name: "holiday running",
    path: "/settings/delivery",
    fixtures: {
      ...sellerBase,
      get_delivery_settings: delivery(),
      get_pickup_address: pickup(),
      seller_get_holiday: {
        from_day: "2026-12-20",
        to_day: "2027-01-02",
        message: "Back after the festival",
        ended: false,
        active: true,
        upcoming: false,
        over: false,
      },
    },
    targetExempt: [],
  },
  // ---------------------------------------------------------------- pickup hours and brands
  {
    name: "store with pickup hours and brands",
    path: "/settings/store",
    fixtures: {
      ...sellerBase,
      get_my_store: store(),
      seller_get_pickup_hours: { hours: { mon: "10am to 6pm", tue: "10am to 6pm", sun: "Closed" } },
      seller_my_brands: [
        {
          id: "00000000-0000-4000-8000-000000000b01",
          name: "Kota Looms",
          verified: false,
          products: 2,
        },
        {
          id: "00000000-0000-4000-8000-000000000b02",
          name: "Blue Pot",
          verified: true,
          products: 1,
        },
      ],
    },
    targetExempt: [],
  },
  // ---------------------------------------------------------------- expected delivery window
  {
    name: "order out for delivery with a window",
    path: `/orders/${SHIPMENT_ID}`,
    fixtures: {
      ...sellerBase,
      get_seller_order: orderDetail("out_for_delivery"),
      seller_shipment_actions: DELIVERY_STATES["outForDelivery"],
      seller_get_delivery_eta: {
        shipment_id: SHIPMENT_ID,
        eta: { from: "2026-12-24T11:30:00Z", to: "2026-12-24T13:30:00Z" },
      },
    },
    targetExempt: [],
  },
  // ---------------------------------------------------------------- product: capacity, stock rule, cost
  {
    name: "product with capacity, stock rule and cost",
    path: `/products/${PRODUCT_ID}`,
    fixtures: {
      ...detailFixtures(
        { skus: [sku({ stock_type: "made_to_order", lead_time_days: 3 })] },
        {
          seller_get_product_capacity: {
            product_id: PRODUCT_ID,
            daily_capacity: 5,
            ordered_today: 2,
          },
          seller_get_stock_rule: {
            product_id: PRODUCT_ID,
            pause_at_zero: true,
            auto_paused: false,
          },
          seller_get_sku_costs: {
            product_id: PRODUCT_ID,
            items: [{ sku_id: SKU_ID, cost_paise: 50000 }],
          },
        },
      ),
    },
    targetExempt: [],
  },
];

for (const lang of ["en", "hi"] as const) {
  for (const [vp, viewport] of [
    ["phone", SELLER_VIEWPORT],
    ["wide", WIDE],
  ] as const) {
    for (const c of SCREENS) {
      test(`seller ${c.name} (${lang}, ${vp})`, async ({ page }) => {
        await checkScreen(page, { app: "seller", lang, viewport }, c);
      });
    }
  }
}
