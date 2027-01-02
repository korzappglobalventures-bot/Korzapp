import { screen, waitFor, within } from "@testing-library/react";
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
function serve(
  products: Handler,
  opts: { agentOnly?: boolean; rates?: Record<string, number> } = {},
) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "seller_products") return products(args as Record<string, unknown>);
    if (name === "my_seller_access")
      return { data: { seller_count: 1, agent_only: opts.agentOnly === true }, error: null };
    if (name === "seller_commission_rates") {
      const ids = ((args as { p_product_ids?: string[] }).p_product_ids ?? []).filter(
        (id) => opts.rates?.[id] !== undefined,
      );
      return {
        data: { items: ids.map((id) => ({ product_id: id, rate_bps: opts.rates?.[id] ?? null })) },
        error: null,
      };
    }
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
    // a wide-screen table row and a phone card for every product, so each fact appears twice
    expect((await screen.findAllByText("Product 1")).length).toBe(2);
    expect(screen.getAllByText(/₹300\.00 to ₹499\.00|₹300 to ₹499/).length).toBe(2);
    expect(screen.getAllByText("14 in stock").length).toBe(2);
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
    expect((await screen.findAllByText("Low stock")).length).toBe(2);
    expect(screen.getAllByText("Made to order").length).toBe(2);
    expect(screen.getAllByText("No price set").length).toBe(2);
  });

  it("filters by status from the URL", async () => {
    serve(async () => ({
      data: page([item(1, { status: "draft" })], null, { draft: 1 }),
      error: null,
    }));
    renderApp("/products?status=draft");
    expect((await screen.findAllByText("Product 1")).length).toBeGreaterThan(0);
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

  it("restores the full list when the search text is cleared, without pressing Search", async () => {
    serve(async (args) => ({
      data: args.p_query ? page([item(1)]) : page([item(1), item(2)]),
      error: null,
    }));
    const user = userEvent.setup();
    renderApp("/products?q=pot");
    const box = await screen.findByLabelText("Search your products");
    await waitFor(() => expect(productCalls().some((c) => c.p_query === "pot")).toBe(true));
    await user.clear(box);
    await waitFor(() => expect(screen.getAllByText("Product 2").length).toBeGreaterThan(0));
    expect(productCalls().at(-1)?.p_query).toBeNull();
    expect(productCalls().at(-1)?.p_after).toBeNull();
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
    await user.click(await screen.findByRole("button", { name: "Show more" }));
    expect((await screen.findAllByText("Product 2")).length).toBeGreaterThan(0);
    expect(productCalls()[1]?.p_after).toEqual(cursor);
    expect(screen.getAllByText("Product 1").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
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

describe("products list, wide-screen layout", () => {
  const summary = () => screen.getByRole("region", { name: "Product summary" });

  it("shows four summary cards from the counts the list already returned", async () => {
    serve(async () => ({
      data: page([item(1)], null, { published: 5, in_review: 2, draft: 3 }),
      error: null,
    }));
    renderApp("/products");
    await screen.findAllByText("Product 1");
    const strip = within(summary());
    expect(strip.getByText("All products")).toBeTruthy();
    expect(strip.getByText("10")).toBeTruthy();
    expect(strip.getByText("Live")).toBeTruthy();
    expect(strip.getByText("5")).toBeTruthy();
    expect(strip.getByText("In review")).toBeTruthy();
    expect(strip.getByText("2")).toBeTruthy();
    // no rejected product: the fourth card is Drafts
    expect(strip.getByText("Drafts")).toBeTruthy();
    expect(strip.getByText("3")).toBeTruthy();
    expect(strip.queryByText("Needs changes")).toBeNull();
  });

  it("swaps Drafts for Needs changes when a product was rejected", async () => {
    serve(async () => ({
      data: page([item(1, { status: "rejected" })], null, { published: 1, rejected: 2, draft: 4 }),
      error: null,
    }));
    renderApp("/products");
    await screen.findAllByText("Product 1");
    const strip = within(summary());
    expect(strip.getByText("Needs changes")).toBeTruthy();
    expect(strip.queryByText("Drafts")).toBeNull();
  });

  it("a card filters the list and the active card says so", async () => {
    serve(async (args) => ({
      data: page(
        [item(1, { status: args.p_status === "published" ? "published" : "draft" })],
        null,
        { published: 5, in_review: 2, draft: 3 },
      ),
      error: null,
    }));
    const user = userEvent.setup();
    renderApp("/products");
    await screen.findAllByText("Product 1");
    const live = within(summary()).getByRole("link", { name: /Live/ });
    expect(live.getAttribute("aria-current")).toBeNull();
    await user.click(live);
    await waitFor(() => expect(productCalls().some((c) => c.p_status === "published")).toBe(true));
    await waitFor(() =>
      expect(
        within(summary()).getByRole("link", { name: /Live/ }).getAttribute("aria-current"),
      ).toBe("page"),
    );
    // All products clears the filter again
    await user.click(within(summary()).getByRole("link", { name: /All products/ }));
    await waitFor(() =>
      expect(
        within(summary())
          .getByRole("link", { name: /All products/ })
          .getAttribute("aria-current"),
      ).toBe("page"),
    );
  });

  it("renders a table for wide screens and cards for phones, with the same products", async () => {
    serve(async () => ({
      data: page([item(1), item(2, { status: "rejected" })], null, { published: 1, rejected: 1 }),
      error: null,
    }));
    renderApp("/products");
    await screen.findAllByText("Product 1");
    const table = screen.getByRole("table", { name: "Your products" });
    for (const col of ["Product", "Price", "Commission", "Stock", "Status", "Action"]) {
      expect(within(table).getByRole("columnheader", { name: col })).toBeTruthy();
    }
    expect(within(table).getAllByRole("row").length).toBe(3); // header + 2 products
    // a rejected product gets "Fix", the others "Edit"
    expect(within(table).getByRole("link", { name: "Fix Product 2" })).toBeTruthy();
    expect(within(table).getByRole("link", { name: "Edit Product 1" })).toBeTruthy();
    // the phone cards link to the product too
    const cards = screen.getAllByRole("link", { name: /Product 1/ });
    expect(cards.length).toBeGreaterThanOrEqual(2);
    expect(cards.some((a) => a.getAttribute("href")?.includes("/products/p-1"))).toBe(true);
  });

  it("uses a status chip and falls back to an icon when there is no photo", async () => {
    serve(async () => ({
      data: page([
        item(1, { status: "in_review" }),
        item(2, { image: { path: "product-media/a.webp", alt: null } }),
      ]),
      error: null,
    }));
    renderApp("/products");
    await screen.findAllByText("Product 1");
    // StatusChip carries the label ("In review") in table and card
    expect(screen.getAllByText("In review").length).toBeGreaterThanOrEqual(2);
    // no photo for product 1 in table and card: the sr-only "No photo yet" is the icon's text alternative
    expect(screen.getAllByText("No photo yet").length).toBe(2);
    // product 2 has a photo: an img with its title as alt in table and card
    expect(screen.getAllByAltText("Product 2").length).toBe(2);
  });

  it("shows the commission column and per-card rate, and hides both for a delivery agent", async () => {
    serve(async () => ({ data: page([item(1)]), error: null }), { rates: { "p-1": 800 } });
    const { unmount } = renderApp("/products");
    await screen.findAllByText("Product 1");
    expect(screen.getByRole("columnheader", { name: "Commission" })).toBeTruthy();
    expect((await screen.findAllByText(/Commission 8%/)).length).toBeGreaterThanOrEqual(1);
    unmount();
    supabaseMock.rpc.mockClear();

    serve(async () => ({ data: page([item(1)]), error: null }), {
      agentOnly: true,
      rates: { "p-1": 800 },
    });
    renderApp("/products");
    await screen.findAllByText("Product 1");
    expect(screen.queryByRole("columnheader", { name: "Commission" })).toBeNull();
    expect(screen.queryByText(/Commission 8%/)).toBeNull();
    expect(supabaseMock.rpc.mock.calls.some((c) => c[0] === "seller_commission_rates")).toBe(false);
  });

  it("puts Add a product and Bulk upload beside the heading", async () => {
    serve(async () => ({ data: page([item(1)]), error: null }));
    renderApp("/products");
    await screen.findAllByText("Product 1");
    expect(screen.getByRole("link", { name: "Add a product" }).getAttribute("href")).toBe(
      "/products/new",
    );
    expect(
      screen.getByRole("link", { name: "Bulk upload from a sheet" }).getAttribute("href"),
    ).toBe("/products/import");
  });
});
