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
});
