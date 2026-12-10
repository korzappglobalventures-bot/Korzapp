// Deterministic MOCK payment provider for development and tests. No network, no vendor keys.
// Webhook signature: hex HMAC-SHA256(secret, rawBody) in the `x-mock-signature` header.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  type CreateOrderInput,
  type ParsedWebhook,
  type PaymentProvider,
  type ProviderPaymentStatus,
  WebhookParseError,
} from "./provider.js";

export const MOCK_SIGNATURE_HEADER = "x-mock-signature";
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
    })
    .passthrough(), // extra fields (card, vpa, customer ...) are accepted and then dropped by redaction
});

export class MockProvider implements PaymentProvider {
  readonly name = "mock";
  private readonly statuses = new Map<string, ProviderPaymentStatus>();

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
    const kind =
      type === "payment.captured" ? "captured" : type === "payment.failed" ? "failed" : "other";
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
    for (const k of ["order_id", "payment_id", "amount_paise", "method", "failure_code"] as const) {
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
      redactedPayload: redacted,
    };
  }

  fetchPaymentStatus(providerOrderId: string): Promise<ProviderPaymentStatus> {
    return Promise.resolve(this.statuses.get(providerOrderId) ?? { status: "NOT_FOUND" });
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
