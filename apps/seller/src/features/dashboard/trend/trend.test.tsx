import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../../auth/access";
import { renderApp } from "../../../test/render-app";
import {
  fakeSession,
  resetSupabaseMock,
  setSession,
  supabaseMock,
} from "../../../test/supabase-mock";
import { dayLabel, dayPoints, isEmpty, statusBars } from "./model";
import type { Trend } from "./schema";

vi.mock("../../../lib/supabase", async () => ({
  supabase: (await import("../../../test/supabase-mock")).supabaseMock,
}));
// recharts needs a layout engine jsdom does not have; the chart module is replaced, the data it gets is what is under test
vi.mock("./trend-chart", () => ({
  SalesChart: ({ points }: { points: unknown[] }) => (
    <div data-testid="chart">{points.length} days drawn</div>
  ),
  OrdersChart: ({ points }: { points: unknown[] }) => (
    <div data-testid="orders-chart">{points.length} days drawn</div>
  ),
}));

const SELLER = "56750000-0000-7000-8000-000000000001";
const trend = (over: Partial<Trend> = {}): Trend => ({
  seller_id: SELLER,
  from: "2026-12-01",
  to: "2026-12-07",
  days: Array.from({ length: 7 }, (_, i) => ({
    day: `2026-12-0${i + 1}`,
    orders: i === 6 ? 2 : 0,
    sales_paise: i === 6 ? 80000 : 0,
  })),
  status: { confirmed: 1, cancelled: 1, delivered: 1 },
  top_products: [{ title: "Blue Pot", units: 2, sales_paise: 80000 }],
  total_orders: 2,
  total_sales_paise: 80000,
  ...over,
});

describe("trend model", () => {
  it("labels a day from its written date, never through a timezone", () => {
    expect(dayLabel("2026-12-05", "en")).toBe("5 Dec");
    expect(dayLabel("2026-01-31", "hi")).toBe("31 जन॰");
  });
  it("keeps paise as the source and only derives rupees for the scale", () => {
    const [p] = dayPoints(
      trend({ days: [{ day: "2026-12-01", orders: 1, sales_paise: 123456 }] }),
      "en",
    );
    expect(p).toMatchObject({ salesPaise: 123456, salesRupees: 1234.56, orders: 1 });
  });
  it("orders the status mix by size and drops empty statuses", () => {
    expect(statusBars({ a: 1, b: 3, c: 0, d: 3 })).toEqual([
      { status: "b", count: 3 },
      { status: "d", count: 3 },
      { status: "a", count: 1 },
    ]);
  });
  it("calls a window with no shipments empty, and one with only cancelled ones not empty", () => {
    expect(isEmpty(trend({ status: {}, total_orders: 0, total_sales_paise: 0 }))).toBe(true);
    expect(isEmpty(trend({ status: { cancelled: 2 }, total_orders: 0 }))).toBe(false);
  });
});

let REPLY: unknown = trend();
function serve() {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "seller_sales_trend")
      return REPLY instanceof Error
        ? { data: null, error: { message: REPLY.message } }
        : { data: REPLY, error: null };
    if (name === "seller_orders")
      return { data: { total: 0, limit: 20, offset: 0, items: [] }, error: null };
    if (name === "seller_products")
      return { data: { items: [], next: null, counts: {} }, error: null };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = () => supabaseMock.rpc.mock.calls.filter((c) => c[0] === "seller_sales_trend");

beforeEach(() => {
  REPLY = trend();
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("sales trend card", () => {
  it("shows the totals from the server and the best sellers, and draws the chart", async () => {
    serve();
    renderApp("/");
    expect(await screen.findByText("Sales overview")).toBeTruthy();
    expect(await screen.findByTestId("chart")).toBeTruthy();
    expect(screen.getByText("Blue Pot × 2")).toBeTruthy();
    expect(screen.getAllByText(/₹800/).length).toBeGreaterThan(0);
  });

  it("asks for 30 days first and again when the period changes", async () => {
    serve();
    const user = userEvent.setup();
    renderApp("/");
    await screen.findByTestId("chart");
    expect(calls()[0]![1]).toEqual({ p_days: 30 });
    await user.click(screen.getByRole("button", { name: "7 days" }));
    await waitFor(() =>
      expect(calls().some((c) => (c[1] as { p_days: number }).p_days === 7)).toBe(true),
    );
    expect(screen.getByRole("button", { name: "7 days" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("says so when there are no orders instead of drawing an empty chart", async () => {
    REPLY = trend({ status: {}, total_orders: 0, total_sales_paise: 0, top_products: [] });
    serve();
    renderApp("/");
    expect(await screen.findByText(/No orders in the last 30 days yet/)).toBeTruthy();
    expect(screen.queryByTestId("chart")).toBeNull();
  });

  it("shows an error with a retry", async () => {
    REPLY = new Error("boom");
    serve();
    renderApp("/");
    expect(await screen.findByText("We could not load your sales. Try again.")).toBeTruthy();
  });

  it("shows no card to a staff member whose role may not see money", async () => {
    REPLY = new Error("forbidden");
    serve();
    renderApp("/");
    await screen
      .findByText(/Needs your action|Action needed|Catalog|Your catalog/i)
      .catch(() => null);
    await waitFor(() => expect(calls().length).toBeGreaterThan(0));
    expect(screen.queryByText("Sales overview")).toBeNull();
    expect(screen.queryByText("We could not load your sales. Try again.")).toBeNull();
  });
});
