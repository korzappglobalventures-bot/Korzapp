import { beforeEach, describe, expect, it, vi } from "vitest";

const callRpc = vi.fn();
const getSession = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("../../lib/env", () => ({
  supabaseEnv: () => ({ url: "https://proj.supabase.co", publishableKey: "pk" }),
}));
vi.mock("../../lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getSession: () => getSession() } }),
}));
vi.mock("../../lib/rpc", async () => {
  class RpcError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  }
  return {
    RpcError,
    callRpc: async (...a: unknown[]) => {
      const r = await callRpc(...a);
      if (r instanceof Error) throw r;
      return r;
    },
  };
});

import { RpcError } from "../../lib/rpc";
import { saveRefundDestination } from "./destination-actions";

const RETURN = "12360000-0000-4000-8000-000000000001";
const upi = {
  returnId: RETURN,
  kind: "upi" as const,
  value: "Ravi@OkHDFC",
  valueAgain: "ravi@okhdfc",
  ifsc: "",
  holderName: "",
};
const bank = {
  returnId: RETURN,
  kind: "bank" as const,
  value: "1234 5678 9012",
  valueAgain: "123456789012",
  ifsc: "sbin0001234",
  holderName: "Ravi Kumar",
};
const fnOk = () =>
  new Response(JSON.stringify({ enc: "ENCBLOB", last4: "hdfc", key_id: "dev-1" }), { status: 200 });

const fetchMock = vi.fn();
beforeEach(() => {
  callRpc.mockReset();
  getSession.mockReset();
  fetchMock.mockReset();
  getSession.mockResolvedValue({ data: { session: { access_token: "jwt" } } });
  vi.stubGlobal("fetch", fetchMock);
});

describe("saveRefundDestination", () => {
  it("encrypts with the customer's token, then sends only ciphertext and the last four to the database", async () => {
    fetchMock.mockResolvedValue(fnOk());
    callRpc.mockResolvedValue({});
    expect(await saveRefundDestination(upi)).toEqual({ status: "ok" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://proj.supabase.co/functions/v1/encrypt-refund-field");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer jwt");
    expect(JSON.parse(init.body as string)).toEqual({
      return_id: RETURN,
      kind: "upi",
      value: "ravi@okhdfc",
    });
    expect(callRpc).toHaveBeenCalledWith("set_return_refund_destination", {
      p_id: RETURN,
      p_kind: "upi",
      p_enc: "ENCBLOB",
      p_key_id: "dev-1",
      p_last4: "hdfc",
      p_ifsc: null,
      p_holder_name: null,
    });
    expect(JSON.stringify(callRpc.mock.calls)).not.toContain("ravi@okhdfc");
  });
  it("sends the IFSC and the name for a bank account", async () => {
    fetchMock.mockResolvedValue(fnOk());
    callRpc.mockResolvedValue({});
    await saveRefundDestination(bank);
    expect(
      JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string).value,
    ).toBe("123456789012");
    expect(callRpc.mock.calls[0]![1]).toMatchObject({
      p_kind: "bank",
      p_ifsc: "SBIN0001234",
      p_holder_name: "Ravi Kumar",
    });
  });
  it("refuses bad input before any call", async () => {
    expect(await saveRefundDestination({ ...upi, valueAgain: "other@okhdfc" })).toEqual({
      status: "error",
      code: "mismatch",
    });
    expect(await saveRefundDestination({ ...upi, returnId: "nope" })).toEqual({
      status: "error",
      code: "invalid_input",
    });
    expect(await saveRefundDestination({ ...upi, kind: "wallet" as "upi" })).toEqual({
      status: "error",
      code: "invalid_input",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(callRpc).not.toHaveBeenCalled();
  });
  it("answers not_found when nobody is signed in", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    expect(await saveRefundDestination(upi)).toEqual({ status: "error", code: "not_found" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("maps the function's refusals to stable codes and never calls the database", async () => {
    for (const [status, error, code] of [
      [409, "not_editable", "invalid_state"],
      [404, "not_found", "not_found"],
      [401, "not_authenticated", "not_found"],
      [400, "invalid_upi", "invalid_upi"],
      [500, "encrypt_failed", "unavailable"],
      [502, "upstream_error", "unavailable"],
    ] as const) {
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ error }), { status }));
      expect(await saveRefundDestination(upi)).toEqual({ status: "error", code });
    }
    expect(callRpc).not.toHaveBeenCalled();
  });
  it("treats a bad function answer or an unreachable function as a failure", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ enc: 1 }), { status: 200 }));
    expect(await saveRefundDestination(upi)).toEqual({ status: "error", code: "unavailable" });
    fetchMock.mockRejectedValue(new Error("down"));
    expect(await saveRefundDestination(upi)).toEqual({ status: "error", code: "network" });
    expect(callRpc).not.toHaveBeenCalled();
  });
  it("passes the database's refusal through as its code", async () => {
    fetchMock.mockResolvedValue(fnOk());
    callRpc.mockResolvedValue(new RpcError("too_many_changes"));
    expect(await saveRefundDestination(upi)).toEqual({
      status: "error",
      code: "too_many_changes",
    });
  });
});
