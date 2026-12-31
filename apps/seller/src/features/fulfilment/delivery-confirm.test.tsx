import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapFulfilmentError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

// jsdom cannot encode WebP: the compressor is replaced, the upload path is what is under test.
vi.mock("../products/product-image", async (orig) => ({
  ...(await orig<typeof import("../products/product-image")>()),
  compressProductImage: vi.fn(async () => new Blob(["webp"], { type: "image/webp" })),
}));

const SELLER = "56710000-0000-7000-8000-000000000001";
const SHIP = "6f1f5a38-0000-4000-8000-000000000071";
const detail = (status: string, mode: string) => ({
  shipment_id: SHIP,
  order_no: "KZ-DLV001",
  status,
  delivery_mode: mode,
  payment_method: "cod",
  cod_amount_paise: 40000,
  total_paise: 40000,
  placed_at: "2026-12-12T10:00:00Z",
  items: [{ title: "Blue Pot", qty: 1, unit_price_paise: 40000, line_total_paise: 40000 }],
});
const delivery = (over: Record<string, unknown> = {}) => ({
  code_kind: "delivery_otp",
  attempts_left: 5,
  locked_until: null,
  confirmed_at: null,
  confirmed_received_at: null,
  handed_to: null,
  gps_recorded: false,
  gps_accuracy_m: null,
  ...over,
});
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
  delivery: delivery(),
  timeline: [],
  ...over,
});

let STATUS = "out_for_delivery";
let MODE = "SELF";
type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "get_seller_order") return { data: detail(STATUS, MODE), error: null };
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

const geo = (ok: boolean) => {
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (success: (p: unknown) => void, fail: () => void) =>
        ok
          ? success({ coords: { latitude: 26.9124, longitude: 75.7873, accuracy: 12.4 } })
          : fail(),
    },
  });
};

beforeEach(() => {
  STATUS = "out_for_delivery";
  MODE = "SELF";
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  geo(true);
});

describe("delivery errors", () => {
  it("maps the new server code", () => {
    expect(mapFulfilmentError(new Error("code_not_issued"))).toBe("codeNotIssued");
  });
});

describe("delivery confirmation", () => {
  it("rejects a code that is not six digits without calling the server", async () => {
    serve({ seller_shipment_actions: () => actions() });
    const user = userEvent.setup();
    renderApp(`/orders/${SHIP}`);
    await user.type(await screen.findByLabelText(/Delivery code/), "123");
    await user.click(screen.getByRole("button", { name: "Confirm delivery" }));
    expect(await screen.findByText("Enter the 6 digits.")).toBeTruthy();
    expect(calls("seller_confirm_delivery")).toHaveLength(0);
  });

  it("sends the code, the position and who received it", async () => {
    STATUS = "delivered";
    serve({
      seller_shipment_actions: () => actions(),
      seller_confirm_delivery: () => ({
        ok: true,
        shipment: actions({
          status: "delivered",
          next: [],
          delivery: delivery({
            confirmed_at: "2026-12-12T11:00:00Z",
            handed_to: "Ramesh",
            gps_recorded: true,
          }),
        }),
      }),
    });
    const user = userEvent.setup();
    renderApp(`/orders/${SHIP}`);
    await user.type(await screen.findByLabelText(/Delivery code/), "123456");
    await user.type(screen.getByLabelText(/Received by/), "Ramesh");
    await user.click(screen.getByRole("button", { name: "Confirm delivery" }));
    await waitFor(() => expect(calls("seller_confirm_delivery")).toHaveLength(1));
    expect(calls("seller_confirm_delivery")[0]![1]).toMatchObject({
      p_shipment_id: SHIP,
      p_code: "123456",
      p_gps: { lat: 26.9124, lng: 75.7873, accuracy_m: 12 },
      p_handed_to: "Ramesh",
    });
    expect(await screen.findByText(/Confirmed on/)).toBeTruthy();
    expect(screen.getByText("Received by: Ramesh")).toBeTruthy();
    expect(screen.getByText("Your location was recorded with the confirmation.")).toBeTruthy();
  });

  it("uploads the delivery photo to the private bucket and sends its path with the code", async () => {
    STATUS = "delivered";
    const upload = vi.fn(async (path: string, _b?: Blob, _o?: unknown) => ({
      data: { path },
      error: null,
    }));
    supabaseMock.storage.from.mockReturnValue({ upload } as never);
    serve({
      seller_shipment_actions: () => actions(),
      seller_confirm_delivery: () => ({
        ok: true,
        shipment: actions({
          status: "delivered",
          next: [],
          delivery: delivery({ confirmed_at: "2026-12-12T11:00:00Z", has_photo: true }),
        }),
      }),
    });
    const user = userEvent.setup();
    renderApp(`/orders/${SHIP}`);
    await user.type(await screen.findByLabelText(/Delivery code/), "123456");
    await user.upload(
      screen.getByLabelText(/Delivery photo/).parentElement!.querySelector("input[type=file]")!,
      new File(["x"], "door.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Confirm delivery" }));
    await waitFor(() => expect(calls("seller_confirm_delivery")).toHaveLength(1));
    expect(supabaseMock.storage.from).toHaveBeenCalledWith("delivery-proof");
    const path = String(upload.mock.calls[0]![0]);
    expect(path).toMatch(new RegExp(`^sellers/${SELLER}/shipments/${SHIP}/[0-9a-f-]{36}\\.webp$`));
    expect(calls("seller_confirm_delivery")[0]![1]).toMatchObject({ p_photo_path: path });
    expect(await screen.findByText("A delivery photo is saved.")).toBeTruthy();
  });

  it("sends no photo path when none was chosen", async () => {
    STATUS = "delivered";
    serve({
      seller_shipment_actions: () => actions(),
      seller_confirm_delivery: () => ({
        ok: true,
        shipment: actions({
          status: "delivered",
          next: [],
          delivery: delivery({ confirmed_at: "2026-12-12T11:00:00Z" }),
        }),
      }),
    });
    const user = userEvent.setup();
    renderApp(`/orders/${SHIP}`);
    await user.type(await screen.findByLabelText(/Delivery code/), "123456");
    await user.click(screen.getByRole("button", { name: "Confirm delivery" }));
    await waitFor(() => expect(calls("seller_confirm_delivery")).toHaveLength(1));
    expect(calls("seller_confirm_delivery")[0]![1]).toMatchObject({ p_photo_path: null });
    expect(await screen.findByText("No delivery photo.")).toBeTruthy();
  });

  it("still delivers when the location cannot be read, and says so", async () => {
    geo(false);
    serve({
      seller_shipment_actions: () => actions(),
      seller_confirm_delivery: () => ({
        ok: true,
        shipment: actions({
          status: "delivered",
          next: [],
          delivery: delivery({ confirmed_at: "2026-12-12T11:00:00Z" }),
        }),
      }),
    });
    const user = userEvent.setup();
    renderApp(`/orders/${SHIP}`);
    await user.type(await screen.findByLabelText(/Delivery code/), "123456");
    await user.click(screen.getByRole("button", { name: "Confirm delivery" }));
    await waitFor(() => expect(calls("seller_confirm_delivery")).toHaveLength(1));
    expect(calls("seller_confirm_delivery")[0]![1]).toMatchObject({ p_gps: null });
  });

  it("shows the tries left after a wrong code", async () => {
    serve({
      seller_shipment_actions: () => actions(),
      seller_confirm_delivery: () => ({
        ok: false,
        error: "code_invalid",
        attempts_left: 3,
        locked_until: null,
      }),
    });
    const user = userEvent.setup();
    renderApp(`/orders/${SHIP}`);
    await user.type(await screen.findByLabelText(/Delivery code/), "000000");
    await user.click(screen.getByRole("button", { name: "Confirm delivery" }));
    expect(await screen.findByText("That code is not right. 3 tries left.")).toBeTruthy();
  });

  it("says when too many wrong codes locked the step", async () => {
    serve({
      seller_shipment_actions: () => actions(),
      seller_confirm_delivery: () => ({
        ok: false,
        error: "code_locked",
        attempts_left: 0,
        locked_until: "2026-12-12T12:00:00Z",
      }),
    });
    const user = userEvent.setup();
    renderApp(`/orders/${SHIP}`);
    await user.type(await screen.findByLabelText(/Delivery code/), "000000");
    await user.click(screen.getByRole("button", { name: "Confirm delivery" }));
    expect(await screen.findByText(/Too many wrong codes/)).toBeTruthy();
  });

  it("uses pickup wording for a PICKUP shipment and no received-by field", async () => {
    MODE = "PICKUP";
    STATUS = "ready_for_pickup";
    serve({
      seller_shipment_actions: () =>
        actions({
          status: "ready_for_pickup",
          delivery_mode: "PICKUP",
          delivery: delivery({ code_kind: "pickup_code" }),
          next: ["confirm_delivery"],
        }),
    });
    renderApp(`/orders/${SHIP}`);
    expect(await screen.findByLabelText(/Pickup code/)).toBeTruthy();
    expect(screen.queryByLabelText(/Received by/)).toBeNull();
    expect(screen.getByRole("button", { name: "Confirm pickup" })).toBeTruthy();
  });

  it("reports a failed attempt with a reason, and offers a retry afterwards", async () => {
    STATUS = "delivery_failed";
    serve({
      seller_shipment_actions: () => actions(),
      seller_report_delivery_failed: () =>
        actions({ status: "delivery_failed", next: ["retry_delivery"], delivery: delivery() }),
      seller_retry_delivery: () => actions(),
    });
    const user = userEvent.setup();
    renderApp(`/orders/${SHIP}`);
    await user.click(await screen.findByRole("button", { name: "Could not deliver" }));
    await user.click(screen.getByRole("button", { name: "Save failed delivery" }));
    expect(await screen.findByText(/Write a few words/)).toBeTruthy();
    expect(calls("seller_report_delivery_failed")).toHaveLength(0);
    await user.selectOptions(
      screen.getByLabelText(/Why could you not deliver/),
      "Customer tried it at the door and did not keep it",
    );
    await user.type(screen.getByLabelText(/What happened/), "Customer tried the shoes");
    await user.click(screen.getByRole("button", { name: "Save failed delivery" }));
    await waitFor(() => expect(calls("seller_report_delivery_failed")).toHaveLength(1));
    expect(calls("seller_report_delivery_failed")[0]![1]).toEqual({
      p_shipment_id: SHIP,
      p_reason: "Customer tried the shoes",
      p_kind: "tried_rejected",
    });
    await user.click(await screen.findByRole("button", { name: "Try delivery again" }));
    await waitFor(() => expect(calls("seller_retry_delivery")).toHaveLength(1));
  });

  it("explains a server error without raw text", async () => {
    serve({
      seller_shipment_actions: () => actions(),
      seller_confirm_delivery: () => new Error("code_not_issued"),
    });
    const user = userEvent.setup();
    renderApp(`/orders/${SHIP}`);
    await user.type(await screen.findByLabelText(/Delivery code/), "123456");
    await user.click(screen.getByRole("button", { name: "Confirm delivery" }));
    expect(await screen.findByText(/No delivery code exists/)).toBeTruthy();
  });
});
