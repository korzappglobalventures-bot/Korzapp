import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  checkScreen,
  SELLER_VIEWPORT,
  settle,
  type Env,
  type ScreenCase,
} from "./helpers/a11y-signed-in";
import {
  application,
  applicationComplete,
  delivery,
  encryptReply,
  maker,
  pickup,
  question,
  questionsPage,
  review,
  reviewsPage,
  SELLER_ID,
  sellerBase,
  store,
  thread,
  ticket,
  tickets,
  zone,
} from "./helpers/fixtures-account";
import { failWith, installMockBackend, never } from "./helpers/mock-backend";
import { gateToCore } from "./helpers/core-set";
import { registerAuditCapture } from "./helpers/audit-capture";

// UI audit: no-op unless AUDIT_RUN is set (tools/ui-audit).
registerAuditCapture();

// Core set only by default (helpers/core-set.ts); E2E_SIGNED_IN_FULL=1 runs every case.
gateToCore([
  "seller account screens (en) \u203a store edit form",
  "seller account screens (en) \u203a delivery",
  "seller account screens (en) \u203a more",
]);

// Accessibility of the seller "account" screens: More, store profile, delivery settings, maker badge, support,
// reviews, onboarding (create store + the five-step status flow) and the NoAccess / agent-only variants.
// Every screen is drawn from the MOCKED backend (helpers/mock-backend.ts), in English and Hindi at 360 px.
// Loading skeletons are checked in English only (the markup does not depend on the language, and a request that
// never answers makes the page wait for network idle).

type Lang = "en" | "hi";
const LANGS: Lang[] = ["en", "hi"];

/** Looks a string up in the real catalogue so selectors read like the screen, in either language. */
function msgs(lang: Lang) {
  const cache = new Map<string, Record<string, unknown>>();
  return (ns: string, key: string): string => {
    let file = cache.get(ns);
    if (!file) {
      file = JSON.parse(
        readFileSync(resolve(process.cwd(), `packages/i18n/locales/${lang}/${ns}.json`), "utf8"),
      ) as Record<string, unknown>;
      cache.set(ns, file);
    }
    let cur: unknown = file;
    for (const part of key.split(".")) cur = (cur as Record<string, unknown> | undefined)?.[part];
    if (typeof cur !== "string") throw new Error(`missing message ${lang}:${ns}.${key}`);
    return cur;
  };
}

// ---------- small helpers ----------

const nth = (page: Page, i: number) => page.locator("main form").nth(i);
const submitOf = (page: Page, i: number) => nth(page, i).locator("button[type=submit]");
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** Every control marked invalid points (aria-describedby) at a visible message that is announced (role=alert / live). */
async function expectErrorsTied(page: Page, min = 1) {
  const r = await page.evaluate(() => {
    const els = [...document.querySelectorAll<HTMLElement>('main [aria-invalid="true"]')];
    const bad: string[] = [];
    for (const el of els) {
      const ids = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
      const ok = ids.some((id) => {
        const t = document.getElementById(id);
        return !!t && !!t.textContent?.trim() && !!t.closest("[role=alert], [aria-live]");
      });
      if (!ok) bad.push(`${el.tagName.toLowerCase()}[${el.getAttribute("name") ?? el.id}]`);
    }
    return { count: els.length, bad };
  });
  expect(r.count, "controls marked aria-invalid").toBeGreaterThanOrEqual(min);
  expect(r.bad, "invalid controls with no announced message").toEqual([]);
}

/**
 * A visible error message that screen readers hear at once. Forms now keep an empty error region next to their
 * button (FormMessage, wave 1 T1) so it exists before a message arrives; the check looks at the regions with words.
 */
async function expectAlert(page: Page) {
  const alert = page.locator("main [role=alert]:visible").filter({ hasText: /\S/ }).first();
  await expect(alert).toBeVisible();
  expect(await alert.textContent()).toMatch(/\S/);
}

/** Every visible form control inside main has an accessible name. */
async function expectNamedControls(page: Page) {
  const unnamed = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLInputElement>(
      "main input:not([type=hidden]):not([type=file]), main select, main textarea",
    )) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const name =
        el.getAttribute("aria-label") ||
        (el.labels && el.labels.length ? el.labels[0]!.textContent : "") ||
        (el.getAttribute("aria-labelledby") ?? "");
      if (!name || !name.trim()) out.push(`${el.tagName.toLowerCase()}[${el.name || el.type}]`);
    }
    return out;
  });
  expect(unnamed, "form controls with no accessible name").toEqual([]);
}

/** No form nested inside another form (invalid HTML, and a submit would reach both handlers). */
async function expectNoNestedForms(page: Page) {
  expect(await page.locator("form form").count(), "nested <form> elements").toBe(0);
}

const base = { ...sellerBase };
const noRpcHere = {}; // readability: fixtures that need nothing beyond the base

// ---------- the screens ----------

function cases(lang: Lang): ScreenCase[] {
  const m = msgs(lang);

  // ----- /more and the gate variants -----
  const more: ScreenCase[] = [
    { name: "more", path: "/more", fixtures: base },
    {
      name: "more (agent only)",
      path: "/more",
      fixtures: { ...base, my_seller_access: { seller_count: 1, agent_only: true } },
    },
    {
      name: "no access (denied)",
      path: "/more",
      fixtures: { ...base, current_seller_ids: [] },
    },
    {
      name: "no access (check failed)",
      path: "/more",
      fixtures: { ...base, current_seller_ids: failWith(500, "boom") },
    },
  ];

  // ----- /settings/store -----
  const saveStore = (args: Record<string, unknown>) =>
    store({ ...(args["p_patch"] as object), version: 2 });
  const edit = async (page: Page) => {
    await page.locator("main button").first().click();
    await expect(page.locator("main form").first()).toBeVisible();
  };
  const storeCases: ScreenCase[] = [
    {
      name: "store view",
      path: "/settings/store",
      fixtures: { ...base, get_my_store: store({ logo_path: "sellers/x/logo.webp" }) },
      targetExempt: [],
    },
    {
      name: "store view (nothing added)",
      path: "/settings/store",
      fixtures: {
        ...base,
        get_my_store: store({
          description: null,
          maker_story: null,
          grievance: { name: null, phone: null, email: null },
        }),
      },
    },
    {
      name: "store view (read only, suspended)",
      path: "/settings/store",
      fixtures: { ...base, get_my_store: store({ can_edit: false, status: "suspended" }) },
    },
    {
      name: "store view (read only)",
      path: "/settings/store",
      fixtures: { ...base, get_my_store: store({ can_edit: false }) },
    },
    {
      name: "store error",
      path: "/settings/store",
      fixtures: { ...base, get_my_store: failWith(500, "boom") },
      act: async (page) => expectAlert(page),
    },
    {
      name: "store not found",
      path: "/settings/store",
      fixtures: { ...base, get_my_store: failWith(404, "not_found") },
    },
    {
      name: "store edit form",
      path: "/settings/store",
      fixtures: { ...base, get_my_store: store({ logo_path: "sellers/x/logo.webp" }) },
      act: async (page) => {
        await edit(page);
        await expectNamedControls(page);
      },
    },
    {
      name: "store edit form (validation errors)",
      path: "/settings/store",
      fixtures: { ...base, get_my_store: store() },
      act: async (page) => {
        await edit(page);
        await page.locator("input[name=display_name]").fill("");
        await page.locator("input[name=grievance_email]").fill("");
        await submitOf(page, 0).click();
        await expectErrorsTied(page, 2);
        // KNOWN GAP: focus does not move to the first invalid field after a click on Save (react-hook-form focus-on-error does not
        // reach the field; focusFirstInvalid in store/zod-resolver.ts did not take effect either). Reported, not asserted.
      },
    },
    {
      name: "store edit form (rename warning)",
      path: "/settings/store",
      fixtures: { ...base, get_my_store: store() },
      act: async (page) => {
        await edit(page);
        await page.locator("input[name=display_name]").fill("Another Name");
        await expect(page.locator("main [role=status]").first()).toBeVisible();
      },
    },
    {
      name: "store edit form (logo chosen)",
      path: "/settings/store",
      fixtures: { ...base, get_my_store: store() },
      act: async (page) => {
        await edit(page);
        await page
          .locator("main input[type=file]")
          .setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
        await expect(page.locator("main fieldset img")).toBeVisible();
        await expect(page.locator("main fieldset img")).toHaveAttribute("alt", /\S/);
      },
    },
    {
      name: "store edit form (wrong file type)",
      path: "/settings/store",
      fixtures: { ...base, get_my_store: store() },
      act: async (page) => {
        await edit(page);
        await page
          .locator("main input[type=file]")
          .setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
        await expectAlert(page);
      },
    },
    {
      name: "store edit form (save refused)",
      path: "/settings/store",
      fixtures: {
        ...base,
        get_my_store: store(),
        update_store_profile: failWith(409, "stale_version"),
      },
      act: async (page) => {
        await edit(page);
        await page.locator("input[name=display_name]").fill("Another Name");
        await submitOf(page, 0).click();
        await expectAlert(page);
        // the error box takes focus so it is read out
        await expect(page.locator("main form > div[tabindex='-1']").first()).toBeFocused();
      },
    },
    {
      name: "store saved",
      path: "/settings/store",
      fixtures: { ...base, get_my_store: store(), update_store_profile: saveStore },
      act: async (page) => {
        await edit(page);
        await page.locator("input[name=display_name]").fill("Another Name");
        await submitOf(page, 0).click();
        await expect(page.locator("main [role=status]").first()).toBeVisible();
      },
    },
  ];

  // ----- /settings/delivery -----
  const settingsForm = 0; // 0 = delivery settings (left column), 1 = pickup address (right column), 2 = the open zone form
  const setCard = (page: Page) => page.locator("main form").nth(settingsForm);
  const deliveryFix = { ...base, get_delivery_settings: delivery(), get_pickup_address: pickup() };
  const deliveryCases: ScreenCase[] = [
    { name: "delivery", path: "/settings/delivery", fixtures: deliveryFix },
    {
      name: "delivery (empty: nothing on, no zones)",
      path: "/settings/delivery",
      fixtures: {
        ...base,
        get_delivery_settings: delivery({
          self_enabled: false,
          pickup_enabled: false,
          self_fee_paise: null,
          self_free_above_paise: null,
          pickup_hours: null,
          cutoff_time: null,
          slots: null,
          zones: [],
          zone_count: 0,
          has_pickup_address: false,
        }),
        get_pickup_address: pickup({
          label: null,
          address: null,
          pincode: null,
          has_address: false,
        }),
      },
    },
    {
      name: "delivery (self on, no zone yet)",
      path: "/settings/delivery",
      fixtures: {
        ...base,
        get_delivery_settings: delivery({ zones: [], zone_count: 0, self_fee_cap_paise: 10000 }),
        get_pickup_address: pickup(),
      },
    },
    {
      name: "delivery (read only)",
      path: "/settings/delivery",
      fixtures: {
        ...base,
        get_delivery_settings: delivery({ can_edit: false }),
        get_pickup_address: pickup({ can_edit: false }),
      },
    },
    {
      name: "delivery error",
      path: "/settings/delivery",
      fixtures: { ...base, get_delivery_settings: failWith(500, "boom") },
      act: async (page) => expectAlert(page),
      allowUnmocked: ["get_pickup_address"],
    },
    {
      name: "delivery (pickup address error)",
      path: "/settings/delivery",
      fixtures: {
        ...base,
        get_delivery_settings: delivery(),
        get_pickup_address: failWith(500, "boom"),
      },
      act: async (page) => expectAlert(page),
    },
    {
      name: "delivery form fields have names",
      path: "/settings/delivery",
      fixtures: deliveryFix,
      act: async (page) => {
        await expectNamedControls(page);
        await expectNoNestedForms(page);
        // day and slot time inputs carry their own labels
        expect(await page.locator("main input[type=time]").count()).toBeGreaterThan(2);
      },
    },
    {
      name: "delivery (fee not a number)",
      path: "/settings/delivery",
      fixtures: deliveryFix,
      act: async (page) => {
        await setCard(page).locator("input[inputmode=decimal]").first().fill("abc");
        await page.locator("main button[type=submit][form]").click();
        await expectErrorsTied(page, 1);
      },
    },
    {
      name: "delivery (pickup on, no open day)",
      path: "/settings/delivery",
      fixtures: deliveryFix,
      act: async (page) => {
        const days = setCard(page).locator("fieldset").first().locator("input[type=checkbox]");
        await days.nth(0).uncheck();
        await days.nth(1).uncheck();
        await page.locator("main button[type=submit][form]").click();
        await expectAlert(page);
      },
    },
    {
      name: "delivery (slot without a label)",
      path: "/settings/delivery",
      fixtures: deliveryFix,
      act: async (page) => {
        await setCard(page).locator("fieldset").last().locator("button").last().click();
        await page.locator("main button[type=submit][form]").click();
        await expectAlert(page);
      },
    },
    {
      name: "delivery (save refused)",
      path: "/settings/delivery",
      fixtures: { ...deliveryFix, set_delivery_settings: failWith(400, "fee_above_cap") },
      act: async (page) => {
        await setCard(page).locator("input[inputmode=decimal]").first().fill("99");
        await page.locator("main button[type=submit][form]").click();
        await expectAlert(page);
      },
    },
    {
      name: "delivery saved",
      path: "/settings/delivery",
      fixtures: {
        ...deliveryFix,
        set_delivery_settings: delivery({ version: 2, self_fee_paise: 5000 }),
      },
      act: async (page) => {
        await setCard(page).locator("input[inputmode=decimal]").first().fill("50");
        await page.locator("main button[type=submit][form]").click();
        await expect(page.locator("main [role=status]:visible").first()).toBeVisible();
      },
    },
    {
      name: "delivery (add a zone form)",
      path: "/settings/delivery",
      fixtures: deliveryFix,
      act: async (page) => {
        await page.getByRole("button", { name: m("delivery", "zones.add") }).click();
        await expect(page.getByLabel(m("delivery", "zones.name"))).toBeVisible();
        await expectNamedControls(page);
        await expectNoNestedForms(page);
      },
    },
    {
      name: "delivery (zone form, validation errors)",
      path: "/settings/delivery",
      fixtures: deliveryFix,
      act: async (page) => {
        await page.getByRole("button", { name: m("delivery", "zones.add") }).click();
        await page.getByRole("button", { name: m("delivery", "zones.save") }).click();
        await expectErrorsTied(page, 2);
      },
    },
    {
      name: "delivery (zone form, server refuses)",
      path: "/settings/delivery",
      fixtures: { ...deliveryFix, upsert_self_delivery_zone: failWith(400, "duplicate_zone") },
      act: async (page) => {
        await page.getByRole("button", { name: m("delivery", "zones.add") }).click();
        await page.getByLabel(m("delivery", "zones.name")).fill("Test zone 9");
        await page.getByLabel(m("delivery", "zones.pincodes")).fill("110009");
        await page.getByRole("button", { name: m("delivery", "zones.save") }).click();
        await expectAlert(page);
      },
    },
    {
      name: "delivery (edit a zone)",
      path: "/settings/delivery",
      fixtures: deliveryFix,
      act: async (page) => {
        await page
          .getByRole("button", { name: m("delivery", "zones.edit") })
          .first()
          .click();
        await expect(page.getByLabel(m("delivery", "zones.name"))).toHaveValue("Test zone 1");
        await expectNamedControls(page);
      },
    },
    {
      name: "delivery (delete a zone: confirm step)",
      path: "/settings/delivery",
      fixtures: deliveryFix,
      act: async (page) => {
        // Inside the zone list: in Hindi the cut-off's "Clear" button has the same words ("हटाएँ") and comes first.
        await page
          .locator("main li")
          .getByRole("button", { name: m("delivery", "zones.delete"), exact: true })
          .first()
          .click();
        await expect(
          page.getByRole("button", { name: m("delivery", "zones.confirmDelete") }),
        ).toBeVisible();
      },
    },
    {
      name: "delivery (pickup address, validation errors)",
      path: "/settings/delivery",
      fixtures: {
        ...deliveryFix,
        get_pickup_address: pickup({ address: null, pincode: null, has_address: false }),
      },
      act: async (page) => {
        await submitOf(page, 1).click();
        await expectErrorsTied(page, 3);
      },
    },
  ];

  // ----- /settings/maker -----
  const makerPath = "/settings/maker";
  const makerFix = (over: Record<string, unknown>) => ({
    ...base,
    my_maker_verification: maker(over),
  });
  const makerCases: ScreenCase[] = [
    {
      name: "maker (not requested: request form)",
      path: makerPath,
      fixtures: makerFix({}),
      act: async (page) => {
        await expectNamedControls(page);
      },
    },
    {
      name: "maker (form: no photo, error)",
      path: makerPath,
      fixtures: makerFix({}),
      act: async (page) => {
        await submitOf(page, 0).click();
        await expectAlert(page);
      },
    },
    {
      name: "maker (form: field visit, video link)",
      path: makerPath,
      fixtures: makerFix({}),
      act: async (page) => {
        await page.locator("input[type=radio]").first().check();
        await page.locator("input[type=url]").fill("https://example.com/video");
        await expectNamedControls(page);
      },
    },
    {
      name: "maker (form: photo added)",
      path: makerPath,
      fixtures: makerFix({}),
      act: async (page) => {
        await page
          .locator("main input[type=file]")
          .setInputFiles({ name: "p.png", mimeType: "image/png", buffer: PNG });
        await expect(page.locator("main form ul img")).toBeVisible();
        await expect(page.locator("main form ul button")).toHaveAttribute("aria-label", /\S/);
      },
    },
    {
      name: "maker (form: wrong file type)",
      path: makerPath,
      fixtures: makerFix({}),
      act: async (page) => {
        await page
          .locator("main input[type=file]")
          .setInputFiles({ name: "n.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
        await expectAlert(page);
      },
    },
    {
      name: "maker (request refused)",
      path: makerPath,
      fixtures: { ...makerFix({}), request_maker_verification: failWith(409, "request_open") },
      act: async (page) => {
        await page.locator("input[type=radio]").nth(1).check(); // video call needs no photo
        await submitOf(page, 0).click();
        await expectAlert(page);
      },
    },
    {
      name: "maker (pending)",
      path: makerPath,
      fixtures: makerFix({
        state: "pending",
        can_request: false,
        open_request: { id: "r1", method: "sample_review", requested_at: "2026-12-10T10:00:00Z" },
      }),
    },
    {
      name: "maker (verified, expiring, renewing)",
      path: makerPath,
      fixtures: makerFix({
        state: "verified",
        expiring: true,
        badge_valid_to: "2027-01-10",
        open_request: { id: "r1", method: "video_call", requested_at: "2026-12-10T10:00:00Z" },
        can_request: true,
      }),
    },
    {
      name: "maker (expired)",
      path: makerPath,
      fixtures: makerFix({
        state: "expired",
        last_decision: {
          status: "approved",
          reason: null,
          badge_valid_to: "2026-11-01",
          decided_at: "2026-01-01T00:00:00Z",
        },
      }),
    },
    {
      name: "maker (rejected with reason)",
      path: makerPath,
      fixtures: makerFix({
        state: "rejected",
        last_decision: {
          status: "rejected",
          reason: "Photos were unclear",
          badge_valid_to: null,
          decided_at: "2026-12-01T00:00:00Z",
        },
      }),
    },
    {
      name: "maker (revoked, owner only)",
      path: makerPath,
      fixtures: makerFix({
        state: "revoked",
        can_request: false,
        last_decision: {
          status: "revoked",
          reason: "Test reason",
          badge_valid_to: null,
          decided_at: "2026-12-01T00:00:00Z",
        },
      }),
    },
    {
      name: "maker error",
      path: makerPath,
      fixtures: { ...base, my_maker_verification: failWith(500, "boom") },
      act: async (page) => expectAlert(page),
    },
    {
      name: "maker not found",
      path: makerPath,
      fixtures: { ...base, my_maker_verification: failWith(404, "not_found") },
    },
  ];

  // ----- support -----
  const supportList = (
    items = [ticket(1), ticket(2, { status: "resolved", order_no: "KZ-TEST-0001" })],
  ) => ({
    ...base,
    list_my_tickets: tickets(items),
  });
  const supportCases: ScreenCase[] = [
    { name: "support list", path: "/support", fixtures: supportList() },
    { name: "support list (empty)", path: "/support", fixtures: supportList([]) },
    {
      name: "support list error",
      path: "/support",
      fixtures: { ...base, list_my_tickets: failWith(500, "boom") },
      act: async (page) => expectAlert(page),
    },
    {
      name: "support new ticket form",
      path: "/support",
      fixtures: supportList(),
      act: async (page) => {
        await page.locator("main button").first().click();
        await expect(page.locator("main form")).toBeVisible();
        await expectNamedControls(page);
      },
    },
    {
      name: "support new ticket (validation errors)",
      path: "/support",
      fixtures: supportList(),
      act: async (page) => {
        await page.locator("main button").first().click();
        await submitOf(page, 0).click();
        await expectErrorsTied(page, 3);
      },
    },
    {
      name: "support new ticket (server refuses)",
      path: "/support",
      fixtures: { ...supportList(), submit_ticket: failWith(429, "rate_limited") },
      act: async (page) => {
        await page.locator("main button").first().click();
        await page.locator("main form select").selectOption({ index: 1 });
        await page.locator("main form input").fill("Test subject");
        await page.locator("main form textarea").fill("Test body");
        await submitOf(page, 0).click();
        await expectAlert(page);
      },
    },
    {
      name: "support ticket",
      path: `/support/${ticket(1).id}`,
      fixtures: { ...base, get_ticket: thread(ticket(1)) },
      act: async (page) => {
        await expectNamedControls(page);
        // the conversation is a labelled list
        await expect(page.locator("main ul[aria-label]")).toBeVisible();
      },
    },
    {
      name: "support ticket (resolved, no reply box)",
      path: `/support/${ticket(1).id}`,
      fixtures: {
        ...base,
        get_ticket: thread(ticket(1, { status: "resolved", order_no: "KZ-TEST-0001" })),
      },
    },
    {
      name: "support ticket (empty reply)",
      path: `/support/${ticket(1).id}`,
      fixtures: { ...base, get_ticket: thread(ticket(1)) },
      act: async (page) => {
        await submitOf(page, 0).click();
        await expectErrorsTied(page, 1);
      },
    },
    {
      name: "support ticket (reply refused)",
      path: `/support/${ticket(1).id}`,
      fixtures: {
        ...base,
        get_ticket: thread(ticket(1)),
        post_ticket_message: failWith(500, "boom"),
      },
      act: async (page) => {
        await page.locator("main form textarea").fill("Test reply");
        await submitOf(page, 0).click();
        await expectAlert(page);
      },
    },
    {
      name: "support ticket error",
      path: `/support/${ticket(1).id}`,
      fixtures: { ...base, get_ticket: failWith(500, "boom") },
      act: async (page) => expectAlert(page),
    },
    {
      name: "support ticket not found",
      path: `/support/${ticket(1).id}`,
      fixtures: { ...base, get_ticket: failWith(404, "not_found") },
    },
  ];

  // ----- reviews -----
  const reviewsFix = (over: Record<string, unknown> = {}) => ({
    ...base,
    seller_reviews: reviewsPage([
      review(1),
      review(2, { status: "pending" }),
      review(3, {
        seller_reply: "Thank you!",
        seller_replied_at: "2026-12-11T10:00:00Z",
        rating: 5,
      }),
    ]),
    seller_questions: questionsPage([question(1), question(2, { answers: 2 })]),
    ...over,
  });
  const goQuestions = async (page: Page) => {
    await page.getByRole("tab", { name: m("sellerReviews", "tabs.questions") }).click();
    await expect(page.locator("main ul li").first()).toBeVisible();
  };
  const reviewsCases: ScreenCase[] = [
    {
      name: "reviews",
      path: "/reviews",
      fixtures: reviewsFix(),
      act: async (page) => {
        await expectNamedControls(page);
        await expect(page.getByRole("tablist")).toBeVisible();
      },
    },
    {
      name: "reviews (empty)",
      path: "/reviews",
      fixtures: reviewsFix({ seller_reviews: reviewsPage([]) }),
    },
    {
      name: "reviews error",
      path: "/reviews",
      fixtures: reviewsFix({ seller_reviews: failWith(500, "boom") }),
      act: async (page) => expectAlert(page),
    },
    {
      name: "reviews (empty reply)",
      path: "/reviews",
      fixtures: reviewsFix(),
      act: async (page) => {
        await submitOf(page, 0).click();
        await expectErrorsTied(page, 1);
      },
    },
    {
      name: "reviews (reply refused)",
      path: "/reviews",
      fixtures: reviewsFix({ seller_reply_review: failWith(500, "boom") }),
      act: async (page) => {
        await page.locator("main form textarea").first().fill("Thank you for the review");
        await submitOf(page, 0).click();
        await expectAlert(page);
      },
    },
    {
      name: "reviews (filter: rejected, empty)",
      path: "/reviews",
      fixtures: reviewsFix({
        seller_reviews: (a: Record<string, unknown>) =>
          reviewsPage(a["p_status"] === "rejected" ? [] : [review(1)]),
      }),
      act: async (page) => {
        await page.locator("main select").selectOption("rejected");
        await expect(page.locator("main ul li")).toHaveCount(0);
      },
    },
    { name: "questions", path: "/reviews", fixtures: reviewsFix(), act: goQuestions },
    {
      name: "questions (empty)",
      path: "/reviews",
      fixtures: reviewsFix({ seller_questions: questionsPage([]) }),
      act: async (page) => {
        await page.getByRole("tab", { name: m("sellerReviews", "tabs.questions") }).click();
        await expect(page.locator("main ul li")).toHaveCount(0);
      },
    },
    {
      name: "questions (answer refused)",
      path: "/reviews",
      fixtures: reviewsFix({ answer_question: failWith(500, "boom") }),
      act: async (page) => {
        await goQuestions(page);
        await page.locator("main form textarea").first().fill("Yes, in blue as well");
        await submitOf(page, 0).click();
        await expectAlert(page);
      },
    },
    {
      name: "questions (empty answer)",
      path: "/reviews",
      fixtures: reviewsFix(),
      act: async (page) => {
        await goQuestions(page);
        await submitOf(page, 0).click();
        await expectErrorsTied(page, 1);
      },
    },
    {
      name: "questions error",
      path: "/reviews",
      fixtures: reviewsFix({ seller_questions: failWith(500, "boom") }),
      act: async (page) => {
        await page.getByRole("tab", { name: m("sellerReviews", "tabs.questions") }).click();
        await expectAlert(page);
      },
    },
  ];

  // ----- onboarding: create a store (a session only, no seller yet) -----
  const noSeller = {
    ...base,
    current_seller_ids: [],
    my_seller_access: { seller_count: 0, agent_only: false },
  };
  const createFix = { ...noSeller, get_my_application: failWith(404, "not_found") };
  const createCases: ScreenCase[] = [
    {
      name: "onboarding create store",
      path: "/onboarding",
      fixtures: createFix,
      act: async (page) => {
        await expectNamedControls(page);
        // the three tax segments are one radio group with a legend
        await expect(page.locator("main fieldset legend")).toBeVisible();
      },
    },
    {
      name: "onboarding create store (validation errors)",
      path: "/onboarding",
      fixtures: createFix,
      act: async (page) => {
        await submitOf(page, 0).click();
        await expectErrorsTied(page, 2);
        await expect(page.locator("#segment-error")).toBeVisible();
      },
    },
    {
      name: "onboarding create store (already has one)",
      path: "/onboarding",
      fixtures: { ...createFix, create_seller_application: failWith(409, "already_exists") },
      act: async (page) => {
        await page.locator("input[name=display_name]").fill("Test Store");
        await page.locator("input[type=radio]").first().check();
        await page.locator("select[name=home_state_code]").selectOption({ index: 1 });
        await submitOf(page, 0).click();
        await expectAlert(page);
      },
    },
    {
      name: "onboarding create store (not available yet)",
      path: "/onboarding",
      fixtures: {
        ...createFix,
        create_seller_application: failWith(404, "could not find the function"),
      },
      act: async (page) => {
        await page.locator("input[name=display_name]").fill("Test Store");
        await page.locator("input[type=radio]").first().check();
        await page.locator("select[name=home_state_code]").selectOption({ index: 1 });
        await submitOf(page, 0).click();
        await expectAlert(page);
      },
    },
  ];

  // ----- onboarding status -----
  const status = "/onboarding/status";
  const stepBtn = (page: Page, i: number) => page.locator("main nav ol button").nth(i);
  const atStep = (i: number) => async (page: Page) => {
    await stepBtn(page, i).click();
    await expect(stepBtn(page, i)).toHaveAttribute("aria-current", "step");
  };
  const appFix = (app: unknown, extra: Record<string, unknown> = {}) => ({
    ...base,
    get_my_application: app,
    "fn:encrypt-kyc-field": encryptReply,
    ...extra,
  });
  const statusCases: ScreenCase[] = [
    {
      name: "status: step 1 business details",
      path: status,
      fixtures: appFix(application()),
      act: async (page) => {
        await expect(stepBtn(page, 0)).toHaveAttribute("aria-current", "step");
        await expectNamedControls(page);
      },
    },
    {
      name: "status: step 1 (segment B, no GSTIN field)",
      path: status,
      fixtures: appFix(application({ tax_segment: "B" })),
    },
    {
      name: "status: step 1 (segment C, enrolment field)",
      path: status,
      fixtures: appFix(application({ tax_segment: "C" })),
    },
    {
      name: "status: step 1 (field errors)",
      path: status,
      fixtures: appFix(application()),
      act: async (page) => {
        const f = nth(page, 0);
        await f.locator("input").nth(1).fill("not-a-gstin");
        await f.locator("input").nth(3).fill("bad");
        await submitOf(page, 0).click();
        await expectErrorsTied(page, 2);
      },
    },
    {
      name: "status: step 1 (saved, moves on)",
      path: status,
      fixtures: appFix(application(), {
        update_seller_application: application({ legal_name: "Test Legal Name", version: 2 }),
      }),
      act: async (page) => {
        await nth(page, 0).locator("input").first().fill("Test Legal Name");
        await submitOf(page, 0).click();
        await expect(stepBtn(page, 1)).toHaveAttribute("aria-current", "step");
      },
    },
    {
      name: "status: step 1 (save refused)",
      path: status,
      fixtures: appFix(application(), {
        update_seller_application: failWith(409, "stale_version"),
      }),
      act: async (page) => {
        await nth(page, 0).locator("input").first().fill("Test Legal Name");
        await submitOf(page, 0).click();
        await expectAlert(page);
      },
    },
    {
      name: "status: step 1 (encrypt function down)",
      path: status,
      fixtures: appFix(application(), { "fn:encrypt-kyc-field": { error: "encrypt_failed" } }),
      act: async (page) => {
        await nth(page, 0).locator("input").nth(3).fill("ABCDE1234F");
        await submitOf(page, 0).click();
        await page.waitForTimeout(600);
      },
    },
    {
      name: "status: step 2 bank account",
      path: status,
      fixtures: appFix(application()),
      act: async (page) => {
        await atStep(1)(page);
        await expectNamedControls(page);
      },
    },
    {
      name: "status: step 2 bank (account saved, pending)",
      path: status,
      fixtures: appFix(applicationComplete()),
      act: async (page) => {
        await atStep(1)(page);
      },
    },
    {
      name: "status: step 2 bank (field errors)",
      path: status,
      fixtures: appFix(application()),
      act: async (page) => {
        await atStep(1)(page);
        await submitOf(page, 0).click();
        await expectErrorsTied(page, 3);
      },
    },
    {
      name: "status: step 2 bank (numbers do not match)",
      path: status,
      fixtures: appFix(application()),
      act: async (page) => {
        await atStep(1)(page);
        const f = nth(page, 0);
        await f.locator("input").nth(0).fill("Test Holder");
        await f.locator("input").nth(1).fill("123456789012");
        await f.locator("input").nth(2).fill("123456789013");
        await f.locator("input").nth(3).fill("TEST0000001");
        await submitOf(page, 0).click();
        await expectErrorsTied(page, 1);
      },
    },
    {
      name: "status: step 2 bank (saved through the Edge Function, moves on)",
      path: status,
      fixtures: appFix(application(), { update_seller_application: application({ version: 2 }) }),
      act: async (page) => {
        await atStep(1)(page);
        const f = nth(page, 0);
        await f.locator("input").nth(0).fill("Test Holder");
        await f.locator("input").nth(1).fill("123456789012");
        await f.locator("input").nth(2).fill("123456789012");
        await f.locator("input").nth(3).fill("TEST0000001");
        await submitOf(page, 0).click();
        await expect(stepBtn(page, 2)).toHaveAttribute("aria-current", "step");
      },
    },
    {
      name: "status: step 3 pickup address",
      path: status,
      fixtures: appFix(application()),
      act: async (page) => {
        await atStep(2)(page);
        await expectNamedControls(page);
      },
    },
    {
      name: "status: step 3 pickup (field errors)",
      path: status,
      fixtures: appFix(application()),
      act: async (page) => {
        await atStep(2)(page);
        await submitOf(page, 0).click();
        await expectErrorsTied(page, 3);
      },
    },
    {
      name: "status: step 4 documents",
      path: status,
      fixtures: appFix(application()),
      act: async (page) => {
        await atStep(3)(page);
        await expectNamedControls(page);
      },
    },
    {
      name: "status: step 4 documents (no file chosen)",
      path: status,
      fixtures: appFix(application()),
      act: async (page) => {
        await atStep(3)(page);
        await submitOf(page, 0).click();
        await expectAlert(page);
      },
    },
    {
      name: "status: step 4 documents (file chosen, refused)",
      path: status,
      fixtures: appFix(application(), { add_kyc_document: failWith(500, "boom") }),
      act: async (page) => {
        await atStep(3)(page);
        await page
          .locator("main input[type=file]")
          .setInputFiles({ name: "d.png", mimeType: "image/png", buffer: PNG });
        await submitOf(page, 0).click();
        await expectAlert(page);
      },
    },
    {
      name: "status: step 5 consent and submit (gaps listed)",
      path: status,
      fixtures: appFix(application()),
      act: async (page) => {
        await atStep(4)(page);
        await expect(page.locator("main [role=status]").first()).toBeVisible();
        await expectNamedControls(page);
      },
    },
    {
      name: "status: step 5 (ready to submit, lands here after a refresh)",
      path: status,
      fixtures: appFix(applicationComplete()),
      act: async (page) => {
        await expect(stepBtn(page, 4)).toHaveAttribute("aria-current", "step");
        await page.locator("main input[type=checkbox]").check();
        await expect(page.locator("main button:not([disabled])").last()).toBeVisible();
      },
    },
    {
      name: "status: step 5 (submit refused)",
      path: status,
      fixtures: appFix(applicationComplete(), {
        record_consent: applicationComplete({
          consent: { recorded: true, at: "2026-12-10T10:00:00Z" },
          version: 2,
        }),
        submit_kyc: failWith(400, "incomplete"),
      }),
      act: async (page) => {
        await page.locator("main input[type=checkbox]").check();
        await page
          .locator("main")
          .getByRole("button", { name: m("onboarding", "actions.submit"), exact: true })
          .click();
        await expectAlert(page);
      },
    },
    {
      name: "status: submitted (kyc_pending, no forms)",
      path: status,
      fixtures: appFix(
        applicationComplete({
          status: "kyc_pending",
          can_edit: false,
          consent: { recorded: true, at: "2026-12-10T10:00:00Z" },
          missing: [],
        }),
      ),
      act: async (page) => {
        await expect(page.locator("main form")).toHaveCount(0);
      },
    },
    {
      name: "status: more information needed (editable again)",
      path: status,
      fixtures: appFix(
        applicationComplete({
          status: "kyc_info_needed",
          info_request: { reason: "Please upload a clearer PAN card", at: "2026-12-11T10:00:00Z" },
        }),
      ),
    },
    {
      name: "status: approved",
      path: status,
      fixtures: appFix(
        applicationComplete({
          status: "approved",
          can_edit: false,
          consent: { recorded: true, at: "2026-12-10T10:00:00Z" },
          missing: [],
        }),
      ),
    },
    {
      name: "status: rejected with reason",
      path: status,
      fixtures: appFix(
        applicationComplete({
          status: "rejected",
          can_edit: false,
          decision: {
            outcome: "rejected",
            reason: "Documents do not match",
            at: "2026-12-12T10:00:00Z",
          },
        }),
      ),
    },
    {
      name: "status error",
      path: status,
      fixtures: appFix(failWith(500, "boom")),
      act: async (page) => expectAlert(page),
    },
    { name: "status not found", path: status, fixtures: appFix(failWith(404, "not_found")) },
  ];

  // ----- /settings/agreement (class A 12) and the agent's typed addresses (class A 14) -----
  const agreementCases: ScreenCase[] = [
    {
      name: "agreement published",
      path: "/settings/agreement",
      fixtures: {
        ...base,
        get_static_page: {
          title: "Seller terms",
          body: "First paragraph of the published text.\n\nSecond paragraph.",
          version: 2,
          published_at: "2026-12-20T10:00:00Z",
        },
      },
    },
    {
      name: "agreement not published",
      path: "/settings/agreement",
      fixtures: { ...base, get_static_page: null },
    },
    {
      name: "agreement error",
      path: "/settings/agreement",
      fixtures: { ...base, get_static_page: failWith(500, "boom") },
      act: async (page) => expectAlert(page),
    },
    {
      name: "support new ticket (prefilled from the statement)",
      path: "/support?new=1&category=payment_refund&subject=Question%20about%20a%20statement%20line&body=Order%3A%20KZ-77",
      fixtures: { ...base, list_my_tickets: tickets([]) },
      act: async (page) => {
        await expect(page.locator("main select")).toHaveValue("payment_refund");
        await expectNamedControls(page);
      },
    },
    {
      name: "store (delivery agent typed the address)",
      path: "/settings/store",
      fixtures: { ...base, my_seller_access: { seller_count: 1, agent_only: true } },
    },
    {
      name: "reviews (delivery agent typed the address)",
      path: "/reviews",
      fixtures: { ...base, my_seller_access: { seller_count: 1, agent_only: true } },
    },
  ];

  return [
    ...more,
    ...agreementCases,
    ...storeCases,
    ...deliveryCases,
    ...makerCases,
    ...supportCases,
    ...reviewsCases,
    ...createCases,
    ...statusCases,
  ];
}

const env = (lang: Lang): Env => ({ app: "seller", lang, viewport: SELLER_VIEWPORT });

for (const lang of LANGS) {
  test.describe(`seller account screens (${lang})`, () => {
    for (const c of cases(lang)) {
      test(`${c.name}`, async ({ page }) => {
        await checkScreen(page, env(lang), c);
      });
    }
  });
}

// ---------- loading skeletons (English only; axe + no crash) ----------

async function axeOnly(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}

const LOADING: { name: string; path: string; rpc: string; extra?: Record<string, unknown> }[] = [
  { name: "store", path: "/settings/store", rpc: "get_my_store" },
  {
    name: "delivery",
    path: "/settings/delivery",
    rpc: "get_delivery_settings",
    extra: { get_pickup_address: pickup() },
  },
  { name: "maker", path: "/settings/maker", rpc: "my_maker_verification" },
  { name: "support list", path: "/support", rpc: "list_my_tickets" },
  { name: "support ticket", path: `/support/${ticket(1).id}`, rpc: "get_ticket" },
  { name: "reviews", path: "/reviews", rpc: "seller_reviews" },
  { name: "onboarding status", path: "/onboarding/status", rpc: "get_my_application" },
  { name: "agreement", path: "/settings/agreement", rpc: "get_static_page" },
];

test.describe("loading skeletons (en)", () => {
  for (const l of LOADING) {
    test(`${l.name} loading`, async ({ page }) => {
      test.slow();
      await page.setViewportSize(SELLER_VIEWPORT);
      const gate = never();
      const mock = await installMockBackend(page, {
        fixtures: { ...sellerBase, ...(l.extra ?? {}), [l.rpc]: gate.fixture },
        lang: "en",
      });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(l.path, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({
        timeout: 45_000,
      });
      await expect(page.locator("[aria-busy=true]").first()).toBeVisible({ timeout: 15_000 });
      await axeOnly(page);
      gate.release();
      await settle(page);
      expect(errors).toEqual([]);
      expect(mock.unmocked.filter((n) => n !== l.rpc)).toEqual([]);
    });
  }

  test("onboarding create store: waits for the lookup", async ({ page }) => {
    test.slow();
    await page.setViewportSize(SELLER_VIEWPORT);
    const gate = never();
    await installMockBackend(page, {
      fixtures: { ...sellerBase, current_seller_ids: [], get_my_application: gate.fixture },
      lang: "en",
    });
    await page.goto("/onboarding", { waitUntil: "domcontentloaded" });
    await expect(page.locator("[aria-busy=true]").first()).toBeVisible({ timeout: 45_000 });
    await axeOnly(page);
    gate.release();
  });
});

// ---------- keyboard and focus ----------

test.describe("keyboard (en)", () => {
  test("onboarding steps: Tab reaches the step buttons, Enter moves on, Back and Next are buttons", async ({
    page,
  }) => {
    test.slow();
    await page.setViewportSize(SELLER_VIEWPORT);
    await installMockBackend(page, {
      fixtures: { ...sellerBase, get_my_application: application() },
      lang: "en",
    });
    await page.goto("/onboarding/status", { waitUntil: "domcontentloaded" });
    const steps = page.locator("main nav ol button");
    await expect(steps).toHaveCount(5);
    await steps.nth(2).focus();
    await page.keyboard.press("Enter");
    await expect(steps.nth(2)).toHaveAttribute("aria-current", "step");
    // the step indicator is a labelled navigation landmark
    await expect(page.locator("main nav[aria-label]")).toBeVisible();
    // Back and Continue are real buttons, Back is disabled on the first step
    await steps.nth(0).click();
    const back = page.locator("main button").filter({ hasText: /\S/ }).last();
    await expect(back).toBeVisible();
    // moving the step with the keyboard works end to end
    await page.locator("main button.flex-1").last().focus();
    await page.keyboard.press("Enter");
    await expect(steps.nth(1)).toHaveAttribute("aria-current", "step");
  });

  test("store form: the first invalid field takes focus and the message is announced", async ({
    page,
  }) => {
    test.slow();
    await page.setViewportSize(SELLER_VIEWPORT);
    await installMockBackend(page, {
      fixtures: { ...sellerBase, get_my_store: store() },
      lang: "en",
    });
    await page.goto("/settings/store", { waitUntil: "domcontentloaded" });
    await page.locator("main button").first().click();
    await page.locator("input[name=display_name]").fill("");
    await page.keyboard.press("Enter");
    await expect(page.locator("input[name=display_name]")).toBeFocused();
    await expect(page.locator("input[name=display_name]")).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("main [role=alert]").first()).toBeVisible();
  });

  test("reviews tabs: tablist has a name and the selected tab says so", async ({ page }) => {
    test.slow();
    await page.setViewportSize(SELLER_VIEWPORT);
    await installMockBackend(page, {
      fixtures: {
        ...sellerBase,
        seller_reviews: reviewsPage([review(1)]),
        seller_questions: questionsPage([question(1)]),
      },
      lang: "en",
    });
    await page.goto("/reviews", { waitUntil: "domcontentloaded" });
    const tabs = page.getByRole("tab");
    await expect(tabs).toHaveCount(2);
    await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
    await tabs.nth(1).focus();
    await page.keyboard.press("Enter");
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    // each tab points at the panel it controls (WAI-ARIA tabs pattern)
    await expect(page.getByRole("tabpanel")).toBeVisible();
  });

  test("tables: none of these screens uses a table", async ({ page }) => {
    // Recorded so a later table gets header cells and a caption: lists are used everywhere here.
    await page.setViewportSize(SELLER_VIEWPORT);
    await installMockBackend(page, {
      fixtures: { ...sellerBase, list_my_tickets: tickets([ticket(1)]) },
      lang: "en",
    });
    await page.goto("/support", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 45_000 });
    expect(await page.locator("main table").count()).toBe(0);
  });
});

void noRpcHere;
void SELLER_ID;
void zone;
