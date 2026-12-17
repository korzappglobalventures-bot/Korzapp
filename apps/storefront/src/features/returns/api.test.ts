import { beforeEach, describe, expect, it, vi } from "vitest";

const callRpc = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("../../lib/rpc", async () => {
  class RpcError extends Error {
    constructor(
      readonly code: string,
      readonly detail: string | null = null,
    ) {
      super(code);
    }
  }
  const rec = (v: unknown) => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error("shape");
    return v as Record<string, unknown>;
  };
  return {
    RpcError,
    callRpc: (...a: unknown[]) => callRpc(...a),
    rec,
    arr: (v: unknown) => {
      if (!Array.isArray(v)) throw new Error("shape");
      return v;
    },
    str: (v: unknown) => {
      if (typeof v !== "string") throw new Error("shape");
      return v;
    },
    num: (v: unknown) => {
      if (typeof v !== "number") throw new Error("shape");
      return v;
    },
    bool: (v: unknown) => {
      if (typeof v !== "boolean") throw new Error("shape");
      return v;
    },
    optStr: (v: unknown) => (v == null ? null : (v as string)),
    isAuthError: (e: unknown) => e instanceof RpcError && e.code === "not_authenticated",
  };
});

import { RpcError } from "../../lib/rpc";
import { getMyReturn, getReturnEligibility, getReturnRider, listMyReturns } from "./api";

beforeEach(() => {
  callRpc.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("getReturnEligibility", () => {
  it("is disabled when returns are off", async () => {
    callRpc.mockResolvedValue({ enabled: false });
    expect(await getReturnEligibility("o1")).toEqual({ enabled: false });
  });
  it("parses the per-line eligibility", async () => {
    callRpc.mockResolvedValue({
      enabled: true,
      photos_required: "faults",
      reasons: [{ code: "damaged", kind: "fault", en: "Damaged", hi: "टूटा" }],
      shipments: [
        {
          shipment_id: "s1",
          seller_name: "Asha",
          delivered_at: "2026-12-01T10:00:00Z",
          lines: [
            {
              order_item_id: "i1",
              title: "Pot",
              qty_delivered: 2,
              qty_available: 1,
              window_ends_at: null,
              blocked_change_of_mind: "no_window",
              blocked_fault: null,
            },
          ],
        },
      ],
    });
    const e = await getReturnEligibility("o1");
    expect(e).toMatchObject({ enabled: true, photosRequired: "faults" });
    if (e.enabled) {
      expect(e.shipments[0]!.lines[0]).toMatchObject({
        qtyAvailable: 1,
        blockedChangeOfMind: "no_window",
        blockedFault: null,
      });
    }
  });
  it("shows nothing instead of breaking the order page when the read fails", async () => {
    callRpc.mockRejectedValue(new RpcError("PGRST202"));
    expect(await getReturnEligibility("o1")).toEqual({ enabled: false });
  });
  it("still lets a lost session through to the sign-in redirect", async () => {
    callRpc.mockRejectedValue(new RpcError("not_authenticated"));
    await expect(getReturnEligibility("o1")).rejects.toThrow("not_authenticated");
  });
});

describe("listMyReturns and getMyReturn", () => {
  it("passes the cursor and parses the page", async () => {
    callRpc.mockResolvedValue({
      items: [
        {
          return_id: "r1",
          short_code: "RAB12CD34",
          status: "return_requested",
          created_at: "2026-12-02T10:00:00Z",
          order_no: "K-1",
          seller_name: "Asha",
          item_count: 2,
        },
      ],
      next: { at: "2026-12-02T10:00:00Z", id: "r1" },
    });
    const p = await listMyReturns({ at: "2026-12-03T00:00:00Z", id: "r0" });
    expect(callRpc).toHaveBeenCalledWith("my_returns", {
      p_limit: 20,
      p_after_at: "2026-12-03T00:00:00Z",
      p_after_id: "r0",
    });
    expect(p.items[0]).toMatchObject({ shortCode: "RAB12CD34", itemCount: 2 });
    expect(p.next).toEqual({ at: "2026-12-02T10:00:00Z", id: "r1" });
  });
  it("returns null for a return that is not mine", async () => {
    callRpc.mockRejectedValue(new RpcError("not_found"));
    expect(await getMyReturn("r1")).toBeNull();
  });
  it("parses the detail with timeline and counts photos without exposing paths", async () => {
    callRpc.mockResolvedValue({
      return_id: "r1",
      short_code: "RAB12CD34",
      status: "pickup_rejected",
      created_at: "2026-12-02T10:00:00Z",
      order_id: "o1",
      order_no: "K-1",
      seller_name: "Asha",
      customer_choice: "dropoff",
      pickup_by: null,
      customer_note: null,
      window_ends_at: null,
      decision_reason: "Used",
      can_cancel: false,
      lines: [
        {
          order_item_id: "i1",
          title: "Pot",
          qty: 1,
          reason_code: "damaged",
          reason_kind: "fault",
          reason: { en: "Damaged", hi: "" },
        },
      ],
      events: [
        { at: "2026-12-02T10:00:00Z", status: "return_requested", by: "customer", reason: null },
      ],
      photos: ["customers/u/returns/p.webp"],
    });
    const d = await getMyReturn("r1");
    expect(d).toMatchObject({ canCancel: false, photoCount: 1, customerChoice: "dropoff" });
    expect(d!.lines[0]!.reason).toEqual({ en: "Damaged", hi: "Damaged" });
    expect(JSON.stringify(d)).not.toContain("customers/u");
  });
});

describe("getReturnRider", () => {
  beforeEach(() => {
    callRpc.mockReset();
  });
  it("keeps the stage, the first name and an https link only", async () => {
    callRpc.mockResolvedValue({
      pickup: { status: "assigned", rider_label: "Ravi", tracking_url: "https://example.test/r/1" },
    });
    expect(await getReturnRider("r1")).toEqual({
      status: "assigned",
      riderLabel: "Ravi",
      trackingUrl: "https://example.test/r/1",
    });
    callRpc.mockResolvedValue({
      pickup: { status: "booked", tracking_url: "http://insecure.test/x" },
    });
    expect((await getReturnRider("r1"))?.trackingUrl).toBeNull();
  });
  it("is null when there is no pickup, or an unknown stage", async () => {
    callRpc.mockResolvedValue({ pickup: null });
    expect(await getReturnRider("r1")).toBeNull();
    callRpc.mockResolvedValue({ pickup: { status: "mystery" } });
    expect(await getReturnRider("r1")).toBeNull();
  });
  it("is null when the read fails", async () => {
    callRpc.mockRejectedValue(new RpcError("internal"));
    expect(await getReturnRider("r1")).toBeNull();
  });
});
