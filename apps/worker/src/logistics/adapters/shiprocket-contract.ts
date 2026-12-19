// What we still do not know about Shiprocket (or any courier aggregator), as DATA. Every wire detail a courier adapter needs is one field of CourierContract;
// each is null until the provider's WRITTEN API contract is in hand [U] (docs/COURIER-PLAN.md). Nothing here is a guess: do not fill a field from memory, a blog or a
// search summary. While a field is null a future adapter must throw provider_not_configured BEFORE any network call. Credentials are never here: only a secret NAME
// lives in logistics.courier_account.credentials_ref. The mock courier lives in the database (0212) and does not use this file.
// The shapes are our own canonical ones (what the lifecycle functions already take: logistics.courier_apply_event(awb, event_key, status, occurred_at, note, source)).

export type CourierStatus =
  | "pickup_scheduled"
  | "picked_up"
  | "in_transit"
  | "out_for_delivery"
  | "delivery_attempt_failed"
  | "delivered"
  | "rto_initiated"
  | "rto_in_transit"
  | "rto_delivered"
  | "lost"
  | "damaged"
  | "delayed"
  | "pickup_missed";

export interface CourierEvent {
  /** Must be stable for the same partner event: it is the dedupe key. */
  eventKey: string;
  status: CourierStatus;
  occurredAt: string;
  note?: string;
}

export interface CourierBookInput {
  /** Our reference for the booking attempt: 'awb:{shipment}:{attempt}'. */
  idempotencyKey: string;
  pickupPincode: string;
  dropPincode: string;
  weightG: number;
  prepaid: true;
}

export interface CourierBookAnswer {
  externalId: string;
  awbCode: string;
  courierName: string;
  trackingUrl?: string;
}

export interface CourierContract {
  baseUrl: string | null;
  /** Token exchange or header from the secret value [U]. */
  auth: ((secret: string) => Record<string, string>) | null;
  serviceability: { path: string; parse: (json: unknown) => boolean } | null;
  book: {
    path: string;
    body: (i: CourierBookInput) => unknown;
    parse: (json: unknown) => CourierBookAnswer;
  } | null;
  /** The label is a file at the provider: we store only a link or nothing, never the file in the database. */
  label: { path: (externalId: string) => string; parse: (json: unknown) => { url: string } } | null;
  track: { path: (awbCode: string) => string; parse: (json: unknown) => CourierEvent[] } | null;
  cancel: { method: "POST" | "DELETE"; path: (externalId: string) => string } | null;
  webhook: {
    verify: (
      rawBody: string,
      headers: Record<string, string | undefined>,
      secrets: string[],
    ) => boolean;
    parse: (rawBody: string) => CourierEvent[];
  } | null;
  /** Failed-delivery (NDR) action API: ask for a re-attempt or a return [U]. */
  ndrAction: {
    path: string;
    body: (awbCode: string, action: "reattempt" | "return") => unknown;
  } | null;
  /** Does the courier collect cash on delivery [U]. COURIER stays prepaid-only until written confirmation and a COD decision. */
  cod: boolean;
}

/** All unknown. */
export const SHIPROCKET_CONTRACT: CourierContract = {
  baseUrl: null,
  auth: null,
  serviceability: null,
  book: null,
  label: null,
  track: null,
  cancel: null,
  webhook: null,
  ndrAction: null,
  cod: false,
};
