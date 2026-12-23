import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import {
  fakeSession,
  resetSupabaseMock,
  setPermissions,
  setSession,
  supabaseMock,
} from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));
// recharts needs a real layout engine; the chart's text alternative (the table) is what is tested
vi.mock("./series-chart", () => ({ default: () => <div data-testid="chart" /> }));

const head = {
  window: "last_30d",
  from: "2026-11-16",
  to: "2026-12-15",
  bucket: "day",
  fy: null,
  as_of: "2026-12-15T10:00:00Z",
};
const orders = (over: Record<string, unknown> = {}) => ({
  ...head,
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
  ...over,
});
const supply = (over: Record<string, unknown> = {}) => ({
  ...head,
  sellers_by_segment: { A: 2, B: 3, C: 1 },
  active_sellers: 4,
  live_products: 30,
  listings_in_review: 5,
  listings_rejected: 1,
  new_customers_total: 9,
  new_customers: [{ period: "2026-12-15", customers: 9 }],
  ...over,
});
const service = (over: Record<string, unknown> = {}) => ({
  ...head,
  tickets_opened: 3,
  tickets_open_now: 2,
  grievances_received: 1,
  grievances_open_now: 1,
  breaches: { ack_overdue: 1, resolve_overdue: 0 },
  searches: 200,
  searches_zero_result: 20,
  zero_result_pct: 10,
  searches_log_from: "2026-11-20T00:00:00Z",
  ...over,
});

type Reply = Promise<{ data: unknown; error: unknown }>;
function serve(h: Record<string, () => Reply>) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "holds_permission") return { data: true, error: null };
    return h[name] ? h[name]() : { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const ok = (data: unknown) => async () => ({ data, error: null });
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["reports.view"]);
});

describe("Reports: orders and delivery", () => {
  it("shows real numbers, with the table behind the chart and the not-measured note", async () => {
    serve({ admin_report_orders: ok(orders()) });
    renderApp("/reports");
    await screen.findByRole("heading", { name: "Reports" });
    expect(await screen.findByText("Orders placed")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText("Self delivery")).toBeTruthy();
    expect(screen.getByText("4.5")).toBeTruthy();
    expect(screen.getByText(/Customer: 1/)).toBeTruthy();
    expect(screen.getByText("Show the numbers")).toBeTruthy();
    // No roadmap card for staff (admin-platform-14), and the period reads as dates, not ISO strings.
    expect(screen.queryByText("What is not measured yet")).toBeNull();
    expect(document.body.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    // the mock's invented figures are gone
    expect(screen.queryByText("Hyperlocal")).toBeNull();
    expect(calls("admin_report_orders")[0]?.[1]).toEqual({ p_window: "last_30d" });
  });

  it("says 'no data yet' instead of zeros when the source is empty", async () => {
    serve({
      admin_report_orders: ok(
        orders({
          orders_placed: 0,
          orders_cod: 0,
          orders_prepaid: 0,
          item_value_paise: 0,
          delivered_by_mode: [],
          shipments_confirmed: 0,
          shipments_cancelled: 0,
          cancellation_rate_pct: null,
        }),
      ),
    });
    renderApp("/reports");
    await screen.findByRole("heading", { name: "Reports" });
    expect((await screen.findAllByText("No data yet for this period.")).length).toBe(3);
  });

  it("asks the server again when the window changes", async () => {
    const user = userEvent.setup();
    serve({ admin_report_orders: ok(orders()) });
    renderApp("/reports");
    await screen.findByText("Orders placed");
    await user.click(screen.getByRole("button", { name: "Last 7 days" }));
    await screen.findByText("Orders placed");
    expect(
      calls("admin_report_orders").some(
        (c) => (c[1] as { p_window: string }).p_window === "last_7d",
      ),
    ).toBe(true);
  });

  it("explains a missing permission", async () => {
    serve({ admin_report_orders: async () => ({ data: null, error: { message: "forbidden" } }) });
    renderApp("/reports");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

describe("Reports: sellers and catalog", () => {
  it("shows sellers by tax segment, the review queue and new customers", async () => {
    const user = userEvent.setup();
    serve({ admin_report_orders: ok(orders()), admin_report_supply: ok(supply()) });
    renderApp("/reports");
    await screen.findByText("Orders placed");
    await user.click(screen.getByRole("tab", { name: "Sellers and catalog" }));
    expect(await screen.findByText("Unregistered")).toBeTruthy();
    const queue = screen.getByText("Waiting for review").closest("div");
    expect(queue && within(queue).getByText("5")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "New customers" })).toBeTruthy();
  });
});

describe("Reports: support and search", () => {
  it("shows tickets, grievances, breaches and the search rate with its log start", async () => {
    const user = userEvent.setup();
    serve({ admin_report_orders: ok(orders()), admin_report_service: ok(service()) });
    renderApp("/reports");
    await screen.findByText("Orders placed");
    await user.click(screen.getByRole("tab", { name: "Support and search" }));
    expect(await screen.findByText("Share with no result")).toBeTruthy();
    expect(screen.getByText("10%")).toBeTruthy();
    expect(screen.getByText(/The search log starts on/)).toBeTruthy();
  });

  it("shows no data yet when nothing was searched", async () => {
    const user = userEvent.setup();
    serve({
      admin_report_orders: ok(orders()),
      admin_report_service: ok(
        service({
          searches: 0,
          searches_zero_result: 0,
          zero_result_pct: null,
          searches_log_from: null,
          tickets_opened: 0,
          tickets_open_now: 0,
          grievances_received: 0,
          grievances_open_now: 0,
        }),
      ),
    });
    renderApp("/reports");
    await screen.findByText("Orders placed");
    await user.click(screen.getByRole("tab", { name: "Support and search" }));
    expect((await screen.findAllByText("No data yet for this period.")).length).toBe(2);
    expect(screen.queryByText("Share with no result")).toBeNull();
  });
});
