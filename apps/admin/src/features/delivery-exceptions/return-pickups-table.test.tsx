import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import {
  fakeSession,
  resetSupabaseMock,
  setPermissions,
  setSession,
} from "../../test/supabase-mock";
import { calls, serve } from "./fixtures.test-helper";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const row = {
  pickup_id: "p1",
  return_id: "c0121000-0000-7000-8000-000000000001",
  short_code: "RT-000001",
  order_no: "KZ-300001",
  seller_name: "Demo Seller",
  provider: "mock",
  attempt: 2,
  status: "assigned",
  failure_code: null,
  rider_label: "Ravi",
  fare_paise: 5000,
  final_fare_paise: null,
  cancel_requested: true,
  return_status: "pickup_scheduled",
  created_at: "2026-12-17T10:00:00Z",
};
const base = {
  admin_delivery_exceptions_queue: () => ({ items: [], next: null }),
  admin_hl_overview: () => {
    throw new Error("skip");
  },
  admin_hl_bookings: () => [],
};

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
});

describe("Return pickups table (rider desk)", () => {
  it("lists rider pickups of returns with a link to the return and no customer data", async () => {
    serve({ ...base, admin_return_pickups: () => [row] });
    renderApp("/delivery-exceptions");
    const link = await screen.findByRole("link", { name: "RT-000001" });
    expect(link.getAttribute("href")).toContain("/returns/c0121000-0000-7000-8000-000000000001");
    expect(screen.getByText("KZ-300001")).toBeTruthy();
    expect(screen.getByText("Ravi")).toBeTruthy();
    expect(screen.getByText(/cancel asked/)).toBeTruthy();
    expect(screen.getByText("₹50.00")).toBeTruthy();
    expect(calls("admin_return_pickups")[0]![1]).toEqual({
      p_status: null,
      p_limit: 50,
      p_before: null,
    });
  });

  it("says when there are none, and filters by status", async () => {
    serve({ ...base, admin_return_pickups: () => [] });
    const user = userEvent.setup();
    renderApp("/delivery-exceptions");
    await screen.findByText("No rider pickups of returns yet.");
    const selects = screen.getAllByLabelText("Show");
    await user.selectOptions(selects[selects.length - 1]!, "failed");
    await waitFor(() =>
      expect(
        calls("admin_return_pickups").some(
          (c) => (c[1] as Record<string, unknown>).p_status === "failed",
        ),
      ).toBe(true),
    );
  });

  it("shows a banner with a link to each stuck pickup and a note on the row", async () => {
    serve({
      ...base,
      admin_return_pickups: () => [{ ...row, stuck_reason: "no_rider", stuck_minutes: 45 }],
      admin_return_pickup_stuck: () => ({
        count: 1,
        items: [
          {
            pickup_id: "p1",
            return_id: row.return_id,
            short_code: "RT-000001",
            order_no: "KZ-300001",
            seller_name: "Demo Seller",
            attempt: 2,
            status: "booked",
            reason: "no_rider",
            minutes: 45,
          },
        ],
      }),
    });
    renderApp("/delivery-exceptions");
    expect(await screen.findByText("1 rider pickup of a return needs attention")).toBeTruthy();
    expect(screen.getAllByText(/no rider assigned for 45 minutes/).length).toBe(2);
  });
});
