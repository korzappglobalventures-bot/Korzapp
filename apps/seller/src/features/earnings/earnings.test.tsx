import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56300000-0000-7000-8000-000000000001";
const group = (n: number, sales: number, commission: number) => ({
  shipments: n,
  sales_paise: sales,
  commission_paise: commission,
  net_paise: sales - commission,
});
const item = (n: number, over: Record<string, unknown> = {}) => ({
  shipment_id: `s-${n}`,
  order_no: `KZ-00${n}`,
  status: "confirmed",
  payment_method: "cod",
  delivery_mode: "SELF",
  counted: true,
  sales_paise: 40000,
  commission_paise: 400,
  net_paise: 39600,
  created_at: `2026-12-1${n}T10:00:00Z`,
  ...over,
});
const earnings = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER,
  balances: {
    seller_payable: { posted_paise: 150000, pending_paise: 20000 },
    seller_receivable: { posted_paise: 0, pending_paise: 1200 },
    seller_reserve: { posted_paise: 0, pending_paise: 0 },
    seller_deposit_liability: { posted_paise: 0, pending_paise: 0 },
  },
  totals: { in_progress: group(1, 40000, 400), delivered: group(2, 80000, 800), not_counted: 1 },
  items: [item(1), item(2, { status: "delivered", payment_method: "prepaid" })],
  next: null,
  ...over,
});

type Handler = (args: Record<string, unknown>) => unknown;
function serve(h: Handler) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "seller_earnings") {
      const out = h((args ?? {}) as Record<string, unknown>);
      return out instanceof Error
        ? { data: null, error: { message: out.message } }
        : { data: out, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = () => supabaseMock.rpc.mock.calls.filter((c) => c[0] === "seller_earnings");

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("earnings", () => {
  it("says up front that this is not a payout", async () => {
    serve(() => earnings());
    renderApp("/earnings");
    expect(await screen.findByText(/nothing is paid from this page/)).toBeTruthy();
  });

  it("links to Payments from the header", async () => {
    serve(() => earnings());
    renderApp("/earnings");
    const link = await screen.findByRole("link", { name: "View payments" });
    expect(link.getAttribute("href")).toBe("/payments");
  });

  it("shows what Korzapp owes the seller and what the seller owes Korzapp", async () => {
    serve(() => earnings());
    renderApp("/earnings");
    const owed = (await screen.findByText("Korzapp owes you")).closest("div")!;
    expect(within(owed).getByText(/1,500/)).toBeTruthy();
    expect(within(owed).getByText(/200/)).toBeTruthy(); // pending
    const owe = screen.getByText("You owe Korzapp").closest("div")!;
    expect(within(owe).getByText(/12/)).toBeTruthy();
    expect(screen.getByText(/Commission on cash you collected yourself/)).toBeTruthy();
    expect(calls()[0]![1]).toEqual({ p_limit: 25, p_after: null });
  });

  it("highlights what the seller owes only when there is something owing", async () => {
    serve(() => earnings());
    renderApp("/earnings");
    const owe = (await screen.findByText("You owe Korzapp")).closest("div")!;
    expect(owe.className).toMatch(/border-warning/);
    const owed = screen.getByText("Korzapp owes you").closest("div")!;
    expect(owed.className).toMatch(/border-primary/);
  });

  it("shows estimates for in-progress and delivered orders and how many were left out", async () => {
    serve(() => earnings());
    renderApp("/earnings");
    expect(await screen.findByText("In progress (1 orders)")).toBeTruthy();
    expect(screen.getByText("Delivered (2 orders)")).toBeTruthy();
    expect(screen.getAllByText("Commission (estimate)").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("1 cancelled or failed orders are not counted.")).toBeTruthy();
    expect(screen.getByText(/The commission shown is an estimate/)).toBeTruthy();
  });

  it("lists orders with their payment method and links to the order", async () => {
    serve(() =>
      earnings({
        items: [
          item(1),
          item(2, { payment_method: "prepaid" }),
          item(3, { status: "cancelled", counted: false }),
        ],
      }),
    );
    renderApp("/earnings");
    const table = await screen.findByRole("table");
    const row1 = within(table).getByText("Order KZ-001").closest("tr")!;
    expect(within(row1).getByText("Cash on delivery")).toBeTruthy();
    const row2 = within(table).getByText("Order KZ-002").closest("tr")!;
    expect(within(row2).getByText("Paid online")).toBeTruthy();
    const row3 = within(table).getByText("Order KZ-003").closest("tr")!;
    expect(within(row3).getByText("not counted")).toBeTruthy();
    expect(screen.getAllByText(/· not counted$/).length).toBe(1);
    const link = within(table).getByText("Order KZ-001").closest("a")!;
    expect(link.getAttribute("href")).toBe("/orders/s-1");
  });

  it("hides reserve and deposit when they are zero, shows them when held", async () => {
    serve(() => earnings());
    const { unmount } = renderApp("/earnings");
    await screen.findByText("Korzapp owes you");
    expect(screen.queryByText("Held in reserve")).toBeNull();
    expect(screen.queryByText("Deposit held")).toBeNull();
    unmount();
    serve(() =>
      earnings({
        balances: {
          seller_payable: { posted_paise: 0, pending_paise: 0 },
          seller_reserve: { posted_paise: 50000, pending_paise: 0 },
          seller_deposit_liability: { posted_paise: 100000, pending_paise: 0 },
        },
      }),
    );
    renderApp("/earnings");
    expect(await screen.findByText("Held in reserve")).toBeTruthy();
    expect(screen.getByText("Deposit held")).toBeTruthy();
  });

  it("loads the next page with the cursor", async () => {
    const cursor = { created_at: "2026-12-11T10:00:00Z", id: "s-1" };
    serve((a) =>
      a.p_after
        ? earnings({ items: [item(2)], next: null })
        : earnings({ items: [item(1)], next: cursor }),
    );
    const user = userEvent.setup();
    renderApp("/earnings");
    await user.click(await screen.findByRole("button", { name: "Show more" }));
    const table = await screen.findByRole("table");
    expect(await within(table).findByText("Order KZ-002")).toBeTruthy();
    expect(calls()[1]![1]).toMatchObject({ p_after: cursor });
    expect(within(table).getByText("Order KZ-001")).toBeTruthy();
  });

  it("shows a desktop table with a Placed column alongside the mobile cards", async () => {
    serve(() => earnings());
    renderApp("/earnings");
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Placed")).toBeTruthy();
    expect(within(table).getByText("Order")).toBeTruthy();
  });

  it("says when there are no orders", async () => {
    serve(() => earnings({ items: [] }));
    renderApp("/earnings");
    expect(await screen.findByText("No orders yet")).toBeTruthy();
  });

  it("shows an error, with retry, never zeros, when the load fails", async () => {
    serve(() => new Error("boom"));
    renderApp("/earnings");
    expect(
      await screen.findByText("Could not load your earnings", {}, { timeout: 4000 }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("Korzapp owes you")).toBeNull();
  });

  it("says so when the user has no store", async () => {
    serve(() => new Error("not_found"));
    renderApp("/earnings");
    await waitFor(() => expect(screen.getByText("No store found")).toBeTruthy());
  });
});
