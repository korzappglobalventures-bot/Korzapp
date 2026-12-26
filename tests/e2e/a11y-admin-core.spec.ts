import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  ADMIN_VIEWPORTS,
  checkScreen,
  expectDialogBehaviour,
  focusRingProblems,
  settle,
  smallTargets,
  type ScreenCase,
} from "./helpers/a11y-signed-in";
import {
  ORDER_A,
  PRODUCT_A,
  SELLER_A,
  adminBase,
  adminOrders,
  codAccounts,
  complianceReads,
  customersReads,
  depositQueue,
  emptyOpsTrend,
  feesReads,
  financeAudit,
  flagsReads,
  funnel,
  sellerDetail,
  sellerFinance,
  sellersPage,
  settlement,
  settlementQueue,
  kycQueue,
  kycReview,
  modProduct,
  modQueue,
  opsTrend,
  orderDetail,
} from "./helpers/fixtures-admin-core";
import AxeBuilder from "@axe-core/playwright";
import { failWith, installMockBackend, never, type MockFixture } from "./helpers/mock-backend";
import { gateToCore } from "./helpers/core-set";
import { registerAuditCapture } from "./helpers/audit-capture";

// UI audit: no-op unless AUDIT_RUN is set (tools/ui-audit).
registerAuditCapture();

// Core set only by default (helpers/core-set.ts); E2E_SIGNED_IN_FULL=1 runs every case.
gateToCore([
  "admin dashboard with data (laptop)",
  "admin orders list with rows (laptop)",
  "admin finance settlements pending (laptop)",
  "admin kyc review pending (laptop)",
  "admin moderation review in review (laptop)",
  "admin dialog keyboard: kyc approve confirm (laptop)",
]);

// Accessibility pass for the admin core screens against the MOCKED backend (no database). Table-driven: every
// case runs at laptop 1280x800 and tablet 768x1024 through checkScreen (axe, headings, 44 px targets, focus ring,
// no script errors, no unmocked RPC). Dialog and form cases add keyboard behaviour on top.

const base = adminBase;

// Trust and safety (0206) and Content (0207) read real RPCs now: fake answers in the shape of their zod parsers.
const trustCase = {
  id: "tc-0001",
  case_no: "TC-2026-0001",
  type: "cod_abuse",
  risk_level: "high",
  status: "flagged",
  cod_frozen: true,
  reviews_suspended: false,
  version: 2,
  opened_at: "2026-12-10T10:00:00Z",
  customer_id: "00000000-0000-4000-8000-000000010001",
  customer_name: "Test Customer",
  customer_phone: "••••••••01",
};
const trustFx = {
  ...base,
  trust_cases_list: {
    items: [trustCase],
    next: null,
    counts: { open: 0, flagged: 1, dismissed: 0 },
  },
  trust_case_detail: {
    ...trustCase,
    facts: { orders: 9, cod_orders: 7, failed_cod_deliveries: 4, returns: 1, reviews: 2 },
    history: [
      {
        kind: "opened",
        note: "Refused three orders",
        at: "2026-12-10T10:00:00Z",
        by: "Test Staff",
      },
    ],
  },
};
const contentFx = {
  ...base,
  page_list: ["terms", "privacy", "returns", "shipping", "seller_agreement", "grievance"].flatMap(
    (k) => ["en", "hi"].map((l) => ({ page_key: k, locale: l, published: null, draft: null })),
  ),
  faq_list: [],
};

// a same-origin file (a data: frame makes axe wait for a frame it cannot reach)
const SELLER_DOC_FN = { "fn:kyc-document-url": { url: "/@vite/env" } };

// catalog governance and category waves (migrations 0128, 0129): the tree and the HSN lists from the real RPC shapes
const govCategory = {
  id: "c0128000-0000-7000-8000-000000000001",
  parent_id: null,
  slug: "textiles",
  name: "Textiles",
  depth: 1,
  sort_order: 1,
  wave: 1,
  active: true,
  restricted: false,
  required_licences: ["fssai"],
  child_count: 0,
  attribute_count: 0,
  live_products: 3,
  live_sellers: 2,
};
const catalogFx = {
  ...base,
  admin_categories_list: {
    categories: [govCategory],
    licence_codes: ["bis", "cosmetics", "drug_licence", "fssai", "legal_metrology", "toys"],
    truncated: false,
  },
  admin_category_attributes: { own: [], inherited: [] },
  admin_hsn_rates: { items: [], next: null },
  admin_hsn_proposals: { items: [] },
  admin_category_detail: {
    category: govCategory,
    usage: { busy_products: 4, live_products: 3, live_sellers: 2 },
    history: [],
  },
};

const dashData = {
  ...base,
  kyc_queue: kycQueue(2),
  moderation_queue: modQueue(2),
  admin_orders: adminOrders(3),
  admin_ops_trend: opsTrend,
};

// api.admin_return_detail (migrations 0121 and 0132): a picked-up return with a refund asked for
const RETURN_ID = "c0121000-0000-7000-8000-000000000001";
const returnDetailFx = {
  return_id: RETURN_ID,
  short_code: "RT-000001",
  status: "return_picked_up",
  group: "in_progress",
  created_at: "2026-12-11T10:00:00Z",
  order_no: "KZ-AAAAAAAAA1",
  payment_method: "prepaid",
  shipment_status: "delivered",
  delivery_mode: "SELF",
  delivered_at: "2026-12-09T10:00:00Z",
  seller_name: "Shop 1",
  customer_name: "Asha Rao",
  customer_phone_masked: "********01",
  customer_choice: "pickup",
  pickup_by: null,
  customer_note: null,
  window_ends_at: "2026-12-16T10:00:00Z",
  decision_reason: null,
  can_decide: false,
  can_mark_picked_up: false,
  can_retry_refund: true,
  pickup: { at: "2026-12-12T09:00:00Z", kind: "code", gps: true },
  qc: null,
  refund: { state: "none" },
  lines: [],
  events: [],
  photos: [],
};

// api.admin_customer_detail (0127), a live account; the shape is the app's customerDetailSchema.
const customerDetailFx = {
  customer_id: "cus-0001",
  display_name: "Test Customer",
  phone_masked: "********01",
  status: "active",
  created_at: "2026-11-01T10:00:00Z",
  marketing_consent: false,
  consents: [{ purpose: "marketing", granted: false, at: "2026-11-01T10:00:00Z" }],
  default_address: { city: "Kota", state_code: "RJ" },
  counts: {
    orders: 2,
    delivered: 1,
    cancelled: 0,
    tickets_open: 1,
    grievances_open: 0,
    reviews: 1,
    wishlist: 3,
  },
  recent_orders: [
    {
      order_id: ORDER_A,
      order_no: "KZ-2026-000001",
      placed_at: "2026-12-10T10:00:00Z",
      status: "delivered",
      total_paise: 129900,
    },
  ],
  recent_tickets: [
    {
      ticket_id: "00000000-0000-4000-8000-0000000007a1",
      ticket_no: "TK-2026-0001",
      category: "order",
      status: "open",
      created_at: "2026-12-11T10:00:00Z",
    },
  ],
  erasure: { state: "none", requested_at: null, runs_at: null, completed_at: null },
};

// The trust case and the customer used to open as side sheets over their lists; since 0206 and 0127 each is
// its own page (main landmark, h1), so they are checked with checkScreen in SCREENS below.
// Detail sheets draw over their list (wave 1 T8), so the list's own reads are answered too.
const LIST_BEHIND = {
  admin_orders: adminOrders(3),
  admin_returns_queue: { items: [], counts: {}, overdue_count: 0, next: null },
  admin_return_seller_options: [],
};
const SHEET_SCREENS: ScreenCase[] = [
  {
    name: "return detail",
    path: `/returns/${RETURN_ID}`,
    fixtures: { ...base, ...LIST_BEHIND, admin_return_detail: returnDetailFx },
  },
  {
    name: "order detail",
    path: `/orders/${ORDER_A}`,
    fixtures: { ...base, ...LIST_BEHIND, admin_order_detail: orderDetail() },
  },
  {
    name: "order detail with slot and no shipments",
    path: `/orders/${ORDER_A}`,
    fixtures: {
      ...base,
      ...LIST_BEHIND,
      admin_order_detail: orderDetail({
        shipments: [],
        invoices: [],
        items: [],
        customer: { name: null, phone_e164: null },
      }),
    },
  },
  {
    name: "order detail not found",
    path: `/orders/${ORDER_A}`,
    fixtures: { ...base, ...LIST_BEHIND, admin_order_detail: failWith(404, "not_found") },
  },
  {
    name: "order detail error",
    path: `/orders/${ORDER_A}`,
    fixtures: { ...base, ...LIST_BEHIND, admin_order_detail: failWith(500, "boom") },
  },
];

const SCREENS: ScreenCase[] = [
  { name: "trust case detail", path: "/trust/tc-0001", fixtures: trustFx },
  {
    name: "customer detail",
    path: "/customers/cus-0001",
    fixtures: { ...base, admin_customer_detail: customerDetailFx },
  },
  { name: "dashboard with data", path: "/", fixtures: dashData },
  {
    name: "dashboard empty",
    path: "/",
    fixtures: { ...base, admin_orders: adminOrders(0), admin_ops_trend: emptyOpsTrend },
  },
  {
    name: "dashboard queues failing",
    path: "/",
    fixtures: {
      ...base,
      kyc_queue: failWith(500, "boom"),
      moderation_queue: failWith(500, "boom"),
      admin_orders: failWith(500, "boom"),
      admin_ops_trend: failWith(500, "boom"),
    },
  },
  {
    name: "dashboard trend 90 days",
    path: "/",
    fixtures: dashData,
    act: async (page) => {
      await page.getByRole("button", { name: /90/ }).click();
    },
  },

  // ---- KYC queue ----
  { name: "kyc queue with rows", path: "/kyc", fixtures: { ...base, kyc_queue: kycQueue(3) } },
  { name: "kyc queue empty", path: "/kyc", fixtures: { ...base, kyc_queue: kycQueue(0) } },
  {
    name: "kyc queue error",
    path: "/kyc",
    fixtures: { ...base, kyc_queue: failWith(500, "boom") },
    allowUnmocked: [],
  },

  // ---- KYC review ----
  {
    name: "kyc review pending",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, kyc_application: kycReview() },
  },
  {
    name: "kyc review missing items and agent",
    path: `/kyc/${SELLER_A}`,
    fixtures: {
      ...base,
      kyc_application: kycReview({
        missing: ["document:pan", "bank", "warehouse"],
        created_by_is_agent: true,
        bank: null,
        warehouse: null,
        documents: [],
      }),
    },
  },
  {
    name: "kyc review own application",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, kyc_application: kycReview({ own_application: true }) },
  },
  {
    name: "kyc review not pending",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, kyc_application: kycReview({ status: "approved" }) },
  },
  {
    name: "kyc review not found",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, kyc_application: failWith(404, "not_found") },
  },
  {
    name: "kyc review load error",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, kyc_application: failWith(500, "boom") },
  },
  {
    name: "kyc review document preview open",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, ...SELLER_DOC_FN, kyc_application: kycReview() },
    act: async (page) => {
      await page.getByRole("button", { name: /^View PAN/i }).click();
      await expect(page.getByRole("region", { name: /^Preview:/ })).toBeVisible();
      await expect(page.locator("iframe")).toBeVisible();
      // the framed file is a signed document, not our markup: drop the frame so axe does not wait on it
      await page.locator("iframe").evaluate((el) => el.remove());
    },
  },
  {
    name: "kyc review document preview failed",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, "fn:kyc-document-url": { nourl: true }, kyc_application: kycReview() },
    act: async (page) => {
      await page.getByRole("button", { name: /^View PAN/i }).click();
      await expect(page.getByRole("alert").first()).toBeVisible();
    },
  },
  {
    name: "kyc review reject-document form with validation error",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, kyc_application: kycReview() },
    act: async (page) => {
      await page.getByRole("button", { name: /^Reject PAN/i }).click();
      await page.getByRole("button", { name: "Reject document" }).click();
      await expect(page.getByRole("alert").first()).toBeVisible();
    },
  },
  {
    name: "kyc review decision without reason shows error",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, kyc_application: kycReview() },
    act: async (page) => {
      await page.getByRole("button", { name: "Reject application" }).click();
      await expect(page.getByRole("alert").first()).toBeVisible();
    },
  },
  {
    name: "kyc review approve confirm dialog open",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, kyc_application: kycReview() },
    act: async (page) => {
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
    },
  },
  {
    name: "kyc review ask-for-info confirm dialog open",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, kyc_application: kycReview() },
    act: async (page) => {
      await page.getByLabel(/^Reason/).fill("Please send a clearer PAN card");
      await page.getByRole("button", { name: "Ask for more information" }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
    },
  },
  {
    name: "kyc review reject confirm dialog open",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, kyc_application: kycReview() },
    act: async (page) => {
      await page.getByLabel(/^Reason/).fill("Documents do not match");
      await page.getByRole("button", { name: "Reject application" }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
    },
  },
  {
    name: "kyc review decision server error",
    path: `/kyc/${SELLER_A}`,
    fixtures: {
      ...base,
      kyc_application: kycReview(),
      review_seller: failWith(409, "stale_version"),
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Approve seller" }).click();
      await expect(page.getByRole("alert").first()).toBeVisible();
    },
  },

  // ---- moderation ----
  {
    name: "moderation queue with rows",
    path: "/moderation",
    fixtures: { ...base, moderation_queue: modQueue(3) },
  },
  {
    name: "moderation queue empty",
    path: "/moderation",
    fixtures: { ...base, moderation_queue: modQueue(0) },
  },
  {
    name: "moderation queue error",
    path: "/moderation",
    fixtures: { ...base, moderation_queue: failWith(500, "boom") },
  },
  {
    name: "moderation review in review",
    path: `/moderation/${PRODUCT_A}`,
    fixtures: { ...base, moderation_product: modProduct() },
  },
  {
    name: "moderation review own product and no photos",
    path: `/moderation/${PRODUCT_A}`,
    fixtures: { ...base, moderation_product: modProduct({ own_product: true }) },
  },
  {
    name: "moderation review not in review",
    path: `/moderation/${PRODUCT_A}`,
    fixtures: { ...base, moderation_product: modProduct({ status: "published" }) },
  },
  {
    name: "moderation review not found",
    path: `/moderation/${PRODUCT_A}`,
    fixtures: { ...base, moderation_product: failWith(404, "not_found") },
  },
  {
    name: "moderation review error",
    path: `/moderation/${PRODUCT_A}`,
    fixtures: { ...base, moderation_product: failWith(500, "boom") },
  },
  {
    name: "moderation reject without reason shows error",
    path: `/moderation/${PRODUCT_A}`,
    fixtures: { ...base, moderation_product: modProduct() },
    act: async (page) => {
      await page.getByRole("button", { name: "Reject", exact: true }).click();
      await expect(page.getByRole("alert").first()).toBeVisible();
    },
  },
  {
    name: "moderation decision saved",
    path: `/moderation/${PRODUCT_A}`,
    fixtures: {
      ...base,
      moderation_product: modProduct(),
      review_product: modProduct({ status: "published" }),
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Approve and publish" }).click();
      await expect(page.getByText("Decision saved.")).toBeVisible();
    },
  },

  // ---- orders ----
  {
    name: "orders list with rows",
    path: "/orders",
    fixtures: { ...base, admin_orders: adminOrders(4) },
  },
  {
    name: "orders list empty",
    path: "/orders",
    fixtures: { ...base, admin_orders: adminOrders(0) },
  },
  {
    name: "orders list error",
    path: "/orders",
    fixtures: { ...base, admin_orders: failWith(500, "boom") },
  },
  {
    name: "orders list filtered empty",
    path: "/orders?status=cancelled",
    fixtures: { ...base, admin_orders: adminOrders(0) },
  },
];

for (const vp of ADMIN_VIEWPORTS) {
  for (const c of SCREENS) {
    test(`admin ${c.name} (${vp.name})`, async ({ page }) => {
      await checkScreen(page, { app: "admin", lang: "en", viewport: vp }, c);
    });
  }
}

// /orders/$orderId draws only a modal side sheet (no <main>, no h1 behind it), so it gets its own check:
// the dialog is the landmark, axe + targets + focus ring + no errors still apply.
async function checkSheet(page: Page, vp: { width: number; height: number }, c: ScreenCase) {
  test.slow();
  await page.setViewportSize(vp);
  const mock = await installMockBackend(page, { fixtures: c.fixtures });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(c.path, { waitUntil: "domcontentloaded" });
  const dlg = page.getByRole("dialog").first();
  await expect(dlg).toBeVisible({ timeout: 45_000 });
  await settle(page);
  if (c.act) await c.act(page, mock);
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const known = c.known ?? [];
  expect(
    r.violations
      .filter((v) => ["serious", "critical"].includes(v.impact ?? "") && !known.includes(v.id))
      .map((v) => `${v.id} ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
    `axe on ${c.path}`,
  ).toEqual([]);
  expect(await smallTargets(page, 44, c.targetExempt ?? []), "touch targets under 44 px").toEqual(
    [],
  );
  expect(await focusRingProblems(page), "focus ring").toEqual([]);
  expect(errors).toEqual([]);
  expect(mock.unmocked.filter((n) => !(c.allowUnmocked ?? []).includes(n))).toEqual([]);
}
for (const vp of ADMIN_VIEWPORTS) {
  for (const c of SHEET_SCREENS) {
    test(`admin ${c.name} (${vp.name})`, async ({ page }) => {
      await checkSheet(page, vp, c);
    });
  }
}

// ---------- loading states: the screen is drawn while one RPC never answers (checkScreen would wait for network idle) ----------
const LOADING: {
  name: string;
  path: string;
  rpc: string;
  fixtures: Record<string, MockFixture>;
}[] = [
  {
    name: "dashboard",
    path: "/",
    rpc: "admin_orders",
    fixtures: { ...base, admin_ops_trend: opsTrend },
  },
  { name: "kyc queue", path: "/kyc", rpc: "kyc_queue", fixtures: base },
  { name: "kyc review", path: `/kyc/${SELLER_A}`, rpc: "kyc_application", fixtures: base },
  { name: "moderation queue", path: "/moderation", rpc: "moderation_queue", fixtures: base },
  {
    name: "moderation review",
    path: `/moderation/${PRODUCT_A}`,
    rpc: "moderation_product",
    fixtures: base,
  },
  { name: "orders list", path: "/orders", rpc: "admin_orders", fixtures: base },
];
for (const vp of ADMIN_VIEWPORTS) {
  for (const l of LOADING) {
    test(`admin ${l.name} loading (${vp.name})`, async ({ page }) => {
      await checkLoading(page, vp, l);
    });
  }
}
async function checkLoading(
  page: Page,
  vp: { width: number; height: number },
  l: { path: string; rpc: string; fixtures: Record<string, MockFixture> },
) {
  const gate = never();
  await page.setViewportSize(vp);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await installMockBackend(page, { fixtures: { ...l.fixtures, [l.rpc]: gate.fixture } });
  await page.goto(l.path, { waitUntil: "domcontentloaded" });
  await expect(page.locator("main").first()).toBeVisible({ timeout: 45_000 });
  await page.waitForTimeout(1500); // longer than the skeleton delay
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations
      .filter((v) => ["serious", "critical"].includes(v.impact ?? ""))
      .map((v) => `${v.id} ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
    `axe while loading ${l.path}`,
  ).toEqual([]);
  expect(errors).toEqual([]);
  gate.release();
}

// ---------- keyboard behaviour of dialogs ----------
// pages that draw only a modal sheet / dialog (no <main>, no h1 behind it)
const SHEET_PATH = /^\/(orders|returns)\/./;

async function open(
  page: Page,
  vp: { width: number; height: number },
  path: string,
  fx: Record<string, MockFixture>,
) {
  await page.setViewportSize(vp);
  const mock = await installMockBackend(page, { fixtures: fx });
  await page.goto(path, { waitUntil: "domcontentloaded" });
  const landmark = SHEET_PATH.test(path)
    ? page.getByRole("dialog").first()
    : page.getByRole("heading", { level: 1 }).first();
  await expect(landmark).toBeVisible({ timeout: 45_000 });
  await settle(page);
  return mock;
}

interface DialogCase {
  name: string;
  path: string;
  fixtures: Record<string, MockFixture>;
  prepare?: (page: Page) => Promise<void>;
  opener: (page: Page) => Locator;
  dialog: (page: Page) => Locator;
}
const DIALOGS: DialogCase[] = [
  {
    name: "kyc approve confirm",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, kyc_application: kycReview() },
    opener: (p) => p.getByRole("button", { name: "Approve", exact: true }),
    dialog: (p) => p.getByRole("alertdialog"),
  },
  {
    name: "kyc ask-for-info confirm",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, kyc_application: kycReview() },
    prepare: async (p) => void (await p.getByLabel(/^Reason/).fill("Need a clearer PAN card")),
    opener: (p) => p.getByRole("button", { name: "Ask for more information" }),
    dialog: (p) => p.getByRole("alertdialog"),
  },
  {
    name: "kyc reject confirm",
    path: `/kyc/${SELLER_A}`,
    fixtures: { ...base, kyc_application: kycReview() },
    prepare: async (p) => void (await p.getByLabel(/^Reason/).fill("Documents do not match")),
    opener: (p) => p.getByRole("button", { name: "Reject application" }),
    dialog: (p) => p.getByRole("alertdialog"),
  },
];
for (const vp of ADMIN_VIEWPORTS) {
  for (const d of DIALOGS) {
    test(`admin dialog keyboard: ${d.name} (${vp.name})`, async ({ page }) => {
      test.slow();
      await open(page, vp, d.path, d.fixtures);
      if (d.prepare) await d.prepare(page);
      await expectDialogBehaviour(page, d.opener(page), () => d.dialog(page));
    });
  }
}

// ---------- the override panel is real (0240) but hidden from a person without `orders.override` ----------
for (const vp of ADMIN_VIEWPORTS) {
  test(`admin order detail offers no override actions without the key (${vp.name})`, async ({
    page,
  }) => {
    test.slow();
    await open(page, vp, `/orders/${ORDER_A}`, { ...base, admin_order_detail: orderDetail() });
    for (const label of [
      "Force cancel",
      "Fix address",
      "Override delivery mode",
      "Override status",
    ]) {
      await expect(page.getByRole("button", { name: label, exact: true })).toHaveCount(0);
    }
  });
}

// ---------- structure: names for tables and icon-only buttons ----------
for (const vp of ADMIN_VIEWPORTS) {
  test(`admin tables have captions and header cells; buttons have names (${vp.name})`, async ({
    page,
  }) => {
    test.slow();
    for (const [path, fx] of [
      ["/kyc", { ...base, kyc_queue: kycQueue(2) }],
      ["/orders", { ...base, admin_orders: adminOrders(2) }],
    ] as const) {
      await open(page, vp, path, fx);
      const tables = page.locator("table:visible");
      expect(await tables.count(), `${path} has a visible table`).toBeGreaterThan(0);
      for (const t of await tables.all()) {
        expect(await t.locator("caption").count(), `${path} caption`).toBeGreaterThan(0);
        expect(await t.locator("th").count(), `${path} th`).toBeGreaterThan(0);
      }
      const unnamed = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("button, a[href]")]
          .filter((e) => e.offsetParent !== null || getComputedStyle(e).position === "fixed")
          .filter(
            (e) =>
              !(
                e.getAttribute("aria-label") ||
                e.getAttribute("aria-labelledby") ||
                e.textContent?.trim() ||
                e.querySelector("img[alt]:not([alt=''])")
              ),
          )
          .map((e) => e.outerHTML.slice(0, 80)),
      );
      expect(unnamed, `unnamed controls on ${path}`).toEqual([]);
    }
  });
}
void SELLER_A;

// =====================================================================================================
// Finance (/finance): five tabs. The forms are inline, not dialogs, so the checks are field names, the
// error text tied to the field, and the usual axe / target / focus checks with the form open.
// =====================================================================================================

const byStatus =
  (rows: Record<string, ReturnType<typeof settlement>[]>) => (args: Record<string, unknown>) =>
    settlementQueue(rows[String(args["p_status"])] ?? []);
const FIN = {
  ...base,
  admin_settlement_queue: byStatus({
    pending: [settlement(1, "pending"), settlement(2, "pending")],
    approved: [settlement(3, "approved")],
    processing: [settlement(4, "processing")],
  }),
  admin_cod_accounts: codAccounts,
  admin_deposit_queue: depositQueue,
  admin_seller_finance: sellerFinance,
  admin_finance_audit: financeAudit,
  // the shop picker (deposits, bank accounts, audit filter) searches shops by name
  admin_sellers_list: sellersPage(2),
};
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true }).click();
const chooseStatus = (page: Page, label: string) =>
  page
    .getByRole("group", { name: "Status" })
    .getByRole("button", { name: label, exact: true })
    .click();
/** Pick a shop by name in the finance shop picker (no typed seller id). */
const pickShop = async (page: Page, name = "Test Seller 1") => {
  await page.getByLabel(/^Shop/).fill("Test");
  await page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
};

const FINANCE: ScreenCase[] = [
  { name: "finance settlements pending", path: "/finance", fixtures: FIN },
  {
    name: "finance settlements empty",
    path: "/finance",
    fixtures: { ...FIN, admin_settlement_queue: settlementQueue([]) },
  },
  {
    name: "finance settlements error",
    path: "/finance",
    fixtures: { ...FIN, admin_settlement_queue: failWith(500, "boom") },
  },
  {
    name: "finance settlements bank change warning",
    path: "/finance",
    fixtures: {
      ...FIN,
      admin_settlement_queue: settlementQueue([
        { ...settlement(1, "pending"), bank_change_pending: true, decision_reason: "Test reason" },
      ]),
    },
  },
  {
    name: "finance settlement reject form with validation error",
    path: "/finance",
    fixtures: FIN,
    act: async (page) => {
      await page.getByRole("button", { name: "Reject", exact: true }).first().click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Reject request" }).click();
      await expect(
        page.getByText("Write the reason, at least 3 characters.").first(),
      ).toBeVisible();
    },
  },
  {
    name: "finance settlement approved: record payout form with validation error",
    path: "/finance",
    fixtures: FIN,
    act: async (page) => {
      await chooseStatus(page, "Approved");
      await page.getByRole("button", { name: "Record payout" }).click();
      await page.getByLabel(/^UTR/).fill("");
      await page.getByRole("button", { name: "Record payout" }).last().click();
      await expect(page.getByText("Enter the UTR or reference.").first()).toBeVisible();
    },
  },
  {
    name: "finance settlement approved: mark failed form",
    path: "/finance",
    fixtures: FIN,
    act: async (page) => {
      await chooseStatus(page, "Approved");
      await page.getByRole("button", { name: "Mark failed" }).click();
      await expect(page.getByRole("alertdialog").getByLabel(/^Reason/)).toBeVisible();
    },
  },
  {
    name: "finance settlement processing with payout and proof",
    path: "/finance",
    fixtures: {
      ...FIN,
      admin_settlement_queue: byStatus({
        completed: [
          {
            ...settlement(5, "completed"),
            payout: {
              method: "neft",
              utr: "UTR-TEST-1",
              transfer_date: "2026-12-09",
              has_proof: true,
              proof_path: "payouts/a/b.pdf",
            },
          },
        ],
      }),
    },
    act: async (page) => {
      await chooseStatus(page, "Completed");
      await expect(page.getByRole("button", { name: "View proof" })).toBeVisible();
    },
  },
  { name: "finance cod", path: "/finance", fixtures: FIN, act: (page) => tab(page, "COD") },
  {
    name: "finance cod empty",
    path: "/finance",
    fixtures: { ...FIN, admin_cod_accounts: { sellers: [], unreconciled: [] } },
    act: (page) => tab(page, "COD"),
  },
  {
    name: "finance cod error",
    path: "/finance",
    fixtures: { ...FIN, admin_cod_accounts: failWith(500, "boom") },
    act: (page) => tab(page, "COD"),
  },
  {
    name: "finance cod record payment form with validation error",
    path: "/finance",
    fixtures: FIN,
    act: async (page) => {
      await tab(page, "COD");
      await page.getByRole("button", { name: "Record payment" }).click();
      await page.getByRole("button", { name: "Record payment" }).last().click();
      await expect(page.getByText("Enter an amount above ₹0.").first()).toBeVisible();
    },
  },
  {
    name: "finance cod reconcile own record",
    path: "/finance",
    fixtures: {
      ...FIN,
      admin_cod_accounts: {
        ...codAccounts,
        unreconciled: [{ ...codAccounts.unreconciled[0]!, recorded_by_me: true }],
      },
    },
    act: (page) => tab(page, "COD"),
  },
  {
    name: "finance deposits",
    path: "/finance",
    fixtures: FIN,
    act: (page) => tab(page, "Deposits"),
  },
  {
    name: "finance deposits refund approve form",
    path: "/finance",
    fixtures: {
      ...FIN,
      admin_deposit_queue: {
        ...depositQueue,
        pending: [{ ...depositQueue.pending[0]!, kind: "refund" }],
      },
    },
    act: async (page) => {
      await tab(page, "Deposits");
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      await page.getByRole("button", { name: "Approve and record transfer" }).click();
      await expect(page.getByText("Enter the UTR or reference.").first()).toBeVisible();
    },
  },
  {
    name: "finance deposits empty",
    path: "/finance",
    fixtures: { ...FIN, admin_deposit_queue: { pending: [], sellers: [] } },
    act: (page) => tab(page, "Deposits"),
  },
  {
    name: "finance deposits error",
    path: "/finance",
    fixtures: { ...FIN, admin_deposit_queue: failWith(500, "boom") },
    act: (page) => tab(page, "Deposits"),
  },
  {
    name: "finance bank accounts blank",
    path: "/finance",
    fixtures: FIN,
    act: (page) => tab(page, "Bank accounts"),
  },
  {
    name: "finance bank accounts shop search",
    path: "/finance",
    fixtures: FIN,
    act: async (page) => {
      await tab(page, "Bank accounts");
      await page.getByLabel(/^Shop/).fill("Test");
      await expect(page.getByRole("button", { name: /^Test Seller 1/ })).toBeVisible();
    },
  },
  {
    name: "finance bank accounts loaded with pending account and reject form",
    path: "/finance",
    fixtures: FIN,
    act: async (page) => {
      await tab(page, "Bank accounts");
      await pickShop(page);
      await page.getByRole("button", { name: "Reject account" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Reject account" }).click();
      await expect(
        page.getByText("Write the reason, at least 3 characters.").first(),
      ).toBeVisible();
    },
  },
  {
    name: "finance bank accounts load error",
    path: "/finance",
    fixtures: { ...FIN, admin_seller_finance: failWith(404, "not_found") },
    act: async (page) => {
      await tab(page, "Bank accounts");
      await pickShop(page);
      await expect(page.getByText(/Could not load the balances of/)).toBeVisible();
    },
  },
  { name: "finance audit", path: "/finance", fixtures: FIN, act: (page) => tab(page, "Audit") },
  {
    name: "finance audit empty",
    path: "/finance",
    fixtures: { ...FIN, admin_finance_audit: { ...financeAudit, items: [] } },
    act: (page) => tab(page, "Audit"),
  },
  {
    name: "finance audit error",
    path: "/finance",
    fixtures: { ...FIN, admin_finance_audit: failWith(500, "boom") },
    act: (page) => tab(page, "Audit"),
  },
  {
    name: "finance audit filter with validation errors",
    path: "/finance",
    fixtures: FIN,
    act: async (page) => {
      await tab(page, "Audit");
      await page.getByLabel(/^From date/).fill("2026-12-10");
      await page.getByLabel(/^To date/).fill("2026-12-01");
      await page.getByRole("button", { name: "Apply filters" }).click();
      await expect(
        page.getByText("The end date must be on or after the start date.").first(),
      ).toBeVisible();
    },
  },
];

// =====================================================================================================
// Sellers directory and detail (read-only for this pass: the sellers folder belongs to another chat).
// =====================================================================================================
const SELLERS: ScreenCase[] = [
  {
    name: "sellers directory with funnel",
    path: "/sellers",
    known: ["color-contrast"], // StatusChip success tone in packages/ui (token --success): 4.31:1 (#007e57 on #e3efea), see contrast report test
    fixtures: { ...base, admin_sellers_list: sellersPage(4), admin_seller_funnel: funnel },
  },
  {
    name: "sellers directory empty",
    path: "/sellers",
    fixtures: { ...base, admin_sellers_list: sellersPage(0), admin_seller_funnel: funnel },
  },
  {
    name: "sellers directory error",
    path: "/sellers",
    fixtures: {
      ...base,
      admin_sellers_list: failWith(500, "boom"),
      admin_seller_funnel: failWith(500, "boom"),
    },
  },
  {
    name: "sellers directory search",
    path: "/sellers?q=test&status=approved&sort=name",
    known: ["color-contrast"], // same StatusChip token (4.31:1)
    fixtures: { ...base, admin_sellers_list: sellersPage(2), admin_seller_funnel: funnel },
  },
  {
    name: "seller detail",
    path: `/sellers/${SELLER_A}`,
    known: ["color-contrast"], // same StatusChip token
    fixtures: { ...base, admin_seller_detail: sellerDetail },
  },
  {
    name: "seller detail not found",
    path: `/sellers/${SELLER_A}`,
    fixtures: { ...base, admin_seller_detail: failWith(404, "not_found") },
  },
];

for (const vp of ADMIN_VIEWPORTS) {
  for (const c of [...FINANCE, ...SELLERS]) {
    test(`admin ${c.name} (${vp.name})`, async ({ page }) => {
      await checkScreen(page, { app: "admin", lang: "en", viewport: vp }, c);
    });
  }
}

// ---------- finance forms: every field has a name, an error is tied to its field and announced ----------
for (const vp of ADMIN_VIEWPORTS) {
  test(`admin finance form errors are tied to their fields and announced (${vp.name})`, async ({
    page,
  }) => {
    test.slow();
    await open(page, vp, "/finance", FIN);
    await page.getByRole("button", { name: "Reject", exact: true }).first().click();
    const dlg = page.getByRole("alertdialog");
    await dlg.getByRole("button", { name: "Reject request" }).click();
    const field = dlg.getByLabel(/^Reason/);
    await expect(field).toHaveAttribute("aria-invalid", "true");
    const describedBy = (await field.getAttribute("aria-describedby")) ?? "";
    expect(describedBy, "input points at its error").not.toBe("");
    await expect(
      page.getByRole("alert").filter({ hasText: "Write the reason, at least 3 characters." }),
    ).toBeVisible();
    const unlabeled = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("input:not([type=hidden]), select, textarea")]
        .filter((e) => e.offsetParent !== null)
        .filter(
          (e) =>
            !(
              (e as HTMLInputElement).labels?.length ||
              e.getAttribute("aria-label") ||
              e.getAttribute("aria-labelledby")
            ),
        )
        .map((e) => e.outerHTML.slice(0, 80)),
    );
    expect(unlabeled).toEqual([]);
  });
  test(`admin finance tabs: tablist with arrow-key navigation (${vp.name})`, async ({ page }) => {
    test.slow();
    await open(page, vp, "/finance", FIN);
    const tabs = page.getByRole("tab");
    // The desk opens on Settlements, which is not the first tab (Alerts sits first since slice S7). Exactly one
    // tab is selected, and it is the only tab stop.
    const selected = page.locator("[role=tab][aria-selected=true]");
    await expect(selected).toHaveCount(1);
    await expect(selected).toHaveAttribute("tabindex", "0");
    expect(await page.locator("[role=tab][tabindex='0']").count()).toBe(1);
    const names = await tabs.allTextContents();
    const at = names.indexOf((await selected.textContent()) ?? "");
    expect(at).toBeGreaterThanOrEqual(0);
    await selected.focus();
    await page.keyboard.press("ArrowRight");
    await expect(tabs.nth(at + 1)).toBeFocused();
    await expect(tabs.nth(at + 1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowLeft");
    await expect(tabs.nth(at)).toBeFocused();
    await page.keyboard.press("End");
    await expect(tabs.last()).toBeFocused();
    await page.keyboard.press("Home");
    await expect(tabs.first()).toBeFocused();
  });
}

// =====================================================================================================
// Smaller routes, one default-state check each (compliance, customers, fees and flags read real RPCs now, answered
// by the *Reads fixtures); /audit reads two RPCs, so it gets data, empty and error.
// =====================================================================================================
const auditRow = (n: number) => ({
  id: n,
  at: "2026-12-10T10:00:00Z",
  actor_id: "00000000-0000-4000-8000-000000000001",
  actor_role: "ops_admin",
  action: "seller.approve",
  target_type: "seller",
  target_id: SELLER_A,
  reason: n % 2 ? "Test reason" : null,
  request_id: null,
  before: { status: "kyc_pending" },
  after: { status: "approved" },
  row_hash: "abc123",
});
const auditPage = (n: number) => ({
  total: n,
  limit: 25,
  offset: 0,
  items: Array.from({ length: n }, (_, i) => auditRow(i + 1)),
});
const auditFilters = {
  actor_roles: ["ops_admin"],
  actions: ["seller.approve"],
  target_types: ["seller"],
};

const SMALL: ScreenCase[] = [
  {
    name: "audit with rows",
    path: "/audit",
    fixtures: { ...base, get_audit_log: auditPage(3), audit_log_filters: auditFilters },
  },
  {
    name: "audit empty",
    path: "/audit",
    fixtures: { ...base, get_audit_log: auditPage(0), audit_log_filters: auditFilters },
  },
  {
    name: "audit error",
    path: "/audit",
    fixtures: {
      ...base,
      get_audit_log: failWith(500, "boom"),
      audit_log_filters: failWith(500, "boom"),
    },
  },
  { name: "compliance", path: "/compliance", fixtures: { ...base, ...complianceReads } },
  { name: "customers list", path: "/customers", fixtures: { ...base, ...customersReads } },
  { name: "fees", path: "/fees", fixtures: { ...base, ...feesReads } },
  { name: "flags", path: "/flags", fixtures: { ...base, ...flagsReads } },
  {
    name: "reports",
    path: "/reports",
    fixtures: {
      ...base,
      admin_report_orders: {
        window: "last_30d",
        from: "2026-11-16",
        to: "2026-12-15",
        bucket: "day",
        fy: null,
        as_of: "2026-12-15T10:00:00Z",
        orders_placed: 12,
        orders_cod: 8,
        orders_prepaid: 4,
        item_value_paise: 123400,
        series: [
          { period: "2026-12-14", orders: 5 },
          { period: "2026-12-15", orders: 7 },
        ],
        delivered_by_mode: [{ mode: "SELF", delivered: 6, median_hours: 4.5 }],
        failed_by_mode: [],
        codes_locked_now: 1,
        shipments_confirmed: 20,
        shipments_cancelled: 2,
        cancellation_rate_pct: 10,
        cancelled_by: { customer: 1, seller: 1, system: 0, admin: 0 },
      },
    },
  },
  {
    name: "returns list",
    path: "/returns",
    // api.admin_returns_queue (migrations 0121 and 0135): rows with the refund-overdue fields, a count so the filter shows
    fixtures: {
      ...base,
      // api.admin_return_seller_options: the shop filter lists the one shop with a return
      admin_return_seller_options: [{ seller_id: SELLER_A, display_name: "Shop 1" }],
      admin_returns_queue: {
        items: [
          {
            return_id: RETURN_ID,
            short_code: "RT-000001",
            status: "return_requested",
            group: "needs_answer",
            created_at: "2026-12-11T10:00:00Z",
            order_no: "KZ-AAAAAAAAA1",
            seller_name: "Shop 1",
            item_count: 2,
            has_fault: true,
            rejected_fault: false,
            refund_overdue: true,
            refund_due_at: "2026-12-12T10:00:00Z",
          },
        ],
        counts: { needs_answer: 1, in_progress: 2 },
        overdue_count: 1,
        next: null,
      },
    },
  },
  { name: "trust list", path: "/trust", fixtures: trustFx },
  { name: "catalog governance", path: "/catalog-governance", fixtures: catalogFx },
  { name: "catalog waves", path: "/catalog-waves", fixtures: catalogFx },
  { name: "catalog wave detail", path: `/catalog-waves/${govCategory.id}`, fixtures: catalogFx },
  { name: "content", path: "/content", fixtures: contentFx },
];
for (const vp of ADMIN_VIEWPORTS) {
  for (const c of SMALL) {
    test(`admin ${c.name} (${vp.name})`, async ({ page }) => {
      await checkScreen(page, { app: "admin", lang: "en", viewport: vp }, c);
    });
  }
}

// ---------- contrast findings that come from design tokens: measured here so the report carries real numbers ----------
// (The tokens are not changed by this pass. The screens above list color-contrast under `known` with a pointer to this test.)
for (const [path, fx] of [
  ["/sellers", { ...base, admin_sellers_list: sellersPage(2), admin_seller_funnel: funnel }],
  ["/catalog-governance", catalogFx],
] as const) {
  test(`admin contrast report (token findings): ${path}`, async ({ page }) => {
    test.slow();
    await open(page, ADMIN_VIEWPORTS[0], path, fx);
    const r = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
    for (const v of r.violations) {
      for (const n of v.nodes.slice(0, 3)) {
        const d = n.any[0]?.data as {
          contrastRatio?: number;
          fgColor?: string;
          bgColor?: string;
          expectedContrastRatio?: string;
        };
        test.info().annotations.push({
          type: "token-contrast",
          description: `${path} ${n.target.join(" ")} ratio ${d?.contrastRatio} (needs ${d?.expectedContrastRatio}) fg ${d?.fgColor} bg ${d?.bgColor}`,
        });
      }
    }
    console.log(
      "TOKEN-CONTRAST",
      path,
      JSON.stringify(test.info().annotations.map((a) => a.description)),
    );
  });
}

// =====================================================================================================
// Wave 2 (class A): assisted onboarding /sellers/new (15), payout mode, one shop's deposit and the
// reconciliation runs (16), the dark theme (17). Mocked backend only; the Edge Function is a fixture.
// =====================================================================================================

const OWNER_ID = "0a5f0000-0000-4000-8000-000000000001";
const fillAssisted = async (page: Page) => {
  await page.getByLabel(/Seller's mobile number/).fill("9123456789");
  await page.getByLabel(/^Store name/).fill("Test Weaves");
  await page.getByLabel(/^Tax registration/).selectOption("C");
  await page.getByLabel(/^State/).selectOption("08");
};
const ASSISTED_OK = {
  ...base,
  "fn:create-seller-auth-user": { user_id: OWNER_ID },
  create_seller_application: { id: SELLER_A, display_name: "Test Weaves", status: "applied" },
};
const finWave2 = {
  ...FIN,
  admin_seller_finance: { ...sellerFinance, held_paise: 0, payout_mode: "manual" },
  admin_seller_deposit: {
    seller_id: SELLER_A,
    required_paise: 500000,
    balance_paise: 200000,
    outstanding_paise: 300000,
    refundable_paise: 190000,
    receivable_paise: 0,
    movements: [
      {
        id: 1,
        kind: "received",
        amount_paise: 200000,
        method: "upi",
        reference: "UTR-TEST-9",
        transfer_date: "2026-12-09",
        reason: null,
        at: "2026-12-09T05:00:00Z",
      },
    ],
    requests: [
      {
        id: "dr-1",
        kind: "forfeit",
        amount_paise: 10000,
        reason: "Test reason",
        status: "pending",
        decision_note: null,
        created_at: "2026-12-10T05:00:00Z",
      },
    ],
  },
  admin_recon_overview: {
    open_by_severity: {},
    open_by_type: {},
    last_runs: [],
    awaiting_settlement: { payments: 0, amount_paise: 0 },
    pollers: [],
  },
  admin_recon_breaks: { items: [], next_after: null },
  admin_recon_break_marks: [],
  admin_recon_runs: [
    {
      id: 2,
      kind: "daily",
      recon_date: "2026-12-16",
      status: "completed",
      started_at: "2026-12-17T01:00:00Z",
      finished_at: "2026-12-17T01:01:00Z",
      rows_seen: 40,
      rows_new: 38,
      rows_rejected: 0,
      error_code: null,
    },
    {
      id: 1,
      kind: "daily",
      recon_date: "2026-12-15",
      status: "no_data",
      started_at: "2026-12-16T01:00:00Z",
      finished_at: "2026-12-16T01:00:30Z",
      rows_seen: 0,
      rows_new: 0,
      rows_rejected: 0,
      error_code: null,
    },
  ],
};

const WAVE2: ScreenCase[] = [
  { name: "add a seller form", path: "/sellers/new", fixtures: base },
  {
    name: "add a seller form with errors",
    path: "/sellers/new",
    fixtures: base,
    act: async (page) => {
      await page.getByRole("button", { name: "Create account and application" }).click();
      await expect(page.getByLabel(/Seller's mobile number/)).toBeFocused();
    },
  },
  {
    name: "add a seller created",
    path: "/sellers/new",
    fixtures: ASSISTED_OK,
    act: async (page) => {
      await fillAssisted(page);
      await page.getByRole("button", { name: "Create account and application" }).click();
      await expect(page.getByText("Application created for Test Weaves")).toBeVisible();
    },
  },
  {
    name: "add a seller refused",
    path: "/sellers/new",
    fixtures: { ...ASSISTED_OK, create_seller_application: failWith(400, "already_has_store") },
    act: async (page) => {
      await fillAssisted(page);
      await page.getByRole("button", { name: "Create account and application" }).click();
      await expect(page.getByText("This seller already has a store application.")).toBeVisible();
    },
  },
  {
    name: "add a seller forbidden",
    path: "/sellers/new",
    fixtures: {
      ...base,
      holds_permission: (args: Record<string, unknown>) =>
        args["p_key"] !== "sellers.onboard_assisted",
    },
    ready: (page) => page.getByText("You do not have access to this desk"),
  },
  {
    name: "finance bank accounts with payout mode",
    path: "/finance",
    fixtures: finWave2,
    act: async (page) => {
      await tab(page, "Bank accounts");
      await pickShop(page);
      await expect(page.getByText("By hand: staff record each bank transfer")).toBeVisible();
    },
  },
  {
    name: "finance payout mode switch dialog",
    path: "/finance",
    fixtures: finWave2,
    act: async (page) => {
      await tab(page, "Bank accounts");
      await pickShop(page);
      await page.getByRole("button", { name: "Pay through the payment partner" }).click();
      await expect(page.getByRole("alertdialog").getByLabel(/^Reason/)).toBeFocused();
    },
  },
  {
    name: "finance deposit history open",
    path: "/finance",
    fixtures: finWave2,
    act: async (page) => {
      await tab(page, "Deposits");
      await page.getByRole("button", { name: "Deposit history" }).first().click();
      await expect(page.getByText("UTR-TEST-9", { exact: false })).toBeVisible();
    },
  },
  {
    name: "finance deposit history error",
    path: "/finance",
    fixtures: { ...finWave2, admin_seller_deposit: failWith(500, "boom") },
    act: async (page) => {
      await tab(page, "Deposits");
      await page.getByRole("button", { name: "Deposit history" }).first().click();
      await expect(page.getByText("Could not load the deposit of Test Seller 1")).toBeVisible();
    },
  },
  {
    name: "finance reconciliation runs",
    path: "/finance",
    fixtures: finWave2,
    act: async (page) => {
      await tab(page, "Reconciliation");
      await page.getByRole("button", { name: "Show runs" }).click();
      await expect(page.getByText("No data from the partner")).toBeVisible();
    },
  },
  {
    name: "finance reconciliation runs empty",
    path: "/finance",
    fixtures: { ...finWave2, admin_recon_runs: [] },
    act: async (page) => {
      await tab(page, "Reconciliation");
      await page.getByRole("button", { name: "Show runs" }).click();
      await expect(page.getByText("No reconciliation check has run yet.").last()).toBeVisible();
    },
  },
  {
    name: "dashboard in the dark theme",
    path: "/",
    fixtures: dashData,
    act: async (page) => {
      await page.evaluate(() => window.localStorage.setItem("korza.admin.theme", "dark"));
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator("html")).toHaveClass(/dark/);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    },
  },
  {
    name: "finance settlements in the dark theme",
    path: "/finance",
    fixtures: FIN,
    act: async (page) => {
      await page.getByRole("button", { name: /^Theme:/ }).click(); // device -> light
      await page.getByRole("button", { name: /^Theme:/ }).click(); // light -> dark
      await expect(page.locator("html")).toHaveClass(/dark/);
    },
  },
];

for (const vp of ADMIN_VIEWPORTS) {
  for (const c of WAVE2) {
    test(`admin ${c.name} (${vp.name})`, async ({ page }) => {
      await checkScreen(page, { app: "admin", lang: "en", viewport: vp }, c);
    });
  }
}
