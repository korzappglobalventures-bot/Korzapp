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
let breached = 0;
/** null: every permission is held; otherwise only these keys. */
let held: Set<string> | null = null;
function serve({ kyc, moderation, orders }: Replies) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission")
      return {
        data: held === null || held.has((args as { p_key: string }).p_key),
        error: null,
      };
    const pick = (v: unknown) =>
      v instanceof Error ? { data: null, error: { message: v.message } } : { data: v, error: null };
    if (name === "kyc_queue") return pick(kyc ?? kycPage());
    if (name === "moderation_queue") return pick(moderation ?? modPage());
    if (name === "admin_return_pickup_stuck" && stuckCount !== undefined)
      return pick({ count: stuckCount, items: [] });
    if (name === "admin_orders") return pick(orders ?? orderPage());
    // the role cards (class A 18): nothing waiting unless a test says otherwise
    if (name === "grievance_queue")
      return pick({ items: [], next: null, breached_count: breached });
    if (name === "support_queue") return pick({ items: [], next: null });
    if (name === "admin_settlement_queue") return pick({ items: [], next: null });
    if (name === "maker_verification_queue") return pick({ items: [], next: null });
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  stuckCount = undefined;
  breached = 0;
  held = null;
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("admin dashboard", () => {
  it("shows the KYC queue count, the oldest wait, and a link to the queue", async () => {
    serve({ kyc: kycPage([kycItem(1, { age_hours: 18 }), kycItem(2, { age_hours: 30 })]) });
    renderApp("/");
    expect(await screen.findByText("2 pending")).toBeTruthy();
    expect(screen.getByText("Oldest has waited 30 hours")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Open seller applications" });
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

  it("writes a wait above two days in days, not hours", async () => {
    serve({ kyc: kycPage([kycItem(1, { age_hours: 310 })]) });
    renderApp("/");
    expect(await screen.findByText("Oldest has waited 12 days")).toBeTruthy();
  });

  it("lists every desk the person may open under Your desks, named as in the side nav", async () => {
    serve({});
    renderApp("/");
    const desks = await screen.findByRole("region", { name: "Your desks" });
    const expected: [string, string][] = [
      ["Delivery exceptions", "/delivery-exceptions"],
      ["Returns", "/returns"],
      ["Fees and commission", "/fees"],
      ["Sellers", "/sellers"],
      ["Catalog governance", "/catalog-governance"],
      ["Category waves", "/catalog-waves"],
      ["Grievances", "/grievances"],
      ["Trust and safety", "/trust"],
      ["Compliance", "/compliance"],
      ["Switches and notices", "/flags"],
      ["Staff access", "/admin-users"],
      ["Customers", "/customers"],
      ["Audit log", "/audit"],
      ["Home page", "/cms"],
      ["Reports", "/reports"],
      ["Pages and FAQs", "/content"],
    ];
    for (const [name, href] of expected) {
      expect(within(desks).getByRole("link", { name }).getAttribute("href")).toBe(href);
    }
    // The dashboard itself is not a tile on the dashboard.
    expect(within(desks).queryByRole("link", { name: "Dashboard" })).toBeNull();
  });

  it("shows a grievance officer only their own desks and asks for no queue they cannot open", async () => {
    held = new Set(["grievance.manage"]);
    serve({});
    renderApp("/");
    const desks = await screen.findByRole("region", { name: "Your desks" });
    expect(within(desks).getByRole("link", { name: "Grievances" })).toBeTruthy();
    expect(within(desks).queryByRole("link", { name: "Finance" })).toBeNull();
    expect(within(desks).queryByRole("link", { name: "Staff access" })).toBeNull();
    expect(screen.queryByText("Seller applications", { selector: "h2" })).toBeNull();
    const called = supabaseMock.rpc.mock.calls.map(([n]) => n);
    for (const rpc of ["kyc_queue", "moderation_queue", "admin_orders", "admin_ops_trend"]) {
      expect(called).not.toContain(rpc);
    }
  });

  it("gives a grievance officer a home card with the grievances past a deadline (class A 18)", async () => {
    held = new Set(["grievance.manage"]);
    breached = 2;
    serve({});
    renderApp("/");
    expect(await screen.findByText("2 past a deadline")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open grievances" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open Finance" })).toBeNull();
    const called = supabaseMock.rpc.mock.calls.map(([n]) => n);
    for (const rpc of ["support_queue", "admin_settlement_queue", "maker_verification_queue"]) {
      expect(called).not.toContain(rpc);
    }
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
    await screen.findByRole("region", { name: "Your desks" });
    expect(screen.queryByText(/Rider pickups of returns/)).toBeNull();
  });
});
