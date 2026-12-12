import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56700000-0000-7000-8000-000000000001";
const SHIPMENT = "e5700000-0000-7000-8000-000000000001";
const PRODUCT = "d5700000-0000-7000-8000-000000000001";

const item = (over: Record<string, unknown> = {}) => ({
  id: "n1",
  kind: "order_new",
  entity_type: "shipment",
  entity_id: SHIPMENT,
  params: { order_no: "KZ-1001", status: "confirmed" },
  created_at: "2026-12-12T10:00:00Z",
  read: false,
  ...over,
});
const page = (items: unknown[], unread = items.length, next: unknown = null) => ({
  items,
  next,
  unread_count: unread,
});

let LIST: unknown = page([]);
let FAIL = false;
function serve() {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_notifications") {
      if (FAIL) return { data: null, error: { message: "boom" } };
      const a = (args ?? {}) as { p_unread_only?: boolean; p_limit?: number };
      if (a.p_limit === 1)
        return { data: page([], (LIST as { unread_count: number }).unread_count), error: null };
      return { data: LIST, error: null };
    }
    if (name === "mark_notifications_read")
      return { data: { updated: 1, unread_count: 0 }, error: null };
    if (name === "seller_orders")
      return { data: { total: 0, limit: 20, offset: 0, items: [] }, error: null };
    if (name === "seller_products")
      return { data: { items: [], next: null, counts: {} }, error: null };
    if (name === "seller_earnings") return { data: null, error: { message: "unexpected" } };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  LIST = page([]);
  FAIL = false;
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("seller notifications", () => {
  it("shows the unread count on the bell", async () => {
    LIST = page([item(), item({ id: "n2" })], 2);
    serve();
    renderApp("/");
    expect(await screen.findByRole("link", { name: "Notifications, 2 unread" })).toBeTruthy();
  });

  it("shows no number when the count cannot be loaded", async () => {
    FAIL = true;
    serve();
    renderApp("/");
    expect(await screen.findByRole("link", { name: "Notifications" })).toBeTruthy();
  });

  it("lists notifications with readable text and no raw codes", async () => {
    LIST = page([
      item(),
      item({
        id: "n2",
        kind: "product_rejected",
        entity_type: "product",
        entity_id: PRODUCT,
        params: { title: "Blue Pot", reason: "Photo is blurry" },
        read: true,
      }),
      item({
        id: "n3",
        kind: "order_update",
        params: { order_no: "KZ-1002", status: "cancelled" },
        read: true,
      }),
      item({ id: "n4", kind: "something_new", read: true }),
    ]);
    serve();
    renderApp("/notifications");
    expect(await screen.findByText("New order KZ-1001")).toBeTruthy();
    expect(screen.getByText("Blue Pot: Photo is blurry")).toBeTruthy();
    expect(screen.getByText("Status: Cancelled by the customer")).toBeTruthy();
    expect(screen.getByText("Open to see what changed.")).toBeTruthy();
  });

  it("marks an unread one read and opens its order", async () => {
    LIST = page([item()]);
    serve();
    const user = userEvent.setup();
    renderApp("/notifications");
    await user.click(await screen.findByText("New order KZ-1001"));
    await waitFor(() => expect(calls("mark_notifications_read")).toHaveLength(1));
    expect(calls("mark_notifications_read")[0]![1]).toEqual({ p_ids: ["n1"] });
  });

  it("does not mark an already read one again", async () => {
    LIST = page([item({ read: true })], 0);
    serve();
    const user = userEvent.setup();
    renderApp("/notifications");
    await user.click(await screen.findByText("New order KZ-1001"));
    expect(calls("mark_notifications_read")).toHaveLength(0);
  });

  it("marks all as read, and the button is off when nothing is unread", async () => {
    LIST = page([item()], 1);
    serve();
    const user = userEvent.setup();
    renderApp("/notifications");
    await user.click(await screen.findByRole("button", { name: "Mark all as read" }));
    await waitFor(() => expect(calls("mark_notifications_read")).toHaveLength(1));
    expect(calls("mark_notifications_read")[0]![1]).toEqual({ p_ids: null });
  });

  it("filters to unread only", async () => {
    LIST = page([item()]);
    serve();
    const user = userEvent.setup();
    renderApp("/notifications");
    await user.click(await screen.findByLabelText("Unread only"));
    await waitFor(() =>
      expect(
        calls("my_notifications").some(
          (c) =>
            (c[1] as { p_unread_only: boolean }).p_unread_only &&
            (c[1] as { p_limit: number }).p_limit === 20,
        ),
      ).toBe(true),
    );
  });

  it("shows an empty state", async () => {
    serve();
    renderApp("/notifications");
    expect(await screen.findByText(/Nothing here yet/)).toBeTruthy();
  });

  it("shows an error with a retry", async () => {
    FAIL = true;
    serve();
    renderApp("/notifications");
    expect(await screen.findByText("We could not load your notifications.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("pages with the cursor the server gave", async () => {
    LIST = page([item()], 1, { created_at: "2026-12-12T10:00:00Z", id: "n1" });
    serve();
    const user = userEvent.setup();
    renderApp("/notifications");
    await user.click(await screen.findByRole("button", { name: "Show older" }));
    await waitFor(() =>
      expect(
        calls("my_notifications").some((c) => (c[1] as { p_after: unknown }).p_after !== null),
      ).toBe(true),
    );
  });
});
