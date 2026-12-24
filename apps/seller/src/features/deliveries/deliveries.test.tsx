import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { orderDrops } from "./model";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56710000-0000-7000-8000-000000000001";
const SHIP = "6f1f5a38-0000-4000-8000-000000000081";

const row = (over: Record<string, unknown>) => ({
  shipment_id: SHIP,
  order_no: "KZ-1",
  status: "out_for_delivery",
  delivery_mode: "SELF",
  payment_method: "cod" as const,
  cod_amount_paise: 49900,
  total_paise: null,
  item_count: 2,
  placed_at: "2026-12-12T10:00:00Z",
  ...over,
});
const page = (items: unknown[]) => ({ total: items.length, limit: 20, offset: 0, items });
const actions = (over: Record<string, unknown> = {}) => ({
  shipment_id: SHIP,
  status: "out_for_delivery",
  delivery_mode: "SELF",
  is_made_to_order: false,
  has_pack_proof: true,
  pack_proof_path: null,
  next: ["confirm_delivery", "report_delivery_failed"],
  dispatch_supported: true,
  has_invoice: false,
  timeline: [],
  delivery: {
    code_kind: "delivery_otp",
    attempts_left: 5,
    locked_until: null,
    confirmed_at: null,
    confirmed_received_at: null,
    handed_to: null,
    gps_recorded: false,
    gps_accuracy_m: null,
  },
  ...over,
});
const detail = {
  shipment_id: SHIP,
  order_no: "KZ-1",
  status: "out_for_delivery",
  delivery_mode: "SELF",
  payment_method: "cod",
  cod_amount_paise: 49900,
  placed_at: "2026-12-12T10:00:00Z",
  items: [{ title: "Blue Pot", qty: 1 }],
};

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_notifications")
      return { data: { items: [], next: null, unread_count: 0 }, error: null };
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
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition: (_ok: unknown, fail: () => void) => fail() },
  });
});

describe("drop order", () => {
  it("keeps only the shop's own drops, oldest first", () => {
    const out = orderDrops([
      row({ order_no: "B", placed_at: "2026-12-12T12:00:00Z" }),
      row({ order_no: "R", delivery_mode: "HYPERLOCAL" }),
      row({ order_no: "A", placed_at: "2026-12-12T09:00:00Z" }),
      row({ order_no: "N", delivery_mode: null }),
    ]);
    expect(out.map((o) => o.order_no)).toEqual(["A", "N", "B"]);
  });
});

describe("delivery mode list", () => {
  it("groups the drops, on the way first, in the outdoor theme with the sync strip", async () => {
    serve({
      seller_orders: (a) =>
        a.p_status === "out_for_delivery"
          ? page([row({})])
          : a.p_status === "packed"
            ? page([row({ shipment_id: "p1", order_no: "KZ-2", status: "packed" })])
            : page([]),
    });
    renderApp("/deliveries");
    const onTheWay = await screen.findByRole("heading", { name: "On the way (1)" });
    const packed = await screen.findByRole("heading", { name: "Packed, ready to go out (1)" });
    expect(
      onTheWay.compareDocumentPosition(packed) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Deliver order KZ-1" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Take out order KZ-2" })).toBeTruthy();
    expect(screen.getAllByText("Collect ₹499 in cash")).toHaveLength(2);
    expect(document.querySelector("main.theme-outdoor")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sync now" })).toBeTruthy();
  });

  it("says when there is nothing to deliver", async () => {
    serve({ seller_orders: () => page([]) });
    renderApp("/deliveries");
    expect(await screen.findByText("No deliveries right now")).toBeTruthy();
  });

  it("shows a group's failed read with Try again, never an empty list", async () => {
    serve({
      seller_orders: (a) => (a.p_status === "out_for_delivery" ? new Error("boom") : page([])),
    });
    renderApp("/deliveries");
    expect(
      await screen.findByRole(
        "heading",
        { name: "Could not load the deliveries on the way" },
        // the list read retries once before it shows the error
        { timeout: 5000 },
      ),
    ).toBeTruthy();
    expect(screen.queryByText("No deliveries right now")).toBeNull();
  });
});

describe("one drop", () => {
  it("types the code on the pad and confirms with the 56 px button", async () => {
    serve({
      get_seller_order: () => detail,
      seller_shipment_actions: () => actions(),
      seller_confirm_delivery: () => ({
        ok: true,
        shipment: actions({
          status: "delivered",
          next: [],
          delivery: { ...actions().delivery, confirmed_at: "2026-12-12T11:00:00Z" },
        }),
      }),
    });
    const user = userEvent.setup();
    renderApp(`/deliveries/${SHIP}`);
    const pad = await screen.findByLabelText(/Delivery code/);
    for (const k of ["1", "2", "3", "4", "5", "6"])
      await user.click(screen.getByRole("button", { name: k }));
    expect((pad as HTMLInputElement).value).toBe("123456");
    const confirm = screen.getByRole("button", { name: "Confirm delivery" });
    expect(confirm.className).toContain("h-14");
    await user.click(confirm);
    await waitFor(() => expect(calls("seller_confirm_delivery")).toHaveLength(1));
    expect(calls("seller_confirm_delivery")[0]![1]).toMatchObject({ p_code: "123456" });
    expect(await screen.findByText("Confirmed on", { exact: false })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Back to deliveries" })).toHaveLength(2);
  });

  it("puts a wrong code under the pad with the tries left, and empties the pad", async () => {
    serve({
      get_seller_order: () => detail,
      seller_shipment_actions: () => actions(),
      seller_confirm_delivery: () => ({ ok: false, error: "code_invalid", attempts_left: 1 }),
    });
    const user = userEvent.setup();
    renderApp(`/deliveries/${SHIP}`);
    await screen.findByLabelText(/Delivery code/);
    for (const k of ["9", "9", "9", "9", "9", "9"])
      await user.click(screen.getByRole("button", { name: k }));
    await user.click(screen.getByRole("button", { name: "Confirm delivery" }));
    expect(await screen.findByText("That code is not right. 1 try left.")).toBeTruthy();
    expect((screen.getByLabelText(/Delivery code/) as HTMLInputElement).value).toBe("");
  });

  it("swaps the pad for the reason form when the delivery cannot be made", async () => {
    serve({
      get_seller_order: () => detail,
      seller_shipment_actions: () => actions(),
      seller_report_delivery_failed: () => actions({ status: "delivery_failed", next: [] }),
    });
    const user = userEvent.setup();
    renderApp(`/deliveries/${SHIP}`);
    await user.click(await screen.findByRole("button", { name: "Could not deliver" }));
    expect(screen.queryByRole("button", { name: "Confirm delivery" })).toBeNull();
    await user.type(screen.getByLabelText(/What happened/), "Door locked");
    await user.click(screen.getByRole("button", { name: "Save failed delivery" }));
    await waitFor(() => expect(calls("seller_report_delivery_failed")).toHaveLength(1));
  });

  it("offers Out for delivery on a packed parcel", async () => {
    serve({
      get_seller_order: () => ({ ...detail, status: "packed" }),
      seller_shipment_actions: () => actions({ status: "packed", next: ["dispatch"] }),
      seller_dispatch: () => actions(),
    });
    const user = userEvent.setup();
    renderApp(`/deliveries/${SHIP}`);
    const main = await screen.findByRole("main");
    await user.click(await within(main).findByRole("button", { name: "Out for delivery" }));
    await waitFor(() => expect(calls("seller_dispatch")).toHaveLength(1));
  });

  it("says when the drop does not exist, with a way back", async () => {
    serve({
      get_seller_order: () => new Error("not_found"),
      seller_shipment_actions: () => new Error("not_found"),
    });
    renderApp(`/deliveries/${SHIP}`);
    expect(
      await screen.findByRole("heading", { level: 1, name: "This delivery was not found" }),
    ).toBeTruthy();
  });
});
