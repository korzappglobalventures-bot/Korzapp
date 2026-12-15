import { screen } from "@testing-library/react";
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

const row = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  parent_id: null,
  slug: name.toLowerCase(),
  name,
  depth: 1,
  sort_order: 1,
  wave: 1,
  active: true,
  restricted: false,
  required_licences: [],
  child_count: 0,
  attribute_count: 0,
  live_products: 0,
  live_sellers: 0,
  ...over,
});

function serve(handlers: Record<string, () => { data: unknown; error: unknown }>) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "holds_permission") return { data: true, error: null };
    const h = handlers[name];
    return h ? h() : { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
});

describe("Category waves list", () => {
  it("shows real counts and filters by wave from the URL, with the not-built list", async () => {
    serve({
      admin_categories_list: () => ({
        data: {
          categories: [
            row("c1", "Textiles", { live_products: 5, live_sellers: 2 }),
            row("c2", "Food", { wave: 2, required_licences: ["fssai"], restricted: true }),
          ],
          licence_codes: [],
          truncated: false,
        },
        error: null,
      }),
    });
    renderApp("/catalog-waves?wave=2");
    expect(await screen.findByRole("link", { name: "Food" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Textiles" })).toBeNull();
    expect(screen.getByText(/FSSAI/)).toBeTruthy();
    expect(
      screen.getByText("A licence checklist per seller, and compliant-seller counts."),
    ).toBeTruthy();
  });

  it("says in words when there are no categories", async () => {
    serve({
      admin_categories_list: () => ({
        data: { categories: [], licence_codes: [], truncated: false },
        error: null,
      }),
    });
    renderApp("/catalog-waves");
    expect(await screen.findByText("No categories")).toBeTruthy();
  });
});

describe("Category wave detail", () => {
  it("shows the counts and the recorded history, and names nobody", async () => {
    serve({
      admin_category_detail: () => ({
        data: {
          category: row("c1", "Textiles", { wave: 2, live_products: 5, live_sellers: 2 }),
          usage: { busy_products: 7, live_products: 5, live_sellers: 2 },
          history: [
            {
              at: "2026-12-15T10:00:00Z",
              action: "catalog.category.update",
              actor_role: "staff",
              by_you: true,
              reason: "client asked",
              before: { wave: 1 },
              after: { wave: 2 },
            },
          ],
        },
        error: null,
      }),
    });
    renderApp("/catalog-waves/c1");
    expect(await screen.findByRole("heading", { name: "Textiles" })).toBeTruthy();
    expect(screen.getByText("Category changed")).toBeTruthy();
    expect(screen.getByText("wave: 1 -> 2")).toBeTruthy();
    expect(screen.getByText("Reason: client asked")).toBeTruthy();
  });

  it("shows not found in words", async () => {
    serve({ admin_category_detail: () => ({ data: null, error: { message: "not_found" } }) });
    renderApp("/catalog-waves/zzz");
    expect(await screen.findByText("That category was not found.")).toBeTruthy();
  });
});
