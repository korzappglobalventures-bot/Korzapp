import { screen, within } from "@testing-library/react";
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

const ID = "c0127000-0000-7000-8000-000000000001";
const erasure = { state: "none", requested_at: null, runs_at: null, completed_at: null };
const detail = (over: Record<string, unknown> = {}) => ({
  customer_id: ID,
  display_name: "Asha Rao",
  phone_masked: "********01",
  status: "active",
  created_at: "2026-12-01T10:00:00Z",
  marketing_consent: true,
  consents: [
    { purpose: "marketing_whatsapp", granted: true, at: "2026-12-05T10:00:00Z" },
    { purpose: "analytics", granted: false, at: "2026-12-04T10:00:00Z" },
  ],
  default_address: { city: "Jaipur", state_code: "08" },
  counts: {
    orders: 2,
    delivered: 1,
    cancelled: 1,
    tickets_open: 1,
    grievances_open: 0,
    reviews: 3,
    wishlist: 4,
  },
  recent_orders: [
    {
      order_id: "d0000000-0000-7000-8000-000000000001",
      order_no: "KZ-AAAAAAAAAA",
      placed_at: "2026-12-03T10:00:00Z",
      status: "confirmed",
      total_paise: 80000,
    },
    {
      order_id: "d0000000-0000-7000-8000-000000000002",
      order_no: "KZ-BBBBBBBBBB",
      placed_at: "2026-12-02T10:00:00Z",
      status: "cancelled",
      total_paise: 5050,
    },
  ],
  recent_tickets: [
    {
      ticket_id: "f0000000-0000-7000-8000-000000000001",
      ticket_no: "T-2026-000001",
      category: "order_issue",
      status: "pending_customer",
      created_at: "2026-12-04T10:00:00Z",
    },
  ],
  erasure,
  ...over,
});

function serve(reply: () => Promise<{ data: unknown; error: unknown }>) {
  supabaseMock.rpc.mockImplementation(async (name) =>
    name === "holds_permission" ? { data: true, error: null } : reply(),
  );
}
const detailCalls = () =>
  supabaseMock.rpc.mock.calls.filter((c) => c[0] === "admin_customer_detail");

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
});

describe("Customer detail", () => {
  it("shows the account, activity, orders, tickets and consent", async () => {
    serve(async () => ({ data: detail(), error: null }));
    renderApp(`/customers/${ID}`);
    expect(await screen.findByRole("heading", { name: "Asha Rao", level: 1 })).toBeTruthy();
    expect(detailCalls()[0]?.[1]).toEqual({ p_customer_id: ID });
    expect(screen.getByText(/\*{8}01/)).toBeTruthy();
    expect(screen.getByText(/Jaipur, Rajasthan/)).toBeTruthy();
    expect(screen.getByText("Wishlist items").nextElementSibling?.textContent).toBe("4");
    expect(screen.getByText("Delivered").nextElementSibling?.textContent).toBe("1");
    expect(screen.getByText("Marketing messages: allowed.")).toBeTruthy();
    expect(screen.getByText("Marketing on WhatsApp")).toBeTruthy();
    expect(screen.getByText("Withdrawn")).toBeTruthy();
    expect(screen.getByText("No deletion has been requested.")).toBeTruthy();
  });

  it("links orders and tickets to their own screens by id, and shows the total in rupees", async () => {
    serve(async () => ({ data: detail(), error: null }));
    renderApp(`/customers/${ID}`);
    const orders = await screen.findByRole("table", { name: "Recent orders" });
    expect(within(orders).getByRole("link", { name: "KZ-AAAAAAAAAA" }).getAttribute("href")).toBe(
      "/orders/d0000000-0000-7000-8000-000000000001",
    );
    expect(within(orders).getByText("₹800")).toBeTruthy();
    expect(within(orders).getByText("₹50.50")).toBeTruthy();
    expect(within(orders).getByText("Cancelled")).toBeTruthy();
    const tickets = screen.getByRole("table", { name: "Recent support tickets" });
    expect(within(tickets).getByRole("link", { name: "T-2026-000001" }).getAttribute("href")).toBe(
      "/support/f0000000-0000-7000-8000-000000000001",
    );
    expect(within(tickets).getByText("Order issue")).toBeTruthy();
    expect(within(tickets).getByText("Waiting for the customer")).toBeTruthy();
  });

  it("points to Trust and safety and Returns instead of a roadmap, and offers no action button", async () => {
    serve(async () => ({ data: detail(), error: null }));
    renderApp(`/customers/${ID}`);
    await screen.findByText("Not on this page");
    expect(screen.queryByText(/not built/)).toBeNull();
    expect(screen.getByRole("link", { name: "Open Trust and safety" }).getAttribute("href")).toBe(
      "/trust",
    );
    expect(screen.getByRole("link", { name: "Open Returns" }).getAttribute("href")).toBe(
      "/returns",
    );
    expect(screen.getByRole("link", { name: "All customers" }).getAttribute("href")).toBe(
      "/customers",
    );
    expect(within(screen.getByRole("main")).queryByRole("button")).toBeNull();
  });

  it("shows empty lists as sentences", async () => {
    serve(async () => ({
      data: detail({
        recent_orders: [],
        recent_tickets: [],
        consents: [],
        marketing_consent: false,
        default_address: null,
        phone_masked: null,
      }),
      error: null,
    }));
    renderApp(`/customers/${ID}`);
    expect(await screen.findByText("No orders yet.")).toBeTruthy();
    expect(screen.getByText("No support tickets.")).toBeTruthy();
    expect(screen.getByText("No consent has been recorded.")).toBeTruthy();
    expect(screen.getByText("Marketing messages: not allowed.")).toBeTruthy();
    expect(screen.getAllByText(/Not provided/).length).toBe(2);
  });

  it("shows when the deletion runs for an account in the cooling-off period", async () => {
    serve(async () => ({
      data: detail({
        status: "deletion_requested",
        erasure: {
          state: "requested",
          requested_at: "2026-12-10T10:00:00Z",
          runs_at: "2026-12-17T10:00:00Z",
          completed_at: null,
        },
      }),
      error: null,
    }));
    renderApp(`/customers/${ID}`);
    expect(await screen.findByText(/in the cooling-off period/)).toBeTruthy();
    expect(screen.getByText(/The deletion runs on .*2026/)).toBeTruthy();
    expect(screen.getAllByText("Deletion requested").length).toBeGreaterThan(0);
  });

  it("shows an erased account with only its status and dates", async () => {
    serve(async () => ({
      data: {
        customer_id: ID,
        status: "erased",
        created_at: "2026-12-01T10:00:00Z",
        erasure: {
          state: "erased",
          requested_at: "2026-12-02T10:00:00Z",
          runs_at: null,
          completed_at: "2026-12-09T10:00:00Z",
        },
      },
      error: null,
    }));
    renderApp(`/customers/${ID}`);
    expect(await screen.findByRole("heading", { name: "Erased account", level: 1 })).toBeTruthy();
    expect(screen.getByText("The account has been erased.")).toBeTruthy();
    expect(screen.getByText(/Erased on /)).toBeTruthy();
    expect(screen.queryByText("Recent orders")).toBeNull();
    expect(screen.queryByText("Consent")).toBeNull();
  });

  it("shows not found without a retry", async () => {
    serve(async () => ({ data: null, error: { message: "not_found" } }));
    renderApp(`/customers/${ID}`);
    expect(await screen.findByText("This customer could not be found.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(detailCalls().length).toBe(1);
  });

  it("shows forbidden without a retry, and an unexpected failure with one", async () => {
    serve(async () => ({ data: null, error: { message: "forbidden" } }));
    const { unmount } = renderApp(`/customers/${ID}`);
    expect(
      await screen.findByText("You do not have access to the customer directory."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    unmount();
    clearAccessCache();
    serve(async () => ({ data: null, error: { message: "boom" } }));
    renderApp(`/customers/${ID}`);
    expect(
      await screen.findByRole("button", { name: "Try again" }, { timeout: 5000 }),
    ).toBeTruthy();
  });

  it("does not render an invalid reply", async () => {
    serve(async () => ({ data: { customer_id: ID }, error: null }));
    renderApp(`/customers/${ID}`);
    expect(
      await screen.findByText("Could not load this customer", {}, { timeout: 5000 }),
    ).toBeTruthy();
  });
});
