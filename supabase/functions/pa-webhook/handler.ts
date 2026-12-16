// pa-webhook: Razorpay webhook receiver (docs/RAZORPAY-PLAN.md D2, S1; docs/05-system-design.md s28 step 4).
//   1. read the RAW body as text, capped (payments.webhook.max_body_bytes, default 256 KB; 413 above it)
//   2. verify X-Razorpay-Signature = HMAC-SHA256(secret, raw text) against the secret LIST (current + previous, rotation)
//   3. enqueue { kind, provider, raw_body, headers } unchanged to pgmq `payments` through api.enqueue_payment_webhook (service role)
//   4. 200. If the enqueue fails or is slow the answer is 503: NEVER a 200 on failure, so Razorpay retries (it retries for 24 hours).
// The body is never parsed here, never re-serialised and never logged; no secret is logged. All real work is the worker consumer, which
// verifies the signature again before it parses (a message in the queue is not trusted either).
// Razorpay sends no timestamp, so there is no stale-time check (RULES 7, DBSCHEMA C-167); replays stop at the unique event id.
//
// Settings (Edge Function secrets, never in git): RAZORPAY_WEBHOOK_SECRETS "current,previous" (required); SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY (supplied by the platform); PA_WEBHOOK_MAX_BODY_BYTES (optional, can only LOWER the 256 KB ceiling).

import {
  WEBHOOK_MAX_BODY_BYTES_DEFAULT,
  parseSecretList,
  verifyRazorpaySignature,
} from "../_shared/razorpay-http.ts";

export interface Deps {
  getEnv: () => Record<string, string | undefined>;
  fetch?: typeof fetch;
  log?: (entry: Record<string, unknown>) => void;
  newRequestId?: () => string;
  /** Test hook: ms allowed for the enqueue call (default 3000, inside Razorpay's 5 s). */
  enqueueTimeoutMs?: number;
}

const FORWARD_HEADERS = ["x-razorpay-signature", "x-razorpay-event-id", "content-type"] as const;

function reply(status: number, body: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** Reads at most `max` bytes. Returns null when the body is larger (the rest is not read). */
async function readCapped(req: Request, max: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    all.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

export function createHandler(deps: Deps) {
  const doFetch = deps.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const log = deps.log ?? ((entry) => console.log(JSON.stringify(entry)));
  const newRequestId = deps.newRequestId ?? (() => crypto.randomUUID());
  const enqueueTimeout = deps.enqueueTimeoutMs ?? 3000;

  return async function handle(req: Request): Promise<Response> {
    const requestId = newRequestId();
    if (req.method !== "POST") return reply(405);

    const env = deps.getEnv();
    const secrets = parseSecretList(env["RAZORPAY_WEBHOOK_SECRETS"]);
    const url = env["SUPABASE_URL"];
    const key = env["SUPABASE_SERVICE_ROLE_KEY"];
    if (secrets.length === 0 || !url || !key) {
      // fail closed; names only, never values
      log({ level: "error", request_id: requestId, event: "config_invalid" });
      return reply(500);
    }
    const lowered = Number(env["PA_WEBHOOK_MAX_BODY_BYTES"]);
    const max =
      Number.isInteger(lowered) && lowered > 0
        ? Math.min(lowered, WEBHOOK_MAX_BODY_BYTES_DEFAULT)
        : WEBHOOK_MAX_BODY_BYTES_DEFAULT;

    const raw = await readCapped(req, max);
    if (raw === null) {
      log({ level: "warn", request_id: requestId, event: "body_too_large" });
      return reply(413);
    }

    const signature = req.headers.get("x-razorpay-signature");
    if (!(await verifyRazorpaySignature(raw, signature, secrets))) {
      // no body, no signature value in the log; a spike of these is an alert (plan I)
      log({ level: "warn", request_id: requestId, event: "signature_invalid" });
      return reply(401);
    }

    const headers: Record<string, string> = {};
    for (const h of FORWARD_HEADERS) {
      const v = req.headers.get(h);
      if (v !== null) headers[h] = v;
    }

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), enqueueTimeout);
    try {
      const res = await doFetch(`${url.replace(/\/+$/, "")}/rest/v1/rpc/enqueue_payment_webhook`, {
        method: "POST",
        headers: {
          apikey: key,
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
          "content-profile": "api",
        },
        body: JSON.stringify({ p_provider: "razorpay", p_raw_body: raw, p_headers: headers }),
        signal: ctl.signal,
      });
      if (!res.ok) {
        log({ level: "error", request_id: requestId, event: "enqueue_failed", status: res.status });
        return reply(503);
      }
    } catch {
      log({ level: "error", request_id: requestId, event: "enqueue_failed", status: 0 });
      return reply(503);
    } finally {
      clearTimeout(timer);
    }
    log({
      level: "info",
      request_id: requestId,
      event: "enqueued",
      event_id: headers["x-razorpay-event-id"] ?? null,
    });
    return reply(200);
  };
}
