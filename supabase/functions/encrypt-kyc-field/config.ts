// Environment contract for encrypt-kyc-field. Fails CLOSED (500). Messages name the variable, never its value.
//   SUPABASE_URL            project URL (provided by the Edge runtime)
//   SUPABASE_ANON_KEY       public key, used only to ask the database AS THE CALLER which application they may edit
//   ALLOWED_ORIGINS         comma-separated browser origins that may call the function (seller and admin apps)
//   APP_ENV                 dev | test | prod. Anything else (or none) refuses to encrypt.
//   KYC_KMS_KEY_ID, KYC_KMS_KEY_LABEL, KYC_KMS_REGION, KYC_KMS_ENCRYPT_ACCESS_KEY_ID, KYC_KMS_ENCRYPT_SECRET_ACCESS_KEY
//                           AWS KMS (the encrypt-only IAM principal). REQUIRED when APP_ENV=prod. See _shared/kms.ts and docs/runbooks/kms-setup.md.
//   KYC_KEK_BASE64, KYC_KEK_ID   DEV/TEST local key: 32 random bytes base64 and its label (default "dev-1"). Used only when KYC_KMS_KEY_ID is
//                           absent. With APP_ENV=prod the function REFUSES to start if KYC_KEK_BASE64 exists at all.
// Real PAN and bank numbers may be entered only when APP_ENV=prod with KMS (owner decision, docs/SELLER-ONBOARDING.md section 1).

import { loadKeyWrapper, type KeyWrapper } from "../_shared/kms.ts";

export interface Config {
  supabaseUrl: string;
  anonKey: string;
  allowedOrigins: string[];
  wrapper: KeyWrapper;
}

export function decodeBase64(b64: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) return null;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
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
  const allowedOrigins = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  if (allowedOrigins.some((o) => o === "*" || !/^https?:\/\/[^/\s]+$/.test(o))) {
    return { error: "ALLOWED_ORIGINS must list exact origins (no wildcard, no path)" };
  }
  const loaded = loadKeyWrapper(env, "encrypt", deps);
  if ("error" in loaded) return { error: loaded.error };
  return { supabaseUrl, anonKey, allowedOrigins, wrapper: loaded.wrapper };
}
