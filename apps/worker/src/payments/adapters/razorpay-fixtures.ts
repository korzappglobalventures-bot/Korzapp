// Webhook fixtures in the payload shapes of the official pages (razorpay.com/docs/webhooks/payloads/payments, /refunds, /orders; read
// 2026-12-16). Every id, amount and contact below is FAKE. Shape notes: top-level keys entity, account_id, event, contains, payload,
// created_at; payment and refund entities are under payload.<name>.entity; notes is [] or an object; the event id is NOT in the body, it
// is the x-razorpay-event-id header. [UNVERIFIED] until a real Dashboard TEST webhook is compared: whether payment.captured notes echo the
// order notes (plan Q35) and the exact refund.created receipt/notes echo (plan Q35).
import { hmacSha256Hex } from "./razorpay-http.js";

export const FAKE_SECRET = "whsec_test_fake_secret_0001";
export const FAKE_SECRET_OLD = "whsec_test_fake_secret_0000";

const payment = (o: Record<string, unknown>) => ({
  id: "pay_FAKE000000000001",
  entity: "payment",
  amount: 50000,
  currency: "INR",
  status: "captured",
  order_id: "order_FAKE00000000001",
  method: "upi",
  captured: true,
  email: "buyer@example.invalid",
  contact: "+919999900000",
  vpa: "buyer@upi",
  notes: [],
  fee: 118,
  tax: 18,
  error_code: null,
  error_description: null,
  ...o,
});

const refund = (o: Record<string, unknown>) => ({
  id: "rfnd_FAKE000000000001",
  entity: "refund",
  amount: 5000,
  currency: "INR",
  payment_id: "pay_FAKE000000000001",
  notes: { korza_refund_id: "11111111-1111-7111-8111-111111111111" },
  receipt: "rfFAKE0000000000000000000000000001",
  acquirer_data: { arn: null },
  created_at: 1597734071,
  status: "processed",
  speed_processed: "normal",
  speed_requested: "optimum",
  ...o,
});

export const events = {
  captured: (o: Record<string, unknown> = {}) => ({
    entity: "event",
    account_id: "acc_FAKE000000001",
    event: "payment.captured",
    contains: ["payment"],
    payload: { payment: { entity: payment(o) } },
    created_at: 1567674606,
  }),
  authorized: () => ({
    entity: "event",
    account_id: "acc_FAKE000000001",
    event: "payment.authorized",
    contains: ["payment"],
    payload: {
      payment: { entity: payment({ status: "authorized", captured: false, fee: null, tax: null }) },
    },
    created_at: 1567674600,
  }),
  failed: () => ({
    entity: "event",
    account_id: "acc_FAKE000000001",
    event: "payment.failed",
    contains: ["payment"],
    payload: {
      payment: {
        entity: payment({
          status: "failed",
          captured: false,
          fee: null,
          tax: null,
          error_code: "BAD_REQUEST_ERROR",
          error_description: "Payment failed",
        }),
      },
    },
    created_at: 1567610215,
  }),
  orderPaid: () => ({
    entity: "event",
    account_id: "acc_FAKE000000001",
    event: "order.paid",
    contains: ["payment", "order"],
    payload: {
      payment: { entity: payment({}) },
      order: {
        entity: {
          id: "order_FAKE00000000001",
          entity: "order",
          amount: 50000,
          amount_paid: 50000,
          amount_due: 0,
          currency: "INR",
          receipt: "pi00000000000000000000000000000011",
          status: "paid",
          attempts: 1,
          notes: { korza_intent_id: "22222222-2222-7222-8222-222222222222" },
        },
      },
    },
    created_at: 1567674610,
  }),
  // [UNVERIFIED] shape: the dispute entity is the Disputes API object; the webhook page was not read (plan S7, Q18).
  disputeEvent: (
    name:
      | "payment.dispute.created"
      | "payment.dispute.action_required"
      | "payment.dispute.under_review"
      | "payment.dispute.won"
      | "payment.dispute.lost"
      | "payment.dispute.closed",
    o: Record<string, unknown> = {},
  ) => ({
    entity: "event",
    account_id: "acc_FAKE000000001",
    event: name,
    contains: ["payment", "dispute"],
    payload: {
      payment: { entity: payment({}) },
      dispute: {
        entity: {
          id: "disp_FAKE000000001",
          entity: "dispute",
          payment_id: "pay_FAKE000000000001",
          amount: 50000,
          currency: "INR",
          amount_deducted: 0,
          reason_code: "chargeback",
          respond_by: 1590604200,
          status: "open",
          phase: "chargeback",
          created_at: 1590059211,
          evidence: { summary: "private words", shipping_proof: ["doc_FAKE1"] },
          ...o,
        },
      },
    },
    created_at: 1590059300,
  }),
  refundEvent: (
    name: "refund.created" | "refund.processed" | "refund.failed",
    o: Record<string, unknown> = {},
  ) => ({
    entity: "event",
    account_id: "acc_FAKE000000001",
    event: name,
    contains: ["refund", "payment"],
    payload: {
      refund: { entity: refund(o) },
      payment: { entity: payment({ amount_refunded: 5000 }) },
    },
    created_at: 1597734071,
  }),
};

/** The exact text Razorpay would send, and its signature under `secret`. The text is what gets signed; never re-serialise it. */
export async function signed(
  body: unknown,
  secret = FAKE_SECRET,
  eventId = "evt_FAKE0001",
): Promise<{
  raw: string;
  headers: Record<string, string>;
}> {
  const raw = JSON.stringify(body);
  return {
    raw,
    headers: {
      "x-razorpay-signature": await hmacSha256Hex(secret, raw),
      "x-razorpay-event-id": eventId,
      "content-type": "application/json",
    },
  };
}
