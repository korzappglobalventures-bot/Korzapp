// Environment contract for encrypt-refund-field. Fails CLOSED (500). Messages name the variable, never its value.
//   SUPABASE_URL, SUPABASE_ANON_KEY   provided by the Edge runtime; the anon key is used only to ask the database AS THE CALLER
//   APP_ENV                           dev | test | prod. Anything else (or none) refuses to encrypt.
//   KYC_KMS_*                         AWS KMS (encrypt-only principal). REQUIRED when APP_ENV=prod. See _shared/kms.ts and docs/runbooks/kms-setup.md.
//   KYC_KEK_BASE64, KYC_KEK_ID        DEV/TEST local key (the same one as encrypt-kyc-field). With APP_ENV=prod the function REFUSES to start if it exists.
// There is no ALLOWED_ORIGINS: the storefront calls this from a Server Action (server to server), never from a browser.
// Real UPI ids and bank numbers may be entered only with APP_ENV=prod and KMS (docs/RETURNS-COD-PLAN.md section 1).

import { loadKeyWrapper, type KeyWrapper } from "../_shared/kms.ts";

export interface Config {
  supabaseUrl: string;
  anonKey: string;
  wrapper: KeyWrapper;
}

export function encodeBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function loadConfig(
  env: Record<string, string | undefined>,
  deps: { fetch?: typeof fetch } = {},
): Config | { error: string } {
  const supabaseUrl = (env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s]+$/.test(supabaseUrl))
    return { error: "SUPABASE_URL is missing or not a URL" };
  const anonKey = (env.SUPABASE_ANON_KEY ?? "").trim();
  if (!anonKey) return { error: "SUPABASE_ANON_KEY is missing" };
  const loaded = loadKeyWrapper(env, "encrypt", deps);
  if ("error" in loaded) return { error: loaded.error };
  return { supabaseUrl, anonKey, wrapper: loaded.wrapper };
}
