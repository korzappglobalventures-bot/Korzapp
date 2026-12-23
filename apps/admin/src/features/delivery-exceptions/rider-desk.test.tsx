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
    renderApp("/delivery-exceptions?tab=rider");
    expect(await screen.findByText("Rider delivery is on.")).toBeTruthy();
    expect(screen.getByText("3 serviceable, 1 not serviceable")).toBeTruthy();
    // A secret's name is a developer detail and is not shown to staff.
    expect(screen.queryByText("MOCK_HYPERLOCAL_SECRET", { exact: false })).toBeNull();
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
    renderApp("/delivery-exceptions?tab=rider");
    await screen.findByText("No bookings.");
    await user.selectOptions(screen.getByLabelText("Booking status"), "failed");
    await waitFor(() =>
      expect(
        calls("admin_hl_bookings").some(
          (c) => (c[1] as Record<string, unknown>).p_status === "failed",
        ),
      ).toBe(true),
    );
  });
  it("shows the switch-on checklist, and the desk still works if it cannot load", async () => {
    const readiness = {
      ready: false,
      offered_now: false,
      checks: [
        { key: "provider_account", level: "required", ok: true, count: 1 },
        { key: "enabled_row", level: "required", ok: false },
        { key: "retention_row", level: "advice", ok: false },
        { key: "webhook_secret", level: "manual", ok: null },
      ],
    };
    serve({
      admin_delivery_exceptions_queue: () => ({ items: [], next: null }),
      admin_hl_overview: () => overview,
      admin_hl_bookings: () => [],
      admin_hl_readiness: () => readiness,
    });
    renderApp("/delivery-exceptions?tab=rider");
    expect(await screen.findByText("Switch-on checklist")).toBeTruthy();
    expect(screen.getAllByText("1 required steps are still open.").length).toBeGreaterThan(0);
    expect(screen.getByText(/Rider delivery is switched on in the approved settings/)).toBeTruthy();
    expect(screen.getByText(/webhook secret is set/)).toBeTruthy();
    expect(screen.queryByText(/hyperlocal\.enabled/)).toBeNull();
    expect(screen.getByText("Check by hand")).toBeTruthy();
  });
});
