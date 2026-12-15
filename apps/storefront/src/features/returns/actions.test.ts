import { beforeEach, describe, expect, it, vi } from "vitest";

const callRpc = vi.fn();
vi.mock("../../lib/rpc", async () => {
  class RpcError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  }
  return {
    RpcError,
    // a mock that returns an Error makes the wrapper throw it (a rejecting vi.fn is flagged as an unhandled rejection by vitest)
    callRpc: async (...a: unknown[]) => {
      const r = await callRpc(...a);
      if (r instanceof Error) throw r;
      return r;
    },
    rec: (v: unknown) => v,
    str: (v: unknown) => v,
    arr: (v: unknown) => v,
    num: (v: unknown) => v,
    bool: (v: unknown) => v,
    optStr: (v: unknown) => v,
    isAuthError: () => false,
  };
});

import { RpcError } from "../../lib/rpc";
import { cancelReturn, requestReturn } from "./actions";
import type { ReturnRequestInput } from "./types";

const input: ReturnRequestInput = {
  shipmentId: "b0000000-0000-4000-8000-000000000001",
  lines: [{ orderItemId: "a0000000-0000-4000-8000-000000000001", qty: 2, reasonCode: "damaged" }],
  choice: "pickup",
  note: "  cracked ",
  photos: [],
  key: "ret-test-request-one",
};

beforeEach(() => callRpc.mockReset());

describe("requestReturn", () => {
  it("sends the API's argument names, a trimmed note and the same key every time", async () => {
    callRpc.mockResolvedValue({ return_id: "r1", duplicate: false });
    const res = await requestReturn(input);
    expect(res).toEqual({ status: "ok", returnId: "r1" });
    expect(callRpc).toHaveBeenCalledWith("request_return", {
      p_shipment_id: input.shipmentId,
      p_lines: [{ order_item_id: input.lines[0]!.orderItemId, qty: 2, reason_code: "damaged" }],
      p_choice: "pickup",
      p_note: "cracked",
      p_photos: [],
      p_key: "ret-test-request-one",
    });
    await requestReturn(input);
    expect(callRpc.mock.calls[1]![1].p_key).toBe(callRpc.mock.calls[0]![1].p_key);
  });
  it("sends a null note when it is blank", async () => {
    callRpc.mockResolvedValue({ return_id: "r1" });
    await requestReturn({ ...input, note: "   " });
    expect(callRpc.mock.calls[0]![1].p_note).toBeNull();
  });
  it("returns the API error code and never throws", async () => {
    callRpc.mockResolvedValue(new RpcError("window_closed"));
    expect(await requestReturn(input)).toEqual({ status: "error", code: "window_closed" });
    callRpc.mockResolvedValue(new Error("socket"));
    expect(await requestReturn(input)).toEqual({ status: "error", code: "network" });
  });
  it("refuses a malformed input without calling the database", async () => {
    expect(await requestReturn({ ...input, shipmentId: "nope" })).toEqual({
      status: "error",
      code: "invalid_input",
    });
    expect(callRpc).not.toHaveBeenCalled();
  });
});

describe("cancelReturn", () => {
  const id = "c0000000-0000-4000-8000-000000000009";
  it("cancels with a trimmed reason or null", async () => {
    callRpc.mockResolvedValue({ status: "return_cancelled" });
    expect(await cancelReturn(id, " changed plan ")).toEqual({ status: "ok" });
    expect(callRpc).toHaveBeenCalledWith("cancel_my_return", {
      p_id: id,
      p_reason: "changed plan",
    });
    await cancelReturn(id, "  ");
    expect(callRpc.mock.calls[1]![1].p_reason).toBeNull();
  });
  it("passes on invalid_state and refuses bad input", async () => {
    callRpc.mockResolvedValue(new RpcError("invalid_state"));
    expect(await cancelReturn(id, "")).toEqual({ status: "error", code: "invalid_state" });
    callRpc.mockClear();
    expect(await cancelReturn("x", "")).toEqual({ status: "error", code: "invalid_input" });
    expect(await cancelReturn(id, "x".repeat(301))).toEqual({
      status: "error",
      code: "invalid_input",
    });
    expect(callRpc).not.toHaveBeenCalled();
  });
});
