// Maps a Supabase Auth failure to the small vocabulary the sign-in UI understands. The UI shows a
// message per code (packages/i18n locales/*/auth.json "errors"), never the raw provider text,
// which can echo a phone number and is not translated.

export type AuthErrorCode =
  "invalid_phone" | "invalid_code" | "rate_limited" | "unavailable" | "network";

/** The parts of a Supabase AuthError we read. Structural, so this file needs no supabase import. */
export interface AuthErrorLike {
  status?: number | undefined;
  code?: string | undefined;
  name?: string | undefined;
}

const RATE_LIMIT_CODES = new Set([
  "over_sms_send_rate_limit",
  "over_request_rate_limit",
  "over_email_send_rate_limit",
]);

/**
 * @param step `send` = requesting a code, `verify` = checking one. The same HTTP status means
 *             different things in each (a 400/403 on verify is a wrong or expired code).
 */
export function mapAuthError(error: AuthErrorLike, step: "send" | "verify"): AuthErrorCode {
  const { code, status, name } = error;

  if (name === "AuthRetryableFetchError" || status === 0) return "network";
  if ((code && RATE_LIMIT_CODES.has(code)) || status === 429) return "rate_limited";

  if (step === "verify") {
    if (code === "otp_expired" || code === "invalid_credentials" || code === "validation_failed") {
      return "invalid_code";
    }
    if (status === 400 || status === 401 || status === 403 || status === 422) return "invalid_code";
    return "unavailable";
  }

  if (code === "validation_failed" || code === "phone_provider_disabled") {
    return code === "validation_failed" ? "invalid_phone" : "unavailable";
  }
  return "unavailable";
}
