// Payment provider adapter interface (docs/05-system-design.md s28 steps 3-4, s29 "debited, no webhook").
// Nothing here knows a real vendor: the real adapter (Cashfree, [VERIFY - vendor]) implements this later. The webhook body is NEVER
// trusted until verifyWebhookSignature(rawBody, headers) is true; parseWebhook only runs on a verified body.

export type WebhookKind = "captured" | "failed" | "refund_processed" | "refund_failed" | "other";

export interface ParsedWebhook {
  eventId: string; // provider's unique event id (dedupe key together with the provider name)
  eventType: string; // provider-neutral type, e.g. "payment.captured"
  kind: WebhookKind;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  amountPaise: number | null; // integer paise
  method: string | null; // upi | card | netbanking | wallet (no PAN / VPA)
  failureCode: string | null;
  /** Provider refund id (refund.* events only). */
  providerRefundId: string | null;
  /** Body with instrument and personal data removed: this is what is stored in payments.webhook_event. */
  redactedPayload: Record<string, unknown>;
}

export type ProviderPaymentStatus =
  | { status: "SUCCESS"; providerPaymentId: string; amountPaise: number; method: string | null }
  | { status: "FAILED"; providerPaymentId: string | null; failureCode: string | null }
  | { status: "PENDING" }
  | { status: "NOT_FOUND" };

export interface CreateOrderInput {
  orderId: string;
  amountPaise: number;
  idempotencyKey: string;
}

export interface CreateRefundInput {
  providerPaymentId: string;
  /** The refund's business idempotency key (payments.refund.idempotency_key). Never a fresh value on retry (D3). */
  refundKey: string;
  amountPaise: number;
}

export interface ProviderRefundStatus {
  status: "pending" | "processed" | "failed";
  failureCode?: string;
}

export class WebhookParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookParseError";
  }
}

export interface PaymentProvider {
  readonly name: string;
  /** Creates the provider-side order. The id is stored as payments.payment_intent.pa_order_id. */
  createOrder(input: CreateOrderInput): Promise<{ providerOrderId: string }>;
  /** True only for an authentic body. Constant-time compare; header names are lower-case. */
  verifyWebhookSignature(rawBody: string, headers: Record<string, string | undefined>): boolean;
  /** Throws WebhookParseError for a body that is not a webhook this provider can read. */
  parseWebhook(rawBody: string): ParsedWebhook;
  /** For the "debited, no webhook" polling job (05 s29). */
  fetchPaymentStatus(providerOrderId: string): Promise<ProviderPaymentStatus>;
  /** Creates the provider-side refund. Idempotent on refundKey: the same key returns the same paRefundId. */
  createRefund(input: CreateRefundInput): Promise<{ paRefundId: string } & ProviderRefundStatus>;
  /** Current state of a refund, for the executor's polling pass (webhooks are the other path). */
  fetchRefundStatus(paRefundId: string): Promise<ProviderRefundStatus>;
}
