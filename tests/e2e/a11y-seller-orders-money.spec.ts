import { expect, test, type Page } from "@playwright/test";
import {
  checkScreen,
  expectDialogBehaviour,
  SELLER_VIEWPORT,
  type ScreenCase,
} from "./helpers/a11y-signed-in";
import { sellerBase } from "./helpers/fixtures-seller";
import { store } from "./helpers/fixtures-account";
import {
  actions,
  activityPage,
  codAccount,
  codEmpty,
  DELIVERY_STATES,
  depositEmpty,
  depositFull,
  earningsEmpty,
  earningsWithItems,
  financeSummary,
  financeSummaryNoBank,
  financeSummaryOpen,
  invoice,
  invoiceCancelledWithTax,
  listEmpty,
  notificationsAllRead,
  notificationsEmpty,
  notificationsMixed,
  orderDetail,
  ordersEmpty,
  ordersMixed,
  settlementRequests,
  SHIPMENT_ID,
  statementPage,
} from "./helpers/fixtures-seller-orders-money";
import { failWith, never, type MockFixture } from "./helpers/mock-backend";
import { gateToCore } from "./helpers/core-set";
import { registerAuditCapture } from "./helpers/audit-capture";

// UI audit: no-op unless AUDIT_RUN is set (tools/ui-audit).
registerAuditCapture();

// Core set only by default (helpers/core-set.ts); E2E_SIGNED_IN_FULL=1 runs every case.
gateToCore([
  "seller orders list (en)",
  "seller order confirmed (accept/reject) (en)",
  "seller order accepted (pack and send, no photo) (en)",
  "seller order out for delivery (code entry) (en)",
  "seller notifications (unread and read, every kind) (en)",
  "seller payments overview (en)",
  "seller order accepted (pack and send, no photo) (hi)",
  "seller order out for delivery (code entry) (hi)",
  "seller payments overview (hi)",
]);

// Seller orders, fulfilment, invoice, notifications, payments and earnings screens against the MOCKED backend
// (tests/e2e/helpers/mock-backend.ts). Table driven: every case runs in English and Hindi at 360 px.
// Cases use structural selectors (roles, form, type) so the same step works in both languages.

const orderBase = (status: string, over: Record<string, unknown> = {}, mode = "SELF") => ({
  ...sellerBase,
  get_seller_order: orderDetail(status, over, mode),
});
const withActions = (status: string, a = actions(status), mode = "SELF") => ({
  ...orderBase(status, {}, mode),
  seller_shipment_actions: a,
});
const ORDER = `/orders/${SHIPMENT_ID}`;

/** The control has an error: aria-invalid, and aria-describedby points at a visible role=alert with text. */
async function expectFieldErrors(page: Page, atLeast = 1) {
  const bad = page.locator("[aria-invalid=true]");
  await expect(bad.first()).toBeVisible();
  expect(await bad.count()).toBeGreaterThanOrEqual(atLeast);
  for (const el of await bad.all()) {
    const ok = await el.evaluate((node) => {
      const ids = (node.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
      return ids.some((id) => {
        const t = document.getElementById(id);
        return !!t && t.getAttribute("role") === "alert" && (t.textContent ?? "").trim().length > 0;
      });
    });
    expect(ok, "an invalid control must be described by a role=alert message").toBe(true);
  }
}

const noNativeRequired = async (page: Page) => {
  // forms use noValidate + aria-required; a bare `required` attribute would show the browser's own bubble
  expect(await page.locator("form [required]").count()).toBe(0);
};

const tab = (page: Page, i: number) => page.getByRole("tab").nth(i);
// The bank change form: the one holding the IFSC field (the payout request form sits before it on the redesigned page).
const bankForm = (page: Page) =>
  page.locator("form").filter({ has: page.locator("input[autocapitalize=characters]") });
const bankCardButton = (page: Page) =>
  page.locator("h2").nth(1).locator("xpath=..").getByRole("button");

const SCREENS: ScreenCase[] = [
  // ---------------------------------------------------------------- orders list
  { name: "orders list", path: "/orders", fixtures: { ...sellerBase, seller_orders: ordersMixed } },
  {
    name: "orders list filtered",
    path: "/orders?status=confirmed",
    fixtures: {
      ...sellerBase,
      seller_orders: { ...ordersMixed, total: 1, items: ordersMixed.items.slice(0, 1) },
    },
  },
  {
    name: "orders list page 2",
    path: "/orders?page=2",
    fixtures: { ...sellerBase, seller_orders: { ...ordersMixed, offset: 20 } },
  },
  {
    name: "orders list empty",
    path: "/orders",
    fixtures: { ...sellerBase, seller_orders: ordersEmpty },
  },
  {
    name: "orders list empty filtered",
    path: "/orders?status=packed",
    fixtures: { ...sellerBase, seller_orders: ordersEmpty },
  },
  {
    name: "orders list error",
    path: "/orders",
    fixtures: { ...sellerBase, seller_orders: failWith(500, "boom") },
  },
  {
    name: "orders list loading",
    path: "/orders",
    fixtures: { ...sellerBase, seller_orders: never().fixture },
    allowUnmocked: [],
  },

  // ---------------------------------------------------------------- order detail, by status
  { name: "order confirmed (accept/reject)", path: ORDER, fixtures: withActions("confirmed") },
  {
    name: "order confirmed, reject form open",
    path: ORDER,
    fixtures: withActions("confirmed"),
    act: async (page) => {
      await page
        .locator("#shipment-actions-heading")
        .locator("xpath=..")
        .getByRole("button")
        .nth(1)
        .click();
      await expect(page.locator("form input").first()).toBeFocused();
    },
  },
  {
    name: "order confirmed, reject without reason",
    path: ORDER,
    fixtures: withActions("confirmed"),
    act: async (page) => {
      await page
        .locator("#shipment-actions-heading")
        .locator("xpath=..")
        .getByRole("button")
        .nth(1)
        .click();
      await page.locator("form button[type=submit]").click();
      await expectFieldErrors(page);
      await noNativeRequired(page);
      await expect(page.locator("form input")).toBeFocused();
    },
  },
  {
    name: "order confirmed, accept refused by server",
    path: ORDER,
    fixtures: {
      ...withActions("confirmed"),
      seller_accept_shipment: failWith(400, "invalid_state"),
    },
    act: async (page) => {
      await page
        .locator("#shipment-actions-heading")
        .locator("xpath=..")
        .getByRole("button")
        .nth(0)
        .click();
      await expect(page.getByRole("alert").first()).toBeVisible();
    },
  },
  {
    name: "order accepted (pack and send, no photo)",
    path: ORDER,
    fixtures: withActions("seller_accepted", DELIVERY_STATES["accepted"]),
  },
  {
    name: "order accepted, send without photo file",
    path: ORDER,
    fixtures: withActions("seller_accepted", DELIVERY_STATES["accepted"]),
    act: async (page) => {
      await page.locator("form button[type=submit]").click();
      await expect(page.getByRole("alert").first()).toBeVisible();
    },
  },
  {
    name: "order accepted (photo added)",
    path: ORDER,
    fixtures: withActions("seller_accepted", DELIVERY_STATES["acceptedWithProof"]),
  },
  {
    name: "order made to order (start production)",
    path: ORDER,
    fixtures: withActions("seller_accepted", DELIVERY_STATES["madeToOrder"]),
  },
  {
    name: "order in production",
    path: ORDER,
    fixtures: withActions("in_production", DELIVERY_STATES["production"]),
  },
  {
    name: "order packed (dispatch)",
    path: ORDER,
    fixtures: withActions("packed", DELIVERY_STATES["packed"]),
  },
  {
    name: "order packed, dispatch refused",
    path: ORDER,
    fixtures: {
      ...withActions("packed", DELIVERY_STATES["packed"]),
      seller_dispatch: failWith(400, "pack_proof_required"),
    },
    act: async (page) => {
      await page.locator("main").getByRole("button").last().click();
      await expect(page.getByRole("alert").first()).toBeVisible();
    },
  },
  {
    name: "order packed (courier not supported)",
    path: ORDER,
    fixtures: withActions("packed", DELIVERY_STATES["packedNoDispatch"], "COURIER"),
  },
  {
    name: "order out for delivery (code entry)",
    path: ORDER,
    fixtures: withActions("out_for_delivery", DELIVERY_STATES["outForDelivery"]),
  },
  {
    name: "order out for delivery, code too short",
    path: ORDER,
    fixtures: withActions("out_for_delivery", DELIVERY_STATES["outForDelivery"]),
    act: async (page) => {
      await page.locator("input[inputmode=numeric]").fill("12");
      await page.locator("form button[type=submit]").first().click();
      await expectFieldErrors(page);
      await noNativeRequired(page);
      // the code field takes digits only
      await page.locator("input[inputmode=numeric]").fill("ab12cd");
      await expect(page.locator("input[inputmode=numeric]")).toHaveValue("12");
    },
  },
  {
    name: "order out for delivery, wrong code",
    path: ORDER,
    fixtures: {
      ...withActions("out_for_delivery", DELIVERY_STATES["outForDelivery"]),
      seller_confirm_delivery: { ok: false, error: "invalid_code", attempts_left: 2 },
    },
    act: async (page) => {
      await page.locator("input[inputmode=numeric]").fill("123456");
      await page.locator("form button[type=submit]").first().click();
      await expect(page.getByRole("alert").first()).toBeVisible({ timeout: 20_000 });
    },
  },
  {
    name: "order out for delivery, code locks on submit",
    path: ORDER,
    fixtures: {
      ...withActions("out_for_delivery", DELIVERY_STATES["outForDelivery"]),
      seller_confirm_delivery: {
        ok: false,
        error: "code_locked",
        attempts_left: 0,
        locked_until: "2099-01-01T10:00:00Z",
      },
    },
    act: async (page) => {
      await page.locator("input[inputmode=numeric]").fill("123456");
      await page.locator("form button[type=submit]").first().click();
      await expect(page.getByRole("alert").first()).toBeVisible({ timeout: 20_000 });
    },
  },
  {
    name: "order out for delivery, code locked",
    path: ORDER,
    fixtures: withActions("out_for_delivery", DELIVERY_STATES["locked"]),
  },
  {
    name: "order out for delivery, report failed form",
    path: ORDER,
    fixtures: withActions("out_for_delivery", DELIVERY_STATES["outForDelivery"]),
    act: async (page) => {
      // the "report" button sits after the confirm form; reporting replaces the code form (the optional delivery-window form stays)
      await page.locator("form").first().locator("xpath=following-sibling::button").click();
      await expect(page.locator("main form textarea")).toBeVisible();
      await expect(page.locator("main form input[inputmode=numeric]")).toHaveCount(0);
    },
  },
  {
    name: "order out for delivery, report failed without reason",
    path: ORDER,
    fixtures: withActions("out_for_delivery", DELIVERY_STATES["outForDelivery"]),
    act: async (page) => {
      await page.locator("form").first().locator("xpath=following-sibling::button").click();
      await page.locator("main form:has(textarea)").locator("button[type=submit]").click();
      await expectFieldErrors(page);
    },
  },
  {
    name: "order pickup ready (pickup code)",
    path: ORDER,
    fixtures: withActions("ready_for_pickup", DELIVERY_STATES["pickupReady"], "PICKUP"),
  },
  {
    name: "order delivery failed (retry)",
    path: ORDER,
    fixtures: withActions("delivery_failed", DELIVERY_STATES["failed"]),
  },
  {
    name: "order delivered (proof, invoice link)",
    path: ORDER,
    fixtures: withActions("delivered", DELIVERY_STATES["delivered"]),
  },
  {
    name: "order detail, agent view without prices",
    path: ORDER,
    fixtures: {
      ...withActions("confirmed"),
      get_seller_order: orderDetail("confirmed", {
        total_paise: null,
        items: [
          {
            title: "Test lamp",
            variant: null,
            qty: 1,
            unit_price_paise: null,
            line_total_paise: null,
          },
        ],
        slot: null,
      }),
    },
  },
  {
    name: "order detail loading",
    path: ORDER,
    fixtures: {
      ...sellerBase,
      get_seller_order: never().fixture,
      seller_shipment_actions: never().fixture,
    },
  },
  {
    name: "order detail error",
    path: ORDER,
    fixtures: {
      ...sellerBase,
      get_seller_order: failWith(500, "boom"),
      seller_shipment_actions: failWith(500, "boom"),
    },
  },
  {
    name: "order detail not found",
    path: ORDER,
    fixtures: {
      ...sellerBase,
      get_seller_order: failWith(404, "not_found"),
      seller_shipment_actions: failWith(404, "not_found"),
    },
  },

  // ---------------------------------------------------------------- invoice
  {
    name: "invoice",
    path: `/invoices/${SHIPMENT_ID}`,
    fixtures: { ...sellerBase, seller_get_invoice: invoice },
  },
  {
    name: "invoice cancelled with tax lines",
    path: `/invoices/${SHIPMENT_ID}`,
    fixtures: { ...sellerBase, seller_get_invoice: invoiceCancelledWithTax },
  },
  {
    name: "invoice not found",
    path: `/invoices/${SHIPMENT_ID}`,
    fixtures: { ...sellerBase, seller_get_invoice: failWith(404, "not_found") },
  },
  {
    name: "invoice error",
    path: `/invoices/${SHIPMENT_ID}`,
    fixtures: { ...sellerBase, seller_get_invoice: failWith(500, "boom") },
  },
  {
    name: "invoice loading",
    path: `/invoices/${SHIPMENT_ID}`,
    fixtures: { ...sellerBase, seller_get_invoice: never().fixture },
  },

  // ---------------------------------------------------------------- notifications
  ...(
    [
      ["notifications (unread and read, every kind)", notificationsMixed],
      ["notifications (all read)", notificationsAllRead],
      ["notifications empty", notificationsEmpty],
    ] as const
  ).map(([name, page]): ScreenCase => ({
    name,
    path: "/notifications",
    fixtures: { ...sellerBase, my_notifications: page, mark_notifications_read: null },
  })),
  {
    name: "notifications unread-only empty",
    path: "/notifications",
    fixtures: {
      ...sellerBase,
      my_notifications: ((a: Record<string, unknown>) =>
        a["p_unread_only"]
          ? { ...notificationsEmpty, unread_count: 0 }
          : notificationsAllRead) as MockFixture,
      mark_notifications_read: null,
    },
    act: async (page) => {
      await page.getByRole("checkbox").check();
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "notifications error",
    path: "/notifications",
    fixtures: { ...sellerBase, my_notifications: failWith(500, "boom") },
  },
  {
    name: "notifications loading",
    path: "/notifications",
    fixtures: { ...sellerBase, my_notifications: never().fixture },
  },

  // ---------------------------------------------------------------- earnings
  {
    name: "earnings",
    path: "/earnings",
    fixtures: { ...sellerBase, seller_earnings: earningsWithItems },
  },
  {
    name: "earnings empty",
    path: "/earnings",
    fixtures: { ...sellerBase, seller_earnings: earningsEmpty },
  },
  {
    name: "earnings error",
    path: "/earnings",
    fixtures: { ...sellerBase, seller_earnings: failWith(500, "boom") },
  },
  {
    name: "earnings no store",
    path: "/earnings",
    fixtures: { ...sellerBase, seller_earnings: failWith(404, "not_found") },
  },
  {
    name: "earnings loading",
    path: "/earnings",
    fixtures: { ...sellerBase, seller_earnings: never().fixture },
  },
];

// ---------------------------------------------------------------- payments (tabs)
const finance = (over: Record<string, MockFixture> = {}): Record<string, MockFixture> => ({
  ...sellerBase,
  seller_finance_summary: financeSummary,
  seller_statement: statementPage,
  seller_settlement_requests: settlementRequests,
  seller_cod_account: codAccount,
  seller_deposit: depositFull,
  seller_finance_activity: activityPage,
  seller_request_settlement: null,
  seller_cancel_settlement: null,
  seller_change_bank_account: null,
  seller_request_deposit_refund: depositFull,
  // The owner hint (features/auth/owner-hint.ts): the owner may edit the store, so the money actions are offered.
  get_my_store: store(),
  ...over,
});
const openTab = (i: number) => async (page: Page) => {
  await tab(page, i).click();
  await expect(tab(page, i)).toHaveAttribute("aria-selected", "true");
};

const PAYMENTS: ScreenCase[] = [
  { name: "payments overview", path: "/payments", fixtures: finance() },
  {
    // Class A 14: shop staff see why the owner-only actions are missing instead of a request that fails.
    name: "payments overview, shop staff",
    path: "/payments",
    fixtures: finance({ get_my_store: store({ can_edit: false }) }),
  },
  {
    name: "payments (delivery agent typed the address)",
    path: "/payments",
    fixtures: { ...sellerBase, my_seller_access: { seller_count: 1, agent_only: true } },
  },
  {
    name: "payments overview, no bank",
    path: "/payments",
    fixtures: finance({ seller_finance_summary: financeSummaryNoBank }),
  },
  {
    name: "payments overview, open request and pending bank",
    path: "/payments",
    fixtures: finance({ seller_finance_summary: financeSummaryOpen }),
  },
  {
    name: "payments overview, amount error",
    path: "/payments",
    fixtures: finance(),
    act: async (page) => {
      await page.locator("form button[type=submit]").click();
      await expectFieldErrors(page);
      await noNativeRequired(page);
    },
  },
  {
    name: "payments overview, request refused",
    path: "/payments",
    fixtures: finance({ seller_request_settlement: failWith(400, "exceeds_available") }),
    act: async (page) => {
      await page.locator("form input").fill("100");
      await page.locator("form button[type=submit]").click();
      await expect(page.getByRole("alert").first()).toBeVisible();
    },
  },
  {
    name: "payments overview, bank change form",
    path: "/payments",
    fixtures: finance(),
    act: async (page) => {
      await bankCardButton(page).click();
      await expect(bankForm(page)).toBeVisible();
    },
  },
  {
    name: "payments overview, bank change form with errors",
    path: "/payments",
    fixtures: finance(),
    act: async (page) => {
      await bankCardButton(page).click();
      await bankForm(page).locator("button[type=submit]").click();
      // holder, IFSC and account number; the confirm field is not flagged while both numbers are empty (they match)
      await expect(page.locator("[aria-invalid=true]")).toHaveCount(3);
      await expectFieldErrors(page, 3);
      await noNativeRequired(page);
    },
  },
  {
    name: "payments overview, bank change refused",
    path: "/payments",
    fixtures: finance({
      "fn:encrypt-kyc-field": { enc: "ZmFrZQ", last4: "3456", key_id: "dev-1" },
      seller_change_bank_account: failWith(400, "bank_change_pending"),
    }),
    act: async (page) => {
      await bankCardButton(page).click();
      const inputs = bankForm(page).locator("input");
      await inputs.nth(0).fill("Test Lamp Works");
      await inputs.nth(1).fill("TEST0000001");
      await inputs.nth(2).fill("123456789012");
      await inputs.nth(3).fill("123456789012");
      await bankForm(page).locator("button[type=submit]").click();
      await expect(page.getByRole("alert").first()).toBeVisible();
    },
  },
  {
    name: "payments overview error",
    path: "/payments",
    fixtures: finance({ seller_finance_summary: failWith(500, "boom") }),
  },
  {
    name: "payments overview loading",
    path: "/payments",
    fixtures: finance({ seller_finance_summary: never().fixture }),
  },
  { name: "payments statement", path: "/payments", fixtures: finance(), act: openTab(1) },
  {
    name: "payments statement empty",
    path: "/payments",
    fixtures: finance({ seller_statement: listEmpty }),
    act: openTab(1),
  },
  {
    name: "payments statement error",
    path: "/payments",
    fixtures: finance({ seller_statement: failWith(500, "boom") }),
    act: openTab(1),
  },
  {
    name: "payments statement loading",
    path: "/payments",
    fixtures: finance({ seller_statement: never().fixture }),
    act: async (p) => {
      await tab(p, 1).click();
    },
  },
  { name: "payments settlements", path: "/payments", fixtures: finance(), act: openTab(2) },
  {
    name: "payments settlements empty",
    path: "/payments",
    fixtures: finance({ seller_settlement_requests: listEmpty }),
    act: openTab(2),
  },
  {
    name: "payments settlements error",
    path: "/payments",
    fixtures: finance({ seller_settlement_requests: failWith(500, "boom") }),
    act: openTab(2),
  },
  { name: "payments COD account", path: "/payments", fixtures: finance(), act: openTab(3) },
  {
    name: "payments COD account empty",
    path: "/payments",
    fixtures: finance({ seller_cod_account: codEmpty }),
    act: openTab(3),
  },
  {
    name: "payments COD account error",
    path: "/payments",
    fixtures: finance({ seller_cod_account: failWith(500, "boom") }),
    act: openTab(3),
  },
  { name: "payments deposit", path: "/payments", fixtures: finance(), act: openTab(4) },
  {
    name: "payments deposit empty",
    path: "/payments",
    fixtures: finance({ seller_deposit: depositEmpty }),
    act: openTab(4),
  },
  {
    name: "payments deposit refund errors",
    path: "/payments",
    fixtures: finance(),
    act: async (page) => {
      await openTab(4)(page);
      await page.locator("form button[type=submit]").click();
      await expectFieldErrors(page, 2);
      await noNativeRequired(page);
    },
  },
  {
    name: "payments deposit error",
    path: "/payments",
    fixtures: finance({ seller_deposit: failWith(500, "boom") }),
    act: openTab(4),
  },
  { name: "payments activity", path: "/payments", fixtures: finance(), act: openTab(5) },
  {
    name: "payments activity empty",
    path: "/payments",
    fixtures: finance({ seller_finance_activity: listEmpty }),
    act: openTab(5),
  },
  {
    name: "payments activity error",
    path: "/payments",
    fixtures: finance({ seller_finance_activity: failWith(500, "boom") }),
    act: openTab(5),
  },
];

for (const lang of ["en", "hi"] as const) {
  for (const c of [...SCREENS, ...PAYMENTS]) {
    test(`seller ${c.name} (${lang})`, async ({ page }) => {
      await checkScreen(page, { app: "seller", lang, viewport: SELLER_VIEWPORT }, c);
    });
  }
}

// ---------------------------------------------------------------- explicit structure and keyboard checks
for (const lang of ["en", "hi"] as const) {
  test.describe(`structure and keyboard (${lang})`, () => {
    test(`invoice table has a caption and column headers (${lang})`, async ({ page }) => {
      await page.setViewportSize(SELLER_VIEWPORT);
      const { installMockBackend } = await import("./helpers/mock-backend");
      await installMockBackend(page, {
        fixtures: { ...sellerBase, seller_get_invoice: invoice },
        lang,
      });
      await page.goto(`/invoices/${SHIPMENT_ID}`);
      const table = page.locator("table");
      await expect(table).toBeVisible();
      expect(((await table.locator("caption").textContent()) ?? "").trim().length).toBeGreaterThan(
        0,
      );
      const heads = table.locator("thead th");
      expect(await heads.count()).toBeGreaterThanOrEqual(4);
      for (const h of await heads.all()) await expect(h).toHaveAttribute("scope", "col");
    });

    test(`payments tabs: roving tab stop, arrow keys, linked panel (${lang})`, async ({ page }) => {
      await page.setViewportSize(SELLER_VIEWPORT);
      const { installMockBackend } = await import("./helpers/mock-backend");
      await installMockBackend(page, { fixtures: finance(), lang });
      await page.goto("/payments");
      const tabs = page.getByRole("tab");
      await expect(tabs.first()).toBeVisible();
      // only the selected tab is a tab stop
      expect(await page.locator("[role=tab][tabindex='0']").count()).toBe(1);
      // each tab names the panel it controls, and that panel exists
      for (const t of await tabs.all()) {
        const id = await t.getAttribute("aria-controls");
        expect(id, "tab needs aria-controls").toBeTruthy();
        await expect(page.locator(`[id="${id}"]`)).toHaveAttribute("role", "tabpanel");
      }
      await tabs.first().focus();
      await page.keyboard.press("ArrowRight");
      await expect(tabs.nth(1)).toBeFocused();
      await page.keyboard.press("End");
      await expect(tabs.last()).toBeFocused();
      await page.keyboard.press("Home");
      await expect(tabs.first()).toBeFocused();
    });

    test(`reject form: Cancel returns focus to the Reject button (${lang})`, async ({ page }) => {
      await page.setViewportSize(SELLER_VIEWPORT);
      const { installMockBackend } = await import("./helpers/mock-backend");
      await installMockBackend(page, { fixtures: withActions("confirmed"), lang });
      await page.goto(ORDER);
      const section = page.locator("#shipment-actions-heading").locator("xpath=..");
      const reject = section.getByRole("button").nth(1);
      await reject.focus();
      await reject.press("Enter");
      await expect(page.locator("form input")).toBeFocused();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await expect(page.locator("form").getByRole("button").last()).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(section.getByRole("button").nth(1)).toBeFocused();
    });

    test(`notifications rows are buttons with an unread cue (${lang})`, async ({ page }) => {
      await page.setViewportSize(SELLER_VIEWPORT);
      const { installMockBackend } = await import("./helpers/mock-backend");
      await installMockBackend(page, {
        fixtures: {
          ...sellerBase,
          my_notifications: notificationsMixed,
          mark_notifications_read: null,
        },
        lang,
      });
      await page.goto("/notifications");
      await expect(page.locator("main li button").first()).toBeVisible();
      expect(await page.locator("main li button").count()).toBe(notificationsMixed.items.length);
      // 3 unread rows carry a screen-reader-only cue
      expect(await page.locator("main li button .sr-only").count()).toBe(3);
    });
  });
}

// ---------------------------------------------------------------- dialogs
// None of these screens opens a dialog or sheet (the reject step and the bank change are inline forms), so
// expectDialogBehaviour has nothing to attach to. The app shell's own sheets are covered by the shell spec.
void expectDialogBehaviour;
void codEmpty;
void financeSummaryNoBank;
void financeSummaryOpen;
