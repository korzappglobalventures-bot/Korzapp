import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { parseProductsSearch } from "./filters";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e570000-0000-7000-8000-000000000001";
const item = (n: number, over: Record<string, unknown> = {}) => ({
  product_id: `p-${n}`,
  title: `Product ${n}`,
  status: "published",
  listing_status: "live",
  category: { id: "c1", name: "Pottery" },
  image: null,
  sku_count: 2,
  price_min_paise: 30000,
  price_max_paise: 49900,
  stock_available: 14,
  has_made_to_order: false,
  low_stock: false,
  updated_at: `2026-12-11T0${n}:00:00Z`,
  ...over,
});
const page = (
  items: unknown[],
  next: unknown = null,
  counts: Record<string, number> = { published: 2 },
) => ({
  items,
  next,
  counts,
});

type Handler = (args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
function serve(products: Handler) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "seller_products") return products(args as Record<string, unknown>);
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const productCalls = () =>
  supabaseMock.rpc.mock.calls
    .filter((c) => c[0] === "seller_products")
    .map((c) => c[1] as Record<string, unknown>);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("parseProductsSearch", () => {
  it("keeps known statuses and short text, drops the rest", () => {
    expect(parseProductsSearch({ status: "draft", q: " pot " })).toEqual({
      status: "draft",
      q: "pot",
    });
    expect(parseProductsSearch({ status: "bogus", q: "  " })).toEqual({});
    expect(parseProductsSearch({ q: "x".repeat(300) }).q).toHaveLength(100);
  });
});

describe("products list", () => {
  it("shows price range, stock, status and the status counts", async () => {
    serve(async () => ({
      data: page(
        [
          item(1),
          item(2, { price_max_paise: 30000, status: "draft", stock_available: 0, sku_count: 1 }),
        ],
        null,
        { published: 1, draft: 1 },
      ),
      error: null,
    }));
    renderApp("/products");
    expect(await screen.findByText("Product 1")).toBeTruthy();
    expect(screen.getByText(/₹300\.00 to ₹499\.00|₹300 to ₹499/)).toBeTruthy();
    expect(screen.getByText("14 in stock")).toBeTruthy();
    expect(screen.getByText("All (2)")).toBeTruthy();
    expect(screen.getByText("Live (1)")).toBeTruthy();
    expect(productCalls()[0]).toEqual({
      p_status: null,
      p_query: null,
      p_limit: 25,
      p_after: null,
    });
  });

  it("flags low stock, made-to-order and unpriced products", async () => {
    serve(async () => ({
      data: page([
        item(1, { low_stock: true }),
        item(2, { has_made_to_order: true, stock_available: 0 }),
        item(3, { price_min_paise: null, price_max_paise: null }),
      ]),
      error: null,
    }));
    renderApp("/products");
    expect(await screen.findByText("Low stock")).toBeTruthy();
    expect(screen.getByText("Made to order")).toBeTruthy();
    expect(screen.getByText("No price set")).toBeTruthy();
  });

  it("filters by status from the URL", async () => {
    serve(async () => ({
      data: page([item(1, { status: "draft" })], null, { draft: 1 }),
      error: null,
    }));
    renderApp("/products?status=draft");
    expect(await screen.findByText("Product 1")).toBeTruthy();
    expect(productCalls()[0]?.p_status).toBe("draft");
  });

  it("searches by title", async () => {
    serve(async () => ({ data: page([item(1)]), error: null }));
    const user = userEvent.setup();
    renderApp("/products");
    await user.type(await screen.findByLabelText("Search your products"), "pot");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(productCalls().some((c) => c.p_query === "pot")).toBe(true));
  });

  it("loads the next page with the cursor", async () => {
    const cursor = { updated_at: "2026-12-11T01:00:00Z", id: "p-1" };
    serve(async (args) =>
      args.p_after
        ? { data: page([item(2)]), error: null }
        : { data: page([item(1)], cursor), error: null },
    );
    const user = userEvent.setup();
    renderApp("/products");
    await user.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Product 2")).toBeTruthy();
    expect(productCalls()[1]?.p_after).toEqual(cursor);
    expect(screen.getByText("Product 1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("says so when there are no products, and when a filter matches none", async () => {
    serve(async () => ({ data: page([], null, {}), error: null }));
    const { unmount } = renderApp("/products");
    expect(await screen.findByText("You have no products yet")).toBeTruthy();
    unmount();
    renderApp("/products?q=zzz");
    expect(await screen.findByText("No products match")).toBeTruthy();
  });

  it("shows an error, never an empty list, when the load fails", async () => {
    serve(async () => ({ data: null, error: { message: "boom" } }));
    renderApp("/products");
    expect(
      await screen.findByText("Could not load your products", {}, { timeout: 4000 }),
    ).toBeTruthy();
    expect(screen.queryByText("You have no products yet")).toBeNull();
  });
});
