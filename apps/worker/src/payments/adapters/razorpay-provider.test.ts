import { describe, expect, it, vi } from "vitest";
import { ProviderRefundError, WebhookParseError } from "./provider.js";
import { RazorpayApiError } from "./razorpay-http.js";
import { RazorpayProvider, classifyRefundError } from "./razorpay-provider.js";
import { FAKE_SECRET, events, signed } from "./razorpay-fixtures.js";
import { wireKey } from "./razorpay-http.js";

const mk = (f: unknown = async () => new Response("{}")) =>
  new RazorpayProvider({
    keyId: "rzp_test_AAAAAA",
    keySecret: "s",
    webhookSecrets: [FAKE_SECRET],
    fetch: f as typeof fetch,
  });
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const H = { "x-razorpay-event-id": "evt_1" };

describe("RazorpayProvider.parseWebhook", () => {
  it("payment.captured: ids, amount, method; no email, contact or vpa in the redacted payload", () => {
    const ev = mk().parseWebhook(JSON.stringify(events.captured()), H);
    expect(ev).toMatchObject({
      eventId: "evt_1",
      eventType: "payment.captured",
      kind: "captured",
      providerOrderId: "order_FAKE00000000001",
      providerPaymentId: "pay_FAKE000000000001",
      amountPaise: 50000,
      method: "upi",
    });
    const dump = JSON.stringify(ev.redactedPayload);
    for (const pii of ["buyer@example.invalid", "+919999900000", "buyer@upi"])
      expect(dump).not.toContain(pii);
    expect(dump).toContain("pay_FAKE000000000001");
  });
  it("payment.failed carries the error code; order.paid is a second path to the same apply", () => {
    const f = mk().parseWebhook(JSON.stringify(events.failed()), H);
    expect([f.kind, f.failureCode]).toEqual(["failed", "BAD_REQUEST_ERROR"]);
    const o = mk().parseWebhook(JSON.stringify(events.orderPaid()), H);
    expect([o.kind, o.providerOrderId, o.receipt, o.notes]).toEqual([
      "captured",
      "order_FAKE00000000001",
      "pi00000000000000000000000000000011",
      { korza_intent_id: "22222222-2222-7222-8222-222222222222" },
    ]);
  });
  it("payment.authorized is recorded only", () => {
    expect(mk().parseWebhook(JSON.stringify(events.authorized()), H).kind).toBe("other");
  });
  it("refund events: refund id, receipt and notes for matching before the provider id is stored (0044 gap)", () => {
    for (const [name, kind] of [
      ["refund.processed", "refund_processed"],
      ["refund.failed", "refund_failed"],
      ["refund.created", "refund_created"],
    ] as const) {
      const ev = mk().parseWebhook(JSON.stringify(events.refundEvent(name)), H);
      expect(ev.kind).toBe(kind);
      expect(ev.providerRefundId).toBe("rfnd_FAKE000000000001");
      expect(ev.receipt).toBe("rfFAKE0000000000000000000000000001");
      expect(ev.notes).toEqual({ korza_refund_id: "11111111-1111-7111-8111-111111111111" });
      expect(ev.providerPaymentId).toBe("pay_FAKE000000000001");
    }
  });
  it("refund.created is a refund event with the same matching fields (an event before mark_refund_pending)", async () => {
    const s = await signed(events.refundEvent("refund.created", { status: "pending" }));
    const ev = mk().parseWebhook(s.raw, s.headers);
    expect(ev.kind).toBe("refund_created");
    expect(ev.providerRefundId).toBe("rfnd_FAKE000000000001");
    expect(ev.receipt).toBe("rfFAKE0000000000000000000000000001");
    expect(ev.notes?.["korza_refund_id"]).toBe("11111111-1111-7111-8111-111111111111");
    expect(ev.amountPaise).toBe(5000);
  });
  it("refuses: not JSON, not an event, no event-id header, captured without order id", () => {
    const p = mk();
    expect(() => p.parseWebhook("nope", H)).toThrow(WebhookParseError);
    expect(() => p.parseWebhook("{}", H)).toThrow(WebhookParseError);
    expect(() => p.parseWebhook(JSON.stringify(events.captured()), {})).toThrow(/event-id/);
    expect(() => p.parseWebhook(JSON.stringify(events.captured({ order_id: null })), H)).toThrow(
      WebhookParseError,
    );
  });
  it("notes sent as [] become an empty object", () => {
    expect(mk().parseWebhook(JSON.stringify(events.captured()), H).notes).toEqual({});
  });
});

describe("RazorpayProvider.verifyWebhookSignature", () => {
  it("true for the raw text, false for a re-serialised copy", async () => {
    const p = mk();
    const { raw, headers } = await signed(events.captured());
    expect(await p.verifyWebhookSignature(raw, headers)).toBe(true);
    expect(await p.verifyWebhookSignature(JSON.stringify(JSON.parse(raw), null, 1), headers)).toBe(
      false,
    );
    expect(await p.verifyWebhookSignature(raw, {})).toBe(false);
  });
});

describe("RazorpayProvider calls (injected fetch, no network)", () => {
  it("createOrder posts amount, INR, receipt and notes; transfers map to Razorpay names", async () => {
    const f = vi.fn(async () => json({ id: "order_X" }));
    const r = await mk(f).createOrder({
      orderId: "o",
      amountPaise: 1000,
      idempotencyKey: "pi:o",
      receipt: "pi" + "a".repeat(32) + "1",
      notes: { korza_intent_id: "i" },
      transfers: [{ linkedAccountId: "acc_1", amountPaise: 900, onHold: true }],
    });
    expect(r).toEqual({ providerOrderId: "order_X" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.razorpay.com/v1/orders");
    expect(JSON.parse(String(init.body))).toEqual({
      amount: 1000,
      currency: "INR",
      receipt: "pi" + "a".repeat(32) + "1",
      notes: { korza_intent_id: "i" },
      transfers: [{ account: "acc_1", amount: 900, currency: "INR", on_hold: true }],
    });
  });
  it("createOrder without a receipt derives one within 40 chars; refuses a float amount", async () => {
    const f = vi.fn(async () => json({ id: "order_X" }));
    await mk(f).createOrder({ orderId: "o", amountPaise: 5, idempotencyKey: "pi:o" });
    expect(
      JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body)).receipt
        .length,
    ).toBeLessThanOrEqual(40);
    await expect(
      mk(f).createOrder({ orderId: "o", amountPaise: 5.5, idempotencyKey: "k" }),
    ).rejects.toThrow();
  });
  it("createOrder after a lost response: a 400 is followed by a lookup by receipt and the same order is returned", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(
        json({ error: { code: "BAD_REQUEST_ERROR", description: "dup" } }, 400),
      )
      .mockResolvedValueOnce(json({ items: [{ id: "order_OLD", receipt: "rcpt", amount: 700 }] }));
    const r = await mk(f).createOrder({
      orderId: "o",
      amountPaise: 700,
      idempotencyKey: "k",
      receipt: "rcpt",
    });
    expect(r.providerOrderId).toBe("order_OLD");
    expect(String(f.mock.calls[1]![0])).toContain("/v1/orders?receipt=rcpt");
  });
  it("createOrder: the found order is refused when its amount differs", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json({ error: { code: "BAD_REQUEST_ERROR" } }, 400))
      .mockResolvedValueOnce(json({ items: [{ id: "order_OLD", receipt: "rcpt", amount: 1 }] }));
    await expect(
      mk(f).createOrder({ orderId: "o", amountPaise: 700, idempotencyKey: "k", receipt: "rcpt" }),
    ).rejects.toThrow();
  });
  it("createRefund sends the wire key as header AND receipt; same key every retry", async () => {
    const f = vi.fn(async () => json({ id: "rfnd_1", status: "pending" }));
    const p = mk(f);
    const a = await p.createRefund({
      providerPaymentId: "pay_1",
      refundKey: "rf_return_x",
      amountPaise: 100,
      speed: "normal",
    });
    await p.createRefund({
      providerPaymentId: "pay_1",
      refundKey: "rf_return_x",
      amountPaise: 100,
      speed: "normal",
    });
    expect(a).toEqual({ paRefundId: "rfnd_1", status: "pending" });
    const [u1, i1] = f.mock.calls[0] as unknown as [string, RequestInit];
    const [, i2] = f.mock.calls[1] as unknown as [string, RequestInit];
    const key = await wireKey("rf", "rf_return_x");
    expect(u1).toBe("https://api.razorpay.com/v1/payments/pay_1/refund");
    expect((i1.headers as Record<string, string>)["X-Refund-Idempotency"]).toBe(key);
    expect((i2.headers as Record<string, string>)["X-Refund-Idempotency"]).toBe(key);
    expect(JSON.parse(String(i1.body))).toMatchObject({
      amount: 100,
      receipt: key,
      speed: "normal",
    });
  });
  it("createRefund sends the given wire key, receipt, notes and speed; the amount is whole paise", async () => {
    const f = vi.fn(async () => json({ id: "rfnd_2", status: "processed" }));
    const wk = "rd" + "a".repeat(32);
    const r = await mk(f).createRefund({
      providerPaymentId: "pay_9",
      refundKey: "rf_dup_x",
      amountPaise: 4200,
      wireKey: wk,
      receipt: wk,
      notes: { korza_refund_id: "11111111-1111-7111-8111-111111111111" },
      speed: "optimum",
      attemptId: "att",
    });
    expect(r).toEqual({ paRefundId: "rfnd_2", status: "processed" });
    const [, i] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect((i.headers as Record<string, string>)["X-Refund-Idempotency"]).toBe(wk);
    expect(JSON.parse(String(i.body))).toEqual({
      amount: 4200,
      receipt: wk,
      notes: { korza_refund_id: "11111111-1111-7111-8111-111111111111" },
      speed: "optimum",
    });
    await expect(
      mk(f).createRefund({ providerPaymentId: "p", refundKey: "k", amountPaise: 10.5 }),
    ).rejects.toThrow();
  });
  it("createRefund without a speed sends none (no value is invented)", async () => {
    const f = vi.fn(async () => json({ id: "rfnd_3", status: "pending" }));
    await mk(f).createRefund({ providerPaymentId: "p", refundKey: "k1", amountPaise: 100 });
    const [, i] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(Object.keys(JSON.parse(String(i.body)))).not.toContain("speed");
  });
  it("createRefund maps a provider refusal to a reason; any other failure stays a plain error", async () => {
    const refuse = (status: number, description: string) =>
      mk(async () =>
        json({ error: { code: "BAD_REQUEST_ERROR", description } }, status),
      ).createRefund({
        providerPaymentId: "p",
        refundKey: "k",
        amountPaise: 100,
      });
    await expect(
      refuse(400, "Your account does not have enough balance to carry out the refund operation"),
    ).rejects.toMatchObject({ name: "ProviderRefundError", kind: "insufficient_balance" });
    await expect(refuse(400, "The payment has been fully refunded already")).rejects.toMatchObject({
      kind: "already_refunded",
    });
    await expect(
      refuse(400, "Refund can not be created for a payment older than 6 months"),
    ).rejects.toMatchObject({ kind: "not_refundable" });
    const other = await refuse(400, "The amount is invalid").catch((e: unknown) => e);
    expect(other).toBeInstanceOf(RazorpayApiError);
    expect(other).not.toBeInstanceOf(ProviderRefundError);
    // only a 400 is ever classified: a 401 or a 500 with the same words is not a refusal of the refund
    expect(
      await refuse(500, "does not have enough balance").catch((e: unknown) => e),
    ).not.toBeInstanceOf(ProviderRefundError);
    expect(
      await refuse(401, "does not have enough balance").catch((e: unknown) => e),
    ).not.toBeInstanceOf(ProviderRefundError);
    expect(classifyRefundError(new Error("x"))).toBeNull();
  });
  it("createRefund after a network failure throws the retryable error (outcome unknown), never a refusal", async () => {
    const e = await mk(async () => {
      throw new TypeError("network");
    })
      .createRefund({ providerPaymentId: "p", refundKey: "k", amountPaise: 100 })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(RazorpayApiError);
    expect((e as RazorpayApiError).retryable).toBe(true);
  });
  it("findRefund finds OUR refund by receipt or by notes.korza_refund_id among a payment's refunds", async () => {
    const items = [
      { id: "rfnd_other", receipt: "someone", notes: [], status: "processed" },
      {
        id: "rfnd_ours",
        receipt: "rcpt-1",
        notes: { korza_refund_id: "kid-1" },
        status: "pending",
      },
    ];
    const f = vi.fn(async () => json({ items }));
    const p = mk(f);
    expect(
      await p.findRefund({ providerPaymentId: "pay_1", receipt: "rcpt-1", korzaRefundId: "nope" }),
    ).toEqual({ paRefundId: "rfnd_ours", status: "pending" });
    expect(
      await p.findRefund({ providerPaymentId: "pay_1", receipt: "nope", korzaRefundId: "kid-1" }),
    ).toEqual({ paRefundId: "rfnd_ours", status: "pending" });
    expect(
      await p.findRefund({ providerPaymentId: "pay_1", receipt: "zzz", korzaRefundId: "zzz" }),
    ).toBeNull();
    expect((f.mock.calls[0] as unknown as [string])[0]).toContain("/v1/payments/pay_1/refunds");
  });
  it("fetchRefundStatus maps processed, failed, and keeps everything else open", async () => {
    for (const [s, want] of [
      ["processed", "processed"],
      ["failed", "failed"],
      ["pending", "pending"],
      ["weird", "pending"],
    ] as const) {
      expect(
        (await mk(async () => json({ id: "r", status: s })).fetchRefundStatus("r")).status,
      ).toBe(want);
    }
  });
  it("fetchPaymentStatus chooses the CAPTURED payment among the order's attempts", async () => {
    const items = [
      { id: "pay_a", status: "failed", error_code: "X" },
      { id: "pay_b", status: "captured", amount: 900, method: "card" },
    ];
    expect(await mk(async () => json({ items })).fetchPaymentStatus("order_1")).toEqual({
      status: "SUCCESS",
      providerPaymentId: "pay_b",
      amountPaise: 900,
      method: "card",
    });
  });
  it("fetchPaymentStatus: all failed -> FAILED, none or authorized -> PENDING, 404 -> NOT_FOUND", async () => {
    expect(
      (
        await mk(async () =>
          json({ items: [{ id: "p", status: "failed", error_code: "E" }] }),
        ).fetchPaymentStatus("o")
      ).status,
    ).toBe("FAILED");
    expect((await mk(async () => json({ items: [] })).fetchPaymentStatus("o")).status).toBe(
      "PENDING",
    );
    expect(
      (
        await mk(async () =>
          json({ items: [{ id: "p", status: "authorized" }] }),
        ).fetchPaymentStatus("o")
      ).status,
    ).toBe("PENDING");
    expect((await mk(async () => json({ error: {} }, 404)).fetchPaymentStatus("o")).status).toBe(
      "NOT_FOUND",
    );
  });
});
