// Hyperlocal delivery provider interface (docs/HYPERLOCAL-PLAN.md, PRD 5.2). One interface for every partner:
//   quote · book · track · cancel · lookup · verifyWebhook · parseWebhook · capabilities
// Nothing here knows a vendor. Adapters: mock-provider.ts (the only one that runs), porter-provider.ts and shadowfax-provider.ts (stubs that
// throw ProviderNotConfigured and list what is still unknown [U]). A webhook body is NEVER trusted until verifyWebhook(rawBody, headers) is true.
// The adapter never talks to our database: the worker jobs do, through the logistics.* functions of migration 0172.

/** The canonical booking statuses (logistics.status_rank). `delayed` is a note: it moves nothing. */
export type CanonicalStatus =
  | "booked"
  | "assigned"
  | "picked_up"
  | "out_for_delivery"
  | "delivered"
  | "cancelled"
  | "failed"
  | "delayed";

export interface EventExtra {
  tracking_url?: string;
  rider_label?: string; // first name only
  final_fare_paise?: number;
  cancelled_by?: "partner";
  cancel_reason?: string;
  failure_code?: "no_rider" | "rejected" | "provider_error";
  back_edge?: boolean; // the explicit reassignment step back: assigned -> booked
  note?: string;
}

export interface CanonicalEvent {
  /** Unique per (provider, event): the dedupe key. */
  eventKey: string;
  externalId: string;
  status: CanonicalStatus;
  occurredAt: Date;
  extra: EventExtra;
  /** What is stored as the raw payload: redacted, no name, phone or street. */
  redacted: Record<string, unknown>;
}

export interface QuoteInput {
  pickupPincode: string;
  dropPincode: string;
  vehicle: string;
  weightBand: string;
}

export interface QuoteResult {
  serviceable: boolean;
  farePaise?: number;
  etaMinutes?: number;
  raw?: Record<string, unknown>;
}

export interface BookInput {
  /** Our business key `book:{shipment}:{attempt}`; sent as the partner's client reference where the partner takes one. */
  idempotencyKey: string;
  reference: string;
  pickup: { shop: string; label: string; address: unknown; pincode: string };
  drop: {
    name: string;
    phone: string;
    line1: string;
    line2?: string | null;
    city: string;
    pincode: string;
  };
  items: number;
  weightBand: string;
  vehicle: string;
  /** The quoted fare, so an adapter that can ask the partner for a price cap does. */
  quotedFarePaise?: number;
  /** Test and mock aid: the mock reads the drop pincode, a real adapter ignores it. */
}

export type BookFailure =
  "unserviceable" | "no_rider" | "price_changed" | "provider_error" | "timeout" | "rejected";

export type BookResult =
  | { ok: true; externalId: string; farePaise: number; trackingUrl?: string; riderLabel?: string }
  | { ok: false; failureCode: BookFailure; externalId?: string };

export interface TrackContext {
  externalId: string;
  bookedAt: Date;
  dropPincode: string | null;
}

export interface Capabilities {
  /** Can the partner tell us a booking by our reference (needed to recover a booking stuck in 'requested'). */
  lookupByReference: boolean;
  /** Does the partner collect cash on delivery. false until a partner confirms it in writing [U]. */
  cod: boolean;
  /** Minimum seconds between track calls for one booking (Porter: 60 [V]). */
  minTrackIntervalSeconds: number;
}

export interface HyperlocalProvider {
  readonly name: string;
  readonly capabilities: Capabilities;
  quote(input: QuoteInput): Promise<QuoteResult>;
  book(input: BookInput): Promise<BookResult>;
  track(ctx: TrackContext, now?: Date): Promise<CanonicalEvent[]>;
  cancel(externalId: string): Promise<{ ok: boolean }>;
  /** Find a booking by our idempotency key; null when the partner has none. */
  lookup(idempotencyKey: string): Promise<{ externalId: string; farePaise: number } | null>;
  verifyWebhook(
    rawBody: string,
    headers: Record<string, string | undefined>,
  ): boolean | Promise<boolean>;
  /** Only called on a verified body. Throws WebhookParseError when it cannot be read. */
  parseWebhook(rawBody: string): CanonicalEvent[];
}

export class WebhookParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookParseError";
  }
}

/** A provider whose adapter is a stub, or whose credentials are not set. The job turns it into a failed booking (provider_error). */
export class ProviderNotConfigured extends Error {
  constructor(
    readonly provider: string,
    detail: string,
  ) {
    super(`provider_not_configured: ${provider}: ${detail}`);
    this.name = "ProviderNotConfigured";
  }
}

/** The partner did not answer in time. The job records failure 'timeout'; whether the partner booked anyway is found by lookup(). */
export class ProviderTimeout extends Error {
  constructor(readonly provider: string) {
    super(`provider_timeout: ${provider}`);
    this.name = "ProviderTimeout";
  }
}
