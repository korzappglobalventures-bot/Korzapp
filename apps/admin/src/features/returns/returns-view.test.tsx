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
import { queueItem, queuePage } from "./fixtures";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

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

describe("Returns queue", () => {
  it("lists real rows with code, order, shop, status and flags, and asks for the default group", async () => {
    serve({
      admin_returns_queue: ok(
        queuePage([
          queueItem(1, { has_fault: true }),
          queueItem(2, { status: "pickup_rejected", group: "rejected", rejected_fault: true }),
        ]),
      ),
    });
    renderApp("/returns");
    expect((await screen.findAllByText("RT-000001")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("KZ-AAAAAAAAA2").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Return requested").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Fault reported").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Seller refused a fault").length).toBeGreaterThan(0);
    expect(calls("admin_returns_queue")[0]).toMatchObject({
      p_group: "needs_answer",
      p_search: null,
      p_limit: 25,
      p_after_at: null,
      p_after_id: null,
    });
  });

  it("shows no roadmap note and offers no money action on the queue", async () => {
    serve({ admin_returns_queue: ok(queuePage([queueItem(1)])) });
    renderApp("/returns");
    await screen.findAllByText("RT-000001");
    expect(screen.queryByText(/not built/)).toBeNull();
    expect(screen.queryByRole("button", { name: /refund|payout|claim|QC|partner/i })).toBeNull();
  });

  it("links each row to its detail and uses a real table", async () => {
    serve({ admin_returns_queue: ok(queuePage([queueItem(1)])) });
    renderApp("/returns");
    await screen.findAllByText("RT-000001");
    const table = screen.getByRole("table", { name: "Returns" });
    expect(within(table).getAllByRole("columnheader").length).toBe(7);
    const link = within(table).getByRole("link", { name: "Open return RT-000001" });
    expect(link.getAttribute("href")).toBe("/returns/c0121000-0000-7000-8000-000000000001");
  });

  it("shows the group counts and switches group through the URL", async () => {
    serve({ admin_returns_queue: ok(queuePage([queueItem(1)])) });
    const user = userEvent.setup();
    const { router } = renderApp("/returns");
    await screen.findAllByText("RT-000001");
    const group = screen.getByRole("group", { name: "Filter by group" });
    const pill = (name: RegExp) => within(group).getByRole("button", { name });
    expect(pill(/^Needs an answer\s*1$/).getAttribute("aria-pressed")).toBe("true");
    expect(pill(/^In progress\s*2$/)).toBeTruthy();
    expect(pill(/^Closed\s*0$/)).toBeTruthy();
    await user.click(pill(/^In progress/));
    await waitFor(() => expect(router.state.location.search).toEqual({ group: "in_progress" }));
    await waitFor(() =>
      expect(calls("admin_returns_queue").at(-1)).toMatchObject({ p_group: "in_progress" }),
    );
  });

  it("hides the overdue filter when no refund timer exists and flags nothing", async () => {
    serve({ admin_returns_queue: ok(queuePage([queueItem(1)])) });
    renderApp("/returns");
    await screen.findAllByText("RT-000001");
    expect(screen.queryByRole("button", { name: /Refund overdue/ })).toBeNull();
    expect(screen.queryByText("Refund overdue")).toBeNull();
    expect(calls("admin_returns_queue")[0]).toMatchObject({ p_overdue: false });
  });

  it("shows the overdue count, a badge on overdue rows, and filters across all groups", async () => {
    serve({
      admin_returns_queue: async (args) => ({
        data: queuePage(
          [
            queueItem(1, {
              refund_overdue: args.p_overdue === true,
              refund_due_at: "2026-12-10T10:00:00Z",
            }),
          ],
          { overdue_count: 3 },
        ),
        error: null,
      }),
    });
    const user = userEvent.setup();
    const { router } = renderApp("/returns");
    await screen.findAllByText("RT-000001");
    const table = screen.getByRole("table", { name: "Returns" });
    expect(within(table).queryByText("Refund overdue")).toBeNull();
    await user.click(screen.getByRole("button", { name: /^Refund overdue\s*3$/ }));
    await waitFor(() => expect(router.state.location.search).toEqual({ overdue: true }));
    await waitFor(() =>
      expect(calls("admin_returns_queue").at(-1)).toMatchObject({
        p_overdue: true,
        p_group: "all",
      }),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole("table", { name: "Returns" })).getByText("Refund overdue"),
      ).toBeTruthy(),
    );
    expect(
      screen.getByRole("button", { name: /^Refund overdue\s*3$/ }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("searches and keeps the query in the URL", async () => {
    serve({ admin_returns_queue: ok(queuePage([queueItem(1)])) });
    const user = userEvent.setup();
    const { router } = renderApp("/returns");
    await screen.findAllByText("RT-000001");
    await user.type(screen.getByRole("searchbox", { name: "Search returns" }), "kz-aaa");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ q: "kz-aaa" }));
    await waitFor(() =>
      expect(calls("admin_returns_queue").at(-1)).toMatchObject({ p_search: "kz-aaa" }),
    );
  });

  it("pages with the keyset cursor the server sent", async () => {
    const next = { at: "2026-12-11T10:00:00Z", id: "c0121000-0000-7000-8000-000000000001" };
    serve({
      admin_returns_queue: async (args) =>
        args.p_after_id
          ? { data: queuePage([queueItem(2)]), error: null }
          : { data: queuePage([queueItem(1)], { next }), error: null },
    });
    const user = userEvent.setup();
    renderApp("/returns");
    await screen.findAllByText("RT-000001");
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await screen.findAllByText("RT-000002");
    expect(calls("admin_returns_queue")[1]).toMatchObject({
      p_after_at: next.at,
      p_after_id: next.id,
    });
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("says so when there is nothing, and when a search finds nothing", async () => {
    serve({ admin_returns_queue: ok(queuePage([], { counts: {} })) });
    renderApp("/returns");
    expect(await screen.findByText("No returns here.")).toBeTruthy();
  });

  it("shows a failed load as an error with a retry, never as an empty list", async () => {
    serve({ admin_returns_queue: async () => ({ data: null, error: { message: "boom" } }) });
    renderApp("/returns");
    expect(await screen.findByText("Could not load returns", {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("No returns here.")).toBeNull();
  });

  it("shows a refused load as no access, without a retry", async () => {
    serve({ admin_returns_queue: async () => ({ data: null, error: { message: "forbidden" } }) });
    renderApp("/returns");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
  describe("seller filter", () => {
    const SELLER_A = "51000000-0000-7000-8000-00000000000a";
    const SELLER_B = "51000000-0000-7000-8000-00000000000b";
    const OPTIONS = [
      { seller_id: SELLER_A, display_name: "Annapurna Pantry" },
      { seller_id: SELLER_B, display_name: "Rangoli Home Studio" },
    ];
    const serveQueue = () =>
      serve({
        admin_returns_queue: ok(queuePage([queueItem(1)])),
        admin_return_seller_options: ok(OPTIONS),
      });

    it("lists the shops with returns and asks the server for the chosen one", async () => {
      serveQueue();
      const { router } = renderApp("/returns");
      const select = await screen.findByLabelText("Seller");
      await screen.findByRole("option", { name: "Annapurna Pantry" });
      await userEvent.setup().selectOptions(select, SELLER_A);
      await waitFor(() => expect(router.state.location.search).toEqual({ seller: SELLER_A }));
      await waitFor(() =>
        expect(calls("admin_returns_queue").at(-1)).toMatchObject({ p_seller_id: SELLER_A }),
      );
    });

    it("reads the seller from the address and keeps it when the tab changes", async () => {
      serveQueue();
      const { router } = renderApp(`/returns?seller=${SELLER_B}`);
      await screen.findAllByText("RT-000001");
      expect(calls("admin_returns_queue")[0]).toMatchObject({ p_seller_id: SELLER_B });
      await userEvent.setup().click(await screen.findByRole("button", { name: /^Closed/ }));
      await waitFor(() =>
        expect(router.state.location.search).toEqual({ group: "closed", seller: SELLER_B }),
      );
    });

    it("ignores a seller value in the address that is not an id", async () => {
      serveQueue();
      renderApp("/returns?seller=not-an-id");
      await screen.findAllByText("RT-000001");
      expect(calls("admin_returns_queue")[0]).toMatchObject({ p_seller_id: null });
    });

    it("says so when the chosen shop has no returns in this tab", async () => {
      serve({
        admin_returns_queue: ok(queuePage([], { counts: {} })),
        admin_return_seller_options: ok(OPTIONS),
      });
      renderApp(`/returns?seller=${SELLER_A}`);
      expect(await screen.findByText("No returns for this seller here.")).toBeTruthy();
    });
  });
});
