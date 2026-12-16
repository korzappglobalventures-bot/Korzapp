// Porter adapter: a STUB. Nothing here calls Porter. Every method throws ProviderNotConfigured until the owner holds Porter's written API contract.
// Facts read on Porter's public page [V] (docs/HYPERLOCAL-PLAN.md section 1): Get Quote also reports unserviceable places; Create Order returns a tracking link
// and takes one pickup and one drop; Track Order allows one call per minute per order; webhooks exist; only two-wheelers by API.
// STILL UNKNOWN [U], to be answered in writing before this file is written: the authentication scheme; the webhook signature and delivery guarantees;
// whether create-order takes a client reference or idempotency key that de-duplicates; cash on delivery and OTP at the drop; weight and size limits and other
// vehicle types; the UAT and production hosts; cancellation fees and what happens when the partner cancels after assigning; reverse pickup for returns;
// minimum monthly volume and the wallet model; whether a quote needs coordinates (we hold pincodes only).
import {
  type BookInput,
  type BookResult,
  type CanonicalEvent,
  type Capabilities,
  type HyperlocalProvider,
  type QuoteInput,
  type QuoteResult,
  type TrackContext,
  ProviderNotConfigured,
} from "./provider.js";

export class StubProvider implements HyperlocalProvider {
  readonly capabilities: Capabilities;
  constructor(
    readonly name: "porter" | "shadowfax",
    minTrackIntervalSeconds: number,
  ) {
    this.capabilities = { lookupByReference: false, cod: false, minTrackIntervalSeconds };
  }
  private err(): ProviderNotConfigured {
    return new ProviderNotConfigured(
      this.name,
      "adapter not written: waiting for the partner's API contract",
    );
  }
  private fail<T>(): Promise<T> {
    return Promise.reject(this.err());
  }
  quote(input: QuoteInput): Promise<QuoteResult> {
    void input;
    return this.fail();
  }
  book(input: BookInput): Promise<BookResult> {
    void input;
    return this.fail();
  }
  track(ctx: TrackContext): Promise<CanonicalEvent[]> {
    void ctx;
    return this.fail();
  }
  cancel(externalId: string): Promise<{ ok: boolean }> {
    void externalId;
    return this.fail();
  }
  lookup(key: string): Promise<{ externalId: string; farePaise: number } | null> {
    void key;
    return this.fail();
  }
  verifyWebhook(): boolean {
    return false; // an unverifiable body is never applied
  }
  parseWebhook(): CanonicalEvent[] {
    throw this.err();
  }
}

/** Porter: one track call a minute per order [V]. */
export const buildPorterStub = (): StubProvider => new StubProvider("porter", 60);
/** Shadowfax: no public documentation found [U]; the interval is a placeholder until a contract exists. */
export const buildShadowfaxStub = (): StubProvider => new StubProvider("shadowfax", 60);
