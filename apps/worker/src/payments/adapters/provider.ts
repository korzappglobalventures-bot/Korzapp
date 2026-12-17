// Payment provider adapter interface (docs/05-system-design.md s28 steps 3-4, s29 "debited, no webhook").
// Nothing here knows a vendor: adapters are mock-provider.ts (dev and tests) and razorpay-provider.ts (RAZORPAY-PLAN S1). The webhook
// body is NEVER trusted until verifyWebhookSignature(rawBody, headers) is true; parseWebhook only runs on a verified body.
// Added in S1 (docs/RAZORPAY-PLAN.md J "changes to the existing interface"): every new input field is OPTIONAL so the mock and its
// callers keep working; an adapter that needs one throws a clear error when it is missing.

export type WebhookKind =
  | "captured"
  | "failed"
  | "refund_created"
  | "refund_processed"
  | "refund_failed"
  | "dispute"
  | "account"
  | "transfer"
  | "other";

export type DisputeEventName =
  "created" | "action_required" | "under_review" | "won" | "lost" | "closed";

/** What a dispute webhook carries that Korza keeps (RAZORPAY-PLAN S7). Evidence documents and any customer data are never copied. */
export interface ParsedDispute {
  event: DisputeEventName;
  providerDisputeId: string;
  providerPaymentId: string;
  amountPaise: number;
  amountDeductedPaise: number | null;
  reasonCode: string | null;
  phase: string | null;
  /** ISO time from the epoch seconds the provider sends; null when absent. */
  respondBy: string | null;
  raisedAt: string | null;
  /** The event's own time (root created_at), null when absent. */
  eventAt: string | null;
}

/** A linked-account (Route) state event (RAZORPAY-PLAN S4). Ids, the new state and requirement CODES only; no person or bank data. [UNVERIFIED] payload. */
export interface ParsedAccountEvent {
  providerAccountId: string;
  toState: "under_review" | "needs_clarification" | "activated" | "suspended" | "rejected";
  requirements: { field: string; code: string }[];
  /** ISO time from the event's created_at; null when absent. */
  eventAt: string | null;
}

/** A transfer event ([UNVERIFIED] names: transfer.processed, transfer.failed). The poller is the source of truth; this only prompts an early look. */
export interface ParsedTransfer {
  providerTransferId: string;
  korzaTransferId: string | null;
  status: string | null;
  settlementStatus: string | null;
  onHold: boolean | null;
  amountPaise: number | null;
  amountReversedPaise: number | null;
  recipient: string | null;
}

export interface ParsedWebhook {
  eventId: string; // provider's unique event id (dedupe key together with the provider name)
  eventType: string; // provider-neutral type, e.g. "payment.captured"
  kind: WebhookKind;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  /** The provider's own receipt (refunds and orders). Razorpay: refund.receipt, matched before the provider refund id is stored (0044 gap, S3). */
  receipt?: string | null;
  /** Merchant notes the provider echoes (korza_refund_id ...). Empty object when none (Razorpay sends [] or {}). */
  notes?: Record<string, string>;
  amountPaise: number | null; // integer paise
  method: string | null; // upi | card | netbanking | wallet (no PAN / VPA)
  failureCode: string | null;
  /** Provider refund id (refund.* events only). */
  providerRefundId: string | null;
  /** Dispute facts (kind "dispute" only). */
  dispute?: ParsedDispute;
  /** Linked-account state change (kind "account" only). */
  account?: ParsedAccountEvent;
  /** Transfer facts (kind "transfer" only). */
  transfer?: ParsedTransfer;
  /** Body with instrument and personal data removed: this is what is stored in payments.webhook_event. */
  redactedPayload: Record<string, unknown>;
}

export type ProviderPaymentStatus =
  | { status: "SUCCESS"; providerPaymentId: string; amountPaise: number; method: string | null }
  | { status: "FAILED"; providerPaymentId: string | null; failureCode: string | null }
  | { status: "PENDING" }
  | { status: "NOT_FOUND" };

/** One seller share of a Route order. S1 only maps it; nothing creates transfers before slice S5. */
export interface OrderTransfer {
  linkedAccountId: string;
  amountPaise: number;
  onHold: boolean;
  notes?: Record<string, string>;
}

export interface CreateOrderInput {
  orderId: string;
  amountPaise: number;
  idempotencyKey: string;
  /** Unique per order and attempt, max 40 chars (Razorpay). Built by orderReceipt(intentId, attemptNo). */
  receipt?: string;
  notes?: Record<string, string>;
  transfers?: OrderTransfer[];
  /** payments.payment_intent.pa_attempt_no (column arrives in slice S2). */
  attemptNo?: number;
}

export interface CreateRefundInput {
  providerPaymentId: string;
  /** The refund's business idempotency key (payments.refund.idempotency_key). Never a fresh value on retry (D3). */
  refundKey: string;
  amountPaise: number;
  /** "normal" (5 to 7 working days) or "optimum"; no default is invented here (PHASES #96). */
  speed?: "normal" | "optimum";
  notes?: Record<string, string>;
  /** Razorpay refund receipt; defaults to wireKey. Max 36 chars used. */
  receipt?: string;
  /** payments.refund.attempt_id (duplicate-payment refunds, S3). */
  attemptId?: string;
  /** kind(2) + 32 hex of sha256(business key); sent as X-Refund-Idempotency AND receipt. Derived from refundKey when absent. */
  wireKey?: string;
}

export interface ProviderRefundStatus {
  status: "pending" | "processed" | "failed";
  failureCode?: string;
}

/**
 * Why a provider refused a refund (RAZORPAY-PLAN B6 item 7, G2). The adapter maps the provider's own error to one of these; the executor turns each into
 * a state: insufficient_balance -> awaiting_float (finance adds funds, then releases it); not_refundable (a payment older than the provider's limit, or
 * any other permanent refusal) and already_refunded -> the finance desk (manual). Any other error stays a plain error and is retried, by fetching first.
 */
export type RefundFailureKind = "insufficient_balance" | "not_refundable" | "already_refunded";

export class ProviderRefundError extends Error {
  constructor(
    readonly kind: RefundFailureKind,
    readonly providerCode: string | null,
  ) {
    super(`provider refused the refund: ${kind}`);
    this.name = "ProviderRefundError";
  }
}

/** A refund the provider already holds for a payment (found by our receipt or notes.korza_refund_id), used to resolve an unknown outcome. */
export interface FoundRefund extends ProviderRefundStatus {
  paRefundId: string;
}

/**
 * One row of the provider's settlement reconciliation report (Razorpay: GET /v1/settlements/recon/combined, docs/api/settlements/fetch-recon). Only the
 * fields the books use, values limited to string, number, boolean or null; the database validates every one again and rejects what it cannot read.
 */
export type ReconRow = Record<string, string | number | boolean | null>;

export interface ReconPageInput {
  /** The settlement day, as received (Razorpay's year / month / day parameters). */
  year: number;
  month: number;
  day: number;
  /** 1 to 1000 */
  count: number;
  skip: number;
}

/** One Route transfer as the provider shows it (RAZORPAY-PLAN S5). Every field is read defensively; fields marked [UNVERIFIED] in the adapter. */
export interface ProviderTransfer {
  paTransferId: string;
  status: string | null;
  /** pending | settled | on_hold ... null when the provider omits it */
  settlementStatus: string | null;
  /** null when the provider omits it (never guessed) */
  onHold: boolean | null;
  amountPaise: number;
  amountReversedPaise: number;
  recipient: string | null;
  recipientSettlementId: string | null;
  notes: Record<string, string>;
}

/** Why the provider refused a transfer call. Anything else is an unknown outcome and is never repeated blindly. */
export type TransferFailureKind = "insufficient_balance" | "refused";

export class ProviderTransferError extends Error {
  constructor(
    readonly kind: TransferFailureKind,
    readonly providerCode: string | null,
  ) {
    super(`provider refused the transfer call: ${kind}`);
    this.name = "ProviderTransferError";
  }
}

/** Route operations (RAZORPAY-PLAN B3, B6, C2). Optional on the interface: the mock has none and a seller on the mock never has a transfer. */
export interface TransferOps {
  fetchTransfer(paTransferId: string): Promise<ProviderTransfer | null>;
  /** GET /v1/payments/{id}/transfers: how a transfer created by the order call is learned (matched by notes.korza_transfer_id). */
  listPaymentTransfers(providerPaymentId: string): Promise<ProviderTransfer[]>;
  /** PATCH on_hold. Sets a value, so repeating it is harmless. */
  setTransferHold(paTransferId: string, onHold: boolean): Promise<ProviderTransfer>;
  /** POST /v1/transfers/{id}/reversals. NOT idempotent at the provider: the caller records amount_reversed before and fetches before any repeat. */
  reverseTransfer(
    paTransferId: string,
    amountPaise: number,
  ): Promise<{ paReversalId: string | null }>;
  /** POST /v1/transfers (direct transfer, X-Transfer-Idempotency = wireKey): the platform-funded top-up and the restore after a failed refund. */
  createDirectTransfer(input: {
    linkedAccountId: string;
    amountPaise: number;
    wireKey: string;
    notes: Record<string, string>;
    onHold: boolean;
  }): Promise<ProviderTransfer>;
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
  verifyWebhookSignature(
    rawBody: string,
    headers: Record<string, string | undefined>,
  ): boolean | Promise<boolean>;
  /**
   * Throws WebhookParseError for a body that is not a webhook this provider can read. Headers are passed because Razorpay carries
   * the event id in x-razorpay-event-id, not in the body.
   */
  parseWebhook(rawBody: string, headers?: Record<string, string | undefined>): ParsedWebhook;
  /**
   * For the "debited, no webhook" polling job (05 s29). Razorpay: GET /v1/orders/{id}/payments and the CAPTURED payment is chosen
   * among the order's attempts.
   */
  fetchPaymentStatus(providerOrderId: string): Promise<ProviderPaymentStatus>;
  /** Creates the provider-side refund. Idempotent on refundKey: the same key returns the same paRefundId. */
  createRefund(input: CreateRefundInput): Promise<{ paRefundId: string } & ProviderRefundStatus>;
  /** Current state of a refund, for the executor's polling pass (webhooks are the other path). */
  fetchRefundStatus(paRefundId: string): Promise<ProviderRefundStatus>;
  /**
   * One page of the settlement reconciliation report for a day, read only. Optional: the mock has no report. The poller pages with count and skip and
   * hands every row to the database untouched (api.recon_ingest_rows); nothing here decides a match.
   */
  fetchReconPage?(input: ReconPageInput): Promise<{ items: ReconRow[] }>;
  /**
   * Looks for a refund of this payment that carries our receipt or notes.korza_refund_id. The way an unknown outcome (crash or timeout around
   * createRefund) is resolved: by fetching, never by repeating the call blindly (plan D1). Null when the provider holds none. Optional: the mock
   * has no "unknown" state.
   */
  /** Route operations; absent on the mock. */
  readonly transfers?: TransferOps;
  findRefund?(input: {
    providerPaymentId: string;
    receipt: string;
    korzaRefundId: string;
  }): Promise<FoundRefund | null>;
}
