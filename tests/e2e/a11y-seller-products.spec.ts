import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  checkScreen,
  focusRingProblems,
  headingProblems,
  SELLER_VIEWPORT,
  smallTargets,
  type ScreenCase,
} from "./helpers/a11y-signed-in";
import {
  attributes,
  choiceField,
  detail,
  detailFixtures,
  listFixtures,
  listItem,
  listItems,
  productsBase,
  sku,
  textField,
} from "./helpers/fixtures-products";
import { failWith, installMockBackend, never, type MockFixture } from "./helpers/mock-backend";
import { gateToCore } from "./helpers/core-set";
import { registerAuditCapture } from "./helpers/audit-capture";

// UI audit: no-op unless AUDIT_RUN is set (tools/ui-audit).
registerAuditCapture();

// Core set only by default (helpers/core-set.ts); E2E_SIGNED_IN_FULL=1 runs every case.
gateToCore([
  "seller products: list: all statuses, chips, low stock (en)",
  "seller products: detail: draft with variants, photos, customisation, missing list (en)",
  "seller products: detail: draft with variants, photos, customisation, missing list (hi)",
]);

// Accessibility of the seller PRODUCT screens, drawn from the MOCKED backend (helpers/mock-backend.ts): list,
// create, detail with variants / price / stock / customisation / photos / publish actions, and bulk import. Each
// case runs in English and Hindi at 360 px. Delete, Archive and photo Remove ask in a ConfirmDialog (wave 1 T2): the
// delete case checks the dialog's name, focus and both choices.

type Lang = "en" | "hi";
const LANGS: Lang[] = ["en", "hi"];

const messages: Record<Lang, Record<string, unknown>> = {
  en: JSON.parse(
    readFileSync(resolve(process.cwd(), "packages/i18n/locales/en/products.json"), "utf8"),
  ),
  hi: JSON.parse(
    readFileSync(resolve(process.cwd(), "packages/i18n/locales/hi/products.json"), "utf8"),
  ),
};
const common: Record<Lang, Record<string, unknown>> = {
  en: JSON.parse(
    readFileSync(resolve(process.cwd(), "packages/i18n/locales/en/common.json"), "utf8"),
  ),
  hi: JSON.parse(
    readFileSync(resolve(process.cwd(), "packages/i18n/locales/hi/common.json"), "utf8"),
  ),
};
/** "Show more", the one load-more wording of the seller app (common.sellerUi.showMore). */
const showMore = (lang: Lang) =>
  (common[lang]["sellerUi"] as Record<string, string>)["showMore"] as string;
/** The app's own words for a key, so the spec drives the Hindi screens by their Hindi labels. */
function tr(lang: Lang, key: string, params: Record<string, string | number> = {}): string {
  let v: unknown = messages[lang];
  for (const part of key.split(".")) v = (v as Record<string, unknown> | undefined)?.[part];
  if (typeof v !== "string") throw new Error(`no message ${lang}:${key}`);
  // ICU plurals ({count, plural, one {# row} other {# rows}}, wave 1 T5): pick the branch, then fill # and {x}.
  const plural = v.replace(
    /\{(\w+), plural, one \{([^{}]*(?:\{\w+\}[^{}]*)*)\} other \{([^{}]*(?:\{\w+\}[^{}]*)*)\}\}/g,
    (_, k: string, one: string, other: string) =>
      (Number(params[k]) === 1 ? one : other).replace(/#/g, String(params[k])),
  );
  return plural.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? `{${k}}`));
}
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first();
const submitOf = (page: Page, name: string) =>
  page.locator("form").getByRole("button", { name, exact: true }).first();

// ---------- reusable checks ----------

/** Every aria-invalid control names a visible error element through aria-describedby, and the error is announced. */
async function expectFieldErrorsTied(page: Page, minimum: number) {
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    let found = 0;
    for (const el of document.querySelectorAll<HTMLElement>("[aria-invalid=true]")) {
      found++;
      const ids = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
      const err = ids
        .map((i) => document.getElementById(i))
        .find((n) => n?.getAttribute("role") === "alert");
      if (!err || !(err.textContent ?? "").trim()) out.push(el.id || el.tagName);
    }
    return { out, found };
  });
  expect(bad.found, "invalid controls found").toBeGreaterThanOrEqual(minimum);
  expect(bad.out, "invalid controls without an announced error").toEqual([]);
}

/** Every visible form control has an accessible name (label, aria-label). */
async function expectControlsNamed(page: Page) {
  const unnamed = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(
      "main input:not([type=hidden]), main select, main textarea",
    )) {
      const s = getComputedStyle(el);
      if (s.display === "none" || s.visibility === "hidden") continue;
      const labels = (el as HTMLInputElement).labels?.length ?? 0;
      if (!labels && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby"))
        out.push(`${el.tagName.toLowerCase()}#${el.id}`);
    }
    return out;
  });
  expect(unnamed, "controls without a label").toEqual([]);
}

async function expectAlertVisible(page: Page) {
  await expect(page.locator("[role=alert]:visible").first()).toBeVisible();
}

/**
 * Variant of checkScreen for states where a request is held open on purpose (loading, a running import): it never
 * waits for the network to go quiet. Checks axe, headings, targets, focus ring and page errors.
 */
async function checkPending(
  page: Page,
  lang: Lang,
  c: Pick<ScreenCase, "path" | "fixtures"> & {
    act?: (page: Page) => Promise<void>;
    waitFor: (page: Page) => Locator;
    known?: string[];
  },
) {
  test.slow();
  await page.setViewportSize(SELLER_VIEWPORT);
  const mock = await installMockBackend(page, { fixtures: c.fixtures, lang });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(c.path, { waitUntil: "domcontentloaded" });
  await expect(page.locator("main").first()).toBeVisible({ timeout: 45_000 });
  if (c.act) await c.act(page);
  await expect(c.waitFor(page)).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(400);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const blocking = results.violations.filter(
    (v) => ["serious", "critical"].includes(v.impact ?? "") && !(c.known ?? []).includes(v.id),
  );
  expect(
    blocking.map((v) => `${v.id} ${v.nodes.map((n) => n.target.join(" ")).join("|")}`),
  ).toEqual([]);
  expect(await headingProblems(page)).toEqual([]);
  expect(await smallTargets(page, 48, [])).toEqual([]);
  expect(await focusRingProblems(page)).toEqual([]);
  expect(errors).toEqual([]);
  expect(mock.unmocked).toEqual([]);
}

// ---------- screens ----------

type Case = (lang: Lang) => ScreenCase;
const SCREENS: Case[] = [];
const add = (c: Case) => SCREENS.push(c);

// ===== LIST =====
add(() => ({
  name: "list: all statuses, chips, low stock",
  path: "/products",
  fixtures: listFixtures(),
  ready: (p) => p.getByText("Test lamp 4").filter({ visible: true }).first(),
  act: async (page) => {
    // the status filter is a labelled nav, the current chip is marked, the cards are links with a name
    await expect(
      page.getByRole("navigation").filter({ has: page.locator("[aria-current=page]") }),
    ).toHaveCount(2); // the bottom nav (Products tab) and the status filter nav
    expect(await page.locator("ul li a[href^='/products/0']").count()).toBeGreaterThan(5);
  },
}));
add(() => ({
  name: "list: filtered by status (draft)",
  path: "/products?status=draft",
  fixtures: listFixtures([listItem(2, { status: "draft", listing_status: null })], { draft: 1 }),
  ready: (p) => p.getByText("Test lamp 2").filter({ visible: true }).first(),
}));
add(() => ({
  name: "list: search text in the URL",
  path: "/products?q=lamp",
  fixtures: listFixtures(listItems.slice(0, 2)),
  ready: (p) => p.getByText("Test lamp 1").filter({ visible: true }).first(),
}));
add((lang) => ({
  name: "list: next page button",
  path: "/products",
  fixtures: listFixtures(listItems, undefined, { updated_at: "2026-12-01T00:00:00Z", id: "x" }),
  ready: (p) => button(p, showMore(lang)),
}));
add(() => ({
  name: "list: empty",
  path: "/products",
  fixtures: listFixtures([], {}),
  ready: (p) => p.locator("[role=status]").first(),
}));
add(() => ({
  name: "list: empty with a filter",
  path: "/products?status=paused",
  fixtures: listFixtures([], {}),
  ready: (p) => p.locator("[role=status]").first(),
}));
add((lang) => ({
  name: "list: error with retry",
  path: "/products",
  fixtures: { ...productsBase, seller_products: failWith(500, "boom") },
  ready: (p) => button(p, tr(lang, "retry")),
  act: expectAlertVisible,
}));

// ===== CREATE =====
add(() => ({
  name: "create: empty form",
  path: "/products/new",
  fixtures: productsBase,
  ready: (p) => p.locator("form"),
  act: async (page) => {
    await expectControlsNamed(page);
  },
}));
add((lang) => ({
  name: "create: validation errors on every required field",
  path: "/products/new",
  fixtures: productsBase,
  ready: (p) => p.locator("form"),
  act: async (page) => {
    await submitOf(page, tr(lang, "form.create")).click();
    await expect(page.locator("[aria-invalid=true]")).toHaveCount(3); // name, category, hsn (origin defaults to IN)
    await expectFieldErrorsTied(page, 3);
    await expectControlsNamed(page);
  },
}));
add(() => ({
  name: "create: category chosen, attributes shown",
  path: "/products/new",
  fixtures: productsBase,
  ready: (p) => p.locator("form"),
  act: async (page) => {
    await page.locator("select").first().selectOption({ index: 1 });
    await expect(page.locator("fieldset")).toBeVisible();
    await expectControlsNamed(page);
  },
}));
add((lang) => ({
  name: "create: attribute errors (required and invalid)",
  path: "/products/new",
  fixtures: productsBase,
  ready: (p) => p.locator("form"),
  act: async (page) => {
    await page.locator("select").first().selectOption({ index: 1 });
    await expect(page.locator("fieldset")).toBeVisible();
    await page.locator("fieldset input").nth(1).fill("abc"); // number attribute, not a number
    await submitOf(page, tr(lang, "form.create")).click();
    // name and HSN (the category is chosen), the empty required "Material" and the non-number "Height in cm"
    await expect(page.locator("[aria-invalid=true]")).toHaveCount(4);
    await expectFieldErrorsTied(page, 4);
  },
}));
add(() => ({
  name: "create: attributes failed to load",
  path: "/products/new",
  fixtures: { ...productsBase, list_category_attributes: failWith(500, "boom") },
  ready: (p) => p.locator("form"),
  act: async (page) => {
    await page.locator("select").first().selectOption({ index: 1 });
    await expectAlertVisible(page);
  },
}));

// ===== DETAIL =====
const D = (path = "/products/00000000-0000-4000-8000-000000000201") => path;
add((lang) => ({
  name: "detail: draft with variants, photos, customisation, missing list",
  path: D(),
  fixtures: detailFixtures({
    can_submit: false,
    missing: ["image", "price:LAMP-1", "attribute:material", "title_hi"],
  }),
  ready: (p) => button(p, tr(lang, "actions.submit")),
  act: async (page) => {
    await expectControlsNamed(page);
    await expect(
      page.getByRole("button", { name: tr(lang, "actions.submit"), exact: true }),
    ).toBeDisabled();
  },
}));
add(() => ({
  name: "detail: draft ready to send for review, no photos, no variants, no customisation",
  path: D(),
  fixtures: detailFixtures({ skus: [], images: [], customisation_fields: [] }),
  // the details form; with no photo the photo upload form is drawn too, so take the first
  ready: (p) => p.locator("form").first(),
}));
add((lang) => ({
  name: "detail: published (read only, pause)",
  path: D(),
  fixtures: detailFixtures({
    status: "published",
    can_edit: false,
    can_submit: false,
    listing_status: "published",
  }),
  ready: (p) => button(p, tr(lang, "actions.pause")),
}));
add((lang) => ({
  name: "detail: paused (resume, archive)",
  path: D(),
  fixtures: detailFixtures({ status: "paused" }),
  ready: (p) => button(p, tr(lang, "actions.resume")),
}));
add(() => ({
  name: "detail: rejected with a reason",
  path: D(),
  fixtures: detailFixtures({ status: "rejected", review_reason: "Photo is blurry" }),
  ready: (p) => p.getByText("Photo is blurry", { exact: false }),
}));
add(() => ({
  name: "detail: in review",
  path: D(),
  fixtures: detailFixtures({ status: "in_review", can_edit: false, can_submit: false }),
  ready: (p) => p.locator("[role=alert], [role=status]").first(),
}));
add(() => ({
  name: "detail: archived",
  path: D(),
  fixtures: detailFixtures({ status: "archived", can_edit: false, can_submit: false }),
  // the read-only details (products-16) and the category details are both definition lists
  ready: (p) => p.locator("dl").first(),
}));
add(() => ({
  name: "detail: not found",
  path: D(),
  fixtures: { ...productsBase, seller_get_product: failWith(400, "not_found") },
  // not found is a status with a way back (NotFoundState), not an error alert with Try again
  ready: (p) =>
    p
      .getByRole("heading", { level: 1, name: tr("en", "errors.notFound") })
      .or(p.getByRole("heading", { level: 1, name: tr("hi", "errors.notFound") })),
}));
add((lang) => ({
  name: "detail: load error with retry",
  path: D(),
  fixtures: { ...productsBase, seller_get_product: failWith(500, "boom") },
  ready: (p) => button(p, tr(lang, "retry")),
}));
add((lang) => ({
  name: "detail: delete confirmation (dialog)",
  path: D(),
  fixtures: detailFixtures({}),
  ready: (p) => button(p, tr(lang, "actions.delete")),
  act: async (page) => {
    const opener = button(page, tr(lang, "actions.delete"));
    await opener.click();
    // the confirmation is a named alertdialog whose act names the deed, and both choices are reachable by keyboard
    const dialog = page.getByRole("alertdialog", { name: tr(lang, "actions.deleteConfirm") });
    await expect(dialog).toBeVisible();
    const yes = dialog.getByRole("button", { name: tr(lang, "actions.deleteYes"), exact: true });
    await expect(yes).toBeVisible();
    await yes.focus();
    await expect(yes).toBeFocused();
    await dialog.getByRole("button", { name: tr(lang, "actions.deleteNo"), exact: true }).click();
    await expect(dialog).toBeHidden();
    await opener.click(); // reopen so the screenshot state under axe has it open
  },
}));
add((lang) => ({
  name: "detail: server refuses an action (error alert)",
  path: D(),
  fixtures: detailFixtures({}, { seller_submit_product: failWith(400, "incomplete") }),
  ready: (p) => button(p, tr(lang, "actions.submit")),
  act: async (page) => {
    await button(page, tr(lang, "actions.submit")).click();
    await expectAlertVisible(page);
  },
}));
add((lang) => ({
  name: "detail: product form validation errors",
  path: D(),
  fixtures: detailFixtures({}),
  ready: (p) => p.locator("form").first(),
  act: async (page) => {
    await page.locator("form").first().locator("input").first().fill("");
    await submitOf(page, tr(lang, "form.save")).click();
    await expectFieldErrorsTied(page, 1);
  },
}));
add((lang) => ({
  name: "detail: product form saved message",
  path: D(),
  fixtures: detailFixtures({}),
  ready: (p) => p.locator("form").first(),
  act: async (page) => {
    await submitOf(page, tr(lang, "form.save")).click(); // nothing changed: "saved" without a call
    await expect(page.locator("[role=alert], [role=status]").first()).toBeVisible();
  },
}));

// variants
add((lang) => ({
  name: "detail: add variant form",
  path: D(),
  fixtures: detailFixtures({}),
  ready: (p) => button(p, tr(lang, "sku.add")),
  act: async (page) => {
    await button(page, tr(lang, "sku.add")).click();
    await expect(button(page, tr(lang, "sku.save"))).toBeVisible();
    await expectControlsNamed(page);
  },
}));
add((lang) => ({
  name: "detail: add variant, made to order shows lead time",
  path: D(),
  fixtures: detailFixtures({}),
  ready: (p) => button(p, tr(lang, "sku.add")),
  act: async (page) => {
    await button(page, tr(lang, "sku.add")).click();
    // the variant form (the one with the Save variant button); the product form above it has its own selects
    const skuForm = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: tr(lang, "sku.save"), exact: true }) });
    await skuForm.getByLabel(tr(lang, "sku.type")).selectOption("made_to_order");
    await expect(skuForm.getByLabel(tr(lang, "sku.leadTime"))).toBeVisible();
    await expectControlsNamed(page);
  },
}));
add((lang) => ({
  name: "detail: variant form validation error",
  path: D(),
  fixtures: detailFixtures({}),
  ready: (p) => button(p, tr(lang, "sku.add")),
  act: async (page) => {
    await button(page, tr(lang, "sku.add")).click();
    await button(page, tr(lang, "sku.save")).click();
    await expectAlertVisible(page);
  },
}));
add((lang) => ({
  name: "detail: edit variant",
  path: D(),
  fixtures: detailFixtures({
    skus: [
      sku(),
      sku({
        sku_id: "00000000-0000-4000-8000-000000000402",
        seller_sku: "LAMP-2",
        active: false,
        stock_type: "made_to_order",
        lead_time_days: 5,
        stock: null,
        selling_paise: null,
      }),
    ],
  }),
  ready: (p) => p.getByRole("button", { name: `${tr(lang, "sku.edit")} LAMP-1` }),
  act: async (page) => {
    await page.getByRole("button", { name: `${tr(lang, "sku.edit")} LAMP-1` }).click();
    await expect(button(page, tr(lang, "sku.save"))).toBeVisible();
  },
}));
add((lang) => ({
  name: "detail: price and stock validation errors",
  path: D(),
  fixtures: detailFixtures({}),
  ready: (p) => button(p, tr(lang, "money.savePrice")),
  act: async (page) => {
    const selling = page.getByLabel(tr(lang, "money.selling"), { exact: true });
    await selling.fill("0");
    await button(page, tr(lang, "money.savePrice")).click();
    await expectAlertVisible(page);
    const qty = page.getByLabel(tr(lang, "stockForm.onHand"), { exact: true });
    await qty.fill("-3");
    await button(page, tr(lang, "stockForm.save")).click();
    await expectAlertVisible(page);
  },
}));
add((lang) => ({
  name: "detail: server error on price save",
  path: D(),
  fixtures: detailFixtures({}, { seller_set_price: failWith(400, "stale_version") }),
  ready: (p) => button(p, tr(lang, "money.savePrice")),
  act: async (page) => {
    await button(page, tr(lang, "money.savePrice")).click();
    await expectAlertVisible(page);
  },
}));
add((lang) => ({
  name: "detail: made to order variant has no stock form",
  path: D(),
  fixtures: detailFixtures({
    skus: [sku({ stock_type: "made_to_order", lead_time_days: 5, stock: null })],
  }),
  ready: (p) => button(p, tr(lang, "money.savePrice")),
}));

// customisation
add((lang) => ({
  name: "detail: customisation add text field form",
  path: D(),
  fixtures: detailFixtures({}),
  ready: (p) => button(p, tr(lang, "customisation.add")),
  act: async (page) => {
    await button(page, tr(lang, "customisation.add")).click();
    await expect(
      page.getByRole("form", { name: tr(lang, "customisation.formLabel") }),
    ).toBeVisible();
    await expectControlsNamed(page);
  },
}));
add((lang) => ({
  name: "detail: customisation choice field with options",
  path: D(),
  fixtures: detailFixtures({}),
  ready: (p) => button(p, tr(lang, "customisation.add")),
  act: async (page) => {
    await button(page, tr(lang, "customisation.add")).click();
    const form = page.getByRole("form", { name: tr(lang, "customisation.formLabel") });
    await form.locator("select").selectOption("choice");
    await expect(form.locator("fieldset")).toBeVisible();
    await button(page, tr(lang, "customisation.addOption")).click();
    await expectControlsNamed(page);
  },
}));
add((lang) => ({
  name: "detail: customisation form validation error",
  path: D(),
  fixtures: detailFixtures({}),
  ready: (p) => button(p, tr(lang, "customisation.add")),
  act: async (page) => {
    await button(page, tr(lang, "customisation.add")).click();
    await button(page, tr(lang, "customisation.save")).click();
    await expectAlertVisible(page);
  },
}));
add((lang) => ({
  name: "detail: customisation edit existing choice field",
  path: D(),
  fixtures: detailFixtures({ customisation_fields: [textField, choiceField] }),
  ready: (p) => p.getByRole("button", { name: `${tr(lang, "customisation.edit")} Colour` }),
  act: async (page) => {
    await page.getByRole("button", { name: `${tr(lang, "customisation.edit")} Colour` }).click();
    await expect(
      page.getByRole("form", { name: tr(lang, "customisation.formLabel") }),
    ).toBeVisible();
  },
}));
add(() => ({
  name: "detail: customisation read only (published with fields)",
  path: D(),
  fixtures: detailFixtures({ status: "published", can_edit: false, can_submit: false }),
  ready: (p) => p.getByText("Engraving").first(),
}));

// photos
add((lang) => ({
  name: "detail: photos, no file chosen error",
  path: D(),
  fixtures: detailFixtures({}),
  ready: (p) => button(p, tr(lang, "images.upload")),
  act: async (page) => {
    await button(page, tr(lang, "images.upload")).click();
    await expectAlertVisible(page);
    await expectFieldErrorsTied(page, 0);
  },
}));
add((lang) => ({
  name: "detail: photos, wrong file type error",
  path: D(),
  fixtures: detailFixtures({}),
  ready: (p) => button(p, tr(lang, "images.upload")),
  act: async (page) => {
    await page.locator("input[type=file][multiple]").setInputFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("not a picture"),
    });
    await button(page, tr(lang, "images.upload")).click();
    await expectAlertVisible(page);
    await expect(page.locator("ul[aria-live=polite] li").first()).toBeVisible(); // per-file state is announced
  },
}));
add((lang) => ({
  name: "detail: photos, none yet",
  path: D(),
  fixtures: detailFixtures({ images: [] }),
  ready: (p) => button(p, tr(lang, "images.upload")),
}));
add((lang) => ({
  name: "detail: photos, limit reached",
  path: D(),
  fixtures: detailFixtures({
    images: Array.from({ length: 8 }, (_, i) => ({
      id: `00000000-0000-4000-8000-00000000060${i}`,
      path: `product-media/a/${i}.webp`,
      alt: `Lamp ${i}`,
      position: i,
    })),
  }),
  ready: (p) => p.getByRole("button", { name: `${tr(lang, "images.remove")} 1` }),
}));

// ===== IMPORT =====
const HEADER =
  "product_ref,title,category,description,hsn_code,origin_country,made_by_me,sku_code,stock_type,lead_time_days,mrp,selling_price,stock_qty";
const GOOD = "P1,Blue clay pot,Home decor,Hand made,6912,IN,yes,POT-S,ready,,1000,799,10";
const BAD = "P2,,Nowhere,,12,IN,maybe,,ready,,abc,5000,x";
const csv = (...rows: string[]) => ({
  name: "sheet.csv",
  mimeType: "text/csv",
  buffer: Buffer.from([HEADER, ...rows].join("\r\n")),
});
/** api.get_pickup_address (0110): the shop has one unless a case says otherwise. */
const pickupAddress = (hasAddress = true) => ({
  seller_id: "00000000-0000-4000-8000-000000000001",
  label: hasAddress ? "Shop" : null,
  address: hasAddress ? { line1: "1 Test Road", city: "Kota" } : null,
  pincode: hasAddress ? "324001" : null,
  version: 1,
  has_address: hasAddress,
  can_edit: true,
  updated_at: null,
});
const importFixtures = (extra: Record<string, MockFixture> = {}): Record<string, MockFixture> => ({
  ...productsBase,
  list_category_attributes: { attributes: [] },
  get_pickup_address: pickupAddress(),
  // the names already in the shop (MISSING.md 10): none, unless a case says otherwise
  seller_products: { items: [], next: null, counts: {} },
  ...extra,
});
const writeOk = (): Record<string, MockFixture> => ({
  seller_create_product: detail({ skus: [] }),
  seller_save_sku: detail({ skus: [sku({ seller_sku: "POT-S" })] }),
  seller_set_price: detail({ skus: [sku({ seller_sku: "POT-S" })] }),
  seller_set_stock: detail({ skus: [sku({ seller_sku: "POT-S" })] }),
});
const FILE = "input[type=file]";
/** The shared FileInput hides the native input; its visible button follows it (wave 1 T3). */
const FILE_BUTTON = "input[type=file] + button";

add(() => ({
  name: "import: idle",
  path: "/products/import",
  fixtures: importFixtures(),
  ready: (p) => p.locator(FILE_BUTTON),
  act: async (page) => {
    await expectControlsNamed(page);
    await expect(page.locator(FILE)).toBeEnabled();
  },
}));
add((lang) => ({
  name: "import: sheet checked, good and bad rows",
  path: "/products/import",
  fixtures: importFixtures(),
  ready: (p) => p.locator(FILE_BUTTON),
  act: async (page) => {
    await page.locator(FILE).setInputFiles(csv(GOOD, BAD));
    await expect(button(page, tr(lang, "import.choose"))).toBeVisible();
  },
}));
add((lang) => ({
  name: "import: sheet with only bad rows",
  path: "/products/import",
  fixtures: importFixtures(),
  ready: (p) => p.locator(FILE_BUTTON),
  act: async (page) => {
    await page.locator(FILE).setInputFiles(csv(BAD));
    await expect(button(page, tr(lang, "import.choose"))).toBeVisible();
    await expectAlertVisible(page);
  },
}));
add(() => ({
  name: "import: shop has no pickup address",
  path: "/products/import",
  fixtures: importFixtures({ get_pickup_address: pickupAddress(false) }),
  ready: (p) => p.locator("a[href='/settings/delivery']"),
}));
add((lang) => ({
  name: "import: product already in the shop is left out",
  path: "/products/import",
  fixtures: importFixtures({
    seller_products: {
      items: [
        {
          product_id: "00000000-0000-4000-8000-000000000299",
          title: "Blue clay pot",
          status: "draft",
          listing_status: null,
          category: { id: "00000000-0000-4000-8000-000000000301", name: "Home decor" },
          image: null,
          sku_count: 1,
          price_min_paise: null,
          price_max_paise: null,
          stock_available: 0,
          has_made_to_order: false,
          low_stock: false,
          updated_at: "2026-12-10T10:00:00Z",
        },
      ],
      next: null,
      counts: {},
    },
  }),
  ready: (p) => p.locator(FILE_BUTTON),
  act: async (page) => {
    await page.locator(FILE).setInputFiles(csv(GOOD));
    await expect(button(page, tr(lang, "import.choose"))).toBeVisible();
    await expect(page.locator("input[type=checkbox]")).toBeVisible();
  },
}));
add(() => ({
  name: "import: file with the wrong columns is refused",
  path: "/products/import",
  fixtures: importFixtures(),
  ready: (p) => p.locator(FILE_BUTTON),
  act: async (page) => {
    await page.locator(FILE).setInputFiles({
      name: "wrong.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("a,b\r\n1,2"),
    });
    await expectAlertVisible(page);
  },
}));
add(() => ({
  name: "import: file over the size limit is refused",
  path: "/products/import",
  fixtures: importFixtures(),
  ready: (p) => p.locator(FILE_BUTTON),
  act: async (page) => {
    await page.locator(FILE).setInputFiles({
      name: "big.csv",
      mimeType: "text/csv",
      buffer: Buffer.alloc(600 * 1024, "a"),
    });
    await expectAlertVisible(page);
  },
}));
add((lang) => ({
  name: "import: finished, one row imported",
  path: "/products/import",
  fixtures: importFixtures(writeOk()),
  ready: (p) => p.locator(FILE_BUTTON),
  act: async (page) => {
    await page.locator(FILE).setInputFiles(csv(GOOD));
    await button(page, tr(lang, "import.start", { count: 1 })).click();
    await expect(button(page, tr(lang, "import.another"))).toBeVisible();
  },
}));
add((lang) => ({
  name: "import: finished, a row the server refused",
  path: "/products/import",
  fixtures: importFixtures({ ...writeOk(), seller_save_sku: failWith(400, "duplicate_sku") }),
  ready: (p) => p.locator(FILE_BUTTON),
  act: async (page) => {
    await page.locator(FILE).setInputFiles(csv(GOOD, BAD));
    await button(page, tr(lang, "import.start", { count: 1 })).click();
    await expect(button(page, tr(lang, "import.another"))).toBeVisible();
  },
}));

for (const lang of LANGS) {
  for (const make of SCREENS) {
    const c = make(lang);
    test(`seller products: ${c.name} (${lang})`, async ({ page }) => {
      await checkScreen(page, { app: "seller", lang, viewport: SELLER_VIEWPORT }, c);
    });
  }
}

// ---------- states that hold a request open ----------
for (const lang of LANGS) {
  test(`seller products: list loading (${lang})`, async ({ page }) => {
    const slow = never();
    await checkPending(page, lang, {
      path: "/products",
      fixtures: { ...productsBase, seller_products: slow.fixture },
      waitFor: (p) => p.locator("[aria-busy=true]").filter({ visible: true }).first(),
    });
    slow.release();
  });
  test(`seller products: detail loading (${lang})`, async ({ page }) => {
    const slow = never();
    await checkPending(page, lang, {
      path: "/products/00000000-0000-4000-8000-000000000201",
      fixtures: { ...productsBase, seller_get_product: slow.fixture },
      waitFor: (p) => p.locator("[aria-busy=true]"),
    });
    slow.release();
  });
  test(`seller products: import running with Stop (${lang})`, async ({ page }) => {
    const slow = never();
    await checkPending(page, lang, {
      path: "/products/import",
      fixtures: importFixtures({ ...writeOk(), seller_create_product: slow.fixture }),
      act: async (p) => {
        await p.locator(FILE).setInputFiles(csv(GOOD));
        await button(p, tr(lang, "import.start", { count: 1 })).click();
      },
      waitFor: (p) => button(p, tr(lang, "import.stop")),
    });
    await expect(page.locator("progress")).toBeVisible();
    // progress is announced through the polite live region that wraps it
    expect(
      await page.locator("progress").evaluate((el) => !!el.closest("[aria-live=polite]")),
    ).toBe(true);
    slow.release();
  });
}

void attributes;
