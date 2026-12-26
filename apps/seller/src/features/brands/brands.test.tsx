import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { brandErrorKey } from "./api";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e260000-0000-7000-8000-000000000001";
const brands = [
  { id: "b1", name: "Free Brand", verified: false, products: 0 },
  { id: "b2", name: "Used Brand", verified: false, products: 3 },
  { id: "b3", name: "Checked Brand", verified: true, products: 1 },
];

function serve(opts: { list?: unknown; fail?: string } = {}) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_seller_access")
      return { data: { seller_count: 1, agent_only: false }, error: null };
    if (name === "seller_my_brands") return { data: opts.list ?? brands, error: null };
    if (name === "seller_rename_brand" || name === "seller_delete_brand")
      return opts.fail ? { data: null, error: { message: opts.fail } } : { data: {}, error: null };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("brandErrorKey", () => {
  it("maps the server codes", () => {
    expect(brandErrorKey(new Error("brand_name_taken"))).toBe("taken");
    expect(brandErrorKey(new Error("brand_in_use"))).toBe("inUse");
    expect(brandErrorKey(new Error("brand_verified"))).toBe("verified");
    expect(brandErrorKey(new Error("boom"))).toBe("unknown");
  });
});

describe("brands card", () => {
  it("renames an unverified brand", async () => {
    serve();
    renderApp("/settings/store");
    await userEvent.click(
      await screen.findByRole("button", { name: "Rename Free Brand" }, { timeout: 5000 }),
    );
    const input = screen.getByLabelText("New name for Free Brand");
    await userEvent.clear(input);
    await userEvent.type(input, "Better Brand");
    await userEvent.click(screen.getByRole("button", { name: "Save name" }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith(
        "seller_rename_brand",
        expect.objectContaining({ p_brand_id: "b1", p_name: "Better Brand" }),
      ),
    );
  });

  it("offers delete only for an unused brand, and asks first", async () => {
    serve();
    renderApp("/settings/store");
    await screen.findByRole("button", { name: "Delete Free Brand" }, { timeout: 5000 });
    expect(screen.queryByRole("button", { name: "Delete Used Brand" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rename Checked Brand" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Delete Free Brand" }));
    expect(supabaseMock.rpc).not.toHaveBeenCalledWith("seller_delete_brand", expect.anything());
    await userEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith(
        "seller_delete_brand",
        expect.objectContaining({ p_brand_id: "b1" }),
      ),
    );
  });

  it("says the name is taken in words", async () => {
    serve({ fail: "brand_name_taken" });
    renderApp("/settings/store");
    await userEvent.click(
      await screen.findByRole("button", { name: "Rename Free Brand" }, { timeout: 5000 }),
    );
    const input = screen.getByLabelText("New name for Free Brand");
    await userEvent.clear(input);
    await userEvent.type(input, "Taken Name");
    await userEvent.click(screen.getByRole("button", { name: "Save name" }));
    expect(await screen.findByText(/already used by another brand/)).toBeTruthy();
  });

  it("renders nothing when the shop has no brand of its own", async () => {
    serve({ list: [] });
    renderApp("/settings/store");
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith("seller_my_brands", expect.anything()),
    );
    expect(screen.queryByText("Your brands")).toBeNull();
  });
});
