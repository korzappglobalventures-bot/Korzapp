import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  ADMIN_VIEWPORTS,
  checkScreen,
  focusRingProblems,
  settle,
  smallTargets,
  type ScreenCase,
} from "./helpers/a11y-signed-in";
import { installMockBackend } from "./helpers/mock-backend";
import { gateToCore } from "./helpers/core-set";
import { registerAuditCapture } from "./helpers/audit-capture";
import * as F from "./helpers/fixtures-admin-wave3-ops";
import { sellerDetail, SELLER_A } from "./helpers/fixtures-admin-core";

// UI audit: no-op unless AUDIT_RUN is set (tools/ui-audit).
registerAuditCapture();

// Core set only by default (helpers/core-set.ts); E2E_SIGNED_IN_FULL=1 runs every case.
gateToCore(["order overrides panel [laptop 1280px]", "config desk [laptop 1280px]"]);

// Wave 3, lane 3C: admin operations (order overrides 0240, config desk, KYC ticks, field visits, synonym restore). Mocked backend only.

const base = F.wave3Base;
const btn = (page: Page, name: string | RegExp) => page.getByRole("button", { name });

// /orders/$orderId draws only a modal side sheet (no <main>, no h1 behind it): the dialog is the landmark.
async function checkSheet(page: Page, vp: { width: number; height: number }, c: ScreenCase) {
  test.slow();
  await page.setViewportSize(vp);
  const mock = await installMockBackend(page, { fixtures: c.fixtures });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(c.path, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("dialog").first()).toBeVisible({ timeout: 45_000 });
  if (c.ready) await expect(c.ready(page)).toBeVisible({ timeout: 30_000 });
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

const ORDER = `/orders/${F.ORDER_A}`;
const withOrder = (opts: Record<string, unknown>) => ({
  ...base,
  admin_orders: { total: 0, limit: 20, offset: 0, items: [] },
  admin_order_detail: F.orderDetail(),
  admin_order_override_options: opts,
});

const SHEETS: ScreenCase[] = [
  {
    name: "order overrides panel",
    path: ORDER,
    fixtures: withOrder(F.overrideOptions()),
    ready: (p) => p.getByRole("button", { name: "Cancel order" }),
  },
  {
    name: "order overrides blocked",
    path: ORDER,
    fixtures: withOrder(
      F.overrideOptions({
        can_force_cancel: false,
        cancel_block: "manual_required",
        can_fix_address: false,
        address_block: "invalid_state",
        shipments: [],
        history: [],
      }),
    ),
    ready: (p) => p.getByText(/needs a person to handle it/),
  },
  {
    name: "order overrides error",
    path: ORDER,
    fixtures: withOrder(F.failWith(500, "boom")),
    ready: (p) => p.getByText("Could not load what can be changed on this order."),
  },
  {
    name: "order cancel dialog with a short reason",
    path: ORDER,
    fixtures: withOrder(F.overrideOptions()),
    ready: (p) => p.getByRole("button", { name: "Cancel order" }),
    act: async (p) => {
      await btn(p, "Cancel order").click();
      const d = p.getByRole("alertdialog");
      await d.getByRole("textbox").fill("short");
      await d.getByRole("button", { name: "Cancel order" }).click();
      await expect(d.getByText("Write a reason of at least 10 characters.")).toBeVisible();
    },
  },
  {
    name: "order fix address dialog",
    path: ORDER,
    fixtures: withOrder(F.overrideOptions()),
    ready: (p) => p.getByRole("button", { name: "Fix address" }),
    act: async (p) => {
      await btn(p, "Fix address").click();
      await expect(p.getByRole("alertdialog").getByLabel(/PIN code/)).toBeVisible();
    },
  },
  {
    name: "order change delivery mode dialog",
    path: ORDER,
    fixtures: withOrder(F.overrideOptions()),
    ready: (p) => p.getByRole("button", { name: "Change delivery mode" }),
    act: async (p) => {
      await btn(p, "Change delivery mode").click();
      await expect(p.getByRole("alertdialog").getByLabel("New delivery mode")).toBeVisible();
    },
  },
];

for (const vp of ADMIN_VIEWPORTS) {
  for (const c of SHEETS) {
    test(`admin ${c.name} (${vp.name})`, async ({ page }) => {
      await checkSheet(page, vp, c);
    });
  }
}

const KYC: ScreenCase[] = [
  {
    name: "kyc review with pre-check ticks",
    path: F.KYC_PATH,
    fixtures: F.kycFixtures(),
    ready: (p) => p.getByRole("checkbox", { name: /The name on the application matches the PAN/ }),
  },
  {
    name: "kyc review pre-check ticked",
    path: F.KYC_PATH,
    fixtures: F.kycFixtures(),
    ready: (p) => p.getByRole("checkbox", { name: /The PAN document is readable/ }),
    act: async (p) => {
      await p.getByRole("checkbox", { name: /The PAN document is readable/ }).click();
      await expect(p.getByRole("checkbox", { name: /The PAN document is readable/ })).toBeChecked();
    },
  },
  {
    name: "kyc review pre-check read only",
    path: F.KYC_PATH,
    fixtures: F.kycFixtures({
      kyc_precheck_get: F.precheck({ editable: false }, ["name_matches"]),
    }),
    ready: (p) => p.getByText("These ticks can no longer be changed for this application."),
  },
];

for (const vp of ADMIN_VIEWPORTS) {
  for (const c of KYC) {
    test(`admin ${c.name} (${vp.name})`, async ({ page }) => {
      await checkScreen(page, { app: "admin", lang: "en", viewport: vp }, c);
    });
  }
}

const PROOF: ScreenCase[] = [
  {
    name: "delivery proof photo",
    path: F.DELIVERY_EXCEPTION,
    fixtures: F.proofFixtures(),
    ready: (p) => p.getByRole("button", { name: "View photo" }),
    act: async (p) => {
      await btn(p, "View photo").click();
      await expect(
        p.getByRole("img", { name: "Photo taken by the shop at the hand-over" }),
      ).toBeVisible();
    },
  },
  {
    name: "delivery proof photo not available",
    path: F.DELIVERY_EXCEPTION,
    fixtures: F.proofFixtures({ "fn:delivery-proof-url": undefined }),
    ready: (p) => p.getByRole("button", { name: "View photo" }),
    allowUnmocked: ["fn:delivery-proof-url"],
    act: async (p) => {
      await btn(p, "View photo").click();
      await expect(p.getByText(/Could not load the photo/)).toBeVisible();
    },
  },
];

for (const vp of ADMIN_VIEWPORTS) {
  for (const c of PROOF) {
    test(`admin ${c.name} (${vp.name})`, async ({ page }) => {
      await checkSheet(page, vp, c);
    });
  }
}

const CONFIG: ScreenCase[] = [
  {
    name: "config desk",
    path: "/config",
    fixtures: F.configFixtures(),
    ready: (p) => p.getByRole("button", { name: "Approve" }),
  },
  {
    name: "config desk empty",
    path: "/config",
    fixtures: F.configFixtures({
      admin_config_proposals: { items: [] },
      admin_config_list: { items: [], next: null },
    }),
    ready: (p) => p.getByText("No proposal is waiting."),
  },
  {
    name: "config desk forbidden",
    path: "/config",
    fixtures: F.configFixtures({ admin_config_keys: F.failWith(403, "forbidden") }),
    ready: (p) => p.getByRole("heading", { name: /permission|access/i }).first(),
    allowUnmocked: ["admin_config_proposals", "admin_config_list"],
  },
  {
    name: "config propose bad key",
    path: "/config",
    fixtures: F.configFixtures(),
    ready: (p) => p.getByRole("heading", { name: "Propose a change" }),
    act: async (p) => {
      await p.getByLabel(/Setting key/).fill("env.name");
      await expect(p.getByText("This key cannot be changed on this screen.")).toBeVisible();
    },
  },
  {
    name: "config reject dialog with a short reason",
    path: "/config",
    fixtures: F.configFixtures(),
    ready: (p) => p.getByRole("button", { name: "Reject" }),
    act: async (p) => {
      await btn(p, "Reject").click();
      const d = p.getByRole("alertdialog");
      await d.getByRole("button", { name: "Reject" }).click();
      await expect(d.getByText("Write at least 10 characters.")).toBeVisible();
    },
  },
];

for (const vp of ADMIN_VIEWPORTS) {
  for (const c of CONFIG) {
    test(`admin ${c.name} (${vp.name})`, async ({ page }) => {
      await checkScreen(page, { app: "admin", lang: "en", viewport: vp }, c);
    });
  }
}

const VISITS: ScreenCase[] = [
  {
    name: "seller field visits",
    path: `/sellers/${SELLER_A}`,
    known: ["color-contrast"], // the seller status chip token, same as the "seller detail" case
    fixtures: { ...base, admin_seller_detail: sellerDetail, admin_field_visits: F.fieldVisits() },
    ready: (p) => p.getByRole("heading", { name: "Field visits" }),
  },
  {
    name: "seller field visits read only",
    path: `/sellers/${SELLER_A}`,
    known: ["color-contrast"],
    fixtures: {
      ...base,
      admin_seller_detail: sellerDetail,
      admin_field_visits: F.fieldVisits({ can_add: false }),
    },
    ready: (p) => p.getByText("Stock room is small, check again"),
  },
  {
    name: "seller field visits empty with the form",
    path: `/sellers/${SELLER_A}`,
    known: ["color-contrast"],
    fixtures: {
      ...base,
      admin_seller_detail: sellerDetail,
      admin_field_visits: F.fieldVisits({ items: [] }),
    },
    ready: (p) => p.getByText("No visit has been logged yet."),
  },
];

for (const vp of ADMIN_VIEWPORTS) {
  for (const c of VISITS) {
    test(`admin ${c.name} (${vp.name})`, async ({ page }) => {
      await checkScreen(page, { app: "admin", lang: "en", viewport: vp }, c);
    });
  }
}

const SYNONYMS: ScreenCase[] = [
  {
    name: "synonym history with restore",
    path: F.SYNONYMS_PATH,
    fixtures: F.synonymFixtures(),
    ready: (p) => p.getByRole("button", { name: "Show" }),
    act: async (p) => {
      await p.getByRole("button", { name: "Show" }).click();
      await expect(p.getByRole("button", { name: "Restore these words" })).toBeVisible();
    },
  },
  {
    name: "synonym restore dialog",
    path: F.SYNONYMS_PATH,
    fixtures: F.synonymFixtures(),
    ready: (p) => p.getByRole("button", { name: "Show" }),
    act: async (p) => {
      await p.getByRole("button", { name: "Show" }).click();
      await p.getByRole("button", { name: "Restore these words" }).click();
      await expect(p.getByRole("alertdialog")).toBeVisible();
    },
  },
];

for (const vp of ADMIN_VIEWPORTS) {
  for (const c of SYNONYMS) {
    test(`admin ${c.name} (${vp.name})`, async ({ page }) => {
      await checkScreen(page, { app: "admin", lang: "en", viewport: vp }, c);
    });
  }
}
