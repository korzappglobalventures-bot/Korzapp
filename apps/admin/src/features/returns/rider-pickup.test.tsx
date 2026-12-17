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
import { RID, detail } from "./fixtures";
import { mapRiderPickupError } from "./rider-pickup-api";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

type Reply = { data: unknown; error: unknown };
function serve(handlers: Record<string, (args: Record<string, unknown>) => unknown>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    const h = handlers[name];
    if (!h) return { data: null, error: { message: "unexpected rpc " + name } };
    const out = h((args ?? {}) as Record<string, unknown>);
    return (
      out && typeof out === "object" && "error" in (out as object)
        ? out
        : { data: out, error: null }
    ) as Reply;
  });
}
const calls = (name: string) =>
  supabaseMock.rpc.mock.calls
    .filter((c) => c[0] === name)
    .map((c) => c[1] as Record<string, unknown>);

const attempt = (over: Record<string, unknown> = {}) => ({
  attempt: 1,
  status: "assigned",
  provider: "mock",
  failure_code: null,
  rider_label: "Ravi",
  fare_paise: 5000,
  final_fare_paise: null,
  cancel_requested: false,
  cancel_reason: null,
  created_at: "2026-12-17T10:00:00Z",
  updated_at: "2026-12-17T10:05:00Z",
  ...over,
});
const pickupDetail = (over: Record<string, unknown> = {}) => ({
  return_id: RID,
  money_visible: true,
  summary: {
    attempts: 1,
    can_request: false,
    pickup: {
      status: "assigned",
      tracking_url: "https://example.test/r/1",
      rider_label: "Ravi",
      can_cancel: true,
      cancel_requested: false,
    },
  },
  attempts: [attempt()],
  ...over,
});
const hl = () => detail({ delivery_mode: "HYPERLOCAL", status: "pickup_scheduled" });

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
});

const open = async () => {
  renderApp(`/returns/${RID}`);
  await screen.findByText("Brass lamp");
};

describe("Rider pickup on a return (staff)", () => {
  it("shows the attempt, the rider first name, the recorded charge and the tracking link", async () => {
    serve({ admin_return_detail: () => hl(), admin_return_pickup_detail: () => pickupDetail() });
    await open();
    expect(await screen.findByText(/Attempt 1 · Rider assigned/)).toBeTruthy();
    expect(screen.getByText("Rider: Ravi")).toBeTruthy();
    expect(screen.getByText(/Recorded partner charge: ₹50\.00/)).toBeTruthy();
    expect(screen.getByText(/Nothing is paid or posted/)).toBeTruthy();
    const link = screen.getByRole("link", { name: "Open the tracking link" });
    expect(link.getAttribute("href")).toBe("https://example.test/r/1");
    expect(calls("admin_return_pickup_detail")[0]).toEqual({ p_return_id: RID });
  });

  it("warns with the reason and the minutes when the server says the pickup is stuck", async () => {
    serve({
      admin_return_detail: () => hl(),
      admin_return_pickup_detail: () =>
        pickupDetail({ stuck: { reason: "awaiting_code", minutes: 300 } }),
    });
    await open();
    expect(await screen.findByText("Needs attention")).toBeTruthy();
    expect(screen.getByText(/delivered the parcel 300 minutes ago/)).toBeTruthy();
  });

  it("hides the charge when the server does not send it, and refuses a non-https link", async () => {
    const d = pickupDetail({
      money_visible: false,
      attempts: [attempt({ fare_paise: null })],
    });
    d.summary.pickup.tracking_url = "http://insecure.test/x";
    serve({ admin_return_detail: () => hl(), admin_return_pickup_detail: () => d });
    await open();
    await screen.findByText("Rider: Ravi");
    expect(screen.queryByText(/Recorded partner charge/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Open the tracking link" })).toBeNull();
  });

  it("shows nothing for a return with no rider history and no way to ask for one", async () => {
    serve({
      admin_return_detail: () => hl(),
      admin_return_pickup_detail: () =>
        pickupDetail({ attempts: [], summary: { attempts: 0, can_request: false, pickup: null } }),
    });
    await open();
    await waitFor(() => expect(calls("admin_return_pickup_detail")).toHaveLength(1));
    expect(screen.queryByRole("heading", { name: "Rider pickup" })).toBeNull();
  });

  it("does not ask for the rider view at all on a SELF delivery", async () => {
    serve({ admin_return_detail: () => detail() });
    await open();
    expect(calls("admin_return_pickup_detail")).toHaveLength(0);
  });

  it("asks for a rider after a confirmation", async () => {
    serve({
      admin_return_detail: () => hl(),
      admin_return_pickup_detail: () =>
        pickupDetail({ attempts: [], summary: { attempts: 0, can_request: true, pickup: null } }),
      request_return_pickup: () => ({ ok: true }),
    });
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole("button", { name: "Ask for a rider" }));
    expect(screen.getByText(/attempt 1 of 2/)).toBeTruthy();
    expect(calls("request_return_pickup")).toHaveLength(0);
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Ask for a rider" }),
    );
    await waitFor(() => expect(calls("request_return_pickup")).toEqual([{ p_return_id: RID }]));
    expect(await screen.findByText("A rider has been asked for.")).toBeTruthy();
  });

  it("cancels only with a reason, and says why a refusal happened", async () => {
    serve({
      admin_return_detail: () => hl(),
      admin_return_pickup_detail: () => pickupDetail(),
      cancel_return_pickup: () => ({ error: { message: "invalid_state" } }),
    });
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole("button", { name: "Cancel the rider" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel the rider" }),
    );
    expect(await screen.findByText(/at least 3 characters/)).toBeTruthy();
    expect(calls("cancel_return_pickup")).toHaveLength(0);
    await user.type(screen.getByRole("textbox"), "customer not home");
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel the rider" }),
    );
    await waitFor(() =>
      expect(calls("cancel_return_pickup")).toEqual([
        { p_return_id: RID, p_reason: "customer not home" },
      ]),
    );
    expect(await screen.findByText(/not possible in the return's current state/)).toBeTruthy();
  });

  it("shows no buttons to a person who cannot act, and leaves the page alone when the read fails", async () => {
    const d = pickupDetail();
    d.summary.pickup.can_cancel = false;
    serve({ admin_return_detail: () => hl(), admin_return_pickup_detail: () => d });
    await open();
    await screen.findByText("Rider: Ravi");
    expect(screen.queryByRole("button", { name: "Cancel the rider" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask for a rider" })).toBeNull();
  });

  it("says so quietly when the rider read fails", async () => {
    serve({
      admin_return_detail: () => hl(),
      admin_return_pickup_detail: () => ({ error: { message: "forbidden" } }),
    });
    await open();
    expect(await screen.findByText("Could not load the rider pickup.")).toBeTruthy();
    expect(screen.getByText("Brass lamp")).toBeTruthy();
  });

  it("maps the database codes", () => {
    expect(mapRiderPickupError(new Error("return_pickup_off"))).toBe("off");
    expect(mapRiderPickupError(new Error("attempts_used"))).toBe("attemptsUsed");
    expect(mapRiderPickupError(new Error("mode_not_supported"))).toBe("mode");
    expect(mapRiderPickupError(new Error("not_authenticated"))).toBe("forbidden");
    expect(mapRiderPickupError(new Error("boom"))).toBe("network");
  });
});
