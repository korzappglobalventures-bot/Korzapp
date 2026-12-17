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

const SHIP = "73000000-0000-7000-8000-0000000000aa";
const overview = {
  on: true,
  enabled_row: true,
  kill_switch: false,
  fee_model_ok: true,
  accounts: [
    {
      id: "a1",
      provider: "mock",
      status: "sandbox",
      priority: 1,
      api_version: "mock-1",
      secret_name: "MOCK_HYPERLOCAL_SECRET",
    },
  ],
  bookings_24h: { assigned: 2 },
  quotes_1h: { serviceable: 3, unserviceable: 1 },
  unavailable_shipments: 1,
  config: { "hyperlocal.enabled": true },
};
const booking = {
  booking_id: "b1",
  shipment_id: SHIP,
  order_no: "KZ-200001",
  seller_name: "Demo Seller",
  provider: "mock",
  attempt: 1,
  status: "failed",
  failure_code: "no_rider",
  fare_paise: null,
  final_fare_paise: null,
  cancelled_by: null,
  created_at: "2026-12-17T10:00:00Z",
  shipment_status: "partner_unavailable",
};

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
});

describe("RiderDesk", () => {
  it("shows health, settings and bookings, and books again with a reason", async () => {
    let rebooked: Record<string, unknown> | null = null;
    serve({
      admin_delivery_exceptions_queue: () => ({ items: [], next: null }),
      admin_hl_overview: () => overview,
      admin_hl_bookings: () => [booking],
      admin_hl_rebook: (a) => {
        rebooked = a;
        return { ok: true };
      },
    });
    const user = userEvent.setup();
    renderApp("/delivery-exceptions");
    expect(await screen.findByText("Rider delivery is on.")).toBeTruthy();
    expect(screen.getByText("3 serviceable, 1 not serviceable")).toBeTruthy();
    expect(screen.getByText("MOCK_HYPERLOCAL_SECRET", { exact: false })).toBeTruthy();
    expect((await screen.findAllByText("KZ-200001")).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: /Book again/ }));
    await user.click(screen.getByRole("button", { name: "Book again" }));
    expect(await screen.findByText("Write a reason of at least 3 characters.")).toBeTruthy();
    expect(calls("admin_hl_rebook")).toHaveLength(0);
    await user.type(screen.getByLabelText(/Why are you booking again/), "rider found now");
    await user.click(screen.getByRole("button", { name: "Book again" }));
    await waitFor(() =>
      expect(rebooked).toEqual({ p_shipment_id: SHIP, p_reason: "rider found now" }),
    );
  });

  it("filters the list by status", async () => {
    serve({
      admin_delivery_exceptions_queue: () => ({ items: [], next: null }),
      admin_hl_overview: () => overview,
      admin_hl_bookings: () => [],
    });
    const user = userEvent.setup();
    renderApp("/delivery-exceptions");
    await screen.findByText("No bookings.");
    await user.selectOptions(screen.getByLabelText("Show"), "failed");
    await waitFor(() =>
      expect(
        calls("admin_hl_bookings").some(
          (c) => (c[1] as Record<string, unknown>).p_status === "failed",
        ),
      ).toBe(true),
    );
  });
});
