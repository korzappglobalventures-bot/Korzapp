// Environment contract for create-payment-order. Fails CLOSED: a missing or unusable setting makes the function refuse every request (500);
// error strings name the variable, never its value. Nothing here is read from the request.
//
// Secrets and settings (RULES section 2: named next to where they are read):
//   SUPABASE_URL                project URL (provided by the Edge runtime)
//   SUPABASE_ANON_KEY           public key, used only to reach PostgREST AS THE CALLER (their JWT authorises)
//   SUPABASE_SERVICE_ROLE_KEY   secret; used only for the service-role api.payment_order_* / payment_fastpath_apply functions. Never sent to a client.
//   ALLOWED_ORIGINS             comma-separated exact browser origins (the storefront); no wildcard
//   RAZORPAY_KEY_ID             rzp_test_... only (the shared guard refuses live keys until slice S8 and test keys in production)
//   RAZORPAY_KEY_SECRET         secret; used for Basic auth to Razorpay and for the Checkout signature check. Never returned, never logged.
//   APP_ENV                     dev | test | prod (same setting as encrypt-kyc-field)
import { RazorpayConfigError, guardKeyId, type KeyMode } from "../_shared/razorpay-http.ts";

export interface Config {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  allowedOrigins: string[];
  keyId: string;
  keySecret: string;
  keyMode: KeyMode;
}

const ENVIRONMENTS = { dev: "development", test: "test", prod: "production" } as const;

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
  const keyId = (env.RAZORPAY_KEY_ID ?? "").trim();
  const keySecret = (env.RAZORPAY_KEY_SECRET ?? "").trim();
  if (!keyId || !keySecret) return { error: "RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET is missing" };
  const appEnv = (env.APP_ENV ?? "").trim() as keyof typeof ENVIRONMENTS;
  if (!(appEnv in ENVIRONMENTS)) return { error: "APP_ENV must be dev, test or prod" };
  let keyMode: KeyMode;
  try {
    keyMode = guardKeyId(keyId, ENVIRONMENTS[appEnv]);
  } catch (e) {
    return { error: e instanceof RazorpayConfigError ? e.message : "razorpay key refused" };
  }
  return { supabaseUrl, anonKey, serviceRoleKey, allowedOrigins, keyId, keySecret, keyMode };
}
