import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { brandNameValid, cleanBrandName } from "./brand-picker";
import { mapProductError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e5b0000-0000-7000-8000-000000000001";
const PID = "d5b00000-0000-7000-8000-000000000001";
const CLAY = { id: "b1", name: "Clay House", verified: false, own: true };
const PLATFORM = { id: "b2", name: "Platform Brand", verified: true, own: false };
const product = (over: Record<string, unknown> = {}) => ({
  product_id: PID,
  seller_id: SELLER,
  title: "Blue Pot",
  description: null,
  category: { id: "cat-1", name: "Pottery" },
  hsn_code: "6912",
  origin_country: "IN",
  is_maker_made: true,
  brand: null,
  status: "draft",
  version: 1,
  review_reason: null,
  listing_status: null,
  skus: [],
  can_edit: true,
  can_submit: false,
  missing: ["sku"],
  ...over,
});

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>, brands: unknown[] = [CLAY, PLATFORM]) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "list_categories")
      return {
        data: { categories: [{ id: "cat-1", parent_id: null, name: "Pottery", depth: 1 }] },
        error: null,
      };
    if (name === "list_category_attributes") return { data: { attributes: [] }, error: null };
    if (name === "seller_brands") return { data: brands, error: null };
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
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

async function fillBasics(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText(/Product name/), "Blue Pot");
  await user.selectOptions(await screen.findByLabelText(/Category/), "cat-1");
  await user.type(screen.getByLabelText(/HSN code/), "6912");
}

describe("helpers", () => {
  it("cleans and checks a typed brand name like the server", () => {
    expect(cleanBrandName("  Clay   House ")).toBe("Clay House");
    expect(brandNameValid("Clay House")).toBe(true);
    expect(brandNameValid("x")).toBe(false);
    expect(brandNameValid(" ".repeat(10))).toBe(false);
    expect(brandNameValid("a".repeat(61))).toBe(false);
    expect(brandNameValid("Bad\u0007Name")).toBe(false);
  });
  it("maps the brand errors", () => {
    expect(mapProductError(new Error("brand_name_taken"))).toBe("brandTaken");
    expect(mapProductError(new Error("brand_limit"))).toBe("brandLimit");
  });
});

describe("brand on a new product", () => {
  it("sends no brand when none is chosen", async () => {
    serve({ seller_create_product: () => product(), seller_get_product: () => product() });
    const user = userEvent.setup();
    renderApp("/products/new");
    await fillBasics(user);
    await user.click(screen.getByRole("button", { name: "Create product" }));
    await waitFor(() => expect(calls("seller_create_product")).toHaveLength(1));
    expect(calls("seller_create_product")[0]![1]).not.toHaveProperty("p_brand_id");
  });

  it("lists own brands first with a label, and sends the chosen one", async () => {
    serve({ seller_create_product: () => product(), seller_get_product: () => product() });
    const user = userEvent.setup();
    renderApp("/products/new");
    await fillBasics(user);
    const select = (await screen.findByLabelText(/^Brand/)) as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBe(3));
    expect(select.options[1]!.textContent).toContain("Clay House");
    expect(select.options[1]!.textContent).toContain("(yours)");
    await user.selectOptions(select, "b2");
    await user.click(screen.getByRole("button", { name: "Create product" }));
    await waitFor(() => expect(calls("seller_create_product")).toHaveLength(1));
    expect(calls("seller_create_product")[0]![1]).toMatchObject({ p_brand_id: "b2" });
  });

  it("adds a brand of your own, selects it and sends it", async () => {
    serve({
      seller_create_brand: (a) => ({
        id: "b9",
        name: String(a.p_name),
        verified: false,
        own: true,
      }),
      seller_create_product: () => product(),
      seller_get_product: () => product(),
    });
    const user = userEvent.setup();
    renderApp("/products/new");
    await fillBasics(user);
    await user.click(await screen.findByRole("button", { name: "My brand is not in the list" }));
    await user.type(screen.getByLabelText(/Your brand name/), "  New   Maker ");
    await user.click(screen.getByRole("button", { name: "Add brand" }));
    await waitFor(() => expect(calls("seller_create_brand")).toHaveLength(1));
    expect(calls("seller_create_brand")[0]![1]).toMatchObject({
      p_seller_id: SELLER,
      p_name: "New Maker",
    });
    const select = (await screen.findByLabelText(/^Brand/)) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("b9"));
    await user.click(screen.getByRole("button", { name: "Create product" }));
    await waitFor(() => expect(calls("seller_create_product")).toHaveLength(1));
    expect(calls("seller_create_product")[0]![1]).toMatchObject({ p_brand_id: "b9" });
  });

  it("does not call the server for a name that is too short", async () => {
    serve({});
    const user = userEvent.setup();
    renderApp("/products/new");
    await user.click(await screen.findByRole("button", { name: "My brand is not in the list" }));
    await user.type(screen.getByLabelText(/Your brand name/), "x");
    await user.click(screen.getByRole("button", { name: "Add brand" }));
    expect(
      (await screen.findAllByText("Enter a brand name of 2 to 60 characters.")).length,
    ).toBeGreaterThan(0);
    expect(calls("seller_create_brand")).toHaveLength(0);
  });

  it("says plainly when the name is taken", async () => {
    serve({ seller_create_brand: () => new Error("brand_name_taken") });
    const user = userEvent.setup();
    renderApp("/products/new");
    await user.click(await screen.findByRole("button", { name: "My brand is not in the list" }));
    await user.type(screen.getByLabelText(/Your brand name/), "Taken Name");
    await user.click(screen.getByRole("button", { name: "Add brand" }));
    expect(await screen.findByText(/already used by someone else/)).toBeTruthy();
  });
});

describe("brand on an existing product", () => {
  it("sends only the brand when it is the only change, and null to clear it", async () => {
    serve({
      seller_get_product: () =>
        product({ brand: { id: "b1", name: "Clay House", verified: false } }),
      seller_update_product: (args) =>
        product({
          brand: (args.p_patch as { brand_id: string | null }).brand_id
            ? { id: "b2", name: "Platform Brand", verified: true }
            : null,
        }),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    const select = (await screen.findByLabelText(/^Brand/)) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("b1"));
    await user.selectOptions(select, "b2");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(calls("seller_update_product")).toHaveLength(1));
    expect(calls("seller_update_product")[0]![1]).toMatchObject({ p_patch: { brand_id: "b2" } });
    await user.selectOptions(select, "");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(calls("seller_update_product")).toHaveLength(2));
    expect(calls("seller_update_product")[1]![1]).toMatchObject({ p_patch: { brand_id: null } });
  });

  it("keeps the saved brand in the list even when the brand list fails", async () => {
    supabaseMock.rpc.mockImplementation(async (name) => {
      if (name === "current_seller_ids") return { data: [SELLER], error: null };
      if (name === "list_categories")
        return {
          data: { categories: [{ id: "cat-1", parent_id: null, name: "Pottery", depth: 1 }] },
          error: null,
        };
      if (name === "list_category_attributes") return { data: { attributes: [] }, error: null };
      if (name === "seller_get_product")
        return {
          data: product({ brand: { id: "b1", name: "Clay House", verified: false } }),
          error: null,
        };
      return { data: null, error: { message: "boom" } };
    });
    renderApp(`/products/${PID}`);
    const select = (await screen.findByLabelText(/^Brand/)) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("b1"));
    expect(await screen.findByText(/Could not load the brand list/)).toBeTruthy();
  });
});
