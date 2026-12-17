// Environment contract for razorpay-link-seller (docs/RAZORPAY-PLAN.md S4). Fails CLOSED: a missing or unusable setting makes every request 500.
// Messages name the variable, never its value.
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   the service-role RPCs api.linked_account_* and api.kyc_decrypt_grant (key never sent to a client)
//   INTERNAL_FUNCTION_HMAC_SECRET (+ _PREVIOUS while rotating)   at least 32 characters, shared with the worker that signs the call
//   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET      rzp_test_ outside production, rzp_live_ only in production (shared guardKeyId, slice S8)
//   APP_ENV                                   dev | test | prod
//   KYC_KMS_* (decrypt role) or KYC_KEK_BASE64 / KYC_KEK_ID in dev and test only: see _shared/kms.ts loadKeyWrapper
import { RazorpayConfigError, guardKeyId } from "../_shared/razorpay-http.ts";
import { internalSecretsFromEnv, MIN_SECRET_LENGTH } from "../_shared/internal-auth.ts";
import { loadKeyWrapper, type KeyWrapper } from "../_shared/kms.ts";

export interface Config {
  supabaseUrl: string;
  serviceRoleKey: string;
  internalSecrets: string[];
  keyId: string;
  keySecret: string;
  wrapper: KeyWrapper;
  legacyKek?: Uint8Array | undefined;
  appEnv: "dev" | "test" | "prod";
}

const ENVIRONMENTS = { dev: "development", test: "test", prod: "production" } as const;

export function loadConfig(
  env: Record<string, string | undefined>,
  deps: { fetch?: typeof fetch } = {},
): Config | { error: string } {
  const supabaseUrl = (env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s]+$/.test(supabaseUrl))
    return { error: "SUPABASE_URL is missing or not a URL" };
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!serviceRoleKey) return { error: "SUPABASE_SERVICE_ROLE_KEY is missing" };
  const internalSecrets = internalSecretsFromEnv(env);
  if (!internalSecrets.some((s) => s.length >= MIN_SECRET_LENGTH))
    return { error: "INTERNAL_FUNCTION_HMAC_SECRET is missing or shorter than 32 characters" };
  const keyId = (env.RAZORPAY_KEY_ID ?? "").trim();
  const keySecret = (env.RAZORPAY_KEY_SECRET ?? "").trim();
  if (!keyId || !keySecret) return { error: "RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET is missing" };
  const appEnv = (env.APP_ENV ?? "").trim() as keyof typeof ENVIRONMENTS;
  if (!(appEnv in ENVIRONMENTS)) return { error: "APP_ENV must be dev, test or prod" };
  try {
    guardKeyId(keyId, ENVIRONMENTS[appEnv]);
  } catch (e) {
    return { error: e instanceof RazorpayConfigError ? e.message : "razorpay key refused" };
  }
  const loaded = loadKeyWrapper(env, "decrypt", deps);
  if ("error" in loaded) return { error: loaded.error };
  return {
    supabaseUrl,
    serviceRoleKey,
    internalSecrets,
    keyId,
    keySecret,
    wrapper: loaded.wrapper,
    legacyKek: loaded.legacyKek,
    appEnv: loaded.appEnv,
  };
}
