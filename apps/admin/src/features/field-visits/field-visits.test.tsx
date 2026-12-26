import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e271000-0000-7000-8000-000000000001";
const shop = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER,
  display_name: "Clay House",
  city: "Kota",
  status: "approved",
  ...over,
});
const calls = (n: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === n);

/** A field agent: holds sellers.field_visit and sellers.onboard_assisted (the entry key), NOT sellers.view. */
function serve(over: Record<string, (a: Record<string, unknown>) => unknown> = {}) {
  const handlers: Record<string, (a: Record<string, unknown>) => unknown> = {
    field_agent_sellers: () => ({ items: [shop()], next: null }),
    field_agent_seller: () => shop(),
    admin_field_visits: () => ({ can_add: true, items: [] }),
    ...over,
  };
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission")
      return {
        data: ["sellers.field_visit", "sellers.onboard_assisted"].includes(
          (args as { p_key: string }).p_key,
        ),
        error: null,
      };
    const h = handlers[name];
    if (!h) return { data: null, error: { message: "unexpected rpc " + name } };
    const out = h((args ?? {}) as Record<string, unknown>);
    return out instanceof Error
      ? { data: null, error: { message: out.message } }
      : { data: out, error: null };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("field visits desk", () => {
  it("lists the shops, with city and status, and links each to its visit log", async () => {
    serve();
    renderApp("/field-visits");
    expect((await screen.findAllByText("Clay House")).length).toBeGreaterThan(0);
    expect(screen.getByText("Kota")).toBeTruthy();
    const link = screen.getByRole("link", { name: /Open visit log/ });
    expect(link.getAttribute("href")).toBe(`/field-visits/${SELLER}`);
    expect(calls("field_agent_sellers")[0]![1]).toEqual({
      p_limit: 25,
      p_after: null,
      p_query: null,
    });
  });

  it("shows the side-nav entry to a field agent and not the seller directory", async () => {
    serve();
    renderApp("/field-visits");
    await screen.findAllByText("Clay House");
    expect(screen.getAllByRole("link", { name: "Field visits" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "Sellers" })).toBeNull();
  });

  it("searches by name or city through the server", async () => {
    serve();
    const user = userEvent.setup();
    renderApp("/field-visits");
    await screen.findAllByText("Clay House");
    await user.type(screen.getByLabelText("Find a shop"), "kota");
    await waitFor(() =>
      expect(
        calls("field_agent_sellers").some((c) => (c[1] as { p_query: string }).p_query === "kota"),
      ).toBe(true),
    );
  });

  it("says so when no shop matches", async () => {
    serve({ field_agent_sellers: () => ({ items: [], next: null }) });
    renderApp("/field-visits");
    expect(await screen.findByText("There are no shops to visit yet.")).toBeTruthy();
  });

  it("shows a no-access message when the server refuses", async () => {
    serve({ field_agent_sellers: () => new Error("forbidden") });
    renderApp("/field-visits");
    expect(await screen.findByRole("link", { name: /dashboard/i })).toBeTruthy();
  });

  it("opens one shop: its name above the existing visit log and form", async () => {
    serve();
    renderApp(`/field-visits/${SELLER}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Clay House" })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Log a visit" })).toBeTruthy();
    expect(calls("admin_field_visits")[0]![1]).toEqual({ p_seller_id: SELLER });
    expect(screen.getByRole("link", { name: "All shops" }).getAttribute("href")).toBe(
      "/field-visits",
    );
  });

  it("says a shop is not on the list when the server does not know it", async () => {
    serve({ field_agent_seller: () => new Error("not_found") });
    renderApp(`/field-visits/${SELLER}`);
    expect(await screen.findByText(/not on your list/)).toBeTruthy();
  });
});
