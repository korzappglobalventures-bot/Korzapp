import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { performanceSchema } from "./schema";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "53200000-0000-7000-8000-000000000001";
const perf = (over: Record<string, unknown> = {}) => ({
  window_days: 30,
  from_day: "2026-11-25",
  to_day: "2026-12-24",
  orders: 12,
  delivered: 9,
  cancelled: 2,
  returns: 1,
  on_time: { available: false, delivered_with_promise: 0, on_time: null },
  reviews: { count: 0, average: null },
  ...over,
});

function serve(h: (args: Record<string, unknown>) => unknown, agent = false) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_seller_access")
      return { data: { seller_count: 1, agent_only: agent }, error: null };
    if (name === "seller_performance") {
      const out = h((args ?? {}) as Record<string, unknown>);
      return out instanceof Error
        ? { data: null, error: { message: out.message } }
        : { data: out, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("performance schema", () => {
  it("accepts the server shape, including a numeric string average", () => {
    expect(
      performanceSchema.parse(perf({ reviews: { count: 2, average: "4.5" } })).reviews.average,
    ).toBe(4.5);
    expect(() => performanceSchema.parse({ orders: 1 })).toThrow();
  });
});

describe("performance page", () => {
  it("shows the counts and says on-time is not available when no promise exists", async () => {
    serve(() => perf());
    renderApp("/performance");
    expect(await screen.findByText("Orders received")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText("Not available yet")).toBeTruthy();
    expect(screen.getByText("No reviews yet")).toBeTruthy();
    expect(supabaseMock.rpc).toHaveBeenCalledWith("seller_performance", { p_window_days: 30 });
  });

  it("shows on-time and the review average when there is a source", async () => {
    serve(() =>
      perf({
        on_time: { available: true, delivered_with_promise: 4, on_time: 3 },
        reviews: { count: 5, average: 4.4 },
      }),
    );
    renderApp("/performance");
    expect(await screen.findByText("3 of 4")).toBeTruthy();
    expect(screen.getByText("4.4 out of 5 (5 reviews)")).toBeTruthy();
  });

  it("changes the window", async () => {
    serve((a) => perf({ window_days: a["p_window_days"] }));
    renderApp("/performance");
    await screen.findByText("Orders received");
    await userEvent.click(screen.getByRole("button", { name: "Last 7 days" }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith("seller_performance", { p_window_days: 7 }),
    );
    expect(screen.getByRole("button", { name: "Last 7 days" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("shows an error with a retry, and a not-found state", async () => {
    serve(() => new Error("boom"));
    const { unmount } = renderApp("/performance");
    expect(
      await screen.findByText("We could not load your performance.", {}, { timeout: 5000 }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    unmount();
    serve(() => new Error("not_found"));
    renderApp("/performance");
    expect(await screen.findByText("We could not find your shop.")).toBeTruthy();
  });

  it("is linked from More", async () => {
    serve(() => perf());
    renderApp("/more");
    expect(await screen.findByRole("link", { name: /Shop performance/ })).toBeTruthy();
  });
});
