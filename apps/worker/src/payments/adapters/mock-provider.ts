// Deterministic MOCK payment provider for development and tests. No network, no vendor keys.
// Webhook signature: hex HMAC-SHA256(secret, rawBody) in the `x-mock-signature` header.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  type CreateOrderInput,
  type CreateRefundInput,
  type ParsedWebhook,
  type PaymentProvider,
  type ProviderPaymentStatus,
  type ProviderRefundStatus,
  WebhookParseError,
} from "./provider.js";

export const MOCK_SIGNATURE_HEADER = "x-mock-signature";
/** A refund of exactly this many paise is declined by the mock (exercises the refund failure path). */
export const MOCK_DECLINED_REFUND_PAISE = 1;
export const MOCK_REFUND_DECLINED_CODE = "mock_refund_declined";
/** Development-only default. A production worker must set MOCK_PA_WEBHOOK_SECRET explicitly (see buildMockProvider). */
export const DEV_MOCK_SECRET = "dev-only-mock-webhook-secret";

export function signMockBody(secret: string, rawBody: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

const Body = z.object({
  id: z.string().min(1).max(200),
  type: z.string().min(1).max(100),
  data: z
    .object({
      order_id: z.string().min(1).max(200).optional(),
      payment_id: z.string().min(1).max(200).optional(),
      amount_paise: z.number().int().positive().optional(),
      method: z.string().max(32).optional(),
      failure_code: z.string().max(100).optional(),
      pa_refund_id: z.string().min(1).max(200).optional(),
    })
    .passthrough(), // extra fields (card, vpa, customer ...) are accepted and then dropped by redaction
});

export class MockProvider implements PaymentProvider {
  readonly name = "mock";
  private readonly statuses = new Map<string, ProviderPaymentStatus>();
  private readonly declined = new Set<string>();

  constructor(private readonly secret: string) {}

  createOrder(input: CreateOrderInput): Promise<{ providerOrderId: string }> {
    const h = createHash("sha256").update(input.idempotencyKey, "utf8").digest("hex").slice(0, 32);
    return Promise.resolve({ providerOrderId: `mock_order_${h}` });
  }

  verifyWebhookSignature(rawBody: string, headers: Record<string, string | undefined>): boolean {
    const given = headers[MOCK_SIGNATURE_HEADER];
    if (typeof given !== "string" || !/^[0-9a-f]{64}$/i.test(given)) return false;
    const want = Buffer.from(signMockBody(this.secret, rawBody), "hex");
    const got = Buffer.from(given, "hex");
    return got.length === want.length && timingSafeEqual(got, want);
  }

  parseWebhook(rawBody: string): ParsedWebhook {
    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      throw new WebhookParseError("body is not JSON");
    }
    const parsed = Body.safeParse(json);
    if (!parsed.success) throw new WebhookParseError("body does not match the mock webhook shape");
    const { id, type, data } = parsed.data;
    const kind: ParsedWebhook["kind"] =
      type === "payment.captured"
        ? "captured"
        : type === "payment.failed"
          ? "failed"
          : type === "refund.processed"
            ? "refund_processed"
            : type === "refund.failed"
              ? "refund_failed"
              : "other";
    if ((kind === "refund_processed" || kind === "refund_failed") && !data.pa_refund_id) {
      throw new WebhookParseError(`${type} needs pa_refund_id`);
    }
    if (
      kind === "captured" &&
      (!data.order_id || !data.payment_id || data.amount_paise === undefined)
    ) {
      throw new WebhookParseError("payment.captured needs order_id, payment_id and amount_paise");
    }
    if (kind === "failed" && !data.order_id) {
      throw new WebhookParseError("payment.failed needs order_id");
    }
    const redacted: Record<string, unknown> = { id, type };
    const redactedData: Record<string, unknown> = {};
    for (const k of [
      "order_id",
      "payment_id",
      "amount_paise",
      "method",
      "failure_code",
      "pa_refund_id",
    ] as const) {
      if (data[k] !== undefined) redactedData[k] = data[k];
    }
    redacted["data"] = redactedData;
    return {
      eventId: id,
      eventType: type,
      kind,
      providerOrderId: data.order_id ?? null,
      providerPaymentId: data.payment_id ?? null,
      amountPaise: data.amount_paise ?? null,
      method: data.method ?? null,
      failureCode: data.failure_code ?? null,
      providerRefundId: data.pa_refund_id ?? null,
      redactedPayload: redacted,
    };
  }

  fetchPaymentStatus(providerOrderId: string): Promise<ProviderPaymentStatus> {
    return Promise.resolve(this.statuses.get(providerOrderId) ?? { status: "NOT_FOUND" });
  }

  /**
   * Deterministic: the id depends only on the refund key, so a retried call returns the same refund (D3). Amount
   * MOCK_DECLINED_REFUND_PAISE is declined at once ("failed" + mock_refund_declined); anything else starts "pending".
   */
  createRefund(input: CreateRefundInput): Promise<{ paRefundId: string } & ProviderRefundStatus> {
    const paRefundId = `mock_rf_${input.refundKey}`;
    if (input.amountPaise === MOCK_DECLINED_REFUND_PAISE) {
      this.declined.add(paRefundId);
      return Promise.resolve({
        paRefundId,
        status: "failed",
        failureCode: MOCK_REFUND_DECLINED_CODE,
      });
    }
    return Promise.resolve({ paRefundId, status: "pending" });
  }

  /**
   * The mock processes every refund instantly: the first poll after creation answers "processed". A declined refund keeps
   * answering "failed" (remembered in memory only, so a worker restart forgets it; the executor applies the failure in the
   * same pass that creates it).
   */
  fetchRefundStatus(paRefundId: string): Promise<ProviderRefundStatus> {
    return Promise.resolve(
      this.declined.has(paRefundId)
        ? { status: "failed", failureCode: MOCK_REFUND_DECLINED_CODE }
        : { status: "processed" },
    );
  }

  /** Test / dev helper: what fetchPaymentStatus will answer for an order (the "bank said so, webhook never came" case). */
  simulateStatus(providerOrderId: string, status: ProviderPaymentStatus): void {
    this.statuses.set(providerOrderId, status);
  }
}

/** Secret resolution: explicit config wins; the dev default is allowed outside production only. Returns null when none is allowed. */
export function buildMockProvider(cfg: {
  NODE_ENV: string;
  MOCK_PA_WEBHOOK_SECRET?: string | undefined;
}): MockProvider | null {
  const secret =
    cfg.MOCK_PA_WEBHOOK_SECRET ?? (cfg.NODE_ENV === "production" ? undefined : DEV_MOCK_SECRET);
  return secret ? new MockProvider(secret) : null;
}
