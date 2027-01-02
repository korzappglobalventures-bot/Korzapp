import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const kycItem = (n: number, hoursAgo: number) => ({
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
  submitted_at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
  age_hours: hoursAgo,
  document_count: 2,
  documents_pending: 1,
});

const day = (d: string, orders: number, sales: number) => ({ day: d, orders, sales_paise: sales });
function trendOf(orders: number, sales: number, extra: Record<string, number> = {}) {
  return {
    from: "2026-12-01",
    to: "2026-12-30",
    days: [day("2026-12-29", orders, sales), day("2026-12-30", 0, 0)],
    status: { delivered: orders, ...extra },
    top_sellers: [{ seller_id: "a", seller_name: "Clay House", orders, sales_paise: sales }],
    total_orders: orders,
    total_sales_paise: sales,
  };
}

let held: Set<string> | null = null;
let calls: string[] = [];
let replies: Record<string, unknown | Error> = {};

function serve() {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    calls.push(name);
    if (name === "holds_permission")
      return { data: held === null || held.has((args as { p_key: string }).p_key), error: null };
    const r = replies[name];
    if (r instanceof Error) return { data: null, error: { message: r.message } };
    if (r !== undefined) return { data: r, error: null };
    if (name === "admin_ops_trend") {
      const days = (args as { p_days: number }).p_days;
      // the earlier half is 6 orders / ₹600, so a 30-day read of 10 / ₹1,000 is up 66.7% on ₹600... see the test
      return { data: days === 30 ? trendOf(10, 100000) : trendOf(16, 160000), error: null };
    }
    if (name === "kyc_queue") return { data: { items: [], next: null }, error: null };
    if (name === "moderation_queue")
      return { data: { items: [], next: null, total: 0 }, error: null };
    if (name === "grievance_queue")
      return { data: { items: [], next: null, breached_count: 0 }, error: null };
    if (name === "support_queue") return { data: { items: [], next: null }, error: null };
    if (name === "admin_settlement_queue") return { data: { items: [], next: null }, error: null };
    if (name === "maker_verification_queue")
      return { data: { items: [], next: null }, error: null };
    if (name === "admin_return_pickup_stuck") return { data: { count: 0, items: [] }, error: null };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  held = null;
  calls = [];
  replies = {};
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  serve();
});

/** The attention block starts closed; open it like a person would. */
async function openAttention() {
  const toggle = await screen.findByRole("button", { name: /Needs attention/ });
  if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
}

describe("admin dashboard", () => {
  it("lists a waiting queue with its count, the oldest wait and an open link", async () => {
    replies["kyc_queue"] = { items: [kycItem(1, 18), kycItem(2, 30)], next: null };
    renderApp("/");
    await openAttention();
    expect(await screen.findByText("Needs attention")).toBeTruthy();
    const link = await screen.findByRole("link", { name: "Open Seller applications" });
    expect(link.getAttribute("href")).toBe("/kyc");
    expect(await screen.findByText("Oldest has waited 30 hours")).toBeTruthy();
    expect(screen.getByText("1 queue needs action")).toBeTruthy();
  });

  it("marks a queue with more pages as 'at least'", async () => {
    replies["kyc_queue"] = {
      items: [kycItem(1, 5)],
      next: { submitted_at: "2026-12-01T00:00:00Z", seller_id: "s-9" },
    };
    renderApp("/");
    await openAttention();
    const section = (await screen.findByRole("heading", { name: "Needs attention" })).closest(
      "section",
    )!;
    expect(await within(section).findByText("1+")).toBeTruthy();
  });

  it("folds queues with nothing waiting into one line", async () => {
    replies["kyc_queue"] = { items: [kycItem(1, 5)], next: null };
    renderApp("/");
    await openAttention();
    expect(await screen.findByText(/^Nothing waiting: /)).toBeTruthy();
  });

  it("says so when nothing needs the person", async () => {
    renderApp("/");
    await openAttention();
    expect(await screen.findByText("Nothing needs you right now")).toBeTruthy();
  });

  it("shows urgent grievances first, with the words and not only a colour", async () => {
    replies["grievance_queue"] = { items: [], next: null, breached_count: 3 };
    replies["kyc_queue"] = { items: [kycItem(1, 400)], next: null };
    renderApp("/");
    await openAttention();
    const section = (await screen.findByRole("heading", { name: "Needs attention" })).closest(
      "section",
    )!;
    const rows = await within(section).findAllByRole("listitem");
    expect(rows[0]!.textContent).toContain("Grievances past a deadline");
    expect(rows[0]!.textContent).toContain("Urgent");
  });

  it("gives a queue that failed its own retry, without blanking the page", async () => {
    replies["kyc_queue"] = new Error("network error");
    renderApp("/");
    await openAttention();
    expect(
      await screen.findByText("Could not load: Seller applications", {}, { timeout: 5000 }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Key figures" })).toBeTruthy();
  });

  it("quietly drops a queue the server refuses", async () => {
    replies["kyc_queue"] = new Error("forbidden");
    renderApp("/");
    await openAttention();
    await screen.findByRole("region", { name: "Key figures" });
    expect(screen.queryByText(/Could not load: Seller applications/)).toBeNull();
    const section = screen.getByRole("heading", { name: "Needs attention" }).closest("section")!;
    expect(within(section).queryByText("Seller applications")).toBeNull();
  });

  it("compares with the previous period of the same length", async () => {
    renderApp("/");
    // 30 days: 10 orders / ₹1,000; 60 days: 16 / ₹1,600, so the earlier 30 days were 6 / ₹600: up 66.7%
    expect((await screen.findAllByText("66.7%")).length).toBe(2);
    expect(screen.getAllByText("vs the previous 30 days").length).toBeGreaterThan(0);
  });

  it("says there is nothing to compare with for 90 days, and never invents a change", async () => {
    renderApp("/");
    await screen.findAllByText("66.7%");
    fireEvent.click(screen.getByRole("button", { name: "90 days" }));
    expect(
      (await screen.findAllByText("No earlier period to compare with")).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText("66.7%")).toBeNull();
    expect(calls.filter((c) => c === "admin_ops_trend").length).toBeGreaterThan(0);
  });

  it("shows no average order value when there are no orders", async () => {
    replies["admin_ops_trend"] = trendOf(0, 0);
    renderApp("/");
    expect((await screen.findAllByText("No orders in this period")).length).toBe(2);
  });

  it("asks only for what a grievance officer may open", async () => {
    held = new Set(["grievance.manage", "tickets.manage"]);
    renderApp("/");
    await screen.findByText("Needs attention");
    expect(calls).not.toContain("admin_ops_trend");
    expect(calls).not.toContain("kyc_queue");
    expect(calls).not.toContain("admin_report_supply");
    expect(screen.queryByText("Key figures")).toBeNull();
  });

  it("falls back to the list of desks when nothing is drawn for the role", async () => {
    held = new Set(["audit.view"]);
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Your desks" })).toBeTruthy();
    expect(screen.queryByText("Needs attention")).toBeNull();
    expect(calls).not.toContain("admin_ops_trend");
  });
});
