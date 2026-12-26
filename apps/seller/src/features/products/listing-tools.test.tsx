import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapProductError, paiseToRupees, rupeesToPaise } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e580000-0000-7000-8000-000000000001";
const PID = "d5800000-0000-7000-8000-000000000001";
const SKU = "c5800000-0000-7000-8000-000000000001";
const sku = (over: Record<string, unknown> = {}) => ({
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
  selling_paise: null,
  stock: null,
  ...over,
});
const product = (over: Record<string, unknown> = {}) => ({
  product_id: PID,
  seller_id: SELLER,
  title: "Blue Pot",
  description: null,
  category: { id: "cat-1", name: "Pottery" },
  hsn_code: "6912",
  origin_country: "IN",
  is_maker_made: true,
  status: "draft",
  version: 1,
  review_reason: null,
  listing_status: null,
  skus: [sku()],
  can_edit: true,
  can_submit: false,
  missing: ["price:POT-1"],
  ...over,
});

let ATTRS: unknown[] = [];
const FABRIC = {
  code: "fabric",
  label: "Fabric",
  type: "enum",
  enum_values: ["cotton", "silk"],
  required: true,
};
const LENGTH = {
  code: "length_cm",
  label: "Length",
  type: "number",
  enum_values: null,
  required: false,
};

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "list_categories")
      return {
        data: { categories: [{ id: "cat-1", parent_id: null, name: "Pottery", depth: 1 }] },
        error: null,
      };
    if (name === "list_category_attributes") return { data: { attributes: ATTRS }, error: null };
    if (name === "seller_brands") return { data: [], error: null };
    const h = handlers[name];
    if (!h) return { data: null, error: { message: "unexpected rpc " + name } };
    const out = h((args ?? {}) as Record<string, unknown>);
    return out instanceof Error
      ? { data: null, error: { message: out.message } }
      : { data: out, error: null };
  });
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  ATTRS = [];
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("helpers", () => {
  it("converts rupees and paise", () => {
    expect(rupeesToPaise("499")).toBe(49900);
    expect(rupeesToPaise("499.5")).toBe(49950);
    expect(rupeesToPaise("0.05")).toBe(5);
    expect(rupeesToPaise("12.345")).toBeNull();
    expect(rupeesToPaise("abc")).toBeNull();
    expect(paiseToRupees(49900)).toBe("499");
    expect(paiseToRupees(49950)).toBe("499.50");
  });
  it("maps server codes", () => {
    expect(mapProductError(new Error("stale_version"))).toBe("stale");
    expect(mapProductError(new Error("duplicate_sku"))).toBe("duplicateSku");
    expect(mapProductError(new Error("seller_not_active"))).toBe("notActive");
    expect(mapProductError(new Error("Failed to fetch"))).toBe("network");
  });
});

describe("new product", () => {
  it("shows an example in an empty text box of a category field, and none where there is no example", async () => {
    ATTRS = [
      {
        code: "net_quantity",
        label: "Net quantity",
        type: "text",
        enum_values: null,
        required: true,
      },
      { code: "mystery", label: "Mystery", type: "text", enum_values: null, required: false },
    ];
    serve({});
    const user = userEvent.setup();
    renderApp("/products/new");
    await screen.findByRole("option", { name: "Pottery" });
    await user.selectOptions(await screen.findByLabelText(/Category/), "cat-1");
    const withExample = await screen.findByLabelText(/Net quantity/);
    expect(withExample.getAttribute("placeholder")).toBe("For example 500 g or 1 litre");
    expect(screen.getByLabelText(/Mystery/).getAttribute("placeholder")).toBeNull();
  });

  it("creates a draft and opens it", async () => {
    serve({ seller_create_product: () => product(), seller_get_product: () => product() });
    const user = userEvent.setup();
    renderApp("/products/new");
    await user.type(await screen.findByLabelText(/Product name/), "Blue Pot");
    await user.selectOptions(await screen.findByLabelText(/Category/), "cat-1");
    await user.type(screen.getByLabelText(/HSN code/), "6912");
    await user.click(screen.getByRole("button", { name: "Create product" }));
    await waitFor(() => expect(calls("seller_create_product")).toHaveLength(1));
    expect(calls("seller_create_product")[0]![1]).toMatchObject({
      p_seller_id: SELLER,
      p_title: "Blue Pot",
      p_category_id: "cat-1",
      p_hsn_code: "6912",
      p_origin_country: "IN",
    });
    expect(await screen.findByText("Variants and stock")).toBeTruthy();
  });

  it("does not call the server with bad input", async () => {
    serve({});
    const user = userEvent.setup();
    renderApp("/products/new");
    await user.type(await screen.findByLabelText(/Product name/), "ab");
    await user.click(screen.getByRole("button", { name: "Create product" }));
    // a specific message at the field, and focus moves there
    expect(await screen.findByText("Enter a name of 3 to 200 characters.")).toBeTruthy();
    expect(calls("seller_create_product")).toHaveLength(0);
  });
});

describe("product page", () => {
  it("lists what blocks sending for review and keeps the button off", async () => {
    serve({ seller_get_product: () => product() });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("Set a price for POT-1")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Send for review" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("shows a mobile progress bar that jumps back to Publish", async () => {
    serve({ seller_get_product: () => product() });
    renderApp(`/products/${PID}`);
    const bar = (await screen.findByTestId("product-publish-bar")) as HTMLElement;
    expect(bar.textContent).toContain("1 thing left to publish");
    const link = bar.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("#section-publish");
  });

  it("tells the mobile progress bar it is ready once nothing is missing", async () => {
    serve({ seller_get_product: () => product({ missing: [], can_submit: true }) });
    renderApp(`/products/${PID}`);
    expect((await screen.findByTestId("product-publish-bar")).textContent).toContain(
      "Ready to send for review",
    );
  });

  it("has no mobile progress bar once the product cannot be edited", async () => {
    serve({ seller_get_product: () => product({ status: "published", can_edit: false }) });
    renderApp(`/products/${PID}`);
    await screen.findByText("This product is live.");
    expect(screen.queryByTestId("product-publish-bar")).toBeNull();
  });

  it("sets the price in paise", async () => {
    serve({
      seller_get_product: () => product(),
      seller_set_price: () =>
        product({ skus: [sku({ selling_paise: 49900 })], missing: [], can_submit: true }),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    const selling = await screen.findByLabelText("Selling price (₹)");
    await user.type(selling, "499");
    await user.click(screen.getByRole("button", { name: "Save price" }));
    await waitFor(() => expect(calls("seller_set_price")).toHaveLength(1));
    expect(calls("seller_set_price")[0]![1]).toMatchObject({
      p_sku_id: SKU,
      p_selling_paise: 49900,
      p_mrp_paise: 100000,
    });
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Send for review" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
  });

  it("refuses a selling price above the MRP before calling the server", async () => {
    serve({ seller_get_product: () => product() });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.type(await screen.findByLabelText("Selling price (₹)"), "1500");
    await user.click(screen.getByRole("button", { name: "Save price" }));
    expect(await screen.findByText("The selling price cannot be more than the MRP.")).toBeTruthy();
    expect(calls("seller_set_price")).toHaveLength(0);
  });

  it("sets stock", async () => {
    serve({
      seller_get_product: () => product(),
      seller_set_stock: () =>
        product({
          skus: [
            sku({ stock: { on_hand: 10, reserved: 0, available: 10, low_stock_threshold: 3 } }),
          ],
        }),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.type(await screen.findByLabelText("Quantity in stock"), "10");
    await user.type(screen.getByLabelText("Warn me at or below"), "3");
    await user.click(screen.getByRole("button", { name: "Save stock" }));
    await waitFor(() => expect(calls("seller_set_stock")).toHaveLength(1));
    expect(calls("seller_set_stock")[0]![1]).toMatchObject({
      p_sku_id: SKU,
      p_on_hand: 10,
      p_low_stock_threshold: 3,
    });
    expect(await screen.findByText(/10 on hand, 10 available/)).toBeTruthy();
  });

  it("adds a variant", async () => {
    serve({
      seller_get_product: () => product({ skus: [], missing: ["sku"] }),
      seller_save_sku: () => product(),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Add a variant" }));
    await user.type(screen.getByLabelText(/Your SKU code/), "POT-1");
    await user.type(screen.getByLabelText(/^MRP/), "1000");
    await user.click(screen.getByRole("button", { name: "Save variant" }));
    await waitFor(() => expect(calls("seller_save_sku")).toHaveLength(1));
    expect(calls("seller_save_sku")[0]![1]).toMatchObject({
      p_product_id: PID,
      p_sku_id: null,
      p_expected_version: null,
      p_sku: { seller_sku: "POT-1", stock_type: "ready", mrp_paise: 100000 },
    });
  });

  it("saves the options a customer chooses and the packed parcel size with a variant", async () => {
    serve({
      seller_get_product: () => product({ skus: [], missing: ["sku"] }),
      seller_save_sku: () => product(),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Add a variant" }));
    await user.type(screen.getByLabelText(/Your SKU code/), "TEE-RED-M");
    await user.type(screen.getByLabelText(/Size or pack/), "M");
    await user.type(screen.getByLabelText(/^Colour/), "Red");
    await user.type(screen.getByLabelText(/^MRP/), "1000");
    await user.type(screen.getByLabelText("Length"), "30");
    await user.type(screen.getByLabelText("Width"), "20,5");
    await user.type(screen.getByLabelText("Height"), "4");
    await user.click(screen.getByRole("button", { name: "Save variant" }));
    await waitFor(() => expect(calls("seller_save_sku")).toHaveLength(1));
    expect(calls("seller_save_sku")[0]![1]).toMatchObject({
      p_sku: {
        seller_sku: "TEE-RED-M",
        variant: { size: "M", colour: "Red" },
        dims_mm: [300, 205, 40],
      },
    });
  });

  it("sends no options and no size when the seller leaves them empty", async () => {
    serve({
      seller_get_product: () => product({ skus: [], missing: ["sku"] }),
      seller_save_sku: () => product(),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Add a variant" }));
    await user.type(screen.getByLabelText(/Your SKU code/), "POT-1");
    await user.type(screen.getByLabelText(/^MRP/), "1000");
    await user.click(screen.getByRole("button", { name: "Save variant" }));
    await waitFor(() => expect(calls("seller_save_sku")).toHaveLength(1));
    expect(calls("seller_save_sku")[0]![1]).toMatchObject({
      p_sku: { variant: {}, dims_mm: null },
    });
  });

  it("saves a barcode with a variant, and none when the box is empty", async () => {
    serve({
      seller_get_product: () => product({ skus: [], missing: ["sku"] }),
      seller_save_sku: () => product(),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Add a variant" }));
    await user.type(screen.getByLabelText(/Your SKU code/), "POT-1");
    await user.type(screen.getByLabelText(/^Barcode/), "8901234567890");
    await user.type(screen.getByLabelText(/^MRP/), "1000");
    await user.click(screen.getByRole("button", { name: "Save variant" }));
    await waitFor(() => expect(calls("seller_save_sku")).toHaveLength(1));
    expect(calls("seller_save_sku")[0]![1]).toMatchObject({ p_sku: { barcode: "8901234567890" } });
  });

  it("does not save a barcode of the wrong length", async () => {
    serve({
      seller_get_product: () => product({ skus: [], missing: ["sku"] }),
      seller_save_sku: () => product(),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Add a variant" }));
    await user.type(screen.getByLabelText(/Your SKU code/), "POT-1");
    await user.type(screen.getByLabelText(/^Barcode/), "123");
    await user.type(screen.getByLabelText(/^MRP/), "1000");
    await user.click(screen.getByRole("button", { name: "Save variant" }));
    expect(await screen.findByText("Enter 8, 12, 13 or 14 digits.")).toBeTruthy();
    expect(calls("seller_save_sku")).toHaveLength(0);
  });

  it("explains a barcode another variant already has", async () => {
    serve({
      seller_get_product: () => product({ skus: [], missing: ["sku"] }),
      seller_save_sku: () => new Error("duplicate_barcode"),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Add a variant" }));
    await user.type(screen.getByLabelText(/Your SKU code/), "POT-1");
    await user.type(screen.getByLabelText(/^Barcode/), "8901234567890");
    await user.type(screen.getByLabelText(/^MRP/), "1000");
    await user.click(screen.getByRole("button", { name: "Save variant" }));
    expect(
      await screen.findByText("Another variant of this product already has this barcode."),
    ).toBeTruthy();
  });

  it("does not save a parcel size with only some of the three boxes filled", async () => {
    serve({
      seller_get_product: () => product({ skus: [], missing: ["sku"] }),
      seller_save_sku: () => product(),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Add a variant" }));
    await user.type(screen.getByLabelText(/Your SKU code/), "POT-1");
    await user.type(screen.getByLabelText(/^MRP/), "1000");
    await user.type(screen.getByLabelText("Length"), "30");
    await user.click(screen.getByRole("button", { name: "Save variant" }));
    expect(
      await screen.findByText("Fill in length, width and height, each from 0.1 to 1000 cm."),
    ).toBeTruthy();
    expect(calls("seller_save_sku")).toHaveLength(0);
  });

  it("explains a duplicate code", async () => {
    serve({
      seller_get_product: () => product({ skus: [], missing: ["sku"] }),
      seller_save_sku: () => new Error("duplicate_sku"),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Add a variant" }));
    await user.type(screen.getByLabelText(/Your SKU code/), "POT-1");
    await user.type(screen.getByLabelText(/^MRP/), "1000");
    await user.click(screen.getByRole("button", { name: "Save variant" }));
    expect(await screen.findByText("You already have a variant with this code.")).toBeTruthy();
  });

  it("sends for review with the version it loaded", async () => {
    serve({
      seller_get_product: () =>
        product({ skus: [sku({ selling_paise: 49900 })], missing: [], can_submit: true }),
      seller_submit_product: () =>
        product({
          status: "in_review",
          version: 2,
          can_edit: false,
          skus: [sku({ selling_paise: 49900 })],
          missing: [],
        }),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Send for review" }));
    await waitFor(() => expect(calls("seller_submit_product")).toHaveLength(1));
    expect(calls("seller_submit_product")[0]![1]).toMatchObject({
      p_product_id: PID,
      p_expected_version: 1,
    });
    expect(await screen.findByText(/Waiting for review/)).toBeTruthy();
  });

  it("shows the moderator's reason when rejected", async () => {
    serve({
      seller_get_product: () =>
        product({ status: "rejected", review_reason: "Photos missing", missing: [] }),
    });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("Not approved: Photos missing")).toBeTruthy();
  });

  it("pauses a live product and hides the edit form", async () => {
    serve({
      seller_get_product: () => product({ status: "published", can_edit: false, missing: [] }),
      seller_change_product_status: () =>
        product({ status: "paused", version: 2, can_edit: true, missing: [] }),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await screen.findByText("This product is live.");
    // the edit form is gone: the details are shown read only (products-16), with no field to type in and no Save
    expect(screen.queryByLabelText(/Product name/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByText(/cannot be changed in the product's current state/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(calls("seller_change_product_status")).toHaveLength(1));
    expect(calls("seller_change_product_status")[0]![1]).toMatchObject({
      p_action: "pause",
      p_expected_version: 1,
    });
    expect(await screen.findByText(/This product is paused and not for sale/)).toBeTruthy();
  });

  it("offers Undo after a pause and takes the pause back with the new version", async () => {
    serve({
      seller_get_product: () => product({ status: "published", can_edit: false, missing: [] }),
      seller_change_product_status: () =>
        product({ status: "paused", version: 2, can_edit: true, missing: [] }),
      seller_undo_product_status: () =>
        product({ status: "published", version: 3, can_edit: false, missing: [] }),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await screen.findByText("This product is live.");
    await user.click(screen.getByRole("button", { name: "Pause" }));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls("seller_undo_product_status")).toHaveLength(1));
    expect(calls("seller_undo_product_status")[0]![1]).toMatchObject({
      p_product_id: PID,
      p_expected_version: 2,
    });
    expect(await screen.findByText("This product is live.")).toBeTruthy();
  });

  it("says when the product is not found", async () => {
    serve({ seller_get_product: () => new Error("not_found") });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("We could not find this product.")).toBeTruthy();
  });

  describe("category attributes", () => {
    it("shows the category attributes and saves the values with the product", async () => {
      ATTRS = [FABRIC, LENGTH];
      serve({
        seller_get_product: () => product({ attributes: { fabric: "cotton", title_hi: "x" } }),
        seller_update_product: () =>
          product({ attributes: { fabric: "silk", length_cm: 120, title_hi: "x" } }),
      });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      const fabric = await screen.findByLabelText(/Fabric/);
      expect((fabric as HTMLSelectElement).value).toBe("cotton");
      await user.selectOptions(fabric, "silk");
      await user.type(screen.getByLabelText(/Length/), "120");
      await user.click(screen.getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(calls("seller_update_product")).toHaveLength(1));
      expect(calls("seller_update_product")[0]![1]).toMatchObject({
        p_patch: { attributes: { fabric: "silk", length_cm: 120, title_hi: "x" } },
      });
    });

    it("blocks a save while a required attribute is empty", async () => {
      ATTRS = [FABRIC];
      serve({ seller_get_product: () => product({ attributes: {} }) });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      await screen.findByLabelText(/Fabric/);
      await user.click(screen.getByRole("button", { name: "Save changes" }));
      expect(await screen.findByText("This is required.")).toBeTruthy();
      expect(calls("seller_update_product")).toHaveLength(0);
    });

    it("lists a missing required attribute as a gap", async () => {
      ATTRS = [FABRIC];
      serve({ seller_get_product: () => product({ missing: ["attribute:fabric"] }) });
      renderApp(`/products/${PID}`);
      // the category's label, never the attribute code
      expect(await screen.findByText("Fill in: Fabric")).toBeTruthy();
    });
  });

  describe("delete product", () => {
    const draft = (over: Record<string, unknown> = {}) =>
      product({ status: "draft", version: 3, missing: ["price:POT-1"], ...over });

    it("offers Delete only for a draft or a rejected product", async () => {
      serve({ seller_get_product: () => draft() });
      const first = renderApp(`/products/${PID}`);
      expect(await screen.findByRole("button", { name: "Delete product" })).toBeTruthy();
      first.unmount?.();
    });

    it.each(["published", "paused", "archived"])(
      "does not offer it on a %s product",
      async (status) => {
        serve({
          seller_get_product: () => product({ status, can_edit: status === "paused", missing: [] }),
        });
        renderApp(`/products/${PID}`);
        await screen.findByText(/Blue Pot/);
        expect(screen.queryByRole("button", { name: "Delete product" })).toBeNull();
      },
    );

    it("asks first, and nothing is sent until the seller says yes", async () => {
      serve({ seller_get_product: () => draft() });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      await user.click(await screen.findByRole("button", { name: "Delete product" }));
      expect(await screen.findByText("Delete this product for good?")).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Keep product" }));
      expect(screen.queryByText("Delete this product for good?")).toBeNull();
      expect(calls("seller_delete_product")).toHaveLength(0);
    });

    it("deletes with the version it loaded, removes the photo files and leaves for the list", async () => {
      const remove = vi.fn(async (_p: string[]) => ({ data: [], error: null }));
      supabaseMock.storage.from.mockReturnValue({ remove } as never);
      serve({
        seller_get_product: () => draft(),
        seller_delete_product: () => ({
          product_id: PID,
          deleted: true,
          image_paths: [`sellers/${SELLER}/products/a.webp`, `sellers/${SELLER}/products/b.webp`],
        }),
        seller_products: () => ({ items: [], next: null, counts: {} }),
      });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      await user.click(await screen.findByRole("button", { name: "Delete product" }));
      await user.click(await screen.findByRole("button", { name: "Delete product" }));
      await waitFor(() => expect(calls("seller_delete_product")).toHaveLength(1));
      expect(calls("seller_delete_product")[0]![1]).toMatchObject({
        p_product_id: PID,
        p_expected_version: 3,
      });
      await waitFor(() => expect(remove).toHaveBeenCalledTimes(2));
      expect(remove.mock.calls[0]![0]).toEqual([`sellers/${SELLER}/products/a.webp`]);
      await waitFor(() => expect(calls("seller_products").length).toBeGreaterThan(0));
    });

    it.each([
      ["forbidden", "Only the shop owner can do this."],
      ["was_published", "This product was live once, so it cannot be deleted. Archive it instead."],
      [
        "has_orders",
        "Customers have ordered this product, so it cannot be deleted. Archive it instead.",
      ],
      [
        "has_stock_history",
        "Stock was entered for this product, and stock history is kept, so it cannot be deleted. Archive it instead.",
      ],
    ])("explains a refusal (%s) in words and keeps the files", async (code, text) => {
      const remove = vi.fn();
      supabaseMock.storage.from.mockReturnValue({ remove } as never);
      serve({ seller_get_product: () => draft(), seller_delete_product: () => new Error(code) });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      await user.click(await screen.findByRole("button", { name: "Delete product" }));
      await user.click(await screen.findByRole("button", { name: "Delete product" }));
      expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
      expect(remove).not.toHaveBeenCalled();
    });
  });
});
