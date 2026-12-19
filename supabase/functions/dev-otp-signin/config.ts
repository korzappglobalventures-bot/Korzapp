// Environment contract for dev-otp-signin (DEV ONLY, DBSCHEMA C-216). Fails CLOSED: a missing or unusable setting makes the function
// answer 500 (the app then falls back to the normal SMS flow). Error strings name the variable, never its value.
//
// Secrets and settings (RULES section 2: named next to where they are read):
//   SUPABASE_URL                project URL (provided by the Edge runtime)
//   SUPABASE_SERVICE_ROLE_KEY   secret; used for the GoTrue admin API and the two service-only RPCs. Never sent to a client.
//   ALLOWED_ORIGINS             comma-separated exact browser origins that may call the function (the seller app origins)
//   APP_ENV                     must be "dev" for the shortcut to work; anything else (or unset) disables it
//   DEV_OTP_ENABLED             must be "true"; the explicit switch. Unset = off.
//   DEV_OTP_CODE                the fixed code, six digits, default 123456

export interface Config {
  supabaseUrl: string;
  serviceRoleKey: string;
  allowedOrigins: string[];
  /** APP_ENV is dev AND DEV_OTP_ENABLED is true. The database marker is checked separately, per request. */
  enabled: boolean;
  code: string;
}

export const DEFAULT_CODE = "123456";

export function loadConfig(env: Record<string, string | undefined>): Config | { error: string } {
  const supabaseUrl = (env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s]+$/.test(supabaseUrl))
    return { error: "SUPABASE_URL is missing or not a URL" };
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!serviceRoleKey) return { error: "SUPABASE_SERVICE_ROLE_KEY is missing" };
  const allowedOrigins = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  if (allowedOrigins.some((o) => o === "*" || !/^https?:\/\/[^/\s]+$/.test(o))) {
    return { error: "ALLOWED_ORIGINS must list exact origins (no wildcard, no path)" };
  }
  const code = (env.DEV_OTP_CODE ?? "").trim() || DEFAULT_CODE;
  if (!/^\d{6}$/.test(code)) return { error: "DEV_OTP_CODE must be six digits" };
  const enabled =
    (env.APP_ENV ?? "").trim() === "dev" && (env.DEV_OTP_ENABLED ?? "").trim() === "true";
  return { supabaseUrl, serviceRoleKey, allowedOrigins, enabled, code };
}
