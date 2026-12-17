import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const kycItem = (n: number, over: Record<string, unknown> = {}) => ({
  seller_id: `s-${n}`,
  display_name: `Store ${n}`,
  legal_name: null,
  tax_segment: "A",
  home_state_code: "08",
  gstin: null,
  enrolment_number: null,
  udyam_number: null,
  pan_last4: "234F",
  bank_last4: "4321",
  created_by_is_agent: false,
  submitted_at: `2026-12-10T0${n}:00:00Z`,
  age_hours: 18,
  document_count: 2,
  documents_pending: 1,
  ...over,
});

const modItem = (n: number, over: Record<string, unknown> = {}) => ({
  product_id: `p-${n}`,
  title: `Product ${n}`,
  seller: { id: `ms-${n}`, display_name: `Maker ${n}` },
  category: "Home Decor",
  image: null,
  sku_count: 1,
  price_min_paise: 30000,
  price_max_paise: 30000,
  resubmission: false,
  submitted_at: new Date().toISOString(),
  ...over,
});

const order = (n: number, over: Record<string, unknown> = {}) => ({
  order_id: `o-${n}`,
  order_no: `ORD-${n}`,
  status: "confirmed",
  payment_method: "cod",
  grand_total_paise: 50000,
  placed_at: `2026-12-11T0${n}:00:00Z`,
  shipment_count: 1,
  seller_count: 1,
  ...over,
});

const kycPage = (items: unknown[] = [], next: unknown = null) => ({ items, next });
const modPage = (items: unknown[] = [], total = items.length, next: unknown = null) => ({
  items,
  next,
  total,
});
const orderPage = (items: unknown[] = [], total = items.length) => ({
  total,
  limit: 25,
  offset: 0,
  items,
});

type Replies = {
  kyc?: unknown | Error;
  moderation?: unknown | Error;
  orders?: unknown | Error;
};

let stuckCount: number | undefined;
function serve({ kyc, moderation, orders }: Replies) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "holds_permission") return { data: true, error: null };
    const pick = (v: unknown) =>
      v instanceof Error ? { data: null, error: { message: v.message } } : { data: v, error: null };
    if (name === "kyc_queue") return pick(kyc ?? kycPage());
    if (name === "moderation_queue") return pick(moderation ?? modPage());
    if (name === "admin_return_pickup_stuck" && stuckCount !== undefined)
      return pick({ count: stuckCount, items: [] });
    if (name === "admin_orders") return pick(orders ?? orderPage());
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  stuckCount = undefined;
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("admin dashboard", () => {
  it("shows the KYC queue count, the oldest wait, and a link to the queue", async () => {
    serve({ kyc: kycPage([kycItem(1, { age_hours: 18 }), kycItem(2, { age_hours: 30 })]) });
    renderApp("/");
    expect(await screen.findByText("2 pending")).toBeTruthy();
    expect(screen.getByText("Oldest 30h")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Open KYC queue" });
    expect(link.getAttribute("href")).toBe("/kyc");
  });

  it("says so when no application is waiting", async () => {
    serve({ kyc: kycPage([]) });
    renderApp("/");
    expect(await screen.findByText("No applications waiting")).toBeTruthy();
  });

  it("shows the moderation queue's total and how many are resubmissions", async () => {
    serve({
      moderation: modPage([modItem(1), modItem(2, { resubmission: true })], 14),
    });
    renderApp("/");
    expect(await screen.findByText("14 in review")).toBeTruthy();
    expect(screen.getByText("1 resubmitted")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Review listings" });
    expect(link.getAttribute("href")).toBe("/moderation");
  });

  it("shows the platform order count and the latest order's status", async () => {
    serve({ orders: orderPage([order(1, { status: "confirmed" })], 42) });
    renderApp("/");
    expect(await screen.findByText("42 orders")).toBeTruthy();
    expect(screen.getByText("Latest ORD-1")).toBeTruthy();
    expect(screen.getByText("Confirmed")).toBeTruthy();
    const link = screen.getByRole("link", { name: "View orders" });
    expect(link.getAttribute("href")).toBe("/orders");
  });

  it("degrades the KYC card on its own when that RPC fails, without hiding the others", async () => {
    serve({ kyc: new Error("boom"), moderation: modPage([], 3) });
    renderApp("/");
    expect(
      await screen.findByText("Could not load the KYC queue", {}, { timeout: 4000 }),
    ).toBeTruthy();
    expect(screen.getByText("3 in review")).toBeTruthy();
  });

  it("explains a missing permission on a card without offering a retry", async () => {
    serve({ kyc: new Error("forbidden") });
    renderApp("/");
    expect(
      await screen.findByText("You do not have permission to review seller applications."),
    ).toBeTruthy();
    expect(
      within(
        screen
          .getByText("You do not have permission to review seller applications.")
          .closest("div")!,
      ).queryByRole("button", { name: "Try again" }),
    ).toBeNull();
  });

  it("combines the KYC and moderation queues, oldest first, each linking to its own review screen", async () => {
    serve({
      kyc: kycPage([kycItem(1, { age_hours: 50 })]),
      moderation: modPage([modItem(1, { submitted_at: new Date().toISOString() })], 1),
    });
    renderApp("/");
    const reviewLinks = await screen.findAllByRole("link", { name: "Review" });
    expect(reviewLinks.length).toBeGreaterThan(0);
    // The 50h-old KYC application is far older than the just-submitted product, so it sorts first.
    const hrefs = reviewLinks.map((l) => l.getAttribute("href"));
    expect(hrefs).toContain("/kyc/s-1");
    expect(hrefs).toContain("/moderation/p-1");
    expect(hrefs.indexOf("/kyc/s-1")).toBeLessThan(hrefs.indexOf("/moderation/p-1"));
  });

  it("says nothing is waiting when both queues are empty", async () => {
    serve({ kyc: kycPage([]), moderation: modPage([], 0) });
    renderApp("/");
    expect(await screen.findByText("Nothing is waiting.")).toBeTruthy();
  });

  it("links to the delivery exceptions desk from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Delivery exceptions" });
    expect(link.getAttribute("href")).toBe("/delivery-exceptions");
  });

  it("links to the returns desk from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Returns, disputes and claims" });
    expect(link.getAttribute("href")).toBe("/returns");
  });

  it("links to the fees desk from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Fees and commission" });
    expect(link.getAttribute("href")).toBe("/fees");
  });

  it("links to the sellers desk from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Sellers" });
    expect(link.getAttribute("href")).toBe("/sellers");
  });

  it("links to the catalog governance desk from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Catalog governance" });
    expect(link.getAttribute("href")).toBe("/catalog-governance");
  });

  it("links to the category waves and gates desk from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Category waves and gates" });
    expect(link.getAttribute("href")).toBe("/catalog-waves");
  });

  it("links to the grievance workbench from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Grievance workbench" });
    expect(link.getAttribute("href")).toBe("/grievances");
  });

  it("links to Trust and safety from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Trust and safety" });
    expect(link.getAttribute("href")).toBe("/trust");
  });

  it("links to the Compliance centre from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Compliance centre" });
    expect(link.getAttribute("href")).toBe("/compliance");
  });

  it("links to Kill switches and feature flags from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Kill switches and feature flags" });
    expect(link.getAttribute("href")).toBe("/flags");
  });

  it("links to Admin users and roles from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Admin users and roles" });
    expect(link.getAttribute("href")).toBe("/admin-users");
  });

  it("links to Customers from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Customers" });
    expect(link.getAttribute("href")).toBe("/customers");
  });

  it("links to the Audit log from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Audit log" });
    expect(link.getAttribute("href")).toBe("/audit");
  });

  it("links to Home page (CMS) from an Operations card", async () => {
    serve({});
    renderApp("/");
    const links = await screen.findAllByRole("link", { name: "Home page" });
    const operationsLink = links.find((l) => l.getAttribute("href") === "/cms");
    expect(operationsLink).toBeDefined();
  });

  it("links to Reports & analytics from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Reports & analytics" });
    expect(link.getAttribute("href")).toBe("/reports");
  });

  it("links to Content, FAQs & templates from an Operations card", async () => {
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Content, FAQs & templates" });
    expect(link.getAttribute("href")).toBe("/content");
  });

  it("shows a link to the rider desk only when a rider pickup of a return is stuck", async () => {
    stuckCount = 2;
    serve({});
    renderApp("/");
    const link = await screen.findByRole("link", {
      name: "Rider pickups of returns needing attention: 2",
    });
    expect(link.getAttribute("href")).toBe("/delivery-exceptions");
  });

  it("shows nothing about stuck pickups when there are none", async () => {
    stuckCount = 0;
    serve({});
    renderApp("/");
    await screen.findByText("Platform Orders");
    expect(screen.queryByText(/Rider pickups of returns/)).toBeNull();
  });
});
