// Tiny Razorpay HTTP + crypto helpers (docs/RAZORPAY-PLAN.md E "SDK vs fetch", S1). Plain fetch, HTTP Basic auth, Web Crypto only: NO imports,
// NO dependency, no Node-only API, so the SAME FILE runs in the worker (Node) and in Edge Functions (Deno).
//
// TWO BYTE-IDENTICAL COPIES (the worker cannot import from supabase/ and an Edge Function cannot import from apps/):
//   apps/worker/src/payments/adapters/razorpay-http.ts          (this file, canonical: edit here)
//   supabase/functions/_shared/razorpay-http.ts                  (copy: `cp` this file over it)
// razorpay-http.parity.test.ts fails when they differ and also runs the same vectors through both.
//
// Rules kept here: no logging at all (an error carries Razorpay's public error fields only, never a request body, a key or a header);
// amounts are integer paise (assertPaise); the API version of every call is part of the path (/v1 or /v2, RULES 7); no retry here (the
// caller knows whether a call is safe to repeat, RAZORPAY-PLAN D1).

const enc = new TextEncoder();

/** Largest webhook body any of our code accepts (the worker consumer's cap; RAZORPAY-PLAN D2). */
export const WEBHOOK_MAX_BODY_BYTES_DEFAULT = 256 * 1024;

export class RazorpayConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RazorpayConfigError";
  }
}

/** Razorpay's public error fields (docs: error-handling). Never holds a request body, a key or a header. */
export class RazorpayApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    readonly description: string | null,
    readonly reason: string | null,
    readonly source: string | null,
    readonly step: string | null,
    readonly field: string | null,
  ) {
    super(`razorpay ${status} ${code ?? "error"}`);
    this.name = "RazorpayApiError";
  }
  /** 429, 5xx and network failures may be retried (with backoff and ONLY if the call is safe to repeat); 4xx never unchanged. */
  get retryable(): boolean {
    return this.status === 429 || this.status >= 500 || this.status === 0;
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// hex, hashing, HMAC, constant-time compare
// ---------------------------------------------------------------------------------------------------------------------------------
function toHex(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < b.length; i++) s += (b[i] as number).toString(16).padStart(2, "0");
  return s;
}

export async function sha256Hex(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

/** Hex HMAC-SHA256 of the exact string given (callers pass the RAW body text, never a re-serialised object). */
export async function hmacSha256Hex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

/** Compares two strings without an early exit on the first difference. Different lengths are not equal (length is not secret). */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** "current,previous" -> ["current","previous"]; blanks dropped (RAZORPAY_WEBHOOK_SECRETS, rotation overlap, RULES 2). */
export function parseSecretList(raw: string | undefined | null): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * True when `signature` is the hex HMAC-SHA256 of `rawBody` under ANY secret of the list (current + previous during rotation).
 * Every secret is always evaluated (no early exit), so timing does not say which one matched. An empty list, a missing header or a
 * header that is not 64 hex chars is false. `rawBody` must be the exact text received: a re-serialised body fails by design.
 */
export async function verifyRazorpaySignature(
  rawBody: string,
  signature: string | null | undefined,
  secrets: readonly string[],
): Promise<boolean> {
  if (typeof signature !== "string" || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  if (secrets.length === 0) return false;
  const given = signature.toLowerCase();
  let ok = false;
  for (const s of secrets) {
    const want = await hmacSha256Hex(s, rawBody);
    if (constantTimeEqual(want, given)) ok = true;
  }
  return ok;
}

/**
 * Checkout success-callback signature (docs: standard checkout, "verify payment signature"): hex HMAC-SHA256 of `${order_id}|${payment_id}`
 * under the KEY SECRET (not the webhook secret). `orderId` must be OUR stored provider order id, never the one Checkout returned.
 * A hint only: the caller still fetches the payment from the provider before anything changes (RAZORPAY-PLAN E).
 */
export async function verifyCheckoutSignature(
  orderId: string,
  paymentId: string,
  signature: string | null | undefined,
  keySecret: string,
): Promise<boolean> {
  if (typeof signature !== "string" || !/^[0-9a-f]{64}$/i.test(signature) || !keySecret)
    return false;
  const want = await hmacSha256Hex(keySecret, `${orderId}|${paymentId}`);
  return constantTimeEqual(want, signature.toLowerCase());
}

// ---------------------------------------------------------------------------------------------------------------------------------
// wire keys (RAZORPAY-PLAN D1): kind(2) + first 32 hex of sha256(business key), 34 chars, within every Razorpay key limit (<= 36)
// ---------------------------------------------------------------------------------------------------------------------------------
export const WIRE_KINDS = ["rf", "rc", "rl", "rd", "rg", "tr", "tx", "rv", "rs", "pi"] as const;
export type WireKind = (typeof WIRE_KINDS)[number];

export async function wireKey(kind: WireKind, businessKey: string): Promise<string> {
  if (!(WIRE_KINDS as readonly string[]).includes(kind))
    throw new RazorpayConfigError("unknown wire kind");
  if (businessKey.length === 0) throw new RazorpayConfigError("empty business key");
  return kind + (await sha256Hex(businessKey)).slice(0, 32);
}

/** Razorpay order receipt: "pi" + intent id as 32 hex + attempt number = 35 to 38 chars (max 40). */
export function orderReceipt(intentId: string, attemptNo: number): string {
  const hex = intentId.replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new RazorpayConfigError("intent id must be a uuid");
  if (!Number.isInteger(attemptNo) || attemptNo < 1 || attemptNo > 9999) {
    throw new RazorpayConfigError("attempt number must be 1 to 9999");
  }
  return `pi${hex}${attemptNo}`;
}

/** Integer paise only: floats, NaN, negatives and values above Number.MAX_SAFE_INTEGER never reach the wire (RULES 4). */
export function assertPaise(n: number, what = "amount"): number {
  if (!Number.isSafeInteger(n) || n <= 0)
    throw new RazorpayConfigError(`${what} must be a positive integer number of paise`);
  return n;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// key-prefix guard (RAZORPAY-PLAN I "Environment guard"). S8 rule: a LIVE key only in production, a TEST key never in production.
// (S1 to S7 refused live keys outright; S8 lifts that, the database model guard stays.)
// ---------------------------------------------------------------------------------------------------------------------------------
export type KeyMode = "test" | "live";

export function keyMode(keyId: string): KeyMode | null {
  if (/^rzp_test_[A-Za-z0-9]{6,}$/.test(keyId)) return "test";
  if (/^rzp_live_[A-Za-z0-9]{6,}$/.test(keyId)) return "live";
  return null;
}

/** Throws RazorpayConfigError (never echoing the key) unless the key may be used in this environment. */
export function guardKeyId(
  keyId: string,
  environment: "production" | "development" | "test",
): KeyMode {
  const mode = keyMode(keyId);
  if (mode === null)
    throw new RazorpayConfigError("razorpay key id must start with rzp_test_ or rzp_live_");
  // S8 (cutover): the key prefix must match the environment. A live key works ONLY in production; the database model guard (migration 0184,
  // payments.model approved by two people) still decides whether a live provider order may be created at all.
  if (mode === "live" && environment !== "production") {
    throw new RazorpayConfigError("a live razorpay key is refused outside production");
  }
  if (mode === "test" && environment === "production")
    throw new RazorpayConfigError("a test razorpay key is refused in production");
  return mode;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// HTTP client
// ---------------------------------------------------------------------------------------------------------------------------------
export interface RazorpayClientOptions {
  keyId: string;
  keySecret: string;
  fetch?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
}

export interface RazorpayRequest {
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  /** e.g. X-Refund-Idempotency (wire key). */
  headers?: Record<string, string>;
}

const BASE = "https://api.razorpay.com";

export class RazorpayHttp {
  private readonly doFetch: typeof fetch;
  private readonly auth: string;
  private readonly base: string;
  private readonly timeoutMs: number;

  constructor(opts: RazorpayClientOptions) {
    if (!opts.keyId || !opts.keySecret)
      throw new RazorpayConfigError("razorpay key id and secret are required");
    this.doFetch = opts.fetch ?? ((...a) => fetch(...a));
    this.auth = "Basic " + btoa(`${opts.keyId}:${opts.keySecret}`);
    this.base = opts.baseUrl ?? BASE;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
  }

  /** Path includes the API version: "/v1/orders", "/v2/accounts". Returns the parsed JSON; throws RazorpayApiError otherwise. */
  async request<T = unknown>(
    method: "GET" | "POST" | "PATCH",
    path: string,
    req: RazorpayRequest = {},
  ): Promise<T> {
    if (!/^\/v[12]\/[A-Za-z0-9_\-/]+$/.test(path))
      throw new RazorpayConfigError("path must be /v1/... or /v2/...");
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(req.query ?? {}))
      if (v !== undefined) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = {
      authorization: this.auth,
      accept: "application/json",
      ...(req.headers ?? {}),
    };
    let body: string | undefined;
    if (req.body !== undefined) {
      body = JSON.stringify(req.body);
      headers["content-type"] = "application/json";
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.doFetch(url.toString(), {
        method,
        headers,
        ...(body !== undefined ? { body } : {}),
        signal: ctl.signal,
      });
    } catch {
      // network failure or timeout: the outcome is UNKNOWN for a non-idempotent call; status 0 marks it retryable
      throw new RazorpayApiError(0, "NETWORK_ERROR", null, null, null, null, null);
    } finally {
      clearTimeout(timer);
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (!res.ok) {
      const e = ((json as { error?: Record<string, unknown> } | null)?.error ?? {}) as Record<
        string,
        unknown
      >;
      const s = (k: string): string | null => (typeof e[k] === "string" ? (e[k] as string) : null);
      throw new RazorpayApiError(
        res.status,
        s("code"),
        s("description"),
        s("reason"),
        s("source"),
        s("step"),
        s("field"),
      );
    }
    return json as T;
  }
}
