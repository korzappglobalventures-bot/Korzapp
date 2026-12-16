// Deterministic MOCK hyperlocal partner for development and tests. No network, no vendor keys, no randomness: what happens to a booking is decided by
// the LAST DIGIT OF THE DROP PINCODE, so a click-through or a test can ask for any case by picking a pincode:
//   0, 8  normal: booked, assigned, picked up, out for delivery, delivered
//   1     unserviceable: the quote says so
//   2     no rider found: book fails
//   3     the partner cancels after assigning a rider
//   4     price changed: book succeeds at the quoted fare + 500 paise (the database refuses it above the tolerance)
//   5     delayed: a "delayed" note after pickup, then delivered
//   6     delivery failed: the rider cannot hand the parcel over
//   7     timeout: book does not answer (lookup then says the partner has no booking)
//   9     reassignment: the rider changes once (the one allowed step back), then delivered
// The partner side is STATELESS: events are a pure function of (booking key, booked-at time, drop pincode, now), so a restart loses nothing and every event can be
// re-sent safely (the database dedupes by event key). Events reach the system the way a real partner's would: as signed webhook bodies
// (signEvent / the simulator job) verified by verifyWebhook, then parseWebhook. Webhook signature: hex HMAC-SHA256(secret, rawBody) in `x-mock-signature`.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  type BookInput,
  type BookResult,
  type CanonicalEvent,
  type CanonicalStatus,
  type EventExtra,
  type HyperlocalProvider,
  type QuoteInput,
  type QuoteResult,
  type TrackContext,
  ProviderTimeout,
  WebhookParseError,
} from "./provider.js";

export const MOCK_SIGNATURE_HEADER = "x-mock-signature";
export const DEV_MOCK_HYPERLOCAL_SECRET = "dev-only-mock-hyperlocal-secret";

export type MockScenario =
  | "normal"
  | "unserviceable"
  | "no_rider"
  | "partner_cancels"
  | "price_changed"
  | "delayed"
  | "delivery_failed"
  | "timeout"
  | "reassigned";

export function scenarioFor(dropPincode: string | null | undefined): MockScenario {
  switch (dropPincode?.slice(-1)) {
    case "1":
      return "unserviceable";
    case "2":
      return "no_rider";
    case "3":
      return "partner_cancels";
    case "4":
      return "price_changed";
    case "5":
      return "delayed";
    case "6":
      return "delivery_failed";
    case "7":
      return "timeout";
    case "9":
      return "reassigned";
    default:
      return "normal";
  }
}

export function signMockBody(secret: string, rawBody: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function mockExternalId(idempotencyKey: string): string {
  return `mock_${createHash("sha256").update(idempotencyKey, "utf8").digest("hex").slice(0, 24)}`;
}

const WireEvent = z.object({
  id: z.string().min(1).max(200),
  external_id: z.string().min(1).max(200),
  status: z.enum([
    "booked",
    "assigned",
    "picked_up",
    "out_for_delivery",
    "delivered",
    "cancelled",
    "failed",
    "delayed",
  ]),
  occurred_at: z.string().datetime(),
  tracking_url: z.string().url().optional(),
  rider_label: z.string().max(60).optional(),
  final_fare_paise: z.number().int().nonnegative().optional(),
  cancelled_by: z.literal("partner").optional(),
  cancel_reason: z.string().max(300).optional(),
  failure_code: z.enum(["no_rider", "rejected", "provider_error"]).optional(),
  back_edge: z.boolean().optional(),
  note: z.string().max(200).optional(),
});

function toWire(e: CanonicalEvent): Record<string, unknown> {
  return {
    id: e.eventKey,
    external_id: e.externalId,
    status: e.status,
    occurred_at: e.occurredAt.toISOString(),
    ...e.extra,
  };
}

export class MockHyperlocalProvider implements HyperlocalProvider {
  readonly name = "mock";
  readonly capabilities = {
    lookupByReference: true,
    cod: false,
    minTrackIntervalSeconds: 0,
  } as const;

  /** stepSeconds: how long each stage takes (a click-through wants ~20, a test passes 1). */
  constructor(
    private readonly secret: string,
    private readonly stepSeconds = 20,
  ) {}

  quote(input: QuoteInput): Promise<QuoteResult> {
    if (scenarioFor(input.dropPincode) === "unserviceable")
      return Promise.resolve({ serviceable: false });
    const digits = (input.pickupPincode + input.dropPincode)
      .split("")
      .reduce((a, c) => a + Number(c), 0);
    return Promise.resolve({
      serviceable: true,
      farePaise: 3000 + 100 * (digits % 10),
      etaMinutes: 25 + (digits % 6) * 5,
      raw: { provider: "mock", vehicle: input.vehicle, weight_band: input.weightBand },
    });
  }

  book(input: BookInput): Promise<BookResult> {
    const sc = scenarioFor(input.drop.pincode);
    if (sc === "timeout") return Promise.reject(new ProviderTimeout("mock"));
    if (sc === "unserviceable") return Promise.resolve({ ok: false, failureCode: "unserviceable" });
    if (sc === "no_rider") return Promise.resolve({ ok: false, failureCode: "no_rider" });
    const base = input.quotedFarePaise ?? 3500;
    const ext = mockExternalId(input.idempotencyKey);
    return Promise.resolve({
      ok: true,
      externalId: ext,
      farePaise: sc === "price_changed" ? base + 500 : base,
      trackingUrl: `https://mock-partner.example/track/${ext}`,
    });
  }

  lookup(idempotencyKey: string): Promise<{ externalId: string; farePaise: number } | null> {
    // a booking stuck in 'requested' is recovered only for the cases where the mock partner would have booked; scenario 7 never did
    return Promise.resolve({ externalId: mockExternalId(idempotencyKey), farePaise: 3500 });
  }

  cancel(externalId: string): Promise<{ ok: boolean }> {
    // the mock partner accepts a cancel until the rider has the parcel; the database already refuses a cancel after pickup, so it is always ok here
    void externalId;
    return Promise.resolve({ ok: true });
  }

  /** Every event due by `now`, oldest first. Pure: the same inputs give the same events, so re-sending is harmless. */
  track(ctx: TrackContext, now: Date = new Date()): Promise<CanonicalEvent[]> {
    const step = this.stepSeconds * 1000;
    const k = Math.floor((now.getTime() - ctx.bookedAt.getTime()) / step);
    const ext = ctx.externalId;
    const at = (n: number) => new Date(ctx.bookedAt.getTime() + n * step);
    const ev = (
      key: string,
      status: CanonicalStatus,
      n: number,
      extra: EventExtra = {},
    ): CanonicalEvent => ({
      eventKey: `mock:${ext}:${key}`,
      externalId: ext,
      status,
      occurredAt: at(n),
      extra,
      redacted: { provider: "mock", external_id: ext, status, occurred_at: at(n).toISOString() },
    });
    const rider = { rider_label: "Ravi" };
    const sc = scenarioFor(ctx.dropPincode);
    const all: Array<[number, CanonicalEvent]> = [
      [0, ev("booked", "booked", 0, { tracking_url: `https://mock-partner.example/track/${ext}` })],
    ];
    const push = (n: number, e: CanonicalEvent) => all.push([n, e]);
    switch (sc) {
      case "partner_cancels":
        push(1, ev("assigned", "assigned", 1, rider));
        push(
          2,
          ev("cancelled", "cancelled", 2, {
            cancelled_by: "partner",
            cancel_reason: "rider unavailable",
          }),
        );
        break;
      case "delivery_failed":
        push(1, ev("assigned", "assigned", 1, rider));
        push(2, ev("picked_up", "picked_up", 2));
        push(3, ev("out_for_delivery", "out_for_delivery", 3));
        push(
          4,
          ev("failed", "failed", 4, {
            failure_code: "rejected",
            cancel_reason: "customer not reachable",
          }),
        );
        break;
      case "delayed":
        push(1, ev("assigned", "assigned", 1, rider));
        push(2, ev("picked_up", "picked_up", 2));
        push(3, ev("delayed", "delayed", 3, { note: "traffic" }));
        push(4, ev("out_for_delivery", "out_for_delivery", 4));
        push(5, ev("delivered", "delivered", 5));
        break;
      case "reassigned":
        push(1, ev("assigned", "assigned", 1, rider));
        push(2, ev("reassigned", "booked", 2, { back_edge: true }));
        push(3, ev("assigned2", "assigned", 3, { rider_label: "Imran" }));
        push(4, ev("picked_up", "picked_up", 4));
        push(5, ev("out_for_delivery", "out_for_delivery", 5));
        push(6, ev("delivered", "delivered", 6));
        break;
      default:
        push(1, ev("assigned", "assigned", 1, rider));
        push(2, ev("picked_up", "picked_up", 2));
        push(3, ev("out_for_delivery", "out_for_delivery", 3));
        push(4, ev("delivered", "delivered", 4));
    }
    return Promise.resolve(all.filter(([n]) => n <= k).map(([, e]) => e));
  }

  verifyWebhook(rawBody: string, headers: Record<string, string | undefined>): boolean {
    const given = headers[MOCK_SIGNATURE_HEADER];
    if (typeof given !== "string" || !/^[0-9a-f]{64}$/i.test(given)) return false;
    const want = Buffer.from(signMockBody(this.secret, rawBody), "hex");
    const got = Buffer.from(given, "hex");
    return got.length === want.length && timingSafeEqual(got, want);
  }

  parseWebhook(rawBody: string): CanonicalEvent[] {
    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      throw new WebhookParseError("invalid_json");
    }
    const p = WireEvent.safeParse(json);
    if (!p.success) throw new WebhookParseError("invalid_shape");
    const w = p.data;
    const extra: EventExtra = {};
    if (w.tracking_url) extra.tracking_url = w.tracking_url;
    if (w.rider_label) extra.rider_label = w.rider_label;
    if (w.final_fare_paise !== undefined) extra.final_fare_paise = w.final_fare_paise;
    if (w.cancelled_by) extra.cancelled_by = w.cancelled_by;
    if (w.cancel_reason) extra.cancel_reason = w.cancel_reason;
    if (w.failure_code) extra.failure_code = w.failure_code;
    if (w.back_edge) extra.back_edge = true;
    if (w.note) extra.note = w.note;
    return [
      {
        eventKey: w.id,
        externalId: w.external_id,
        status: w.status,
        occurredAt: new Date(w.occurred_at),
        extra,
        // the stored raw payload: our own wire shape minus free text a partner could fill with personal data
        redacted: {
          provider: "mock",
          external_id: w.external_id,
          status: w.status,
          occurred_at: w.occurred_at,
        },
      },
    ];
  }

  /** What a real partner would send: the wire body and its signature header for one canonical event. */
  signEvent(e: CanonicalEvent): { rawBody: string; headers: Record<string, string> } {
    const rawBody = JSON.stringify(toWire(e));
    return {
      rawBody,
      headers: {
        [MOCK_SIGNATURE_HEADER]: signMockBody(this.secret, rawBody),
        "content-type": "application/json",
      },
    };
  }
}
