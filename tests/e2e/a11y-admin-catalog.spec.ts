import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  ADMIN_VIEWPORTS,
  checkScreen,
  type Env,
  type ScreenCase,
  violationLine,
} from "./helpers/a11y-signed-in";
import { adminDesksBase } from "./helpers/fixtures-admin-desks";
import { failWith, installMockBackend, never } from "./helpers/mock-backend";
import { gateToCore } from "./helpers/core-set";
import { registerAuditCapture } from "./helpers/audit-capture";

// UI audit: no-op unless AUDIT_RUN is set (tools/ui-audit).
registerAuditCapture();

// Core set only by default (helpers/core-set.ts); E2E_SIGNED_IN_FULL=1 runs every case.
gateToCore(["admin catalog banned words", "admin platform lists holidays", "admin licence kinds"]);

// Wave 3, lane 3D: the admin catalog and platform screens added or changed by migrations 0250 to 0256: Hindi category name field,
// brand rename / merge / delete, banned words, take-down, find a product, duplicates, licences (kinds and a shop's checklist) and the
// platform lists (holidays, fee bands, served and COD pincodes). Every screen is drawn from the MOCKED backend, in the
// admin app's only language (English) at a phone, a tablet and a laptop width.

const PHONE = { name: "phone", width: 390, height: 844 } as const;
const VIEWPORTS = [PHONE, ...ADMIN_VIEWPORTS] as const;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const BLOCKING = new Set(["serious", "critical"]);

const PID = "00000000-0000-4000-8000-0000000000a1";
const SID = "00000000-0000-4000-8000-0000000000b1";
const BRAND = "00000000-0000-4000-8000-0000000000c1";
const ISO = "2026-12-10T10:00:00Z";

const btn = (p: Page, name: string | RegExp) => p.getByRole("button", { name });
const tab = (p: Page, name: string | RegExp) => p.getByRole("tab", { name });

const seller = { id: SID, display_name: "Img One" };
const product = (over: Record<string, unknown> = {}) => ({
  product_id: PID,
  seller_id: SID,
  title: "Blue Pot",
  description: "Hand made clay pot",
  category: { id: "c1", name: "Pottery" },
  hsn_code: "6912",
  origin_country: "IN",
  is_maker_made: true,
  brand: null,
  status: "published",
  version: 3,
  review_reason: null,
  skus: [],
  images: [],
  missing: [],
  seller,
  own_product: false,
  ...over,
});
const takedown = (over: Record<string, unknown> = {}) => ({
  taken_down: false,
  status: "published",
  version: 3,
  reason: null,
  at: null,
  by_you: null,
  ...over,
});
const licenceRow = (over: Record<string, unknown> = {}) => ({
  code: "fssai",
  name: "fssai",
  required: true,
  required_count: 1,
  categories: ["Food"],
  status: "missing",
  number: null,
  expires_on: null,
  note: null,
  entered_at: null,
  verified_at: null,
  verified_by_you: null,
  ...over,
});
const licences = (rows: unknown[]) => ({
  seller,
  checklist: rows,
  codes: ["bis", "fssai", "toys"],
});
const brand = (over: Record<string, unknown> = {}) => ({
  id: BRAND,
  name: "Clay Works",
  verified: false,
  owner: { kind: "seller", seller_id: SID, display_name: "Img One" },
  products: 2,
  live_products: 1,
  other_shops: 0,
  ...over,
});
const category = {
  id: "00000000-0000-4000-8000-0000000000d1",
  parent_id: null,
  slug: "pottery",
  name: "Pottery",
  name_hi: null,
  depth: 1,
  sort_order: 1,
  wave: 1,
  active: true,
  restricted: false,
  required_licences: [] as string[],
  child_count: 0,
  attribute_count: 0,
  live_products: 3,
  live_sellers: 1,
};

const base = {
  ...adminDesksBase,
  moderation_flags: { flags: [] },
  moderation_product: product(),
  moderation_takedown_state: takedown(),
  admin_seller_licences: licences([licenceRow()]),
  admin_licence_kinds: { fixed: ["bis", "fssai", "toys"], kinds: [], limit: 100 },
  admin_banned_keywords_list: { items: [], limit: 500 },
  admin_category_attributes: { own: [], inherited: [] },
  admin_categories_list: {
    categories: [category],
    licence_codes: ["bis", "fssai", "toys"],
    truncated: false,
  },
  admin_duplicate_groups: { groups: [], total_groups: 0, truncated: false, recent: [] },
  moderation_find_products: { items: [] },
  admin_holidays_list: { limit: 400, items: [] },
  admin_fee_bands_list: { limit: 50, items: [] },
  admin_pincodes_list: { items: [], next: null, total: 0, limit: 30000 },
};

type Case = ScreenCase & { loading?: string };

const CASES: Case[] = [
  // ---- brands
  {
    name: "admin brands rename dialog",
    path: "/brands",
    fixtures: {
      ...base,
      admin_brands_list: { items: [brand()], total: 1, next: null },
      admin_brand_detail: { brand: brand(), products: [], history: [] },
    },
    ready: (p) => btn(p, /^Review$/).first(),
    act: async (p) => {
      await btn(p, /^Review$/)
        .first()
        .click();
      await btn(p, "Rename").click();
      await expect(p.getByRole("dialog")).toBeVisible();
    },
  },
  // ---- governance
  {
    name: "admin catalog banned words empty",
    path: "/catalog-governance?tab=banned",
    fixtures: base,
    ready: (p) => p.getByText("No banned words yet"),
  },
  {
    name: "admin catalog banned words list and remove dialog",
    path: "/catalog-governance?tab=banned",
    fixtures: {
      ...base,
      admin_banned_keywords_list: {
        items: [{ id: "k1", word: "gucci", note: "brand", created_at: ISO, by_you: false }],
        limit: 500,
      },
    },
    ready: (p) => p.getByText("gucci"),
    act: async (p) => {
      await btn(p, "Remove").click();
      await expect(p.getByRole("dialog")).toBeVisible();
    },
  },
  {
    name: "admin catalog banned words validation",
    path: "/catalog-governance?tab=banned",
    fixtures: base,
    ready: (p) => p.getByText("No banned words yet"),
    act: async (p) => {
      await btn(p, "Add word").click();
      await expect(p.getByText("Type at least 2 characters.")).toBeVisible();
    },
  },
  {
    name: "admin catalog banned words error",
    path: "/catalog-governance?tab=banned",
    fixtures: { ...base, admin_banned_keywords_list: failWith(500, "boom") },
    ready: (p) => p.getByText("We could not load the banned words"),
  },
  {
    name: "admin licence kinds empty",
    path: "/catalog-governance?tab=licences",
    fixtures: base,
    ready: (p) => p.getByText("No extra kinds yet"),
  },
  {
    name: "admin licence kinds list and delete dialog",
    path: "/catalog-governance?tab=licences",
    fixtures: {
      ...base,
      admin_licence_kinds: {
        fixed: ["bis", "fssai", "toys"],
        kinds: [
          {
            code: "halal",
            name: "Halal",
            note: null,
            created_at: ISO,
            by_you: true,
            categories: 0,
            shops: 0,
          },
        ],
        limit: 100,
      },
    },
    ready: (p) => p.getByText("(halal)"),
    act: async (p) => {
      await btn(p, "Delete").click();
      await expect(p.getByRole("dialog")).toBeVisible();
    },
  },
  {
    name: "admin licence kinds validation",
    path: "/catalog-governance?tab=licences",
    fixtures: base,
    ready: (p) => p.getByText("No extra kinds yet"),
    act: async (p) => {
      await p.getByLabel(/^Code/).fill("Bad Code");
      await btn(p, "Save kind").click();
      await expect(p.getByText(/Use lower-case letters/)).toBeVisible();
    },
  },
  {
    name: "admin category edit with Hindi name",
    path: "/catalog-governance",
    fixtures: base,
    ready: (p) => btn(p, /Pottery/),
    act: async (p) => {
      await btn(p, /Pottery/).click();
      await btn(p, "Edit").click();
      await expect(p.getByLabel("Name in Hindi")).toBeVisible();
    },
  },
  // ---- moderation: queue, find, duplicates
  {
    name: "admin moderation find a product",
    path: "/moderation",
    fixtures: {
      ...base,
      moderation_find_products: {
        items: [{ product_id: PID, title: "Blue Pot", status: "published", version: 3, seller }],
      },
    },
    ready: (p) => tab(p, "Find a product"),
    act: async (p) => {
      await tab(p, "Find a product").click();
      await p.getByLabel(/Product title/).fill("blue");
      await expect(p.getByRole("link", { name: "Blue Pot" })).toBeVisible();
    },
  },
  {
    name: "admin moderation find empty",
    path: "/moderation",
    fixtures: base,
    ready: (p) => tab(p, "Find a product"),
    act: async (p) => {
      await tab(p, "Find a product").click();
      await p.getByLabel(/Product title/).fill("zzz");
      await expect(p.getByText("No product found")).toBeVisible();
    },
  },
  {
    name: "admin moderation duplicates empty",
    path: "/moderation",
    fixtures: base,
    ready: (p) => tab(p, "Duplicates"),
    act: async (p) => {
      await tab(p, "Duplicates").click();
      await expect(p.getByText("No duplicates found")).toBeVisible();
    },
  },
  {
    name: "admin moderation duplicates groups and confirm",
    path: "/moderation",
    fixtures: {
      ...base,
      admin_duplicate_groups: {
        groups: [
          {
            seller,
            title: "clay pot",
            products: [
              {
                product_id: PID,
                title: "Clay Pot",
                status: "published",
                version: 3,
                created_at: ISO,
              },
              {
                product_id: "00000000-0000-4000-8000-0000000000a2",
                title: "clay pot!",
                status: "draft",
                version: 1,
                created_at: ISO,
              },
            ],
          },
        ],
        total_groups: 1,
        truncated: false,
        recent: [],
      },
    },
    ready: (p) => tab(p, "Duplicates"),
    act: async (p) => {
      await tab(p, "Duplicates").click();
      await p.getByLabel(/Reason \(the shop sees this\)/).fill("Same product listed twice");
      await btn(p, "Archive the other as a duplicate").click();
      await expect(p.getByRole("alertdialog")).toBeVisible();
    },
  },
  {
    name: "admin moderation duplicates error",
    path: "/moderation",
    fixtures: { ...base, admin_duplicate_groups: failWith(500, "boom") },
    ready: (p) => tab(p, "Duplicates"),
    act: async (p) => {
      await tab(p, "Duplicates").click();
      await expect(p.getByText("We could not load the duplicates")).toBeVisible();
    },
    allowUnmocked: [],
  },
  // ---- moderation review: take-down, flags, licences
  {
    name: "admin review published product with take-down and licences",
    path: `/moderation/${PID}`,
    fixtures: base,
    ready: (p) => p.getByText("Licences of Img One"),
  },
  {
    name: "admin review take-down confirm",
    path: `/moderation/${PID}`,
    fixtures: base,
    ready: (p) => p.getByText("Licences of Img One"),
    act: async (p) => {
      await p.getByLabel(/Reason \(the shop sees this\)/).fill("Counterfeit claim, ticket 12");
      await btn(p, "Take down").click();
      await expect(p.getByRole("alertdialog")).toBeVisible();
    },
  },
  {
    name: "admin review take-down validation",
    path: `/moderation/${PID}`,
    fixtures: base,
    ready: (p) => p.getByText("Licences of Img One"),
    act: async (p) => {
      await btn(p, "Take down").click();
      await expect(p.getByText(/Write a reason of at least 5 characters/)).toBeVisible();
    },
  },
  {
    name: "admin review taken-down product with lift",
    path: `/moderation/${PID}`,
    fixtures: {
      ...base,
      moderation_product: product({ status: "paused" }),
      moderation_takedown_state: takedown({
        taken_down: true,
        status: "paused",
        reason: "Counterfeit claim",
        at: ISO,
        by_you: true,
      }),
    },
    ready: (p) => btn(p, "Lift takedown"),
  },
  {
    name: "admin review licence checklist with verified and expired",
    path: `/moderation/${PID}`,
    fixtures: {
      ...base,
      admin_seller_licences: licences([
        licenceRow({
          status: "verified",
          number: "12345678901234",
          verified_at: ISO,
          entered_at: ISO,
          verified_by_you: false,
        }),
        licenceRow({
          code: "bis",
          name: "bis",
          status: "expired",
          number: "BIS-1",
          expires_on: "2020-01-01",
          entered_at: ISO,
        }),
        licenceRow({
          code: "toys",
          name: "toys",
          required: false,
          status: "unverified",
          number: "T-1",
          entered_at: ISO,
        }),
      ]),
    },
    ready: (p) => p.getByText("Licences of Img One"),
  },
  {
    name: "admin review licences error",
    path: `/moderation/${PID}`,
    fixtures: { ...base, admin_seller_licences: failWith(500, "boom") },
    ready: (p) => p.getByText("We could not load the licences."),
  },
  // ---- platform lists
  {
    name: "admin platform lists holidays empty",
    path: "/platform-lists",
    fixtures: base,
    ready: (p) => p.getByText("No holidays yet"),
  },
  {
    name: "admin platform lists holidays list and delete dialog",
    path: "/platform-lists",
    fixtures: {
      ...base,
      admin_holidays_list: {
        limit: 400,
        items: [
          { id: "h1", on_date: "2027-01-26", name: "Republic Day", note: null, by_you: true },
        ],
      },
    },
    ready: (p) => p.getByText("Republic Day"),
    act: async (p) => {
      await btn(p, "Delete").click();
      await expect(p.getByRole("dialog")).toBeVisible();
    },
  },
  {
    name: "admin platform lists holidays validation",
    path: "/platform-lists",
    fixtures: base,
    ready: (p) => p.getByText("No holidays yet"),
    act: async (p) => {
      await btn(p, "Add holiday").click();
      await expect(p.getByText("Choose a date.")).toBeVisible();
    },
  },
  {
    name: "admin platform lists holidays error",
    path: "/platform-lists",
    fixtures: { ...base, admin_holidays_list: failWith(500, "boom") },
    ready: (p) => p.getByText("We could not load the holidays"),
  },
  {
    name: "admin platform lists fee bands list",
    path: "/platform-lists?tab=bands",
    fixtures: {
      ...base,
      admin_fee_bands_list: {
        limit: 50,
        items: [
          {
            id: "b1",
            name: "Small",
            min_paise: 0,
            max_paise: 50000,
            fee_paise: 4000,
            note: null,
            by_you: true,
          },
        ],
      },
    },
    ready: (p) => p.getByText("Small"),
  },
  {
    name: "admin platform lists fee bands validation",
    path: "/platform-lists?tab=bands",
    fixtures: base,
    ready: (p) => p.getByText("No fee bands yet"),
    act: async (p) => {
      await btn(p, "Add band").click();
      await expect(p.getByText("Write a name of at least 2 characters.")).toBeVisible();
    },
  },
  {
    name: "admin platform lists served pincodes list",
    path: "/platform-lists?tab=served",
    fixtures: {
      ...base,
      admin_pincodes_list: {
        items: [{ pincode: "324001", note: "Kota", added_at: ISO, by_you: true }],
        next: null,
        total: 1,
        limit: 30000,
      },
    },
    ready: (p) => p.getByText("324001"),
  },
  {
    name: "admin platform lists cod pincodes empty and validation",
    path: "/platform-lists?tab=cod",
    fixtures: base,
    ready: (p) => p.getByText("No pincodes yet"),
    act: async (p) => {
      await btn(p, "Add pincodes").click();
      await expect(p.getByText("Paste at least one pincode.")).toBeVisible();
    },
  },
  {
    name: "admin platform lists no access",
    path: "/platform-lists",
    fixtures: {
      ...base,
      holds_permission: (args: unknown) =>
        (args as { p_key?: string }).p_key !== "platform.lists.manage",
    },
    ready: (p) => p.getByText("You do not have access to this desk"),
  },
];

/** The loading state: one RPC is held back, the skeleton is on screen, axe finds nothing serious, nothing crashes. */
const LOADING: { name: string; path: string; hold: string }[] = [
  {
    name: "admin catalog banned words loading",
    path: "/catalog-governance?tab=banned",
    hold: "admin_banned_keywords_list",
  },
  {
    name: "admin licence kinds loading",
    path: "/catalog-governance?tab=licences",
    hold: "admin_licence_kinds",
  },
  {
    name: "admin platform lists holidays loading",
    path: "/platform-lists",
    hold: "admin_holidays_list",
  },
  {
    name: "admin platform lists pincodes loading",
    path: "/platform-lists?tab=served",
    hold: "admin_pincodes_list",
  },
  {
    name: "admin review licences loading",
    path: `/moderation/${PID}`,
    hold: "admin_seller_licences",
  },
];

for (const vp of VIEWPORTS) {
  for (const c of CASES) {
    test(`${c.name} [${vp.name} ${vp.width}px]`, async ({ page }) => {
      const env: Env = { app: "admin", lang: "en", viewport: vp };
      await checkScreen(page, env, c);
    });
  }
  for (const l of LOADING) {
    test(`${l.name} [${vp.name} ${vp.width}px]`, async ({ page }) => {
      test.slow();
      await page.setViewportSize(vp);
      const gate = never();
      const mock = await installMockBackend(page, {
        fixtures: { ...base, [l.hold]: gate.fixture },
      });
      const pageErrors: string[] = [];
      page.on("pageerror", (e) => pageErrors.push(e.message));
      await page.goto(l.path, { waitUntil: "domcontentloaded" });
      await expect(page.locator("main").first()).toBeAttached({ timeout: 45_000 });
      await page.waitForTimeout(1200);
      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect(
        results.violations.filter((v) => BLOCKING.has(v.impact ?? "")).map(violationLine),
        `axe violations while loading ${l.path}`,
      ).toEqual([]);
      gate.release();
      await page.waitForTimeout(300);
      expect(pageErrors, `script errors while loading ${l.path}`).toEqual([]);
      expect(mock.unmocked, `RPCs with no fixture while loading ${l.path}`).toEqual([]);
    });
  }
}
