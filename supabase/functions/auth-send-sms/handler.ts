// Supabase Auth "Send SMS" hook. Auth calls this instead of its built-in SMS providers and expects
// 200 + `{}` when the code was handed to a provider, or a non-2xx JSON `{error:{http_code,message}}`.
// Contract and limits (https://supabase.com/docs/guides/auth/auth-hooks): 5 s total budget, errors
// must be application/json, 400/403 are surfaced to the user as 500, and only 429/503 with a
// non-empty retry-after header are retried by Auth.
//
// This function is deployed with verify_jwt=false (the caller is Auth, not a signed-in user), so
// the Standard Webhooks signature IS the authorization (RULES section 6). Nothing happens before
// it passes except the cheap method, config and size checks.
//
// Logging (RULES section 7): structured JSON, request id = webhook-id, phone only masked, and the
// OTP never, except the dev-only sandbox flag enforced in config.ts. No headers, no raw body.

import { loadConfig, type Config } from "./config.ts";
import { maskPhone, normaliseIndianMobile } from "./phone.ts";
import { createMsg91Provider } from "./providers/msg91.ts";
import { createSandboxProvider } from "./providers/sandbox.ts";
import type { LogFn, SmsProvider } from "./providers/types.ts";
import { checkWebhookHeaders, verifyStandardWebhook } from "./standard-webhooks.ts";

/** Auth's payload is a few hundred bytes; anything near this is not Auth. */
const MAX_BODY_BYTES = 16 * 1024;

/**
 * Reads the request body as bytes, stopping as soon as `max` is exceeded. Content-Length is not
 * trusted (it can be absent, chunked, wrong or NaN), so the cap is enforced on what actually
 * arrives. Returns null when the body is too large.
 */
async function readBodyCapped(req: Request, max: number): Promise<Uint8Array | null> {
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export interface HandlerDeps {
  /** Read per request so a rotated secret or a flipped kill switch needs no code change. */
  getEnv: () => Record<string, string | undefined>;
  log?: LogFn;
  /** Milliseconds, injectable for tests. */
  now?: () => number;
  fetchFn?: typeof fetch;
}

const defaultLog: LogFn = (entry) => {
  const line = JSON.stringify({ fn: "auth-send-sms", ...entry });
  if (entry["level"] === "error") console.error(line);
  else console.log(line);
};

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

function errorResponse(status: number, message: string, headers: Record<string, string> = {}) {
  return jsonResponse(status, { error: { http_code: status, message } }, headers);
}

function buildProvider(config: Config, log: LogFn, fetchFn: typeof fetch | undefined) {
  switch (config.provider) {
    case "sandbox":
      return createSandboxProvider({ logOtp: config.sandboxLogOtp, log });
    case "msg91":
      return createMsg91Provider({
        authKey: config.msg91?.authKey ?? "",
        templateId: config.msg91?.templateId ?? "",
        ...(fetchFn ? { fetchFn } : {}),
      });
    case "disabled":
      return null;
  }
}

export function createHandler(deps: HandlerDeps): (req: Request) => Promise<Response> {
  const log = deps.log ?? defaultLog;
  const now = deps.now ?? Date.now;

  return async function handle(req: Request): Promise<Response> {
    try {
      if (req.method !== "POST") {
        return errorResponse(405, "Method not allowed", { allow: "POST" });
      }

      const cfg = loadConfig(deps.getEnv());
      if (!cfg.ok) {
        log({ level: "error", event: "config.invalid", errors: cfg.errors });
        return errorResponse(500, "Send SMS hook is not configured");
      }
      const { config } = cfg;

      // Cheap, body-free checks first, so an unsigned caller cannot make us buffer a body.
      const nowSeconds = Math.floor(now() / 1000);
      const headerCheck = checkWebhookHeaders(req.headers, nowSeconds);
      if (!headerCheck.ok) {
        log({ level: "warn", event: "hook.rejected", reason: headerCheck.reason });
        return errorResponse(401, "Invalid webhook signature");
      }

      const rawBody = await readBodyCapped(req, MAX_BODY_BYTES);
      if (!rawBody) return errorResponse(413, "Payload too large");

      const verified = await verifyStandardWebhook({
        secrets: config.hookSecrets,
        headers: req.headers,
        rawBody,
        nowSeconds,
      });
      if (!verified.ok) {
        log({ level: "warn", event: "hook.rejected", reason: verified.reason });
        return errorResponse(401, "Invalid webhook signature");
      }

      const requestId = req.headers.get("webhook-id") ?? "unknown";

      let payload: unknown;
      try {
        payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rawBody));
      } catch {
        return errorResponse(400, "Invalid payload");
      }
      const { user, sms } = (payload ?? {}) as {
        user?: { phone?: unknown };
        sms?: { otp?: unknown };
      };
      const otp = sms?.otp;
      if (typeof otp !== "string" || !/^\d{4,10}$/.test(otp)) {
        return errorResponse(400, "Invalid payload");
      }
      const to = normaliseIndianMobile(user?.phone);
      if (!to) {
        // Not an Indian mobile: refuse before any provider call (SMS-pumping defence).
        log({ level: "warn", event: "phone.rejected", request_id: requestId });
        return errorResponse(400, "Phone number is not supported");
      }

      const provider: SmsProvider | null = buildProvider(config, log, deps.fetchFn);
      if (!provider) {
        log({ level: "warn", event: "sms.disabled", request_id: requestId, phone: maskPhone(to) });
        return errorResponse(503, "SMS delivery is temporarily disabled");
      }

      const started = now();
      const result = await provider.send({ to, otp, requestId });
      const ms = now() - started;

      if (result.ok) {
        log({
          event: "sms.sent",
          provider: provider.name,
          request_id: requestId,
          phone: maskPhone(to),
          provider_ref: result.providerRef,
          ms,
        });
        return jsonResponse(200, {});
      }

      log({
        level: "error",
        event: "sms.failed",
        provider: provider.name,
        request_id: requestId,
        phone: maskPhone(to),
        code: result.code,
        retryable: result.retryable,
        ms,
      });
      const message = "Could not send the verification code. Try again later.";
      return result.retryable
        ? errorResponse(503, message, { "retry-after": "1" })
        : errorResponse(502, message);
    } catch (err) {
      // Name only: an error message could carry request data.
      log({
        level: "error",
        event: "unhandled",
        error: err instanceof Error ? err.name : "unknown",
      });
      return errorResponse(500, "Internal error");
    }
  };
}
