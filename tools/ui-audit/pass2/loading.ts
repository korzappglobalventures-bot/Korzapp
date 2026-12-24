// Audit pass 2: loading states, captured WHILE the reads are still open (holdLoading). Every read the screen makes
// beyond the shell is held (hold() never answers), so the skeleton is what the capture shows. The baseline's loading
// cases released their hold before the screenshot and so showed the error state instead.
import { adminBase } from "../../../tests/e2e/helpers/fixtures-admin-core";
import type { MockFixture } from "../../../tests/e2e/helpers/mock-backend";
import { sellerBase } from "../../../tests/e2e/helpers/fixtures-seller";
import type { AuditEntry } from "../manifest";
import { admin, hold, seller } from "./shared";

const ID = "00000000-0000-4000-8000-000000000101";
const held = (...names: string[]): Record<string, MockFixture> =>
  Object.fromEntries(names.map((n) => [n, hold()]));
const L = { holdLoading: true } as const;

const s = (screen: string, path: string, note: string, reads: string[]) =>
  seller(`${screen}.loading`, path, note, { ...sellerBase, ...held(...reads) }, L);
const a = (screen: string, path: string, note: string, reads: string[], extra = {}) =>
  admin(`${screen}.loading`, path, note, { ...adminBase, ...held(...reads) }, { ...L, ...extra });

export const ENTRIES: AuditEntry[] = [
  // ---------- seller ----------
  s("orders", "/orders", "Orders list while the list is loading", ["seller_orders"]),
  s("order-detail", `/orders/${ID}`, "Order detail while it is loading", ["get_seller_order"]),
  s("products", "/products", "Products list while the list is loading", ["seller_products"]),
  s("product-detail", `/products/${ID}`, "Product editor while the product is loading", [
    "seller_get_product",
    "list_categories",
  ]),
  s("payments", "/payments", "Payments while the balance and lists are loading", [
    "seller_finance_summary",
    "seller_settlement_requests",
    "seller_statement",
    "seller_cod_account",
    "seller_deposit",
    "seller_finance_activity",
  ]),
  s("earnings", "/earnings", "Earnings while they are loading", ["seller_earnings"]),
  s("support", "/support", "Support tickets while the list is loading", ["list_my_tickets"]),
  s("support-ticket", `/support/${ID}`, "Support ticket while it is loading", ["get_ticket"]),
  s("returns", "/returns", "Returns list while the list is loading", ["seller_returns"]),
  s("return-detail", `/returns/${ID}`, "Return detail while it is loading", [
    "seller_return_detail",
    "get_return_pickup",
  ]),
  s("coupons", "/coupons", "Coupons list while the list is loading", ["seller_coupon_list"]),

  // ---------- admin ----------
  a("orders", "/orders", "Orders queue while it is loading", ["admin_orders"]),
  a(
    "order-detail",
    `/orders/${ID}`,
    "Order detail sheet while it is loading",
    ["admin_order_detail"],
    {
      ready: "[role='dialog']",
    },
  ),
  a("kyc", "/kyc", "KYC queue while it is loading", ["kyc_queue"]),
  a("kyc-detail", `/kyc/${ID}`, "KYC review while it is loading", ["kyc_application"]),
  a("moderation", "/moderation", "Moderation queue while it is loading", ["moderation_queue"]),
  a("moderation-detail", `/moderation/${ID}`, "Moderation review while it is loading", [
    "moderation_product",
  ]),
  a("support", "/support", "Support queue while it is loading", [
    "support_queue",
    "support_seller_options",
  ]),
  a("support-ticket", `/support/${ID}`, "Support ticket while it is loading", ["get_ticket"]),
  a("returns", "/returns", "Returns queue while it is loading", ["admin_returns_queue"]),
  a(
    "return-detail",
    `/returns/${ID}`,
    "Return detail sheet while it is loading",
    ["admin_return_detail"],
    { ready: "[role='dialog']" },
  ),
  a("finance", "/finance", "Finance settlement queue while it is loading", [
    "admin_settlement_queue",
  ]),
  a("grievances", "/grievances", "Grievance queue while it is loading", ["grievance_queue"]),
  a(
    "grievance-detail",
    `/grievances/${ID}`,
    "Grievance detail while it is loading",
    ["grievance_detail", "grievance_queue"],
    { ready: "[role='dialog']" },
  ),
  a("sellers", "/sellers", "Seller directory while it is loading", [
    "admin_sellers_list",
    "admin_seller_funnel",
  ]),
  a("seller-detail", `/sellers/${ID}`, "Seller detail while it is loading", [
    "admin_seller_detail",
  ]),
  a("customers", "/customers", "Customer directory while it is loading", ["admin_customers_list"]),
  a("customer-detail", `/customers/${ID}`, "Customer detail while it is loading", [
    "admin_customer_detail",
  ]),
  a("trust", "/trust", "Trust cases while they are loading", ["trust_cases_list"]),
  a("trust-detail", `/trust/${ID}`, "Trust case while it is loading", ["trust_case_detail"]),
  a("delivery-exceptions", "/delivery-exceptions", "Delivery exceptions while they are loading", [
    "admin_delivery_exceptions_queue",
    "admin_courier_list",
    "admin_courier_overview",
    "admin_hl_bookings",
    "admin_hl_overview",
    "admin_hl_readiness",
    "admin_return_pickups",
  ]),
  a("reviews", "/reviews", "Review moderation while it is loading", ["review_moderation_queue"]),
  a("coupons", "/coupons", "Coupons desk while it is loading", ["coupon_list"]),
];
