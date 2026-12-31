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

  it("lists the cancellation fees of the order, and none when there are none (0298)", async () => {
    mockRpc({
      ...DETAIL,
      cancellation_fees: [
        { kind: "carried", amount_paise: 1000, status: "applied", other_order_no: "KZ-000099" },
      ],
    });
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByRole("heading", { name: "Cancellation fees" });
    expect(
      screen.getByText(
        "Fee from the earlier cancelled order KZ-000099, added to this order's cash",
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Added to an order's cash/)).toBeTruthy();
  });

  it("shows no cancellation fee section without fees", async () => {
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText("Shipments");
    expect(screen.queryByRole("heading", { name: "Cancellation fees" })).toBeNull();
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
});

const OPTIONS = {
  order_id: ORDER_ID,
  status: "confirmed",
  payment_method: "cod",
  can_force_cancel: true,
  cancel_block: null,
  can_fix_address: true,
  address_block: null,
  shipments: [
    {
      shipment_id: "61000000-0000-7000-8000-000000000001",
      delivery_mode: "SELF",
      status: "confirmed",
      can_change_mode: true,
      mode_block: null,
      allowed_modes: ["PICKUP"],
    },
  ],
  history: [
    {
      id: 7,
      action: "orders.override.fix_address",
      reason: "customer gave the wrong street",
      at: "2026-12-02T10:00:00.000Z",
      by_me: true,
      before: null,
      after: null,
    },
  ],
};

function mockOverrides(opts: unknown, apply: { error?: string } = {}) {
  supabaseMock.rpc.mockImplementation(async (name: string) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "admin_order_detail") return { data: DETAIL, error: null };
    if (name === "admin_order_override_options") {
      return opts === "forbidden"
        ? { data: null, error: { message: "forbidden" } }
        : { data: opts, error: null };
    }
    if (name.startsWith("admin_order_")) {
      return apply.error
        ? { data: null, error: { message: apply.error } }
        : { data: {}, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

describe("order overrides (0240)", () => {
  it("shows nothing for a person without the override key", async () => {
    mockOverrides("forbidden");
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText("Blue vase");
    await waitFor(() =>
      expect(supabaseMock.rpc.mock.calls.some((c) => c[0] === "admin_order_override_options")).toBe(
        true,
      ),
    );
    expect(screen.queryByText("Overrides")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel order" })).toBeNull();
    // there is no status picker, ever
    expect(screen.queryByText(/Override status/)).toBeNull();
  });

  it("offers the three real actions and the history", async () => {
    mockOverrides(OPTIONS);
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText("Overrides");
    expect(screen.getByRole("button", { name: "Fix address" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel order" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change delivery mode" })).toBeTruthy();
    expect(screen.getByText("Delivery address corrected by staff")).toBeTruthy();
    expect(screen.getByText("Reason: customer gave the wrong street")).toBeTruthy();
  });

  it("says why an action is not possible instead of offering it", async () => {
    mockOverrides({ ...OPTIONS, can_force_cancel: false, cancel_block: "manual_required" });
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText("Overrides");
    expect(screen.queryByRole("button", { name: "Cancel order" })).toBeNull();
    expect(screen.getByText(/needs a person to handle it outside this screen/)).toBeTruthy();
  });

  it("cancels only with a reason of 10 characters, and sends it", async () => {
    mockOverrides(OPTIONS);
    renderApp(`/orders/${ORDER_ID}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Cancel order" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByRole("textbox"), "short");
    await user.click(within(dialog).getByRole("button", { name: "Cancel order" }));
    expect(within(dialog).getByText("Write a reason of at least 10 characters.")).toBeTruthy();
    expect(supabaseMock.rpc.mock.calls.some((c) => c[0] === "admin_order_force_cancel")).toBe(
      false,
    );
    await user.type(within(dialog).getByRole("textbox"), " reason now");
    await user.click(within(dialog).getByRole("button", { name: "Cancel order" }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith("admin_order_force_cancel", {
        p_order_id: ORDER_ID,
        p_reason: "short reason now",
      }),
    );
  });

  it("keeps the dialog open and explains a refusal in plain words", async () => {
    mockOverrides(OPTIONS, { error: "manual_required" });
    renderApp(`/orders/${ORDER_ID}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Cancel order" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByRole("textbox"), "the customer asked us");
    await user.click(within(dialog).getByRole("button", { name: "Cancel order" }));
    await within(dialog).findByText(/This cannot be done here because money or a fee would change/);
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });

  it("sends only the fields that changed when fixing the address", async () => {
    mockOverrides(OPTIONS);
    renderApp(`/orders/${ORDER_ID}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Fix address" }));
    const dialog = await screen.findByRole("alertdialog");
    const city = within(dialog).getByLabelText(/City/);
    await user.clear(city);
    await user.type(city, "Kota");
    await user.type(within(dialog).getByLabelText(/Reason/), "customer corrected the city");
    await user.click(within(dialog).getByRole("button", { name: "Save address" }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith("admin_order_fix_address", {
        p_order_id: ORDER_ID,
        p_address: { city: "Kota" },
        p_reason: "customer corrected the city",
      }),
    );
  });

  it("changes the delivery mode of one shipment", async () => {
    mockOverrides(OPTIONS);
    renderApp(`/orders/${ORDER_ID}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Change delivery mode" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByLabelText(/Reason/), "the customer will collect it");
    await user.click(within(dialog).getByRole("button", { name: /Change to Customer pickup/ }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith("admin_order_change_delivery_mode", {
        p_shipment_id: "61000000-0000-7000-8000-000000000001",
        p_mode: "PICKUP",
        p_reason: "the customer will collect it",
      }),
    );
  });
});
