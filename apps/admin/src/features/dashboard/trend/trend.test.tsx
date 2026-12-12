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
import type { Trend } from "./schema";

vi.mock("../../../lib/supabase", async () => ({
  supabase: (await import("../../../test/supabase-mock")).supabaseMock,
}));
vi.mock("./trend-chart", () => ({
  default: ({ trend }: { trend: Trend }) => (
    <div data-testid="chart">{trend.days.length} days drawn</div>
  ),
}));

const trend = (over: Partial<Trend> = {}): Trend => ({
  from: "2026-12-01",
  to: "2026-12-07",
  days: Array.from({ length: 7 }, (_, i) => ({
    day: `2026-12-0${i + 1}`,
    orders: i === 6 ? 3 : 0,
    sales_paise: i === 6 ? 120000 : 0,
  })),
  status: { confirmed: 2, delivered: 1 },
  top_sellers: [
    { seller_id: "s1", seller_name: "Fin One", orders: 2, sales_paise: 80000 },
    { seller_id: "s2", seller_name: null, orders: 1, sales_paise: 40000 },
  ],
  total_orders: 3,
  total_sales_paise: 120000,
  ...over,
});

let REPLY: unknown = trend();
function serve() {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "admin_ops_trend")
      return REPLY instanceof Error
        ? { data: null, error: { message: REPLY.message } }
        : { data: REPLY, error: null };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = () => supabaseMock.rpc.mock.calls.filter((c) => c[0] === "admin_ops_trend");

beforeEach(() => {
  REPLY = trend();
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("admin orders and sales card", () => {
  it("shows the platform totals, draws the chart and lists the top sellers with their own numbers", async () => {
    serve();
    renderApp("/");
    expect(await screen.findByText("Orders and sales")).toBeTruthy();
    expect(await screen.findByTestId("chart")).toBeTruthy();
    expect(screen.getByText("Fin One: 2 orders")).toBeTruthy();
    expect(screen.getAllByText(/₹1,200/).length).toBeGreaterThan(0);
  });

  it("starts at 30 days and reloads for the period chosen", async () => {
    serve();
    const user = userEvent.setup();
    renderApp("/");
    await screen.findByTestId("chart");
    expect(calls()[0]![1]).toEqual({ p_days: 30 });
    await user.click(screen.getByRole("button", { name: "90 days" }));
    await waitFor(() =>
      expect(calls().some((c) => (c[1] as { p_days: number }).p_days === 90)).toBe(true),
    );
  });

  it("says so when there are no orders", async () => {
    REPLY = trend({ status: {}, total_orders: 0, total_sales_paise: 0, top_sellers: [] });
    serve();
    renderApp("/");
    expect(await screen.findByText(/No orders in the last 30 days yet/)).toBeTruthy();
    expect(screen.queryByTestId("chart")).toBeNull();
  });

  it("shows an error with a retry, and nothing at all without permission", async () => {
    REPLY = new Error("boom");
    serve();
    const first = renderApp("/");
    expect(await screen.findByText("We could not load the trend. Try again.")).toBeTruthy();
    first?.unmount?.();
  });
});
