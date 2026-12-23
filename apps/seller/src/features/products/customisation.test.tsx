import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { buildFieldPayload, makeFieldCode, type FieldDraft } from "./customisation";
import { mapProductError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e790000-0000-7000-8000-000000000001";
const PID = "d5790000-0000-7000-8000-000000000001";
const ENGRAVING = {
  code: "engraving",
  label: "Name to engrave",
  type: "text",
  required: true,
  max_len: 12,
  price_delta_paise: 5000,
  options: null,
};
const COLOUR = {
  code: "colour",
  label: "Colour",
  type: "choice",
  required: false,
  max_len: null,
  price_delta_paise: 0,
  options: [
    { value: "Red", label: "Red", price_delta_paise: 0 },
    { value: "Gold", label: "Gold", price_delta_paise: 10000 },
  ],
};
const product = (over: Record<string, unknown> = {}) => ({
  product_id: PID,
  seller_id: SELLER,
  title: "Name Mug",
  description: null,
  category: { id: "cat-1", name: "Pottery" },
  hsn_code: "6912",
  origin_country: "IN",
  is_maker_made: true,
  status: "draft",
  version: 1,
  review_reason: null,
  listing_status: null,
  skus: [],
  images: [],
  customisation_fields: [],
  can_edit: true,
  can_submit: false,
  missing: ["sku"],
  ...over,
});

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "list_categories")
      return {
        data: { categories: [{ id: "cat-1", parent_id: null, name: "Pottery", depth: 1 }] },
        error: null,
      };
    if (name === "list_category_attributes") return { data: { attributes: [] }, error: null };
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

const draft = (over: Partial<FieldDraft> = {}): FieldDraft => ({
  label: "Name",
  type: "text",
  required: false,
  maxLen: "20",
  price: "",
  options: [],
  ...over,
});

describe("field helpers", () => {
  it("derives a stable ASCII code and never repeats one", () => {
    expect(makeFieldCode("Name to engrave", [])).toBe("name_to_engrave");
    expect(makeFieldCode("Name to engrave", ["name_to_engrave"])).toBe("name_to_engrave_2");
    expect(makeFieldCode("नाम", [])).toBe("field");
    expect(makeFieldCode("3D size", [])).toBe("f_3d_size");
  });

  it("builds a text payload with the price in paise", () => {
    expect(buildFieldPayload(draft({ price: "49.5", required: true }), "name")).toEqual({
      ok: true,
      payload: {
        code: "name",
        label: "Name",
        type: "text",
        required: true,
        max_len: 20,
        price_delta_paise: 4950,
        options: null,
      },
    });
  });

  it("refuses what the server would refuse", () => {
    const err = (d: FieldDraft) => {
      const r = buildFieldPayload(d, "x");
      return r.ok ? null : r.error;
    };
    expect(err(draft({ label: "  " }))).toBe("label");
    expect(err(draft({ maxLen: "0" }))).toBe("maxLen");
    expect(err(draft({ maxLen: "201" }))).toBe("maxLen");
    expect(err(draft({ maxLen: "ten" }))).toBe("maxLen");
    expect(err(draft({ price: "12.345" }))).toBe("price");
    expect(err(draft({ price: "5001" }))).toBe("price");
    expect(err(draft({ type: "choice", options: [] }))).toBe("optionsCount");
    expect(
      err(
        draft({
          type: "choice",
          options: [
            { label: "Red", price: "" },
            { label: "red", price: "" },
          ],
        }),
      ),
    ).toBe("optionDuplicate");
    expect(err(draft({ type: "choice", options: [{ label: "Red", price: "x" }] }))).toBe(
      "optionPrice",
    );
  });

  it("builds a choice payload: the delta lives on the options, empty rows are ignored", () => {
    const r = buildFieldPayload(
      draft({
        type: "choice",
        options: [
          { label: "Red", price: "" },
          { label: "Gold", price: "100" },
          { label: "", price: "" },
        ],
      }),
      "colour",
    );
    expect(r).toEqual({
      ok: true,
      payload: {
        code: "colour",
        label: "Name",
        type: "choice",
        required: false,
        max_len: null,
        price_delta_paise: 0,
        options: [
          { value: "Red", label: "Red", price_delta_paise: 0 },
          { value: "Gold", label: "Gold", price_delta_paise: 10000 },
        ],
      },
    });
  });

  it("maps the new server codes", () => {
    expect(mapProductError(new Error("too_many_fields"))).toBe("tooManyFields");
    expect(mapProductError(new Error("customisation_type_unsupported"))).toBe(
      "fieldTypeUnsupported",
    );
  });
});

describe("customisation section", () => {
  it("lists the fields with what they cost", async () => {
    serve({ seller_get_product: () => product({ customisation_fields: [ENGRAVING, COLOUR] }) });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("Name to engrave")).toBeTruthy();
    expect(
      screen.getByText(/Text the customer types · up to 12 characters · Required/),
    ).toBeTruthy();
    expect(screen.getByText(/Gold \(\+₹100\)/)).toBeTruthy();
  });

  it("is hidden for a product that cannot be edited and has no fields", async () => {
    serve({ seller_get_product: () => product({ status: "published", can_edit: false }) });
    renderApp(`/products/${PID}`);
    await screen.findByText("Name Mug");
    expect(screen.queryByText("Customisation options")).toBeNull();
  });

  it("is read-only for a product that cannot be edited but has fields", async () => {
    serve({
      seller_get_product: () =>
        product({ status: "published", can_edit: false, customisation_fields: [ENGRAVING] }),
    });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("Name to engrave")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add an option" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });

  it("adds a text field", async () => {
    serve({
      seller_get_product: () => product(),
      seller_save_customisation_field: () => product({ customisation_fields: [ENGRAVING] }),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Add an option" }));
    await user.type(screen.getByLabelText(/What the customer sees/), "Name to engrave");
    await user.clear(screen.getByLabelText(/Longest text allowed/));
    await user.type(screen.getByLabelText(/Longest text allowed/), "12");
    await user.type(screen.getByLabelText(/Extra price when filled in/), "50");
    await user.click(screen.getByLabelText("The customer must fill this in"));
    await user.click(screen.getByRole("button", { name: "Save option" }));
    await waitFor(() => expect(calls("seller_save_customisation_field")).toHaveLength(1));
    expect(calls("seller_save_customisation_field")[0]![1]).toMatchObject({
      p_product_id: PID,
      p_field: {
        code: "name_to_engrave",
        label: "Name to engrave",
        type: "text",
        required: true,
        max_len: 12,
        price_delta_paise: 5000,
      },
    });
    expect(await screen.findByText(/up to 12 characters/)).toBeTruthy();
  });

  it("adds a choice field with a priced option", async () => {
    serve({
      seller_get_product: () => product(),
      seller_save_customisation_field: () => product({ customisation_fields: [COLOUR] }),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Add an option" }));
    await user.type(screen.getByLabelText(/What the customer sees/), "Colour");
    await user.selectOptions(screen.getByLabelText(/^Kind/), "choice");
    await user.type(screen.getByLabelText("Choice 1"), "Red");
    await user.type(screen.getByLabelText("Choice 2"), "Gold");
    await user.type(screen.getByLabelText("Extra ₹ for choice 2"), "100");
    await user.click(screen.getByRole("button", { name: "Save option" }));
    await waitFor(() => expect(calls("seller_save_customisation_field")).toHaveLength(1));
    expect(calls("seller_save_customisation_field")[0]![1]).toMatchObject({
      p_field: {
        code: "colour",
        type: "choice",
        options: [
          { value: "Red", label: "Red", price_delta_paise: 0 },
          { value: "Gold", label: "Gold", price_delta_paise: 10000 },
        ],
      },
    });
  });

  it("does not call the server with an invalid field", async () => {
    serve({ seller_get_product: () => product() });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Add an option" }));
    await user.click(screen.getByRole("button", { name: "Save option" }));
    expect(await screen.findByText(/Write what the customer should see/)).toBeTruthy();
    expect(calls("seller_save_customisation_field")).toHaveLength(0);
  });

  it("edits a field by its code and cannot change its kind", async () => {
    serve({
      seller_get_product: () => product({ customisation_fields: [ENGRAVING] }),
      seller_save_customisation_field: () => product({ customisation_fields: [ENGRAVING] }),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Edit Name to engrave" }));
    const form = screen.getByRole("form", { name: "Customisation option" });
    expect(within(form).queryByLabelText(/^Kind/)).toBeNull();
    await user.clear(within(form).getByLabelText(/Longest text allowed/));
    await user.type(within(form).getByLabelText(/Longest text allowed/), "15");
    await user.click(within(form).getByRole("button", { name: "Save option" }));
    await waitFor(() => expect(calls("seller_save_customisation_field")).toHaveLength(1));
    expect(calls("seller_save_customisation_field")[0]![1]).toMatchObject({
      p_field: { code: "engraving", max_len: 15 },
    });
  });

  it("removes a field", async () => {
    serve({
      seller_get_product: () => product({ customisation_fields: [ENGRAVING] }),
      seller_delete_customisation_field: () => product(),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Remove Name to engrave" }));
    await user.click(await screen.findByRole("button", { name: "Remove option" }));
    await waitFor(() => expect(calls("seller_delete_customisation_field")).toHaveLength(1));
    expect(calls("seller_delete_customisation_field")[0]![1]).toMatchObject({
      p_product_id: PID,
      p_code: "engraving",
    });
    expect(await screen.findByText(/No options yet/)).toBeTruthy();
  });

  it("shows a plain message when the server refuses", async () => {
    serve({
      seller_get_product: () => product(),
      seller_save_customisation_field: () => new Error("too_many_fields"),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Add an option" }));
    await user.type(screen.getByLabelText(/What the customer sees/), "Name");
    await user.click(screen.getByRole("button", { name: "Save option" }));
    expect(await screen.findByText(/reached the limit of options/)).toBeTruthy();
  });
});
