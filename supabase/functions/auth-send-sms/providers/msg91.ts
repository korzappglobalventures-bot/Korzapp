// MSG91 Send OTP adapter (DLT SMS). Built and unit-tested against a mocked fetch now; it only runs
// when SMS_PROVIDER=msg91 and the keys exist, which waits on DLT approval (docs/PHASES.md P0-5).
//
// Endpoint, per https://docs.msg91.com/otp/sendotp: POST https://control.msg91.com/api/v5/otp with
// mobile (international format, country code included), template_id and authkey.
// [VERIFY at go-live, with real keys and an approved template]:
//   1. that `otp` is accepted as a parameter so MSG91 delivers OUR (Supabase-generated) code
//      instead of generating its own. Without it the user would receive a code Auth cannot verify.
//   2. that `authkey` is honoured as a HEADER. It is a header here so the key never appears in a
//      URL (URLs end up in logs). If MSG91 only reads it from the query, move it and make sure
//      nothing logs the URL.
//   3. the response shape. We treat `{"type":"success"}` as sent and `{"type":"error"}` as refused.
//
// The hook has a 5 s budget in total (Supabase docs), so one attempt with a 3.5 s timeout and NO
// internal retry: retries belong to Supabase Auth, which retries 429/503 + retry-after itself.
// Provider error text is never returned or logged, only a short code (it can echo the number).

import type { SendResult, SmsMessage, SmsProvider } from "./types.ts";

export const MSG91_OTP_URL = "https://control.msg91.com/api/v5/otp";
export const MSG91_TIMEOUT_MS = 3500;

export function createMsg91Provider(opts: {
  authKey: string;
  templateId: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}): SmsProvider {
  const doFetch = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? MSG91_TIMEOUT_MS;

  return {
    name: "msg91",
    async send(message: SmsMessage): Promise<SendResult> {
      const url = new URL(MSG91_OTP_URL);
      url.searchParams.set("template_id", opts.templateId);
      url.searchParams.set("mobile", message.to);
      url.searchParams.set("otp", message.otp);

      let res: Response;
      try {
        res = await doFetch(url, {
          method: "POST",
          // Never follow a redirect: it could carry the authkey header to another origin.
          redirect: "manual",
          headers: { authkey: opts.authKey, accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        const timedOut =
          err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
        return {
          ok: false,
          retryable: true,
          code: timedOut ? "provider_timeout" : "provider_unreachable",
        };
      }

      if (res.status === 429) return { ok: false, retryable: true, code: "provider_rate_limited" };
      if (res.status >= 500) return { ok: false, retryable: true, code: "provider_unavailable" };
      if (res.status === 401 || res.status === 403) {
        return { ok: false, retryable: false, code: "provider_auth" };
      }

      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        // fall through: an unreadable body is treated as a refusal below
      }
      const parsed = (body ?? {}) as { type?: unknown; request_id?: unknown };
      if (res.ok && parsed.type === "success") {
        return {
          ok: true,
          providerRef: typeof parsed.request_id === "string" ? parsed.request_id : null,
        };
      }
      return { ok: false, retryable: false, code: "provider_rejected" };
    },
  };
}
