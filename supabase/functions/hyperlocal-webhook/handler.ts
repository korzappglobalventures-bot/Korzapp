// hyperlocal-webhook: hyperlocal delivery partner webhook receiver (docs/HYPERLOCAL-PLAN.md H2; docs/05-system-design.md D8).
//   1. choose the provider from ?provider= (default none: 400)
//   2. read the RAW body as text, capped (256 KB; 413 above it)
//   3. verify the signature over the raw text against the provider's secret list. ONLY the mock has a verifier today (header x-mock-signature, hex HMAC-SHA256);
//      Porter and Shadowfax answer 501 until their written API contract names the scheme [U]. Nothing is queued for them.
//   4. enqueue { kind, provider, raw_body, headers } unchanged to pgmq `delivery` through api.enqueue_delivery_webhook (service role)
//   5. 200. If the enqueue fails or is slow the answer is 503, never a 200, so the partner retries.
// The body is never parsed here, never re-serialised and never logged; no secret is logged. The worker consumer verifies the signature again before it parses.
//
// Settings (Edge Function secrets, never in git): HYPERLOCAL_MOCK_WEBHOOK_SECRETS "current,previous" (the mock; set only on a development project),
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (supplied by the platform).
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
  enqueueTimeoutMs?: number;
}

const MOCK_SIGNATURE = "x-mock-signature";

function reply(status: number, body: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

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
    const provider = new URL(req.url).searchParams.get("provider") ?? "";
    if (!["mock", "porter", "shadowfax"].includes(provider)) return reply(400);

    const env = deps.getEnv();
    const url = env["SUPABASE_URL"];
    const key = env["SUPABASE_SERVICE_ROLE_KEY"];
    if (!url || !key) {
      log({ level: "error", request_id: requestId, event: "config_invalid" });
      return reply(500);
    }
    if (provider !== "mock") {
      log({ level: "warn", request_id: requestId, event: "provider_not_configured", provider });
      return reply(501);
    }
    const secrets = parseSecretList(env["HYPERLOCAL_MOCK_WEBHOOK_SECRETS"]);
    if (secrets.length === 0) {
      log({ level: "error", request_id: requestId, event: "config_invalid" });
      return reply(500);
    }

    const raw = await readCapped(req, WEBHOOK_MAX_BODY_BYTES_DEFAULT);
    if (raw === null) {
      log({ level: "warn", request_id: requestId, event: "body_too_large" });
      return reply(413);
    }
    // same scheme as the mock payment provider: hex HMAC-SHA256 of the raw text (verifyRazorpaySignature is that generic check)
    if (!(await verifyRazorpaySignature(raw, req.headers.get(MOCK_SIGNATURE), secrets))) {
      log({ level: "warn", request_id: requestId, event: "signature_invalid", provider });
      return reply(401);
    }

    const headers: Record<string, string> = {};
    for (const h of [MOCK_SIGNATURE, "content-type"]) {
      const v = req.headers.get(h);
      if (v !== null) headers[h] = v;
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), enqueueTimeout);
    try {
      const res = await doFetch(`${url.replace(/\/+$/, "")}/rest/v1/rpc/enqueue_delivery_webhook`, {
        method: "POST",
        headers: {
          apikey: key,
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
          "content-profile": "api",
        },
        body: JSON.stringify({ p_provider: provider, p_raw_body: raw, p_headers: headers }),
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
    log({ level: "info", request_id: requestId, event: "enqueued", provider });
    return reply(200);
  };
}
