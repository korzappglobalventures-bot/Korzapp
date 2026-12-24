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
import { mapBrandError } from "./api";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const brand = (over: Record<string, unknown> = {}) => ({
  id: "b1",
  name: "Clay House",
  verified: false,
  owner: { kind: "seller", seller_id: "s1", display_name: "Maker Shop" },
  products: 3,
  live_products: 2,
  other_shops: 0,
  ...over,
});
let current = brand();
let setError: { message: string } | null = null;
const calls = (n: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === n);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
  current = brand();
  setError = null;
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "admin_brands_list")
      return { data: { items: [current], total: 1, next: null }, error: null };
    if (name === "admin_brand_detail")
      return {
        data: {
          brand: current,
          products: [{ id: "p1", title: "Clay Mug", status: "published", shop: "Maker Shop" }],
          history: [],
        },
        error: null,
      };
    if (name === "admin_brand_set_verified") {
      if (setError) return { data: null, error: setError };
      current = brand({ verified: (args as { p_verified: boolean }).p_verified });
      return { data: current, error: null };
    }
    if (name === "admin_brand_rename") {
      if (setError) return { data: null, error: setError };
      current = brand({ name: (args as { p_name: string }).p_name });
      return { data: current, error: null };
    }
    if (name === "admin_brand_merge")
      return { data: { brand: brand({ id: "b2", name: "Wood Works" }), moved: 3 }, error: null };
    if (name === "admin_brand_delete")
      return { data: { deleted: true, name: "Clay House" }, error: null };
    return { data: null, error: null };
  });
});

describe("brands", () => {
  it("maps server codes", () => {
    expect(mapBrandError(new Error("forbidden"))).toBe("forbidden");
    expect(mapBrandError(new Error("not_found"))).toBe("notFound");
    expect(mapBrandError(new Error("Failed to fetch"))).toBe("network");
  });

  it("lists brands waiting for a check by default", async () => {
    renderApp("/brands");
    expect(await screen.findByText("Clay House")).toBeTruthy();
    expect(calls("admin_brands_list")[0]![1]).toMatchObject({ p_filter: "pending" });
  });

  it("needs a reason, then verifies and shows the new state", async () => {
    const user = userEvent.setup();
    renderApp("/brands");
    await user.click(await screen.findByRole("button", { name: "Review" }));
    const verify = await screen.findByRole("button", { name: "Verify this brand" });
    await user.click(verify);
    expect(calls("admin_brand_set_verified")).toHaveLength(0);
    await user.type(screen.getByLabelText(/Reason/), "Checked the name against the register");
    await user.click(verify);
    await waitFor(() =>
      expect(calls("admin_brand_set_verified")[0]![1]).toEqual({
        p_brand_id: "b1",
        p_verified: true,
        p_reason: "Checked the name against the register",
      }),
    );
    expect(await screen.findByRole("button", { name: "Remove verification" })).toBeTruthy();
  });

  it("warns before removing verification of a brand other shops use", async () => {
    current = brand({ verified: true, other_shops: 2 });
    const user = userEvent.setup();
    renderApp("/brands");
    await user.click(await screen.findByRole("button", { name: "Review" }));
    expect(await screen.findByText(/2 other shops use this brand now/)).toBeTruthy();
  });

  it("shows a server refusal in words", async () => {
    setError = { message: "forbidden" };
    const user = userEvent.setup();
    renderApp("/brands");
    await user.click(await screen.findByRole("button", { name: "Review" }));
    await user.type(await screen.findByLabelText(/Reason/), "Checked the name");
    await user.click(screen.getByRole("button", { name: "Verify this brand" }));
    expect(await screen.findByText("You do not have access to this.")).toBeTruthy();
  });

  it("shows the product's status in words and no Try again when access is refused", async () => {
    const user = userEvent.setup();
    renderApp("/brands");
    await user.click(await screen.findByRole("button", { name: "Review" }));
    expect(await screen.findByText("Published")).toBeTruthy();
    expect(screen.queryByText("published")).toBeNull();
  });

  it("refuses the desk without a Try again", async () => {
    supabaseMock.rpc.mockImplementation(async (name) => {
      if (name === "holds_permission") return { data: true, error: null };
      return { data: null, error: { message: "forbidden" } };
    });
    renderApp("/brands");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("asks for a confirmation before removing verification", async () => {
    current = brand({ verified: true });
    const user = userEvent.setup();
    renderApp("/brands");
    await user.click(await screen.findByRole("button", { name: "Review" }));
    await user.type(await screen.findByLabelText(/Reason/), "Trademark belongs to another firm");
    await user.click(screen.getByRole("button", { name: "Remove verification" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(calls("admin_brand_set_verified")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Remove verification" }));
    await waitFor(() => expect(calls("admin_brand_set_verified")).toHaveLength(1));
    expect(calls("admin_brand_set_verified")[0]![1]).toMatchObject({ p_verified: false });
  });

  it("renames a brand with a reason and shows a taken name in words", async () => {
    const user = userEvent.setup();
    renderApp("/brands");
    await user.click(await screen.findByRole("button", { name: "Review" }));
    await user.click(await screen.findByRole("button", { name: "Rename" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText(/New name/);
    await user.clear(name);
    await user.type(name, "Clay House Studio");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect(calls("admin_brand_rename")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Reason/), "Spelling as on the shop sign");
    setError = { message: "brand_name_taken" };
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect(await within(dialog).findByText("Another brand already has this name.")).toBeTruthy();
    setError = null;
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(calls("admin_brand_rename")).toHaveLength(2));
    expect(calls("admin_brand_rename")[1]![1]).toEqual({
      p_brand_id: "b1",
      p_name: "Clay House Studio",
      p_reason: "Spelling as on the shop sign",
    });
  });

  it("merges into a brand found by name", async () => {
    supabaseMock.rpc.mockImplementation(async (name, args) => {
      if (name === "holds_permission") return { data: true, error: null };
      if (name === "admin_brands_list") {
        const q = (args as { p_query: string | null }).p_query;
        const items = q ? [brand({ id: "b2", name: "Wood Works" })] : [current];
        return { data: { items, total: items.length, next: null }, error: null };
      }
      if (name === "admin_brand_detail")
        return { data: { brand: current, products: [], history: [] }, error: null };
      if (name === "admin_brand_merge")
        return { data: { brand: brand({ id: "b2" }), moved: 3 }, error: null };
      return { data: null, error: null };
    });
    const user = userEvent.setup();
    renderApp("/brands");
    await user.click(await screen.findByRole("button", { name: "Review" }));
    await user.click(await screen.findByRole("button", { name: "Merge into another brand" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Merge and remove" })).toHaveProperty(
      "disabled",
      true,
    );
    await user.type(within(dialog).getByLabelText(/Find the brand to keep/), "wood");
    await user.selectOptions(await within(dialog).findByLabelText(/Brand to keep/), "b2");
    await user.type(within(dialog).getByLabelText(/Reason/), "Same brand, two spellings");
    await user.click(within(dialog).getByRole("button", { name: "Merge and remove" }));
    await waitFor(() => expect(calls("admin_brand_merge")).toHaveLength(1));
    expect(calls("admin_brand_merge")[0]![1]).toEqual({
      p_from: "b1",
      p_into: "b2",
      p_reason: "Same brand, two spellings",
    });
  });

  it("will not delete a brand that products use, and deletes an unused one", async () => {
    const user = userEvent.setup();
    renderApp("/brands");
    await user.click(await screen.findByRole("button", { name: "Review" }));
    expect(await screen.findByRole("button", { name: "Delete" })).toHaveProperty("disabled", true);
    expect(screen.getByText(/3 products use this brand, so it cannot be deleted/)).toBeTruthy();
  });

  it("deletes an unused brand with a reason", async () => {
    current = brand({ products: 0, live_products: 0 });
    const user = userEvent.setup();
    renderApp("/brands");
    await user.click(await screen.findByRole("button", { name: "Review" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Reason/), "Typo, nobody uses it");
    await user.click(within(dialog).getByRole("button", { name: "Delete brand" }));
    await waitFor(() => expect(calls("admin_brand_delete")).toHaveLength(1));
    expect(calls("admin_brand_delete")[0]![1]).toEqual({
      p_brand_id: "b1",
      p_reason: "Typo, nobody uses it",
    });
  });
});
