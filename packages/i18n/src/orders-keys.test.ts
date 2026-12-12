import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { catalogues } from "./index";

// Guard: the `orders` namespace is shared by storefront, seller and admin. Every literal key the
// seller/admin order views ask for must exist in en and hi, and the seller/admin/status/
// paymentMethod subtrees must stay identical across locales. Regex over source is deliberate:
// simple, and it fails loudly if someone renames a key in the JSON without touching the views.

type Tree = { [key: string]: string | Tree };

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function listSources(path: string): string[] {
  const abs = join(root, path);
  if (statSync(abs).isFile()) return [abs];
  return readdirSync(abs, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => join(abs, f));
}

const SOURCES = [
  "apps/seller/src/features/orders",
  "apps/seller/src/routes/_authed/orders.index.tsx",
  "apps/seller/src/routes/_authed/orders.$shipmentId.tsx",
  "apps/seller/src/routes/_authed/index.tsx",
  "apps/admin/src/features/orders",
  "apps/admin/src/routes/_authed/orders.index.tsx",
  "apps/admin/src/routes/_authed/orders.$orderId.tsx",
  "apps/admin/src/features/dashboard",
].flatMap(listSources);

/** Literal keys passed to any translator variable bound to useTranslations("orders"). */
function ordersKeys(source: string): string[] {
  const vars = [...source.matchAll(/\b(\w+)\s*=\s*useTranslations\(\s*"orders"\s*\)/g)].map(
    (m) => m[1],
  );
  const keys: string[] = [];
  for (const v of vars) {
    for (const m of source.matchAll(new RegExp(`\\b${v}\\(\\s*"([^"]+)"`, "g"))) keys.push(m[1]!);
  }
  return keys;
}

const get = (tree: Tree, path: string): unknown =>
  path
    .split(".")
    .reduce<unknown>((n, k) => (n && typeof n === "object" ? (n as Tree)[k] : undefined), tree);

function leafPaths(tree: Tree, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([k, v]) =>
    typeof v === "string" ? [`${prefix}${k}`] : leafPaths(v, `${prefix}${k}.`),
  );
}

// Values from supabase/migrations/0011_oms_core.sql CHECK constraints and the seller/admin
// delivery modes. Update together with the migration.
const SHIPMENT_STATUSES = [
  "pending_payment",
  "payment_failed",
  "confirmed",
  "seller_accepted",
  "in_production",
  "ready",
  "packed",
  "out_for_delivery",
  "partner_booked",
  "partner_assigned",
  "partner_unavailable",
  "mode_changed",
  "ready_for_pickup",
  "picked_up_by_customer",
  "pickup_expired",
  "ready_to_ship",
  "picked_up",
  "in_transit",
  "delivered",
  "delivery_failed",
  "returned_to_seller",
  "rto_initiated",
  "rto_in_transit",
  "rto_received",
  "rto_delivered",
  "cancelled",
  "capacity_rejected",
  "lost_in_transit",
  "damaged_in_transit",
  "delivered_disputed",
  "settlement_eligible",
];
const ORDER_STATUSES = [
  "pending_payment",
  "payment_failed",
  "payment_expired",
  "confirmed",
  "cancelled",
  "cancelled_late_capture",
  "closed",
];
const DELIVERY_MODES = ["SELF", "HYPERLOCAL", "PICKUP", "COURIER"];
const PAYMENT_METHODS = ["cod", "prepaid"];
// Seller lifecycle states (DBSCHEMA C-40, migration 0046) and catalog.product.status
// (apps/seller/src/features/products/filters.ts PRODUCT_STATUSES), both used by the admin
// dashboard's combined waiting queue (status.seller.* / status.product.*).
const SELLER_STATUSES = [
  "applied",
  "kyc_pending",
  "kyc_info_needed",
  "approved",
  "live",
  "warned",
  "on_hold",
  "rejected",
  "suspended",
  "closed",
];
const PRODUCT_STATUSES = ["draft", "in_review", "published", "paused", "rejected", "archived"];

const dynamicKeys = [
  ...SHIPMENT_STATUSES.map((s) => `status.shipment.${s}`),
  ...ORDER_STATUSES.map((s) => `status.order.${s}`),
  ...DELIVERY_MODES.map((m) => `seller.deliveryMode.${m}`),
  ...PAYMENT_METHODS.map((m) => `paymentMethod.${m}`),
  ...SELLER_STATUSES.map((s) => `status.seller.${s}`),
  ...PRODUCT_STATUSES.map((s) => `status.product.${s}`),
];

const literalKeys = [
  ...new Set(SOURCES.flatMap((f) => ordersKeys(readFileSync(f, "utf8")))),
].sort();

describe("orders namespace used by seller and admin", () => {
  it("scans real source files and finds keys", () => {
    expect(SOURCES.length).toBeGreaterThan(10);
    expect(literalKeys).toContain("seller.title");
    expect(literalKeys).toContain("admin.readOnly");
  });

  it.each(["en", "hi"] as const)("%s defines every key the views use", (locale) => {
    const tree = (catalogues[locale] as unknown as { orders: Tree }).orders;
    const missing = [...literalKeys, ...dynamicKeys].filter(
      (k) => typeof get(tree, k) !== "string",
    );
    expect(missing).toEqual([]);
  });

  it("hi has the same keys as en in seller, admin, status and paymentMethod", () => {
    const en = (catalogues.en as unknown as { orders: Tree }).orders;
    const hi = (catalogues.hi as unknown as { orders: Tree }).orders;
    for (const part of ["seller", "admin", "status", "paymentMethod", "pager"]) {
      expect(leafPaths(hi[part] as Tree).sort(), part).toEqual(leafPaths(en[part] as Tree).sort());
    }
  });
});
