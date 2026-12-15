import { screen, waitFor } from "@testing-library/react";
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

const item = (n: number, over: Record<string, unknown> = {}) => ({
  seller_id: `b6111000-0000-7000-8000-0000000000a${n}`,
  display_name: `Shop ${n}`,
  slug: `shop-${n}`,
  city: "Jaipur",
  tax_segment: "A",
  status: "approved",
  created_at: `2026-12-0${n}T10:00:00Z`,
  verified_maker: false,
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
  items,
  next: null,
  total: items.length,
  total_capped: false,
  ...over,
});

type Reply = Promise<{ data: unknown; error: unknown }>;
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
const ok = (data: unknown) => async () => ({ data, error: null });

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
});

describe("Sellers directory", () => {
  it("lists real sellers with the maker badge, city and the total", async () => {
    serve({
      admin_sellers_list: ok(
        page([item(1), item(2, { verified_maker: true, city: null, status: "on_hold" })]),
      ),
    });
    renderApp("/sellers");
    expect((await screen.findAllByText("Shop 1")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Verified Maker").length).toBeGreaterThan(0);
    expect(screen.getByText("Showing 2 of 2")).toBeTruthy();
    expect(calls("admin_sellers_list")[0]).toMatchObject({
      p_q: null,
      p_status: null,
      p_segment: null,
      p_sort: "newest",
      p_limit: 25,
      p_after: null,
    });
  });

  it("shows no mock element: no commission override, GST alert or Success console tab", async () => {
    serve({ admin_sellers_list: ok(page([item(1)])) });
    renderApp("/sellers");
    await screen.findAllByText("Shop 1");
    expect(screen.queryByText(/commission/i)).toBeNull();
    expect(screen.queryByText(/GST threshold/i)).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByText(/Mock data/i)).toBeNull();
  });

  it("sends the filters from the URL to the RPC", async () => {
    serve({ admin_sellers_list: ok(page([])) });
    renderApp("/sellers?q=Rangoli&status=on_hold&segment=C&sort=name");
    expect(await screen.findByText("No sellers match these filters.")).toBeTruthy();
    expect(calls("admin_sellers_list")[0]).toMatchObject({
      p_q: "Rangoli",
      p_status: "on_hold",
      p_segment: "C",
      p_sort: "name",
    });
  });

  it("filters by status and segment through the pills and searches through the form", async () => {
    const user = userEvent.setup();
    serve({ admin_sellers_list: ok(page([item(1)])) });
    const { router } = renderApp("/sellers");
    await screen.findAllByText("Shop 1");
    await user.click(screen.getByRole("link", { name: "Suspended" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ status: "suspended" }));
    await user.click(screen.getByRole("link", { name: "Segment B" }));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ status: "suspended", segment: "B" }),
    );
    await user.type(screen.getByLabelText("Search sellers"), "Pottery");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        q: "Pottery",
        status: "suspended",
        segment: "B",
      }),
    );
    await waitFor(() =>
      expect(calls("admin_sellers_list").at(-1)).toMatchObject({ p_q: "Pottery" }),
    );
  });

  it("loads the next page with the cursor the server gave", async () => {
    const user = userEvent.setup();
    const cursor = { k: "2026-12-01T10:00:00Z", id: "b6111000-0000-7000-8000-0000000000a1" };
    serve({
      admin_sellers_list: async (args) =>
        args.p_after === null
          ? { data: page([item(1)], { next: cursor, total: 2 }), error: null }
          : { data: page([item(2)], { total: 2 }), error: null },
    });
    renderApp("/sellers");
    await screen.findAllByText("Shop 1");
    expect(screen.getByText("Showing 1 of 2")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect((await screen.findAllByText("Shop 2")).length).toBeGreaterThan(0);
    expect(calls("admin_sellers_list")[1]).toMatchObject({ p_after: cursor });
    expect(screen.getByText("Showing 2 of 2")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("says when the total is capped", async () => {
    serve({ admin_sellers_list: ok(page([item(1)], { total: 1000, total_capped: true })) });
    renderApp("/sellers");
    expect(await screen.findByText("Showing 1 of more than 1000")).toBeTruthy();
  });

  it("does not read a forbidden load as an empty directory", async () => {
    serve({ admin_sellers_list: async () => ({ data: null, error: { message: "forbidden" } }) });
    renderApp("/sellers");
    expect(
      await screen.findByText("You do not have access to the sellers directory."),
    ).toBeTruthy();
    expect(screen.queryByText("No sellers match these filters.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("offers a retry after a failed load", async () => {
    const user = userEvent.setup();
    let n = 0;
    serve({
      admin_sellers_list: async () =>
        ++n <= 2
          ? { data: null, error: { message: "boom" } }
          : { data: page([item(1)]), error: null },
    });
    renderApp("/sellers");
    expect(await screen.findByText("Could not load sellers.", {}, { timeout: 4000 })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findAllByText("Shop 1")).length).toBeGreaterThan(0);
  });

  it("links each seller to its detail page", async () => {
    serve({ admin_sellers_list: ok(page([item(1)])) });
    renderApp("/sellers");
    const link = (await screen.findAllByRole("link", { name: "Shop 1" }))[0]!;
    expect(link.getAttribute("href")).toBe("/sellers/b6111000-0000-7000-8000-0000000000a1");
  });
});
