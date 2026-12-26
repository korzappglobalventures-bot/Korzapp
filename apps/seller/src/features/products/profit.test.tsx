import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { estimateProfit } from "./profit-helper";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e270000-0000-7000-8000-000000000001";
const PID = "d2700000-0000-7000-8000-000000000001";

const sku = (stock_type: string) => ({
  sku_id: "a2700000-0000-7000-8000-000000000001",
  seller_sku: "R-1",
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

function serve(opts: { cost: number | null; costError?: boolean; commissionError?: boolean }) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_seller_access")
      return { data: { seller_count: 1, agent_only: false }, error: null };
    if (name === "seller_get_product") return { data: product("ready"), error: null };
    if (name === "list_categories") return { data: { categories: [] }, error: null };
    if (name === "list_category_attributes") return { data: { attributes: [] }, error: null };
    if (name === "commission_quote")
      return opts.commissionError
        ? { data: null, error: { message: "boom" } }
        : {
            data: {
              rate_bps: 100,
              qty: 1,
              base_paise: 49900,
              commission_paise: 499,
              take_home_paise: 49401,
            },
            error: null,
          };
    if (name === "seller_get_sku_costs")
      return opts.costError
        ? { data: null, error: { message: "not_found" } }
        : {
            data: {
              product_id: PID,
              items:
                opts.cost === null
                  ? []
                  : [{ sku_id: "a2700000-0000-7000-8000-000000000001", cost_paise: opts.cost }],
            },
            error: null,
          };
    if (name === "seller_set_sku_cost") return { data: {}, error: null };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("estimateProfit", () => {
  it("is take-home less cost and may be negative", () => {
    expect(estimateProfit(49401, 30000)).toBe(19401);
    expect(estimateProfit(1000, 1500)).toBe(-500);
  });
});

describe("profit helper", () => {
  it("shows an estimate labelled as such when a cost is stored", async () => {
    serve({ cost: 30000 });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText(/Estimated profit: about/, {}, { timeout: 8000 })).toBeTruthy();
    expect(screen.getByText(/Delivery charges, GST, TCS and TDS are not included/)).toBeTruthy();
  });

  it("asks for a cost when none is stored, and saves one", async () => {
    serve({ cost: null });
    renderApp(`/products/${PID}`);
    expect(
      await screen.findByText("Add your cost to see an estimated profit.", {}, { timeout: 8000 }),
    ).toBeTruthy();
    await userEvent.type(screen.getByLabelText(/Your cost for one unit/), "300");
    await userEvent.click(screen.getByRole("button", { name: "Save cost" }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith(
        "seller_set_sku_cost",
        expect.objectContaining({ p_cost_paise: 30000 }),
      ),
    );
  });

  it("renders nothing when the cost cannot be read", async () => {
    serve({ cost: null, costError: true });
    renderApp(`/products/${PID}`);
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith("seller_get_sku_costs", expect.anything()),
    );
    expect(screen.queryByText("Your cost and estimated profit")).toBeNull();
  });
});
