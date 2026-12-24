import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { parseCapacity } from "./capacity-section";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e230000-0000-7000-8000-000000000001";
const PID = "d2300000-0000-7000-8000-000000000001";

const sku = (stock_type: string) => ({
  sku_id: "a2300000-0000-7000-8000-000000000001",
  seller_sku: "MTO-1",
  variant: {},
  stock_type,
  lead_time_days: stock_type === "made_to_order" ? 4 : null,
  handling_flags: [],
  weight_g: null,
  dims_mm: null,
  mrp_paise: 100000,
  active: true,
  version: 1,
  selling_paise: 49900,
  stock: null,
});
const product = (stock_type: string) => ({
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
  skus: [sku(stock_type)],
  can_edit: false,
  can_submit: false,
  missing: [],
});

function serve(opts: {
  stock_type: string;
  cap: number | null;
  capError?: boolean;
  agent?: boolean;
}) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_seller_access")
      return { data: { seller_count: 1, agent_only: opts.agent === true }, error: null };
    if (name === "seller_get_product") return { data: product(opts.stock_type), error: null };
    if (name === "list_categories") return { data: { categories: [] }, error: null };
    if (name === "list_category_attributes") return { data: { attributes: [] }, error: null };
    if (name === "seller_get_product_capacity")
      return opts.capError
        ? { data: null, error: { message: "not_found" } }
        : { data: { product_id: PID, daily_capacity: opts.cap, ordered_today: 2 }, error: null };
    if (name === "seller_set_product_capacity") return { data: { product_id: PID }, error: null };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("parseCapacity", () => {
  it("accepts whole numbers 1 to 100000 and empty (clear)", () => {
    expect(parseCapacity("")).toBe("clear");
    expect(parseCapacity(" 12 ")).toBe(12);
    expect(parseCapacity("100000")).toBe(100000);
    expect(parseCapacity("0")).toBeNull();
    expect(parseCapacity("100001")).toBeNull();
    expect(parseCapacity("1.5")).toBeNull();
    expect(parseCapacity("-3")).toBeNull();
    expect(parseCapacity("abc")).toBeNull();
  });
});

describe("daily capacity card", () => {
  it("shows today's count and saves a new limit", async () => {
    serve({ stock_type: "made_to_order", cap: 5 });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("Ordered today: 2 of 5.")).toBeTruthy();
    const input = screen.getByLabelText("Units per day");
    await userEvent.clear(input);
    await userEvent.type(input, "8");
    await userEvent.click(screen.getByRole("button", { name: "Save limit" }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith(
        "seller_set_product_capacity",
        expect.objectContaining({ p_product_id: PID, p_capacity: 8 }),
      ),
    );
    expect(await screen.findByText("Saved.")).toBeTruthy();
  });

  it("clears the limit when the field is emptied", async () => {
    serve({ stock_type: "made_to_order", cap: 5 });
    renderApp(`/products/${PID}`);
    const input = await screen.findByLabelText("Units per day");
    await userEvent.clear(input);
    await userEvent.click(screen.getByRole("button", { name: "Save limit" }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith(
        "seller_set_product_capacity",
        expect.objectContaining({ p_capacity: null }),
      ),
    );
  });

  it("refuses a bad number on the page and disables Save", async () => {
    serve({ stock_type: "made_to_order", cap: null });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("No daily limit is set.")).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Units per day"), "0");
    expect(screen.getByText(/Enter a whole number from 1 to 100000/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save limit" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("is absent for a product with only ready stock, on a failed read, and for a delivery agent", async () => {
    for (const o of [
      { stock_type: "ready", cap: null },
      { stock_type: "made_to_order", cap: null, capError: true },
      { stock_type: "made_to_order", cap: null, agent: true },
    ]) {
      resetSupabaseMock();
      clearAccessCache();
      setSession(fakeSession());
      serve(o);
      const { unmount } = renderApp(`/products/${PID}`);
      expect(await screen.findByText("Variants and stock")).toBeTruthy();
      await waitFor(() =>
        expect(supabaseMock.rpc).toHaveBeenCalledWith("seller_get_product", expect.anything()),
      );
      expect(screen.queryByText("Daily limit for made-to-order")).toBeNull();
      unmount();
    }
  });
});
