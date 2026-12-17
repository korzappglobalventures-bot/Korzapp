// What we still do not know about Porter, as DATA. Every wire detail the adapter needs is one field of PorterContract; each is null until Porter's written API
// contract is in hand [U] (docs/HYPERLOCAL-PLAN.md section 1). While a field is null, the adapter throws ProviderNotConfigured BEFORE any network call.
// Nothing here is a guess: do not fill a field from memory, a blog or a search summary. When the contract arrives, fill the fields and add recorded
// responses to porter-provider.test.ts. Facts read on Porter's public page [V]: Get Quote flags unserviceable places; Create Order returns a tracking link and
// takes one pickup and one drop; Track Order allows one call a minute per order; webhooks exist; only two-wheelers by API.
import type {
  BookInput,
  CanonicalEvent,
  QuoteInput,
  QuoteResult,
  TrackContext,
} from "./provider.js";

export interface PorterBookAnswer {
  externalId: string;
  farePaise: number;
  trackingUrl?: string;
  riderLabel?: string;
}

export interface PorterContract {
  /** UAT and production hosts differ [U]. */
  baseUrl: string | null;
  /** Authentication header(s) from the secret value [U]. */
  auth: ((secret: string) => Record<string, string>) | null;
  quote: {
    method: "GET" | "POST";
    path: string;
    body: (i: QuoteInput) => unknown;
    parse: (json: unknown) => QuoteResult;
  } | null;
  book: {
    path: string;
    /** Must carry our idempotency key as the partner's reference IF the partner takes one [U]. */
    body: (i: BookInput) => unknown;
    parse: (json: unknown) => PorterBookAnswer;
  } | null;
  track: {
    path: (externalId: string) => string;
    parse: (json: unknown, ctx: TrackContext) => CanonicalEvent[];
  } | null;
  cancel: { method: "POST" | "DELETE"; path: (externalId: string) => string } | null;
  /** Lookup by our reference; null when Porter offers none (then a booking stuck in 'requested' is handled by staff). */
  lookup: {
    path: (key: string) => string;
    parse: (json: unknown) => { externalId: string; farePaise: number } | null;
  } | null;
  webhook: {
    verify: (
      rawBody: string,
      headers: Record<string, string | undefined>,
      secrets: string[],
    ) => boolean;
    parse: (rawBody: string) => CanonicalEvent[];
  } | null;
  /** Does Porter collect cash on delivery [U]. Stays false until written confirmation. */
  cod: boolean;
  /** Does a quote or a booking need coordinates [U]. */
  needsCoordinates: boolean | null;
}

/** All unknown. The only non-null value is the one published fact we rely on: one track call a minute (see capabilities). */
export const PORTER_CONTRACT: PorterContract = {
  baseUrl: null,
  auth: null,
  quote: null,
  book: null,
  track: null,
  cancel: null,
  lookup: null,
  webhook: null,
  cod: false,
  needsCoordinates: null,
};
