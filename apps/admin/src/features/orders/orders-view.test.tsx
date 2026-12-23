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
  supabaseMock,
} from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const ORDER = {
  order_id: "a1000000-0000-7000-8000-000000000001",
  order_no: "KZ-000001",
  status: "confirmed",
  payment_method: "cod",
  grand_total_paise: 45_000,
  placed_at: "2026-12-10T10:00:00Z",
  shipment_count: 1,
  seller_count: 1,
  seller_name: "Rangoli Home Studio",
};
const SELLER_A = "51000000-0000-7000-8000-00000000000a";
const SELLER_B = "51000000-0000-7000-8000-00000000000b";
const OPTIONS = [
  { seller_id: SELLER_A, display_name: "Annapurna Pantry" },
  { seller_id: SELLER_B, display_name: "Rangoli Home Studio" },
];

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "admin_order_seller_options") return { data: OPTIONS, error: null };
    if (name === "admin_orders") {
      return { data: { total: 1, limit: 25, offset: 0, items: [ORDER] }, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
});

describe("OrdersView", () => {
  it("makes the order number a link to the order detail route", async () => {
    const { router } = renderApp("/orders");
    const links = await screen.findAllByRole("link", { name: "Open order KZ-000001" });
    expect(links).toHaveLength(2); // the desktop table row and the mobile card
    for (const link of links) expect(link.getAttribute("href")).toBe(`/orders/${ORDER.order_id}`);
    await userEvent.setup().click(links[0]!);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/orders/${ORDER.order_id}`));
  });

  it("shows the shop on each row, and says so when an order has several", async () => {
    supabaseMock.rpc.mockImplementation(async (name) => {
      if (name === "holds_permission") return { data: true, error: null };
      if (name === "admin_order_seller_options") return { data: OPTIONS, error: null };
      return {
        data: {
          total: 2,
          limit: 25,
          offset: 0,
          items: [
            ORDER,
            {
              ...ORDER,
              order_id: "a1000000-0000-7000-8000-000000000002",
              order_no: "KZ-000002",
              seller_count: 2,
              shipment_count: 2,
              seller_name: null,
            },
          ],
        },
        error: null,
      };
    });
    renderApp("/orders");
    await screen.findAllByText("Rangoli Home Studio");
    expect(screen.getAllByText(/Several sellers/).length).toBeGreaterThan(0);
  });

  it("lists the shops in a Seller filter and asks the server for the chosen one", async () => {
    const { router } = renderApp("/orders");
    const select = await screen.findByLabelText("Seller");
    await screen.findByRole("option", { name: "Annapurna Pantry" });
    await userEvent.setup().selectOptions(select, SELLER_A);
    await waitFor(() => expect(router.state.location.search).toEqual({ seller: SELLER_A }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith(
        "admin_orders",
        expect.objectContaining({ p_seller_id: SELLER_A, p_status: null }),
      ),
    );
  });

  it("keeps the seller when the status changes, and reads the seller from the address", async () => {
    const { router } = renderApp(`/orders?seller=${SELLER_B}`);
    const status = await screen.findByLabelText("Status");
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith(
        "admin_orders",
        expect.objectContaining({ p_seller_id: SELLER_B }),
      ),
    );
    await userEvent.setup().selectOptions(status, "confirmed");
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ status: "confirmed", seller: SELLER_B }),
    );
  });

  it("ignores a seller value in the address that is not an id", async () => {
    renderApp("/orders?seller=not-an-id");
    await screen.findAllByRole("link", { name: "Open order KZ-000001" });
    expect(supabaseMock.rpc).toHaveBeenCalledWith(
      "admin_orders",
      expect.objectContaining({ p_seller_id: null }),
    );
  });

  it("opens an order over the list and goes back to the same filters (wave 1 T8)", async () => {
    const user = userEvent.setup();
    const { router } = renderApp(`/orders?status=confirmed&seller=${SELLER_A}`);
    const [link] = await screen.findAllByRole("link", { name: "Open order KZ-000001" });
    await user.click(link!);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/orders/${ORDER.order_id}`));
    // The list stays drawn behind the sheet: the page keeps its one main landmark and h1.
    expect(document.querySelectorAll("main")).toHaveLength(1);
    expect(document.querySelectorAll("h1")).toHaveLength(1);
    await user.click(await screen.findByRole("button", { name: "Back to orders" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/orders"));
    expect(router.state.location.search).toEqual({ status: "confirmed", seller: SELLER_A });
  });

  it("offers Clear filters when a filtered list is empty", async () => {
    supabaseMock.rpc.mockImplementation(async (name) => {
      if (name === "holds_permission") return { data: true, error: null };
      if (name === "admin_order_seller_options") return { data: OPTIONS, error: null };
      return { data: { total: 0, limit: 25, offset: 0, items: [] }, error: null };
    });
    const { router } = renderApp("/orders?status=closed");
    expect(await screen.findByText("No orders match these filters")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("link", { name: "Clear filters" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });
});
