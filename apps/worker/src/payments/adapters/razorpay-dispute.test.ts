// RAZORPAY-PLAN S7: dispute webhooks. Fixtures are fake and in the [UNVERIFIED] shape of the Disputes API object (see razorpay-fixtures.ts).
import { describe, expect, it } from "vitest";
import { WebhookParseError } from "./provider.js";
import { RazorpayProvider } from "./razorpay-provider.js";
import { FAKE_SECRET, events } from "./razorpay-fixtures.js";

const mk = () =>
  new RazorpayProvider({ keyId: "rzp_test_AAAAAA", keySecret: "s", webhookSecrets: [FAKE_SECRET] });
const H = { "x-razorpay-event-id": "evt_d1" };
const NAMES = [
  ["payment.dispute.created", "created"],
  ["payment.dispute.action_required", "action_required"],
  ["payment.dispute.under_review", "under_review"],
  ["payment.dispute.won", "won"],
  ["payment.dispute.lost", "lost"],
  ["payment.dispute.closed", "closed"],
] as const;

describe("RazorpayProvider.parseWebhook: disputes", () => {
  it.each(NAMES)("%s becomes a dispute event %s with the order id for matching", (name, event) => {
    const ev = mk().parseWebhook(JSON.stringify(events.disputeEvent(name)), H);
    expect(ev.kind).toBe("dispute");
    expect(ev.providerOrderId).toBe("order_FAKE00000000001");
    expect(ev.dispute).toEqual({
      event,
      providerDisputeId: "disp_FAKE000000001",
      providerPaymentId: "pay_FAKE000000000001",
      amountPaise: 50000,
      amountDeductedPaise: 0,
      reasonCode: "chargeback",
      phase: "chargeback",
      respondBy: new Date(1590604200 * 1000).toISOString(),
      raisedAt: new Date(1590059211 * 1000).toISOString(),
      eventAt: new Date(1590059300 * 1000).toISOString(),
    });
  });

  it("copies no evidence text and no customer data into the stored payload", () => {
    const ev = mk().parseWebhook(JSON.stringify(events.disputeEvent("payment.dispute.created")), H);
    const dump = JSON.stringify(ev.redactedPayload);
    for (const secret of [
      "private words",
      "doc_FAKE1",
      "buyer@example.invalid",
      "+919999900000",
      "buyer@upi",
    ])
      expect(dump).not.toContain(secret);
    expect(dump).toContain("disp_FAKE000000001");
  });

  it("works when the payment entity is missing: the payment id comes from the dispute, the order id stays null", () => {
    const body = events.disputeEvent("payment.dispute.lost", { amount_deducted: 50000 });
    delete (body.payload as Record<string, unknown>)["payment"];
    const ev = mk().parseWebhook(JSON.stringify(body), H);
    expect(ev.providerOrderId).toBeNull();
    expect(ev.dispute?.providerPaymentId).toBe("pay_FAKE000000000001");
    expect(ev.dispute?.amountDeductedPaise).toBe(50000);
  });

  it("a dispute without an id, a payment id or a positive amount is refused", () => {
    for (const bad of [{ id: null }, { payment_id: null }, { amount: 0 }, { amount: "5" }]) {
      const body = events.disputeEvent("payment.dispute.created", bad);
      if ("payment_id" in bad) delete (body.payload as Record<string, unknown>)["payment"];
      expect(() => mk().parseWebhook(JSON.stringify(body), H)).toThrow(WebhookParseError);
    }
  });

  it("an unknown dispute event name and odd respond_by values are tolerated", () => {
    const other = {
      ...events.disputeEvent("payment.dispute.created"),
      event: "payment.dispute.mystery",
    };
    expect(mk().parseWebhook(JSON.stringify(other), H).kind).toBe("other");
    const ev = mk().parseWebhook(
      JSON.stringify(
        events.disputeEvent("payment.dispute.created", { respond_by: "soon", amount_deducted: -1 }),
      ),
      H,
    );
    expect(ev.dispute?.respondBy).toBeNull();
    expect(ev.dispute?.amountDeductedPaise).toBeNull();
  });
});
