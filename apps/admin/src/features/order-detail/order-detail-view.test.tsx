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

import { pasteInto } from "../../test/paste-into";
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
    await screen.findByText("KZ-000123");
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
    expect(
      screen.getByText(
        "This order's data is real. The override actions below are a preview: applying one changes only this screen, not the order.",
      ),
    ).toBeTruthy();
  });

  it("shows the real shipments instead of a fabricated timeline", async () => {
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText("Shipments");
    const row = screen.getByText("Shop One").closest("li")!;
    expect(within(row).getByText("Awaiting your confirmation")).toBeTruthy();
    expect(
      within(row).getByText("Delivery slot: Morning, 2027-01-05, 09:00 to 12:00"),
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
    await screen.findByText("Overrides");
    await userEvent.setup().click(screen.getByRole("button", { name: "Back to orders" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/orders"));
  });

  it("force cancel requires a reason, then cancels the order and records it in history", async () => {
    const user = userEvent.setup();
    renderApp(`/orders/${ORDER_ID}`);
    await user.click(await screen.findByRole("button", { name: "Force cancel" }));
    expect(screen.getByText("Force cancel this order?")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Write a reason before continuing.")).toBeTruthy();

    await pasteInto(
      user,
      screen.getByLabelText(/Reason for this override/),
      "Customer requested by phone",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.queryByText("Force cancel this order?")).toBeNull());
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(screen.getByText((text) => text.includes("Order force-cancelled"))).toBeTruthy();
    expect(screen.getByText((text) => text.includes("Customer requested by phone"))).toBeTruthy();
  });

  it("fix address collects the new address (seeded from the real ship_to), then confirms with a reason", async () => {
    const user = userEvent.setup();
    renderApp(`/orders/${ORDER_ID}`);
    await user.click(await screen.findByRole("button", { name: "Fix address" }));

    const line1 = screen.getByLabelText(/Address line 1/);
    expect((line1 as HTMLInputElement).value).toBe("12, MG Road");
    await user.clear(line1);
    await pasteInto(user, line1, "221B Baker Street");
    await user.clear(screen.getByLabelText(/City/));
    await user.type(screen.getByLabelText(/City/), "Lucknow");
    await user.clear(screen.getByLabelText(/State/));
    await user.type(screen.getByLabelText(/State/), "Uttar Pradesh");
    await user.clear(screen.getByLabelText(/PIN code/));
    await user.type(screen.getByLabelText(/PIN code/), "226001");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByText("Save this address?")).toBeTruthy();
    await pasteInto(
      user,
      screen.getByLabelText(/Reason for this override/),
      "Customer gave a wrong flat number",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getByText("221B Baker Street")).toBeTruthy());
    expect(screen.getByText("Lucknow, Uttar Pradesh")).toBeTruthy();
    expect(screen.getByText((text) => text.includes("Shipping address updated"))).toBeTruthy();
  });

  it("override delivery mode picks a new mode, then confirms with a reason before applying it", async () => {
    const user = userEvent.setup();
    renderApp(`/orders/${ORDER_ID}`);
    await user.click(await screen.findByRole("button", { name: "Override delivery mode" }));

    await user.selectOptions(screen.getByLabelText("Delivery mode"), "COURIER");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByText("Change delivery mode to Courier?")).toBeTruthy();
    await pasteInto(
      user,
      screen.getByLabelText(/Reason for this override/),
      "Hyperlocal partner unavailable",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(
        screen.getByText((text) => text.includes("Delivery mode changed to Courier")),
      ).toBeTruthy(),
    );
  });

  it("override status picks a new status, then confirms with a reason before applying it", async () => {
    const user = userEvent.setup();
    renderApp(`/orders/${ORDER_ID}`);
    await user.click(await screen.findByRole("button", { name: "Override status" }));

    await user.selectOptions(screen.getByLabelText("New status"), "closed");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByText("Set status to Closed?")).toBeTruthy();
    await pasteInto(
      user,
      screen.getByLabelText(/Reason for this override/),
      "Dispute resolved outside the app",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(screen.getByText((text) => text.includes("Status changed to Closed"))).toBeTruthy(),
    );
  });
});
