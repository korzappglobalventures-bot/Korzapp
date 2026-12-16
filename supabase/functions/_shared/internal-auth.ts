// Function-to-function guard (docs/RAZORPAY-PLAN.md F2 item 2, slice S4a): a short-lived HMAC token that the worker signs and an Edge Function
// verifies, ON TOP of the platform JWT check. A leaked service-role key alone cannot call the function; the attacker also needs this secret.
//
// Token: "v1.<unix seconds>.<nonce>.<hex HMAC-SHA256>" sent in the header INTERNAL_AUTH_HEADER.
//   HMAC input = purpose + "." + ts + "." + nonce + "." + sha256hex(request body)
//   * purpose names the one function the token is for ("razorpay-link-seller"): a token for another function does not verify;
//   * the body hash binds the token to ONE request body: it cannot be reused with a different body;
//   * validity 60 s (ts in the future by more than 5 s is refused too); constant-time compare;
//   * replay: an optional NonceStore remembers nonces for the validity window (in memory, per isolate, so BEST EFFORT across isolates;
//     the real replay defence is the database idempotency of what the function does, RAZORPAY-PLAN D1).
// Secrets: env INTERNAL_FUNCTION_HMAC_SECRET (current, at least 32 characters) and optional INTERNAL_FUNCTION_HMAC_SECRET_PREVIOUS (during
// rotation); the SAME names on the worker (signer) and the Edge Function (verifier). Never logged; failures return a reason code only.
// Web Crypto only, no imports: runs in Deno and Node.

const enc = new TextEncoder();

export const INTERNAL_AUTH_HEADER = "x-korza-internal-auth";
export const INTERNAL_TOKEN_MAX_AGE_SECONDS = 60;
const FUTURE_SKEW_SECONDS = 5;
export const MIN_SECRET_LENGTH = 32;

export type InternalAuthFailure =
  "missing" | "malformed" | "expired" | "future" | "bad_signature" | "replayed" | "no_secret";

export interface NonceStore {
  /** Returns true when the nonce is new (and remembers it); false when it was seen already. */
  add(nonce: string, expiresAtMs: number): boolean;
}

export class MemoryNonceStore implements NonceStore {
  private readonly seen = new Map<string, number>();
  constructor(private readonly nowMs: () => number = () => Date.now()) {}
  add(nonce: string, expiresAtMs: number): boolean {
    const now = this.nowMs();
    for (const [k, exp] of this.seen) if (exp <= now) this.seen.delete(k);
    if (this.seen.has(nonce)) return false;
    this.seen.set(nonce, expiresAtMs);
    return true;
  }
}

function toHex(buf: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(buf)) s += b.toString(16).padStart(2, "0");
  return s;
}

async function sha256Hex(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

async function hmacHex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

/** Constant time for equal-length strings (both are 64 hex characters here); a length difference is not secret. */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signInternalToken(input: {
  secret: string;
  purpose: string;
  body: string;
  now?: Date;
  nonce?: string;
}): Promise<string> {
  if (input.secret.length < MIN_SECRET_LENGTH) throw new Error("internal auth secret is too short");
  if (!/^[a-z0-9-]{3,64}$/.test(input.purpose))
    throw new Error("internal auth purpose has a bad shape");
  const ts = Math.floor((input.now ?? new Date()).getTime() / 1000);
  const nonce =
    input.nonce ?? toHex(crypto.getRandomValues(new Uint8Array(16)).buffer as ArrayBuffer);
  const sig = await hmacHex(
    input.secret,
    `${input.purpose}.${ts}.${nonce}.${await sha256Hex(input.body)}`,
  );
  return `v1.${ts}.${nonce}.${sig}`;
}

export async function verifyInternalToken(input: {
  /** Current secret first, then the previous one while rotating. */
  secrets: string[];
  purpose: string;
  token: string | null | undefined;
  body: string;
  now?: Date;
  nonces?: NonceStore;
}): Promise<{ ok: true } | { ok: false; reason: InternalAuthFailure }> {
  const secrets = input.secrets.filter((s) => s.length >= MIN_SECRET_LENGTH);
  if (secrets.length === 0) return { ok: false, reason: "no_secret" };
  if (!input.token) return { ok: false, reason: "missing" };
  const m = /^v1\.([0-9]{1,12})\.([0-9a-f]{16,64})\.([0-9a-f]{64})$/.exec(input.token);
  if (!m) return { ok: false, reason: "malformed" };
  const ts = Number(m[1]);
  const nonce = m[2]!;
  const nowS = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (nowS - ts > INTERNAL_TOKEN_MAX_AGE_SECONDS) return { ok: false, reason: "expired" };
  if (ts - nowS > FUTURE_SKEW_SECONDS) return { ok: false, reason: "future" };
  const data = `${input.purpose}.${ts}.${nonce}.${await sha256Hex(input.body)}`;
  let match = false;
  for (const s of secrets) {
    // evaluate every secret (no early exit) so timing does not reveal which one matched
    if (timingSafeEqualHex(await hmacHex(s, data), m[3]!)) match = true;
  }
  if (!match) return { ok: false, reason: "bad_signature" };
  if (input.nonces && !input.nonces.add(nonce, (ts + INTERNAL_TOKEN_MAX_AGE_SECONDS) * 1000))
    return { ok: false, reason: "replayed" };
  return { ok: true };
}

/** Reads the secret names documented above from an env object. */
export function internalSecretsFromEnv(env: Record<string, string | undefined>): string[] {
  return [env.INTERNAL_FUNCTION_HMAC_SECRET, env.INTERNAL_FUNCTION_HMAC_SECRET_PREVIOUS]
    .map((s) => (s ?? "").trim())
    .filter((s) => s !== "");
}
