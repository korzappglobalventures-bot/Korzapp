import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import {
  fakeSession,
  resetSupabaseMock,
  setPermissions,
  setSession,
  supabaseMock,
} from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const category = (over: Record<string, unknown> = {}) => ({
  id: "c0128000-0000-7000-8000-000000000001",
  parent_id: null,
  slug: "textiles",
  name: "Textiles",
  depth: 1,
  sort_order: 1,
  wave: 1,
  active: true,
  restricted: false,
  required_licences: [],
  child_count: 0,
  attribute_count: 0,
  live_products: 4,
  live_sellers: 2,
  ...over,
});
const LICENCES = ["bis", "cosmetics", "drug_licence", "fssai", "legal_metrology", "toys"];

type Reply = { data: unknown; error: unknown };
function serve(handlers: Record<string, (args: Record<string, unknown>) => Reply>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    const h = handlers[name];
    return h
      ? h((args ?? {}) as Record<string, unknown>)
      : { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (name: string) =>
  supabaseMock.rpc.mock.calls
    .filter((c) => c[0] === name)
    .map((c) => c[1] as Record<string, unknown>);
const ok = (data: unknown) => () => ({ data, error: null });

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
});

describe("Categories and attributes tab", () => {
  it("saves a Hindi name through its own call and leaves the other fields alone", async () => {
    const user = userEvent.setup();
    serve({
      admin_categories_list: ok({
        categories: [category()],
        licence_codes: LICENCES,
        truncated: false,
      }),
      admin_category_attributes: ok({ own: [], inherited: [] }),
      admin_category_set_name_hi: ok({ category: category({ name_hi: "कपड़े" }) }),
    });
    renderApp("/catalog-governance");
    await user.click(await screen.findByRole("button", { name: /Textiles/ }));
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    await user.type(screen.getByLabelText("Name in Hindi"), "कपड़े");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("admin_category_set_name_hi")).toHaveLength(1));
    expect(calls("admin_category_set_name_hi")[0]).toMatchObject({ p_name_hi: "कपड़े" });
    expect(calls("admin_category_update")).toHaveLength(0);
  });

  it("says in words when no category or attribute exists, then creates the first category", async () => {
    const user = userEvent.setup();
    serve({
      admin_categories_list: ok({ categories: [], licence_codes: LICENCES, truncated: false }),
      admin_category_create: ok({ category: category() }),
    });
    renderApp("/catalog-governance");
    expect(await screen.findByText("No categories yet")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "New category" }));
    await user.type(screen.getByLabelText(/^Name/), "Textiles");
    await user.type(screen.getByLabelText(/^Slug/), "textiles");
    await user.click(screen.getByRole("checkbox", { name: "FSSAI licence" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("admin_category_create")).toHaveLength(1));
    expect(calls("admin_category_create")[0]).toMatchObject({
      p_parent_id: null,
      p_slug: "textiles",
      p_name: "Textiles",
      p_wave: 1,
      p_restricted: false,
      p_required_licences: ["fssai"],
    });
  });

  it("shows the attribute list, the empty attribute message and the seller form preview", async () => {
    const user = userEvent.setup();
    serve({
      admin_categories_list: ok({
        categories: [category()],
        licence_codes: LICENCES,
        truncated: false,
      }),
      admin_category_attributes: ok({
        own: [],
        inherited: [],
      }),
    });
    renderApp("/catalog-governance");
    await user.click(await screen.findByRole("button", { name: /Textiles/ }));
    expect(await screen.findByText("No attributes defined yet")).toBeTruthy();
    expect(screen.getByText("No extra fields.")).toBeTruthy();
    expect(screen.getByText("4 products from 2 sellers (this category only)")).toBeTruthy();
  });

  it("saves the Hindi label and the Hindi words of an attribute, and asks for one word per option", async () => {
    const user = userEvent.setup();
    serve({
      admin_categories_list: ok({
        categories: [category()],
        licence_codes: LICENCES,
        truncated: false,
      }),
      admin_category_attributes: ok({
        own: [
          {
            id: "a1",
            code: "colour",
            label: "Colour",
            label_hi: null,
            type: "enum",
            enum_values: ["red", "blue"],
            enum_values_hi: null,
            required: false,
            filterable: false,
            products_with_value: 0,
          },
        ],
        inherited: [],
      }),
      admin_attribute_save: ok({ attribute: {} }),
    });
    renderApp("/catalog-governance");
    await user.click(await screen.findByRole("button", { name: /Textiles/ }));
    await screen.findAllByText("Colour");
    await user.click(screen.getAllByRole("button", { name: "Edit" })[1] as HTMLElement);
    await user.type(await screen.findByLabelText(/Hindi label/), "रंग");
    await user.type(screen.getByLabelText(/Hindi words for the options/), "लाल");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        "Write one Hindi word for each option, in the same order, or leave the box empty.",
      ),
    ).toBeTruthy();
    expect(calls("admin_attribute_save")).toHaveLength(0);
    await user.type(screen.getByLabelText(/Hindi words for the options/), "{enter}नीला");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("admin_attribute_save")).toHaveLength(1));
    expect(calls("admin_attribute_save")[0]).toMatchObject({
      p_attribute_id: "a1",
      p_label_hi: "रंग",
      p_enum_values_hi: ["लाल", "नीला"],
    });
  });

  it("previews an enum attribute and refuses an unsafe deactivation with the server's reason in words", async () => {
    const user = userEvent.setup();
    serve({
      admin_categories_list: ok({
        categories: [category()],
        licence_codes: LICENCES,
        truncated: false,
      }),
      admin_category_attributes: ok({
        own: [
          {
            id: "a1",
            code: "colour",
            label: "Colour",
            type: "enum",
            enum_values: ["red", "blue"],
            required: true,
            filterable: false,
            products_with_value: 3,
          },
        ],
        inherited: [],
      }),
      admin_category_update: () => ({
        data: null,
        error: { message: "category_has_live_products" },
      }),
    });
    renderApp("/catalog-governance");
    await user.click(await screen.findByRole("button", { name: /Textiles/ }));
    expect(await screen.findByText(/3 products hold a value/)).toBeTruthy();
    const preview = screen.getByLabelText("Seller form preview");
    expect(within(preview).getByText("red")).toBeTruthy();
    await user.click(screen.getAllByRole("button", { name: "Edit" })[0] as HTMLElement);
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.type(screen.getByLabelText(/^Reason/), "close it");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/still has products that are published/)).toBeTruthy();
    expect(calls("admin_category_update")[0]).toMatchObject({
      p_patch: { active: false },
      p_reason: "close it",
    });
  });
});

describe("HSN and GST master tab", () => {
  const proposal = (over: Record<string, unknown> = {}) => ({
    id: 7,
    hsn_code: "99970001",
    rate_bps: 1250,
    cess_bps: 0,
    valid_from: "2027-04-01T00:00:00+05:30",
    source_ref: "Notification 1",
    status: "pending",
    created_at: "2026-12-15T10:00:00Z",
    decided_at: null,
    decision_reason: null,
    mine: false,
    ...over,
  });

  it("shows the banner and empty states, and lets another person approve", async () => {
    const user = userEvent.setup();
    serve({
      admin_hsn_rates: ok({ items: [], next: null }),
      admin_hsn_proposals: ok({ items: [proposal()] }),
      admin_hsn_decide: ok({ id: 7, status: "approved" }),
    });
    renderApp("/catalog-governance");
    await user.click(await screen.findByRole("tab", { name: "HSN and GST master" }));
    expect(await screen.findByText(/No rate is preloaded/)).toBeTruthy();
    expect(await screen.findByText("No approved rates yet")).toBeTruthy();
    expect(await screen.findByText(/99970001 · 12.5%/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Withdraw" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(calls("admin_hsn_decide")).toHaveLength(1));
    expect(calls("admin_hsn_decide")[0]).toEqual({
      p_proposal_id: 7,
      p_decision: "approve",
      p_reason: null,
    });
  });

  it("offers Withdraw, not Approve, on the person's own proposal, and sends a new proposal in basis points", async () => {
    const user = userEvent.setup();
    serve({
      admin_hsn_rates: ok({ items: [], next: null }),
      admin_hsn_proposals: ok({ items: [proposal({ mine: true })] }),
      admin_hsn_propose: ok({ id: 8, status: "pending" }),
    });
    renderApp("/catalog-governance");
    await user.click(await screen.findByRole("tab", { name: "HSN and GST master" }));
    expect(await screen.findByRole("button", { name: "Withdraw" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Propose a rate" }));
    await user.click(screen.getByRole("button", { name: "Send for approval" }));
    expect(await screen.findByText("The HSN code must be 4 to 8 digits.")).toBeTruthy();
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText(/^HSN code/), "99970002");
    await user.type(dialog.getByLabelText(/^GST rate/), "12.5");
    await user.type(dialog.getByLabelText(/^Starts on/), "2027-04-01");
    await user.type(dialog.getByLabelText(/^Source/), "Notification 2");
    await user.click(screen.getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(calls("admin_hsn_propose")).toHaveLength(1));
    expect(calls("admin_hsn_propose")[0]).toEqual({
      p_hsn_code: "99970002",
      p_rate_bps: 1250,
      p_cess_bps: 0,
      p_valid_from: "2027-04-01T00:00:00+05:30",
      p_source_ref: "Notification 2",
    });
  });

  it("lands a finance role (HSN keys, no catalog.govern) on the HSN tab, with no roadmap card", async () => {
    supabaseMock.rpc.mockImplementation(async (name, args) => {
      if (name === "holds_permission")
        return { data: (args as { p_key: string }).p_key !== "catalog.govern", error: null };
      if (name === "admin_hsn_rates") return { data: { items: [], next: null }, error: null };
      if (name === "admin_hsn_proposals") return { data: { items: [] }, error: null };
      return { data: null, error: { message: "forbidden" } };
    });
    renderApp("/catalog-governance");
    expect(await screen.findByText("No approved rates yet")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Categories and attributes" })).toBeNull();
    expect(calls("admin_categories_list")).toHaveLength(0);
    expect(screen.queryByText("Not built yet")).toBeNull();
  });

  it("shows a refused category list as no access, without Try again", async () => {
    supabaseMock.rpc.mockImplementation(async (name) =>
      name === "holds_permission"
        ? { data: true, error: null }
        : { data: null, error: { message: "forbidden" } },
    );
    renderApp("/catalog-governance");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});
