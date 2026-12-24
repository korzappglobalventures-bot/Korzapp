import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e231000-0000-7000-8000-000000000001";
const PID = "d2310000-0000-7000-8000-000000000001";

const sku = (stock_type: string) => ({
  sku_id: "a2310000-0000-7000-8000-000000000001",
  seller_sku: "POT-1",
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

function serve(o: {
  stock_type?: string;
  on?: boolean;
  auto?: boolean;
  fail?: boolean;
  agent?: boolean;
}) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_seller_access")
      return { data: { seller_count: 1, agent_only: o.agent === true }, error: null };
    if (name === "seller_get_product")
      return { data: product(o.stock_type ?? "ready"), error: null };
    if (name === "list_categories") return { data: { categories: [] }, error: null };
    if (name === "list_category_attributes") return { data: { attributes: [] }, error: null };
    if (name === "seller_get_stock_rule")
      return o.fail
        ? { data: null, error: { message: "not_found" } }
        : {
            data: { product_id: PID, pause_at_zero: o.on === true, auto_paused: o.auto === true },
            error: null,
          };
    if (name === "seller_set_pause_at_zero")
      return {
        data: {
          product_id: PID,
          pause_at_zero: (args as { p_enabled: boolean }).p_enabled,
          auto_paused: false,
        },
        error: null,
      };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("hide when sold out", () => {
  it("is off by default and turning it on calls the server", async () => {
    serve({});
    renderApp(`/products/${PID}`);
    const box = (await screen.findByLabelText(
      "Hide this product from the store when nothing is left",
    )) as HTMLInputElement;
    expect(box.checked).toBe(false);
    await userEvent.click(box);
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith(
        "seller_set_pause_at_zero",
        expect.objectContaining({ p_product_id: PID, p_enabled: true }),
      ),
    );
    await waitFor(() => expect(box.checked).toBe(true));
  });

  it("says when the listing is hidden because nothing is left", async () => {
    serve({ on: true, auto: true });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText(/Hidden for now because nothing is left/)).toBeTruthy();
  });

  it("is absent for made-to-order products, a failed read and a delivery agent", async () => {
    for (const o of [{ stock_type: "made_to_order" }, { fail: true }, { agent: true }]) {
      resetSupabaseMock();
      clearAccessCache();
      setSession(fakeSession());
      serve(o);
      const { unmount } = renderApp(`/products/${PID}`);
      expect(await screen.findByText("Variants and stock")).toBeTruthy();
      await waitFor(() =>
        expect(supabaseMock.rpc).toHaveBeenCalledWith("seller_get_product", expect.anything()),
      );
      expect(screen.queryByText("When this product sells out")).toBeNull();
      unmount();
    }
  });
});
