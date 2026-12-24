import { expect, test } from "@playwright/test";
import { checkScreen, SELLER_VIEWPORT, type ScreenCase } from "./helpers/a11y-signed-in";
import { sellerBase } from "./helpers/fixtures-seller";
import {
  DELIVERY_STATES,
  order,
  orderDetail,
  ordersEmpty,
  SHIPMENT_ID,
} from "./helpers/fixtures-seller-orders-money";
import { failWith, never } from "./helpers/mock-backend";
import { gateToCore } from "./helpers/core-set";
import { registerAuditCapture } from "./helpers/audit-capture";

// UI audit: no-op unless AUDIT_RUN is set (tools/ui-audit).
registerAuditCapture();

// Core set only by default (helpers/core-set.ts); E2E_SIGNED_IN_FULL=1 runs every case.
gateToCore([
  "seller deliveries list (en, phone)",
  "seller delivery drop, code pad (en, phone)",
  "seller delivery drop, code pad (hi, phone)",
  "seller coupon new, only some products (en, phone)",
]);

// Wave 2 seller ops: delivery mode (/deliveries, MISSING.md 8) and the coupon scope picker (MISSING.md 9), against the
// MOCKED backend (tests/e2e/helpers/mock-backend.ts). Every case runs in English and Hindi, on a phone and wide.

const WIDE = { width: 1280, height: 900 };
const DROP = `/deliveries/${SHIPMENT_ID}`;

/** seller_orders answered per status: the three delivery-mode groups read separately. */
const dropsByStatus = (by: Record<string, unknown[]>) => (args: Record<string, unknown>) => {
  const items = by[String(args["p_status"])] ?? [];
  return { total: items.length, limit: 20, offset: 0, items };
};

const dropBase = (status: string, a: unknown) => ({
  ...sellerBase,
  get_seller_order: orderDetail(status),
  seller_shipment_actions: a,
});

const pressCode = async (page: import("@playwright/test").Page, digits: string) => {
  for (const d of digits) await page.locator("[data-code-keypad] button", { hasText: d }).click();
};

const SCREENS: ScreenCase[] = [
  // ---------------------------------------------------------------- delivery mode list
  {
    name: "deliveries list",
    path: "/deliveries",
    fixtures: {
      ...sellerBase,
      seller_orders: dropsByStatus({
        out_for_delivery: [order(1, "out_for_delivery"), order(4, "out_for_delivery")],
        delivery_failed: [order(3, "delivery_failed")],
        packed: [order(2, "packed")],
      }),
    },
  },
  {
    name: "deliveries list empty",
    path: "/deliveries",
    fixtures: { ...sellerBase, seller_orders: ordersEmpty },
  },
  {
    name: "deliveries list error",
    path: "/deliveries",
    fixtures: { ...sellerBase, seller_orders: failWith(500, "boom") },
  },
  {
    name: "deliveries list loading",
    path: "/deliveries",
    fixtures: { ...sellerBase, seller_orders: never().fixture },
    headingNote: "the list heading is drawn at once; the groups wait",
  },

  // ---------------------------------------------------------------- one drop
  {
    name: "delivery drop, code pad",
    path: DROP,
    fixtures: dropBase("out_for_delivery", DELIVERY_STATES["outForDelivery"]),
  },
  {
    name: "delivery drop, wrong code",
    path: DROP,
    fixtures: {
      ...dropBase("out_for_delivery", DELIVERY_STATES["outForDelivery"]),
      seller_confirm_delivery: { ok: false, error: "code_invalid", attempts_left: 1 },
    },
    act: async (page) => {
      await pressCode(page, "999999");
      await page.locator("form button[type=submit]").click();
      await expect(page.locator("[aria-invalid=true]")).toBeVisible();
    },
  },
  {
    name: "delivery drop, short code",
    path: DROP,
    fixtures: dropBase("out_for_delivery", DELIVERY_STATES["outForDelivery"]),
    act: async (page) => {
      await pressCode(page, "12");
      await page.locator("form button[type=submit]").click();
      await expect(page.locator("[aria-invalid=true]")).toBeFocused();
    },
  },
  {
    name: "delivery drop, locked",
    path: DROP,
    fixtures: dropBase("out_for_delivery", DELIVERY_STATES["locked"]),
  },
  {
    name: "delivery drop, could not deliver form",
    path: DROP,
    fixtures: dropBase("out_for_delivery", DELIVERY_STATES["outForDelivery"]),
    act: async (page) => {
      // the outline button below the code form opens the reason form and hides the pad
      await page.locator("main button.border").last().click();
      await expect(page.locator("textarea")).toBeVisible();
      await expect(page.locator("[data-code-keypad]")).toHaveCount(0);
    },
  },
  {
    name: "delivery drop, packed",
    path: DROP,
    fixtures: dropBase("packed", DELIVERY_STATES["packed"]),
  },
  {
    name: "delivery drop, failed",
    path: DROP,
    fixtures: dropBase("delivery_failed", DELIVERY_STATES["failed"]),
  },
  {
    name: "delivery drop, delivered",
    path: DROP,
    fixtures: dropBase("delivered", DELIVERY_STATES["delivered"]),
  },
  {
    name: "delivery drop, not found",
    path: DROP,
    fixtures: {
      ...sellerBase,
      get_seller_order: failWith(400, "not_found"),
      seller_shipment_actions: failWith(400, "not_found"),
    },
  },
  {
    name: "delivery drop, error",
    path: DROP,
    fixtures: {
      ...sellerBase,
      get_seller_order: failWith(500, "boom"),
      seller_shipment_actions: failWith(500, "boom"),
    },
  },

  // ---------------------------------------------------------------- coupon scope picker
  {
    name: "coupon new, only some products",
    path: "/coupons/new",
    fixtures: {
      ...sellerBase,
      list_categories: {
        categories: [
          {
            id: "00000000-0000-4000-8000-0000000000c1",
            parent_id: null,
            name: "Pottery",
            depth: 0,
          },
          { id: "00000000-0000-4000-8000-0000000000c2", parent_id: null, name: "Lamps", depth: 0 },
        ],
      },
      seller_products: {
        items: [
          {
            product_id: "00000000-0000-4000-8000-0000000000e1",
            title: "Test lamp",
            status: "published",
            listing_status: null,
            category: { id: "00000000-0000-4000-8000-0000000000c2", name: "Lamps" },
            image: null,
            sku_count: 1,
            price_min_paise: 49900,
            price_max_paise: 49900,
            stock_available: 3,
            has_made_to_order: false,
            low_stock: false,
            updated_at: "2026-12-10T10:00:00Z",
          },
        ],
        next: null,
        counts: {},
      },
    },
    act: async (page) => {
      await page.locator("input[name=coupon-scope][value=some]").check();
      await page.locator("fieldset input[type=checkbox]").first().check();
      await expect(page.locator("fieldset input[type=checkbox]:checked")).toHaveCount(1);
    },
  },
  {
    name: "coupon new, only some with nothing chosen",
    path: "/coupons/new",
    fixtures: {
      ...sellerBase,
      list_categories: { categories: [] },
      seller_products: { items: [], next: null, counts: {} },
    },
    act: async (page) => {
      await page.locator("input[name=coupon-scope][value=some]").check();
      await page.locator("form button[type=submit]").click();
      await expect(page.locator("[aria-invalid=true]").first()).toBeVisible();
    },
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

for (const lang of ["en", "hi"] as const) {
  test(`delivery mode keys are at least 64 px and the actions 56 px (${lang})`, async ({
    page,
  }) => {
    await checkScreen(
      page,
      { app: "seller", lang, viewport: SELLER_VIEWPORT },
      {
        name: "delivery drop sizes",
        path: DROP,
        fixtures: dropBase("out_for_delivery", DELIVERY_STATES["outForDelivery"]),
        act: async (p) => {
          for (const key of await p.locator("[data-code-keypad] button").all()) {
            const box = await key.boundingBox();
            expect(box!.height).toBeGreaterThanOrEqual(64);
          }
          const submit = await p.locator("form button[type=submit]").boundingBox();
          expect(submit!.height).toBeGreaterThanOrEqual(56);
          await expect(p.locator("main.theme-outdoor")).toHaveCount(1);
        },
      },
    );
  });
}
