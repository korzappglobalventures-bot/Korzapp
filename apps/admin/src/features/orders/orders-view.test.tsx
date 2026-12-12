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
};

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "holds_permission") return { data: true, error: null };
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
});
