import { describe, expect, it } from "vitest";
import { MockProvider } from "./mock-provider.js";
import { WebhookParseError } from "./provider.js";

const p = new MockProvider("mock-mock-mock-mock-mock");
const input = { providerPaymentId: "pay_1", refundKey: "key-key-key", amountPaise: 5000 };
const hook = (type: string, data: Record<string, unknown>) =>
  JSON.stringify({ id: "evt_r", type, data });

describe("MockProvider refunds", () => {
  it("createRefund is deterministic on the refund key and starts pending", async () => {
    const a = await p.createRefund(input);
    const b = await p.createRefund(input);
    expect(a).toEqual({ paRefundId: "mock_rf_key-key-key", status: "pending" });
    expect(b.paRefundId).toBe(a.paRefundId);
  });

  it("fetchRefundStatus processes instantly", async () => {
    expect(await p.fetchRefundStatus("mock_rf_key-key-key")).toEqual({ status: "processed" });
  });

  it("a 1 paise refund is declined at creation and keeps reporting failed", async () => {
    const r = await p.createRefund({ ...input, refundKey: "decl-decl", amountPaise: 1 });
    expect(r).toEqual({
      paRefundId: "mock_rf_decl-decl",
      status: "failed",
      failureCode: "mock_refund_declined",
    });
    expect(await p.fetchRefundStatus(r.paRefundId)).toEqual({
      status: "failed",
      failureCode: "mock_refund_declined",
    });
  });

  it("parses refund webhooks (redacted) and requires pa_refund_id", () => {
    const ok = p.parseWebhook(
      hook("refund.failed", { pa_refund_id: "mock_rf_x", failure_code: "declined", vpa: "a@b" }),
    );
    expect(ok.kind).toBe("refund_failed");
    expect(ok.providerRefundId).toBe("mock_rf_x");
    expect(ok.failureCode).toBe("declined");
    expect(JSON.stringify(ok.redactedPayload)).not.toContain("a@b");
    expect(p.parseWebhook(hook("refund.processed", { pa_refund_id: "r" })).kind).toBe(
      "refund_processed",
    );
    expect(() => p.parseWebhook(hook("refund.processed", {}))).toThrow(WebhookParseError);
  });
});
