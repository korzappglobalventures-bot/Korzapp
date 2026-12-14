import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56300000-0000-7000-8000-000000000001";

const ordersPage = (total: number) => ({ total, limit: 20, offset: 0, items: [] });
const productsPage = (counts: Record<string, number>) => ({ items: [], next: null, counts });
const earnings = (payable: { posted_paise: number; pending_paise: number }) => ({
  seller_id: SELLER,
  balances: { seller_payable: payable },
  totals: {
    in_progress: { shipments: 0, sales_paise: 0, commission_paise: 0, net_paise: 0 },
    delivered: { shipments: 0, sales_paise: 0, commission_paise: 0, net_paise: 0 },
    not_counted: 0,
  },
  items: [],
  next: null,
});

type Replies = {
  orders?: unknown | Error;
  products?: unknown | Error;
  earnings?: unknown | Error;
};

function serve({ orders, products, earnings: earn }: Replies) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    const pick = (v: unknown) =>
      v instanceof Error ? { data: null, error: { message: v.message } } : { data: v, error: null };
    if (name === "seller_orders") return pick(orders ?? ordersPage(0));
    if (name === "seller_products") return pick(products ?? productsPage({}));
    if (name === "seller_earnings")
      return pick(earn ?? earnings({ posted_paise: 0, pending_paise: 0 }));
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("seller dashboard", () => {
  it("tells the seller how many orders are waiting on them, with a link to review them", async () => {
    serve({ orders: ordersPage(3) });
    renderApp("/");
    expect(
      await screen.findByText("3 orders are waiting for you to accept or reject"),
    ).toBeTruthy();
    const link = screen.getByText("Review orders").closest("a")!;
    expect(link.getAttribute("href")).toBe("/orders?status=confirmed");
  });

  it("says so when there is nothing waiting", async () => {
    serve({ orders: ordersPage(0) });
    renderApp("/");
    expect(
      await screen.findByText("You're all caught up. No orders are waiting on you."),
    ).toBeTruthy();
  });

  it("shows the catalog's status counts and flags products that need changes", async () => {
    serve({ products: productsPage({ published: 5, in_review: 2, draft: 1, rejected: 1 }) });
    renderApp("/");
    expect(await screen.findByText("5 live")).toBeTruthy();
    expect(screen.getByText("2 in review")).toBeTruthy();
    expect(screen.getByText("1 draft")).toBeTruthy();
    expect(screen.getByText("1 product needs changes before they can go live")).toBeTruthy();
  });

  it("offers to add the first product when the catalog is empty", async () => {
    serve({ products: productsPage({}) });
    renderApp("/");
    expect(await screen.findByText("You have no products yet.")).toBeTruthy();
    const link = screen.getByText("Add your first product").closest("a")!;
    expect(link.getAttribute("href")).toBe("/products/new");
  });

  it("shows what is owed to the seller, and pending only when there is any", async () => {
    serve({ earnings: earnings({ posted_paise: 150000, pending_paise: 20000 }) });
    renderApp("/");
    expect(await screen.findByText("Owed to you")).toBeTruthy();
    expect(screen.getByText(/1,500/)).toBeTruthy();
    expect(screen.getByText(/200 pending/)).toBeTruthy();
  });

  it("degrades each card on its own when one RPC fails", async () => {
    serve({ orders: new Error("boom"), products: productsPage({ published: 1 }) });
    renderApp("/");
    expect(
      await screen.findByText("Could not load your orders", {}, { timeout: 4000 }),
    ).toBeTruthy();
    expect(screen.getByText("1 live")).toBeTruthy();
  });

  it("says to set up a store when the seller has none yet", async () => {
    serve({ earnings: new Error("not_found") });
    renderApp("/");
    expect(await screen.findByText("Set up your store to start earning")).toBeTruthy();
  });
});

describe("seller dashboard for a delivery agent", () => {
  it("shows deliveries only: no catalog, earnings or trend, and no money calls", async () => {
    supabaseMock.rpc.mockImplementation(async (name, args) => {
      if (name === "current_seller_ids") return { data: [SELLER], error: null };
      if (name === "my_seller_access")
        return { data: { seller_count: 1, agent_only: true }, error: null };
      if (name === "seller_orders") {
        const status = (args as { p_status?: string }).p_status;
        return { data: ordersPage(status === "packed" ? 2 : 1), error: null };
      }
      return { data: null, error: { message: "unexpected rpc " + name } };
    });
    renderApp("/");
    expect(await screen.findByText("2 orders are packed and ready to go out")).toBeTruthy();
    expect(screen.getByText("1 order is out for delivery")).toBeTruthy();
    expect(screen.queryByText("Earnings")).toBeNull();
    expect(screen.queryByText("Catalog")).toBeNull();
    const called = supabaseMock.rpc.mock.calls.map((c) => c[0]);
    expect(called).not.toContain("seller_earnings");
    expect(called).not.toContain("seller_products");
    expect(called).not.toContain("seller_sales_trend");
  });
});
