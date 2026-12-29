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

const sku = {
  sku_id: "a2310000-0000-7000-8000-000000000001",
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
const product = (o: { status?: string; codAllowed?: boolean; canEditCod?: boolean } = {}) => ({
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
  status: o.status ?? "published",
  version: 1,
  review_reason: null,
  listing_status: "live",
  skus: [sku],
  cod_allowed: o.codAllowed ?? true,
  can_edit_cod: o.canEditCod ?? true,
  can_edit: false,
  can_submit: false,
  missing: [],
});

function serve(o: { status?: string; codAllowed?: boolean; canEditCod?: boolean } = {}) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_seller_access")
      return { data: { seller_count: 1, agent_only: false }, error: null };
    if (name === "seller_get_product") return { data: product(o), error: null };
    if (name === "list_categories") return { data: { categories: [] }, error: null };
    if (name === "list_category_attributes") return { data: { attributes: [] }, error: null };
    if (name === "seller_get_stock_rule")
      return {
        data: { product_id: PID, pause_at_zero: false, auto_paused: false },
        error: null,
      };
    if (name === "seller_set_product_cod")
      return {
        data: { ...product(o), cod_allowed: (args as { p_cod_allowed: boolean }).p_cod_allowed },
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

describe("per-product cash on delivery toggle", () => {
  it("is on by default; turning it off calls the server and shows the off hint", async () => {
    serve({});
    renderApp(`/products/${PID}`);
    const box = (await screen.findByLabelText(
      "Accept cash on delivery for this product",
    )) as HTMLInputElement;
    expect(box.checked).toBe(true);
    await userEvent.click(box);
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith(
        "seller_set_product_cod",
        expect.objectContaining({ p_product_id: PID, p_cod_allowed: false }),
      ),
    );
    await waitFor(() => expect(box.checked).toBe(false));
    expect(await screen.findByText(/An order with this item needs online payment/)).toBeTruthy();
  });

  it("starts off when the product already has it off", async () => {
    serve({ codAllowed: false });
    renderApp(`/products/${PID}`);
    const box = (await screen.findByLabelText(
      "Accept cash on delivery for this product",
    )) as HTMLInputElement;
    expect(box.checked).toBe(false);
  });

  it("is absent once the product is archived (can_edit_cod false)", async () => {
    serve({ status: "archived", canEditCod: false });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("Blue Pot")).toBeTruthy();
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith("seller_get_product", expect.anything()),
    );
    expect(screen.queryByText("Cash on delivery")).toBeNull();
  });
});
