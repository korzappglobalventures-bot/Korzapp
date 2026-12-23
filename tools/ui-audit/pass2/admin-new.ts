// Audit pass 2: admin screens the baseline did not capture (login, 2FA steps, brands, coupons, search synonyms,
// notifications). See tools/ui-audit/pass2/shared.ts. Fixture shapes follow the zod parsers in
// apps/admin/src/features/{brands,coupons,search-synonyms,notifications}/schema.ts.
import { adminBase } from "../../../tests/e2e/helpers/fixtures-admin-core";
import type { AuditEntry } from "../manifest";
import { admin, boom, forbidden } from "./shared";

const ISO = "2026-12-10T10:00:00Z";
const LATER = "2027-01-31T18:30:00Z";
const uid = (n: number, kind = 9) =>
  `00000000-0000-4000-8000-0000000${kind}${String(n).padStart(4, "0")}`;

// ---------- Brands (api.admin_brands_list, 0185) ----------
const brand = (n: number, over: Record<string, unknown> = {}) => ({
  id: uid(n, 2),
  name:
    ["Kota Doria House", "Chambal Crafts", "Hadoti Weaves", "Korzapp Basics"][n - 1] ??
    `Brand ${n}`,
  verified: false,
  owner: { kind: "seller", seller_id: uid(n, 5), display_name: `Test Seller ${n}` },
  products: 3 * n,
  live_products: 2 * n,
  other_shops: 0,
  ...over,
});
const brandPage = (items: unknown[]) => ({ items, total: items.length, next: null });

// ---------- Coupons (api.coupon_list, 0160 to 0164) ----------
const coupon = (n: number, over: Record<string, unknown> = {}) => ({
  id: uid(n, 3),
  code: `TEST${n}0`,
  title: `Test offer ${n}`,
  kind: "percent",
  value_bps: 1000,
  value_paise: null,
  max_discount_paise: 15000,
  min_order_paise: 50000,
  budget_paise: 1000000,
  used_paise: 125000,
  per_user_limit: 1,
  first_order_only: false,
  auto_apply: false,
  seller_share_bps: 0,
  funded_by: "platform",
  seller_id: null,
  created_via: "staff",
  held_by_staff: false,
  seller_name: null,
  category_ids: [],
  product_ids: [],
  valid_from: ISO,
  valid_to: LATER,
  status: "active",
  state: "active",
  missing: [],
  needs_approval: true,
  created_by_me: false,
  requested_by_me: false,
  version: 1,
  redemptions: { held: 1, applied: 12, released: 2 },
  ...over,
});
const couponRows = [
  coupon(1),
  coupon(2, {
    status: "pending_approval",
    state: "pending_approval",
    kind: "flat",
    value_bps: null,
    value_paise: 10000,
    max_discount_paise: null,
    used_paise: 0,
    redemptions: { held: 0, applied: 0, released: 0 },
  }),
  coupon(3, {
    status: "draft",
    state: "draft",
    budget_paise: null,
    used_paise: 0,
    valid_to: null,
    missing: ["budget", "valid_to"],
    created_by_me: true,
    redemptions: { held: 0, applied: 0, released: 0 },
  }),
  coupon(4, {
    status: "paused",
    state: "paused",
    created_via: "seller",
    funded_by: "seller",
    seller_share_bps: 10000,
    seller_id: uid(1, 5),
    seller_name: "Test Seller 1",
    held_by_staff: true,
  }),
  coupon(5, { status: "active", state: "expired", valid_to: ISO, used_paise: 1000000 }),
];
const couponList = (items: unknown[]) => ({
  items,
  has_more: false,
  counts:
    items.length === 0
      ? { draft: 0, pending_approval: 0, active: 0, paused: 0, expired: 0 }
      : { draft: 1, pending_approval: 1, active: 2, paused: 1, expired: 0 },
});

// ---------- Search synonyms (api.admin_synonyms_list, 0181) ----------
const synonym = (n: number, over: Record<string, unknown> = {}) => ({
  id: n,
  term: ["saree", "kurta", "tamba", "mitti"][n - 1] ?? `word${n}`,
  equivalents: [["sari", "sadi"], ["kurti"], ["copper", "taamba"], ["clay", "terracotta"]][
    n - 1
  ] ?? ["test"],
  locale: n % 2 === 0 ? "en" : "hi",
  term_key: `k${n}`,
  equivalent_keys: [`k${n}a`],
  source: n <= 2 ? "seed" : "staff",
  reviewed: n % 2 === 1,
  version: 1,
  updated_at: ISO,
  ...over,
});
const synonymPage = (items: unknown[]) => ({ items, total: items.length, next: null });

// ---------- Notifications (api.admin_notify_overview / admin_notify_jobs, 0153) ----------
const overview = (busy: boolean) => ({
  window: "24h",
  queue: busy
    ? { queued: 4, sending: 1, overdue: 1, oldest_wait_seconds: 340 }
    : { queued: 0, sending: 0, overdue: 0, oldest_wait_seconds: 0 },
  gates: {
    send_enabled: busy,
    kill_switch_on: false,
    marketing_off: true,
    providers: busy ? { sms: "sandbox", whatsapp: "sandbox", email: null } : {},
  },
  jobs: busy ? { sent: 120, dead: 3, suppressed: 7, queued: 4, sending: 1 } : {},
  dead: { count: busy ? 3 : 0 },
  suppressed_by_reason: busy
    ? [
        { reason: "opted_out", count: 4 },
        { reason: "no_contact", count: 2 },
        { reason: null, count: 1 },
      ]
    : [],
  by_template: busy
    ? [
        { template: "order_placed", channel: "sms", sent: 60, failed: 1, suppressed: 2 },
        { template: "order_dispatched", channel: "whatsapp", sent: 40, failed: 2, suppressed: 3 },
        { template: "otp_login", channel: "sms", sent: 20, failed: 0, suppressed: 2 },
      ]
    : [],
});
const job = (n: number, over: Record<string, unknown> = {}) => ({
  id: n,
  created_at: ISO,
  template: "order_dispatched",
  channel: n % 2 === 0 ? "sms" : "whatsapp",
  category: "transactional",
  event_type: "shipment.dispatched",
  status: "dead",
  attempts: 5,
  failure_code: "provider_timeout",
  reason: null,
  run_after: null,
  fallback: n === 2,
  recipient: `user ...00${n}1`,
  ...over,
});
const jobsPage = (items: unknown[]) => ({ items, next: null });

export const ENTRIES: AuditEntry[] = [
  // ---------- Sign-in and 2FA ----------
  admin(
    "login.signed-out",
    "/login",
    "Login: phone number form, signed out.",
    {},
    { signedOut: true },
  ),
  admin(
    "mfa.verify",
    "/mfa/verify",
    "2FA verify: returning admin at AAL1 with a verified authenticator asked for the 6-digit code.",
    { ...adminBase },
    { aal: "aal1" },
  ),
  admin(
    "mfa.enroll-redirects",
    "/mfa/enroll",
    "2FA enroll URL: the mock session always holds a verified TOTP factor, so the route guard sends the user to " +
      "/mfa/verify (correct behaviour). The QR enrolment step itself cannot be drawn with the shared mock backend.",
    { ...adminBase },
    { aal: "aal1" },
  ),

  // ---------- Brands ----------
  admin("brands.list", "/brands", "Brands: waiting-for-check list with four rows.", {
    ...adminBase,
    admin_brands_list: brandPage([
      brand(1),
      brand(2, { other_shops: 2 }),
      brand(3),
      brand(4, { owner: { kind: "platform" }, verified: true }),
    ]),
  }),
  admin("brands.empty", "/brands", "Brands: nothing waiting for a check.", {
    ...adminBase,
    admin_brands_list: brandPage([]),
  }),
  admin("brands.error", "/brands", "Brands: the list read failed.", {
    ...adminBase,
    admin_brands_list: boom,
  }),
  admin("brands.forbidden", "/brands", "Brands: the server refuses the list (no catalog.govern).", {
    ...adminBase,
    admin_brands_list: forbidden,
  }),

  // ---------- Coupons ----------
  admin("coupons.list", "/coupons", "Coupons: all tab, five coupons in different states.", {
    ...adminBase,
    coupon_list: couponList(couponRows),
  }),
  admin("coupons.empty", "/coupons", "Coupons: no coupon exists yet.", {
    ...adminBase,
    coupon_list: couponList([]),
  }),
  admin("coupons.error", "/coupons", "Coupons: the list read failed.", {
    ...adminBase,
    coupon_list: boom,
  }),
  admin("coupons.forbidden", "/coupons", "Coupons: the server refuses the list.", {
    ...adminBase,
    coupon_list: forbidden,
  }),

  // ---------- Search synonyms ----------
  admin(
    "search-synonyms.list",
    "/search-synonyms",
    "Search synonyms: four rows, mixed languages and checks.",
    {
      ...adminBase,
      admin_synonyms_list: synonymPage([synonym(1), synonym(2), synonym(3), synonym(4)]),
    },
  ),
  admin("search-synonyms.empty", "/search-synonyms", "Search synonyms: no words match.", {
    ...adminBase,
    admin_synonyms_list: synonymPage([]),
  }),
  admin("search-synonyms.error", "/search-synonyms", "Search synonyms: the list read failed.", {
    ...adminBase,
    admin_synonyms_list: boom,
  }),
  admin(
    "search-synonyms.forbidden",
    "/search-synonyms",
    "Search synonyms: the server refuses the list (no search.synonyms.manage).",
    { ...adminBase, admin_synonyms_list: forbidden },
  ),

  // ---------- Notifications ----------
  admin(
    "notifications.desk",
    "/notifications",
    "Notifications: overview with counts and three dead jobs.",
    {
      ...adminBase,
      admin_notify_overview: overview(true),
      admin_notify_jobs: jobsPage([
        job(1),
        job(2, { reason: "no_contact", failure_code: null }),
        job(3),
      ]),
    },
  ),
  admin("notifications.empty", "/notifications", "Notifications: nothing sent, no dead jobs.", {
    ...adminBase,
    admin_notify_overview: overview(false),
    admin_notify_jobs: jobsPage([]),
  }),
  admin("notifications.error", "/notifications", "Notifications: the overview read failed.", {
    ...adminBase,
    admin_notify_overview: boom,
  }),
  admin(
    "notifications.forbidden",
    "/notifications",
    "Notifications: the server refuses the overview (no notifications.view).",
    { ...adminBase, admin_notify_overview: forbidden },
  ),
];
