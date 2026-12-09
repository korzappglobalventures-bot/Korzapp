// Standard Webhooks signature verification (https://www.standardwebhooks.com), the scheme
// Supabase Auth uses to sign HTTP hooks. Web-standard APIs only (WebCrypto, atob, TextEncoder) so
// the same file runs in the Deno Edge runtime and under Vitest in Node.
//
// Signed content is `${webhook-id}.${webhook-timestamp}.${rawBody}`, HMAC-SHA256, base64. The
// `webhook-signature` header holds one or more space-separated `v1,<base64>` entries. Comparison
// goes through crypto.subtle.verify, which is constant time. RULES section 2: accept old and new
// secrets during rotation, so `secrets` is a list. The body is verified as the exact BYTES
// received, never as decoded text.

export type VerifyFailure =
  | "missing_headers"
  | "bad_timestamp"
  | "timestamp_out_of_tolerance"
  | "bad_signature_header"
  | "bad_secret"
  | "no_valid_signature";

export type VerifyResult = { ok: true } | { ok: false; reason: VerifyFailure };

/** Replay window, per docs/05-system-design.md section 9 (reject timestamps outside +/-5 min). */
export const TOLERANCE_SECONDS = 300;

/** Auth sends one or two signatures (~50 bytes each). Bounds the HMAC work an unsigned caller can cause. */
const MAX_SIGNATURE_HEADER_CHARS = 1024;
const MAX_SIGNATURE_CANDIDATES = 10;

/** Supabase generates 32-byte secrets; anything shorter than 24 bytes is a typo or a forgeable key. */
export const MIN_SECRET_BYTES = 24;

const SECRET_PREFIXES = ["v1,whsec_", "whsec_"];

/** `SEND_SMS_HOOK_SECRET` may hold several secrets during rotation, separated by `|`. */
export function splitSecrets(raw: string): string[] {
  return raw
    .split("|")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/**
 * The key bytes of a `whsec_` secret, or null when it is not a well-formed, strong-enough secret.
 * The prefix is mandatory: a bare string is never silently treated as base64.
 */
function secretToKeyBytes(secret: string): Uint8Array<ArrayBuffer> | null {
  const prefix = SECRET_PREFIXES.find((p) => secret.startsWith(p));
  if (!prefix) return null;
  const bytes = base64ToBytes(secret.slice(prefix.length));
  return bytes && bytes.length >= MIN_SECRET_BYTES ? bytes : null;
}

export function isUsableSecret(secret: string): boolean {
  return secretToKeyBytes(secret) !== null;
}

type HeaderCheck =
  | { ok: true; id: string; timestamp: string; signatureHeader: string }
  | { ok: false; reason: VerifyFailure };

/**
 * The cheap checks that need no body: required headers, bounded signature header, fresh timestamp.
 * The handler runs this BEFORE reading the body so an unsigned caller cannot make us buffer one.
 */
export function checkWebhookHeaders(
  headers: Headers,
  nowSeconds: number,
  toleranceSeconds: number = TOLERANCE_SECONDS,
): HeaderCheck {
  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  const signatureHeader = headers.get("webhook-signature");
  if (!id || !timestamp || !signatureHeader) return { ok: false, reason: "missing_headers" };
  if (signatureHeader.length > MAX_SIGNATURE_HEADER_CHARS) {
    return { ok: false, reason: "bad_signature_header" };
  }
  if (!/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: "bad_timestamp" };
  if (Math.abs(nowSeconds - Number(timestamp)) > toleranceSeconds) {
    return { ok: false, reason: "timestamp_out_of_tolerance" };
  }
  return { ok: true, id, timestamp, signatureHeader };
}

export async function verifyStandardWebhook(input: {
  /** One or more secrets (`v1,whsec_<base64>`); any one may match. */
  secrets: string[];
  headers: Headers;
  /** The exact bytes received. Never re-serialised JSON, never decoded-then-encoded text. */
  rawBody: Uint8Array;
  nowSeconds: number;
  toleranceSeconds?: number;
}): Promise<VerifyResult> {
  const checked = checkWebhookHeaders(input.headers, input.nowSeconds, input.toleranceSeconds);
  if (!checked.ok) return checked;

  const candidates: Uint8Array<ArrayBuffer>[] = [];
  for (const entry of checked.signatureHeader.split(" ")) {
    if (candidates.length >= MAX_SIGNATURE_CANDIDATES) break;
    const comma = entry.indexOf(",");
    if (comma < 0 || entry.slice(0, comma) !== "v1") continue;
    const sig = base64ToBytes(entry.slice(comma + 1));
    if (sig) candidates.push(sig);
  }

  const prefix = new TextEncoder().encode(`${checked.id}.${checked.timestamp}.`);
  const data = new Uint8Array(prefix.length + input.rawBody.length);
  data.set(prefix, 0);
  data.set(input.rawBody, prefix.length);

  let usableSecrets = 0;
  for (const secret of input.secrets) {
    const keyBytes = secretToKeyBytes(secret);
    if (!keyBytes) continue;
    usableSecrets++;
    const key = await crypto.subtle.importKey(
      "raw",
      keyBytes,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    for (const sig of candidates) {
      if (await crypto.subtle.verify("HMAC", key, sig, data)) return { ok: true };
    }
  }

  return { ok: false, reason: usableSecrets === 0 ? "bad_secret" : "no_valid_signature" };
}
