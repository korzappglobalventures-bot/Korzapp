import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { bpsToPercentText, commissionPaise } from "@korza/shared";
import { commissionQuoteSchema, shouldQuote, useDebounced } from "./commission";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e790000-0000-7000-8000-000000000001";
const PID = "d5790000-0000-7000-8000-000000000001";
const SKU = "a5790000-0000-7000-8000-000000000001";

describe("commission helpers", () => {
  it("formats basis points without floats", () => {
    expect(bpsToPercentText(100)).toBe("1");
    expect(bpsToPercentText(150)).toBe("1.5");
    expect(bpsToPercentText(125)).toBe("1.25");
    expect(bpsToPercentText(105)).toBe("1.05");
    expect(bpsToPercentText(0)).toBe("0");
    expect(bpsToPercentText(1250)).toBe("12.5");
  });
  it("gates the quote on price and target", () => {
    expect(shouldQuote({ pricePaise: null, productId: "p" })).toBe(false);
    expect(shouldQuote({ pricePaise: 0, productId: "p" })).toBe(false);
    expect(shouldQuote({ pricePaise: 1, productId: null, categoryId: null })).toBe(false);
    expect(shouldQuote({ pricePaise: 1, categoryId: "c" })).toBe(true);
    expect(shouldQuote({ pricePaise: 49900, productId: "p" })).toBe(true);
  });
  it("floors the commission like the server", () => {
    expect(commissionPaise(49999, 100)).toBe(499);
    expect(commissionPaise(100000, 150)).toBe(1500);
  });
  it("reads the rounding mode from the quote, floor when an older server sends none", () => {
    const base = {
      rate_bps: 100,
      qty: 1,
      base_paise: 30150,
      commission_paise: 302,
      take_home_paise: 29848,
    };
    expect(commissionQuoteSchema.parse(base).rounding).toBe("floor");
    expect(commissionQuoteSchema.parse({ ...base, rounding: "half_up" }).rounding).toBe("half_up");
    expect(() => commissionQuoteSchema.parse({ ...base, rounding: "ceil" })).toThrow();
    expect(commissionPaise(30150, 100, "half_up")).toBe(302);
  });
  it("debounces a changing value", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ v }) => useDebounced(v, 400), {
      initialProps: { v: 1 },
    });
    rerender({ v: 2 });
    act(() => void vi.advanceTimersByTime(399));
    expect(result.current).toBe(1);
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current).toBe(2);
    vi.useRealTimers();
  });
});

const sku = {
  sku_id: SKU,
  seller_sku: "POT-1",
  variant: {},
  stock_type: "ready",
  lead_time_days: null,
  handling_flags: [],
  weight_g: null,
  dims_mm: null,
  mrp_paise: 100000,
  active: true,
  version: 1,
  selling_paise: 49900,
  stock: null,
};
const product = {
  product_id: PID,
  seller_id: SELLER,
  title: "Blue Pot",
  description: null,
  category: { id: "cat-1", name: "Pottery" },
  hsn_code: "6912",
  origin_country: "IN",
  attributes: {},
  images: [],
  customisation_fields: [],
  is_maker_made: true,
  status: "published",
  version: 1,
  review_reason: null,
  listing_status: "live",
  skus: [sku],
  can_edit: false,
  can_submit: false,
  missing: [],
};
const quote = {
  rate_bps: 150,
  rate_scope: "platform",
  qty: 1,
  base_paise: 49900,
  commission_paise: 748,
  take_home_paise: 49152,
  upcoming: { rate_bps: 200, from: "2027-01-01T00:00:00Z" },
  not_included: ["gst", "tcs", "tds", "delivery"],
};

function serve(over: { quote?: () => unknown; agent?: boolean }) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_seller_access")
      return { data: { seller_count: 1, agent_only: over.agent === true }, error: null };
    if (name === "seller_get_product") return { data: product, error: null };
    if (name === "list_categories") return { data: { categories: [] }, error: null };
    if (name === "list_category_attributes") return { data: { attributes: [] }, error: null };
    if (name === "commission_quote") {
      const out = over.quote?.();
      return out instanceof Error
        ? { data: null, error: { message: out.message } }
        : { data: out, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const quoteCalls = () => supabaseMock.rpc.mock.calls.filter((c) => c[0] === "commission_quote");

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});
afterEach(() => vi.useRealTimers());

describe("commission line on a live listing", () => {
  it("shows the rate, take-home, the upcoming change and the not-included line", async () => {
    serve({ quote: () => quote });
    renderApp(`/products/${PID}`);
    expect((await screen.findAllByText(/Commission 1\.5%/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/From .*: 2%/).length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/GST, TCS, TDS and delivery charges are not included yet/).length,
    ).toBeGreaterThan(0);
    expect(quoteCalls()[0]![1]).toMatchObject({
      p_product_id: PID,
      p_price_paise: 49900,
      p_qty: 1,
    });
    expect(quoteCalls()[0]![1]).not.toHaveProperty("p_sku_id");
  });

  it("hides everything when the advisory call fails, and the page still works", async () => {
    serve({ quote: () => new Error("not_found") });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("Variants and stock")).toBeTruthy();
    await waitFor(() => expect(quoteCalls().length).toBeGreaterThan(0));
    expect(screen.queryByText(/Commission/)).toBeNull();
    expect(screen.queryByText(/not included yet/)).toBeNull();
  });

  it("shows nothing to a delivery-agent-only person and never asks the server", async () => {
    serve({ quote: () => quote, agent: true });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("Variants and stock")).toBeTruthy();
    expect(screen.queryByText(/Commission/)).toBeNull();
    expect(quoteCalls()).toHaveLength(0);
  });
});
