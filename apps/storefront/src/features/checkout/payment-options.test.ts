import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const callRpc = vi.fn();
vi.mock("../../lib/rpc", async (orig) => ({
  ...(await orig<typeof import("../../lib/rpc")>()),
  callRpc: (...a: unknown[]) => callRpc(...a),
}));

import { onlinePaymentMode } from "./payment-options";

describe("onlinePaymentMode (prepaid.disabled, migration 0189)", () => {
  beforeEach(() => {
    callRpc.mockReset();
    process.env["PAYMENTS_MOCK_ENABLED"] = "1";
  });
  afterEach(() => {
    delete process.env["PAYMENTS_MOCK_ENABLED"];
  });

  it("offers the mock in test mode while prepaid is open", async () => {
    callRpc.mockResolvedValue({ provider: "mock", prepaid_open: true });
    expect(await onlinePaymentMode()).toBe("mock");
  });
  it("offers razorpay while prepaid is open", async () => {
    callRpc.mockResolvedValue({ provider: "razorpay", prepaid_open: true });
    expect(await onlinePaymentMode()).toBe("razorpay");
  });
  it("hides every online choice while staff switched prepaid off, mock included", async () => {
    callRpc.mockResolvedValue({ provider: "mock", prepaid_open: false });
    expect(await onlinePaymentMode()).toBeNull();
    callRpc.mockResolvedValue({ provider: "razorpay", prepaid_open: false });
    expect(await onlinePaymentMode()).toBeNull();
  });
});
