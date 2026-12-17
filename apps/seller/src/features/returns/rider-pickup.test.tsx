import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapReturnsError } from "./errors";
import { riderPickupSchema } from "./schema";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56930000-0000-7000-8000-000000000001";
const RET = "a1930000-0000-7000-8000-000000000001";
const detail = {
  return_id: RET,
  short_code: "RA1930000",
  status: "pickup_scheduled",
  group: "in_progress",
  created_at: "2026-12-17T10:00:00Z",
  order_no: "KZ-3001",
  shipment_id: "5a000000-0000-7000-8000-000000000001",
  customer_choice: "pickup",
  can_answer: false,
  can_confirm_pickup: true,
  can_record_qc: false,
  code: { attempts_left: 5 },
  qc: null,
  refund: { state: "none" },
  lines: [
    {
      order_item_id: "i1",
      title: "Blue Pot",
      qty: 1,
      reason_code: "damaged",
      reason_kind: "fault",
    },
  ],
  events: [],
  photos: [],
};
type Handler = (a: Record<string, unknown>) => unknown;
function serve(h: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_seller_access")
      return { data: { seller_count: 1, agent_only: false }, error: null };
    if (name === "my_notifications")
      return { data: { items: [], next: null, unread_count: 0 }, error: null };
    const f = h[name];
    if (!f) return { data: null, error: { message: "unexpected rpc " + name } };
    const out = f((args ?? {}) as Record<string, unknown>);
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
});

describe("rider pickup panel", () => {
  it("maps the new server codes and reads the answer", () => {
    expect(mapReturnsError(new Error("return_pickup_off"))).toBe("riderOff");
    expect(mapReturnsError(new Error("attempts_used"))).toBe("riderAttemptsUsed");
    expect(mapReturnsError(new Error("mode_not_supported"))).toBe("riderMode");
    expect(
      riderPickupSchema.parse({ return_id: RET, attempts: 0, can_request: true, pickup: null })
        .can_request,
    ).toBe(true);
  });

  it("offers a rider pickup, asks for it once and shows the answer", async () => {
    let asked = 0;
    serve({
      seller_return_detail: () => detail,
      get_return_pickup: () =>
        asked
          ? {
              return_id: RET,
              attempts: 1,
              can_request: false,
              pickup: { status: "requested", can_cancel: true, cancel_requested: false },
            }
          : { return_id: RET, attempts: 0, can_request: true, pickup: null },
      request_return_pickup: () => {
        asked += 1;
        return { ok: true };
      },
    });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    await user.click(await screen.findByRole("button", { name: "Ask for a rider pickup" }));
    await waitFor(() => expect(calls("request_return_pickup")).toHaveLength(1));
    expect(await screen.findByText("Waiting for a rider to be booked")).toBeTruthy();
    expect(screen.getByText("Cancel the rider pickup")).toBeTruthy();
  });

  it("shows the rider and the link, and nothing at all when there is no rider option", async () => {
    serve({
      seller_return_detail: () => detail,
      get_return_pickup: () => ({
        return_id: RET,
        attempts: 1,
        can_request: false,
        pickup: {
          status: "delivered",
          rider_label: "Ravi",
          tracking_url: "https://example.test/r/1",
          can_cancel: false,
          cancel_requested: false,
        },
      }),
    });
    const { unmount } = renderApp(`/returns/${RET}`);
    expect(await screen.findByText(/Check it and enter the return code/)).toBeTruthy();
    expect(screen.getByText("Rider: Ravi")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Track the rider" }).getAttribute("href")).toBe(
      "https://example.test/r/1",
    );
    unmount();
    serve({
      seller_return_detail: () => detail,
      get_return_pickup: () => ({ return_id: RET, attempts: 0, can_request: false, pickup: null }),
    });
    renderApp(`/returns/${RET}`);
    await screen.findByText("Blue Pot", { exact: false });
    expect(screen.queryByText("Rider pickup")).toBeNull();
  });
});
