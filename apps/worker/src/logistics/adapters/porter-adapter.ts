// Porter adapter: the machinery, with every wire detail taken from a PorterContract (porter-contract.ts). With the real PORTER_CONTRACT all of it is null, so each
// method throws ProviderNotConfigured before any network call: nothing here has ever talked to Porter. What IS real and tested on fake responses: the timeout,
// the mapping of HTTP and network failures to our failure codes, the one-call-a-minute guard on track, secrets read by NAME at call time (never stored, never
// logged), and "an unverifiable webhook is never applied". `fetch` is injected so tests (and a future proxy) control the network.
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
  ProviderTimeout,
} from "./provider.js";
import type { PorterContract } from "./porter-contract.js";

export interface PorterDeps {
  contract: PorterContract;
  /** Reads the secret VALUE by its configured NAME (from the worker environment); undefined when unset. */
  getSecret: (name: string) => string | undefined;
  /** The secret NAMES: one for the API credential, one (comma list: current,previous) for webhook verification. */
  apiSecretName: string;
  webhookSecretName: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}

export class PorterProvider implements HyperlocalProvider {
  readonly name = "porter";
  readonly capabilities: Capabilities;
  private readonly lastTrack = new Map<string, number>();
  constructor(private readonly d: PorterDeps) {
    this.capabilities = {
      lookupByReference: d.contract.lookup !== null,
      cod: d.contract.cod,
      minTrackIntervalSeconds: 60,
    };
  }

  private unknown(what: string): ProviderNotConfigured {
    return new ProviderNotConfigured("porter", `contract field not known yet: ${what}`);
  }

  /** One authenticated call. Throws ProviderNotConfigured (before the network) or ProviderTimeout; returns status and parsed JSON (null if not JSON). */
  private async call(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; json: unknown }> {
    const c = this.d.contract;
    if (!c.baseUrl) throw this.unknown("baseUrl");
    if (!c.auth) throw this.unknown("auth");
    const secret = this.d.getSecret(this.d.apiSecretName);
    if (!secret) throw new ProviderNotConfigured("porter", "the API secret is not set");
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.d.timeoutMs ?? 10_000);
    try {
      const res = await (this.d.fetch ?? fetch)(c.baseUrl + path, {
        method,
        headers: { "content-type": "application/json", ...c.auth(secret) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: ctl.signal,
      });
      const text = await res.text();
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      return { status: res.status, json };
    } catch (err) {
      if (err instanceof ProviderNotConfigured) throw err;
      if ((err as { name?: string }).name === "AbortError") throw new ProviderTimeout("porter");
      throw new Error("porter_network_error");
    } finally {
      clearTimeout(timer);
    }
  }

  async quote(input: QuoteInput): Promise<QuoteResult> {
    const q = this.d.contract.quote;
    if (!q) throw this.unknown("quote");
    const r = await this.call(q.method, q.path, q.method === "POST" ? q.body(input) : undefined);
    if (r.status < 200 || r.status >= 300) throw new Error(`porter_quote_http_${r.status}`);
    return q.parse(r.json);
  }

  async book(input: BookInput): Promise<BookResult> {
    const b = this.d.contract.book;
    if (!b) throw this.unknown("book");
    let r: { status: number; json: unknown };
    try {
      r = await this.call("POST", b.path, b.body(input));
    } catch (err) {
      if (err instanceof ProviderNotConfigured || err instanceof ProviderTimeout) throw err;
      return { ok: false, failureCode: "provider_error" };
    }
    if (r.status === 408 || r.status === 504) return { ok: false, failureCode: "timeout" };
    if (r.status < 200 || r.status >= 300) return { ok: false, failureCode: "provider_error" };
    try {
      return { ok: true, ...b.parse(r.json) };
    } catch {
      // The partner answered 2xx but we cannot read it: it may have booked. The booking stays unresolved (lookup, or staff), never silently "failed and retried".
      return { ok: false, failureCode: "provider_error" };
    }
  }

  async track(ctx: TrackContext, now?: Date): Promise<CanonicalEvent[]> {
    const t = this.d.contract.track;
    if (!t) throw this.unknown("track");
    const clock = now ? now.getTime() : (this.d.now ?? Date.now)();
    const last = this.lastTrack.get(ctx.externalId);
    if (last !== undefined && clock - last < this.capabilities.minTrackIntervalSeconds * 1000) {
      return []; // Porter allows one call a minute per order [V]: ask less, never more
    }
    this.lastTrack.set(ctx.externalId, clock);
    const r = await this.call("GET", t.path(ctx.externalId));
    if (r.status < 200 || r.status >= 300) throw new Error(`porter_track_http_${r.status}`);
    return t.parse(r.json, ctx);
  }

  async cancel(externalId: string): Promise<{ ok: boolean }> {
    const c = this.d.contract.cancel;
    if (!c) throw this.unknown("cancel");
    const r = await this.call(c.method, c.path(externalId));
    return { ok: r.status >= 200 && r.status < 300 };
  }

  async lookup(key: string): Promise<{ externalId: string; farePaise: number } | null> {
    const l = this.d.contract.lookup;
    if (!l) throw this.unknown("lookup");
    const r = await this.call("GET", l.path(key));
    if (r.status === 404) return null;
    if (r.status < 200 || r.status >= 300) throw new Error(`porter_lookup_http_${r.status}`);
    return l.parse(r.json);
  }

  verifyWebhook(rawBody: string, headers: Record<string, string | undefined>): boolean {
    const w = this.d.contract.webhook;
    if (!w) return false; // an unverifiable body is never applied
    const raw = this.d.getSecret(this.d.webhookSecretName);
    const secrets = (raw ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (secrets.length === 0) return false;
    try {
      return w.verify(rawBody, headers, secrets) === true;
    } catch {
      return false;
    }
  }

  parseWebhook(rawBody: string): CanonicalEvent[] {
    const w = this.d.contract.webhook;
    if (!w) throw this.unknown("webhook");
    return w.parse(rawBody);
  }
}
