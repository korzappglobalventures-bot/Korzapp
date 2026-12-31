import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "b2960000-0000-7000-8000-0000000000a1";

const plan = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  name: "Gold",
  price_paise: 50000,
  billing_period: "monthly",
  ...over,
});

const PRODUCTS_PAGE = {
  items: [
    {
      product_id: "prod1",
      title: "Ghee 1kg",
      status: "published",
      listing_status: "published",
      category: { id: "c1", name: "Grocery" },
      image: null,
      sku_count: 1,
      price_min_paise: 50000,
      price_max_paise: 50000,
      stock_available: 10,
      has_made_to_order: false,
      low_stock: false,
      updated_at: "2026-12-20T00:00:00Z",
    },
  ],
  next: null,
  counts: {},
};

let PLANS: unknown[];
let CURRENT: unknown;

function serve() {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "list_subscription_plans") return { data: PLANS, error: null };
    if (name === "seller_my_subscription") return { data: { current: CURRENT }, error: null };
    if (name === "seller_products") return { data: PRODUCTS_PAGE, error: null };
    if (name === "seller_request_subscription") return { data: {}, error: null };
    if (name === "seller_set_sponsored_product") return { data: {}, error: null };
    if (name === "my_seller_access") return { data: null, error: { message: "unexpected" } };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  PLANS = [plan()];
  CURRENT = null;
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("seller subscription page", () => {
  it("offers the plans when there is no subscription yet", async () => {
    serve();
    renderApp("/settings/subscription");
    expect(await screen.findByText("Gold")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Subscribe" })).toBeTruthy();
  });

  it("requests a plan", async () => {
    const user = userEvent.setup();
    serve();
    renderApp("/settings/subscription");
    await user.click(await screen.findByRole("button", { name: "Subscribe" }));
    await waitFor(() =>
      expect(supabaseMock.rpc.mock.calls.some((c) => c[0] === "seller_request_subscription")).toBe(
        true,
      ),
    );
  });

  it("shows the waiting-for-payment state and lets the owner pick a Sponsored product", async () => {
    CURRENT = {
      id: "s1",
      plan_id: "p1",
      plan_name: "Gold",
      status: "pending_payment",
      amount_paise: 50000,
      billing_period: "monthly",
      reference: null,
      decision_reason: null,
      featured_product_id: null,
      period_start: null,
      period_end: null,
      version: 1,
    };
    const user = userEvent.setup();
    serve();
    renderApp("/settings/subscription");
    expect(await screen.findByText("Waiting for your payment")).toBeTruthy();
    const select = await screen.findByLabelText("Sponsored product");
    await user.selectOptions(select, "prod1");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(supabaseMock.rpc.mock.calls.some((c) => c[0] === "seller_set_sponsored_product")).toBe(
        true,
      ),
    );
  });

  it("shows the rejection reason", async () => {
    CURRENT = {
      id: "s1",
      plan_id: "p1",
      plan_name: "Gold",
      status: "rejected",
      amount_paise: 50000,
      billing_period: "monthly",
      reference: "UPI1",
      decision_reason: "Reference could not be matched to a receipt.",
      featured_product_id: null,
      period_start: null,
      period_end: null,
      version: 2,
    };
    serve();
    renderApp("/settings/subscription");
    expect(await screen.findByText("Reference could not be matched to a receipt.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Subscribe" })).toBeTruthy();
  });
});
