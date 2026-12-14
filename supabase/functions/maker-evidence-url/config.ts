// Environment contract for maker-evidence-url. Fails CLOSED: a missing or unusable setting makes the function refuse every request (500);
// error strings name the variable, never its value.
//
// Secrets and settings (RULES section 2: named next to where they are read):
//   SUPABASE_URL                project URL (provided by the Edge runtime)
//   SUPABASE_ANON_KEY           public key, used only to reach PostgREST as the CALLER (their JWT does the authorising)
//   SUPABASE_SERVICE_ROLE_KEY   secret, used only to sign a URL for the one path the database approved. Never sent to a client.
//   ALLOWED_ORIGINS             comma-separated browser origins that may call the function (seller and admin apps)
//   MAKER_URL_TTL_SECONDS         life of a signed URL, 10 to 300, default 60. A technical value, not a business rule.

export interface Config {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  allowedOrigins: string[];
  ttlSeconds: number;
}

export const DEFAULT_TTL_SECONDS = 60;
const MIN_TTL = 10;
const MAX_TTL = 300;

export function loadConfig(env: Record<string, string | undefined>): Config | { error: string } {
  const supabaseUrl = (env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s]+$/.test(supabaseUrl))
    return { error: "SUPABASE_URL is missing or not a URL" };
  const anonKey = (env.SUPABASE_ANON_KEY ?? "").trim();
  if (!anonKey) return { error: "SUPABASE_ANON_KEY is missing" };
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!serviceRoleKey) return { error: "SUPABASE_SERVICE_ROLE_KEY is missing" };
  const allowedOrigins = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  if (allowedOrigins.some((o) => o === "*" || !/^https?:\/\/[^/\s]+$/.test(o))) {
    return { error: "ALLOWED_ORIGINS must list exact origins (no wildcard, no path)" };
  }
  let ttlSeconds = DEFAULT_TTL_SECONDS;
  if (env.MAKER_URL_TTL_SECONDS !== undefined && env.MAKER_URL_TTL_SECONDS !== "") {
    ttlSeconds = Number(env.MAKER_URL_TTL_SECONDS);
    if (!Number.isInteger(ttlSeconds) || ttlSeconds < MIN_TTL || ttlSeconds > MAX_TTL) {
      return { error: `MAKER_URL_TTL_SECONDS must be an integer from ${MIN_TTL} to ${MAX_TTL}` };
    }
  }
  return { supabaseUrl, anonKey, serviceRoleKey, allowedOrigins, ttlSeconds };
}
