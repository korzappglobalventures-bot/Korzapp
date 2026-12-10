import { describe, expect, it } from "vitest";
import {
  buildMockProvider,
  DEV_MOCK_SECRET,
  MOCK_SIGNATURE_HEADER,
  MockProvider,
  signMockBody,
} from "./mock-provider.js";
import { WebhookParseError } from "./provider.js";

const SECRET = "mock-mock-mock-mock-mock";
const body = JSON.stringify({
  id: "evt_1",
  type: "payment.captured",
  data: {
    order_id: "mock_order_x",
    payment_id: "pay_1",
    amount_paise: 50000,
    method: "upi",
    card: { pan: "4111111111111111" },
    vpa: "a@b",
  },
});

describe("MockProvider", () => {
  const p = new MockProvider(SECRET);

  it("verifies a good HMAC and rejects bad, missing, malformed and wrong-secret signatures", () => {
    const sig = signMockBody(SECRET, body);
    expect(p.verifyWebhookSignature(body, { [MOCK_SIGNATURE_HEADER]: sig })).toBe(true);
    expect(p.verifyWebhookSignature(body + " ", { [MOCK_SIGNATURE_HEADER]: sig })).toBe(false); // body tampered
    expect(p.verifyWebhookSignature(body, {})).toBe(false);
    expect(p.verifyWebhookSignature(body, { [MOCK_SIGNATURE_HEADER]: "zz" })).toBe(false);
    expect(
      p.verifyWebhookSignature(body, {
        [MOCK_SIGNATURE_HEADER]: signMockBody("other-secret-0123456", body),
      }),
    ).toBe(false);
  });

  it("parses a captured event and redacts instrument data", () => {
    const ev = p.parseWebhook(body);
    expect(ev).toMatchObject({
      eventId: "evt_1",
      kind: "captured",
      providerOrderId: "mock_order_x",
      providerPaymentId: "pay_1",
      amountPaise: 50000,
      method: "upi",
    });
    expect(JSON.stringify(ev.redactedPayload)).not.toContain("4111");
    expect(JSON.stringify(ev.redactedPayload)).not.toContain("a@b");
  });

  it("parses failed and unknown types, rejects malformed bodies", () => {
    expect(
      p.parseWebhook(
        JSON.stringify({
          id: "e2",
          type: "payment.failed",
          data: { order_id: "o", failure_code: "declined" },
        }),
      ).kind,
    ).toBe("failed");
    expect(
      p.parseWebhook(JSON.stringify({ id: "e3", type: "refund.processed", data: {} })).kind,
    ).toBe("other");
    expect(() => p.parseWebhook("not json")).toThrow(WebhookParseError);
    expect(() => p.parseWebhook(JSON.stringify({ id: "e4" }))).toThrow(WebhookParseError);
    expect(() =>
      p.parseWebhook(
        JSON.stringify({ id: "e5", type: "payment.captured", data: { order_id: "o" } }),
      ),
    ).toThrow(WebhookParseError);
    expect(() =>
      p.parseWebhook(
        JSON.stringify({
          id: "e6",
          type: "payment.captured",
          data: { order_id: "o", payment_id: "p", amount_paise: -5 },
        }),
      ),
    ).toThrow(WebhookParseError);
  });

  it("createOrder is deterministic per idempotency key", async () => {
    const a = await p.createOrder({ orderId: "o1", amountPaise: 100, idempotencyKey: "k1" });
    const b = await p.createOrder({ orderId: "o1", amountPaise: 100, idempotencyKey: "k1" });
    const c = await p.createOrder({ orderId: "o1", amountPaise: 100, idempotencyKey: "k2" });
    expect(a).toEqual(b);
    expect(a.providerOrderId).toMatch(/^mock_order_[0-9a-f]{32}$/);
    expect(c.providerOrderId).not.toBe(a.providerOrderId);
  });

  it("fetchPaymentStatus answers what was simulated, NOT_FOUND otherwise", async () => {
    expect(await p.fetchPaymentStatus("nope")).toEqual({ status: "NOT_FOUND" });
    p.simulateStatus("o9", { status: "PENDING" });
    expect(await p.fetchPaymentStatus("o9")).toEqual({ status: "PENDING" });
  });
});

describe("buildMockProvider", () => {
  it("uses the dev default outside production, refuses it in production", () => {
    expect(buildMockProvider({ NODE_ENV: "development" })).not.toBeNull();
    expect(buildMockProvider({ NODE_ENV: "production" })).toBeNull();
    const prod = buildMockProvider({
      NODE_ENV: "production",
      MOCK_PA_WEBHOOK_SECRET: "mock-mock-mock-explicit",
    });
    expect(prod).not.toBeNull();
    expect(
      prod!.verifyWebhookSignature("x", {
        [MOCK_SIGNATURE_HEADER]: signMockBody(DEV_MOCK_SECRET, "x"),
      }),
    ).toBe(false);
  });
});
