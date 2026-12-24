import { screen, waitFor, within } from "@testing-library/react";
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

const ORDER_ID = "c0ffee00-0000-7000-8000-000000000001";

const DETAIL = {
  order_id: ORDER_ID,
  order_no: "KZ-000123",
  status: "confirmed",
  payment_method: "cod",
  placed_at: "2026-12-01T10:00:00.000Z",
  tax_mode: "placeholder_no_gst",
  customer: { name: "Aarav Shah", phone_e164: "+919876500011" },
  ship_to: {
    name: "Aarav Shah",
    phone_e164: "+919876500011",
    line1: "12, MG Road",
    line2: null,
    landmark: null,
    city: "Jaipur",
    state_code: "08",
    pincode: "302001",
  },
  totals: {
    items_paise: 100000,
    delivery_fee_paise: 3900,
    cod_fee_paise: 0,
    round_off_paise: 0,
    grand_total_paise: 103900,
  },
  items: [
    {
      title: "Blue vase",
      variant: { size: "M" },
      qty: 2,
      seller_id: "51000000-0000-7000-8000-000000000001",
      seller_name: "Shop One",
      unit_price_paise: 50000,
      line_total_paise: 100000,
    },
  ],
  shipments: [
    {
      shipment_id: "61000000-0000-7000-8000-000000000001",
      seller_id: "51000000-0000-7000-8000-000000000001",
      seller_name: "Shop One",
      status: "confirmed",
      delivery_mode: "SELF",
      payment_method: "cod",
      cod_amount_paise: 103900,
      promise_at: null,
      delivered_at: null,
      created_at: "2026-12-01T10:00:00.000Z",
      slot: { day: "2027-01-05", label: "Morning", from: "09:00", to: "12:00" },
    },
  ],
  invoices: [],
};

function mockRpc(detail: unknown = DETAIL) {
  supabaseMock.rpc.mockImplementation(async (name: string) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "admin_order_detail") return { data: detail, error: null };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
  mockRpc();
});

describe("OrderDetailView", () => {
  it("renders the real order summary, customer, shipping, items and price breakup", async () => {
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByRole("heading", { name: "Order KZ-000123" });
    expect(screen.getByText("Customer")).toBeTruthy();
    expect(screen.getByText("Aarav Shah")).toBeTruthy();
    expect(screen.getByText("Shipping address")).toBeTruthy();
    expect(screen.getByText("12, MG Road")).toBeTruthy();
    expect(screen.getByText("Items")).toBeTruthy();
    expect(screen.getByText("Blue vase")).toBeTruthy();
    expect(screen.getByText("Price breakup")).toBeTruthy();
    expect(screen.getByText("Items subtotal")).toBeTruthy();
    expect(screen.getByText("Grand total")).toBeTruthy();
    expect(screen.queryByText("GST")).toBeNull();
    expect(screen.queryByText("Discount")).toBeNull();
    expect(screen.getByText("Customer, items, price and shipments of this order.")).toBeTruthy();
  });

  it("shows the real shipments instead of a fabricated timeline", async () => {
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText("Shipments");
    const row = screen.getByText("Shop One").closest("li")!;
    // Staff wording, not the seller's "Awaiting your confirmation" (operations-13); the slot day is a date, not ISO.
    expect(within(row).getByText("Awaiting seller")).toBeTruthy();
    expect(
      within(row).getByText("Delivery slot: Morning, 5 Jan 2027, 09:00 to 12:00"),
    ).toBeTruthy();
  });

  it("shows a not-found state for an order id that does not exist", async () => {
    mockRpc();
    supabaseMock.rpc.mockImplementation(async (name: string) => {
      if (name === "holds_permission") return { data: true, error: null };
      if (name === "admin_order_detail") return { data: null, error: { message: "not_found" } };
      return { data: null, error: { message: "unexpected rpc " + name } };
    });
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText("We could not find this order");
  });

  it("closing the sheet navigates back to the orders list", async () => {
    const { router } = renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText("Blue vase");
    await userEvent.setup().click(screen.getByRole("button", { name: "Back to orders" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/orders"));
  });

  it("hides the override preview, which saves nothing (owner decision D9)", async () => {
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText("Blue vase");
    expect(screen.queryByText("Overrides")).toBeNull();
    expect(screen.queryByText("Override history")).toBeNull();
    for (const name of [
      "Force cancel",
      "Fix address",
      "Override delivery mode",
      "Override status",
    ]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByText(/kept with the order/)).toBeNull();
  });
});
