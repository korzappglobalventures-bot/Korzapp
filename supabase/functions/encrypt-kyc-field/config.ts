// Environment contract for encrypt-kyc-field. Fails CLOSED (500). Messages name the variable, never its value.
//   SUPABASE_URL            project URL (provided by the Edge runtime)
//   SUPABASE_ANON_KEY       public key, used only to ask the database AS THE CALLER which application they may edit
//   ALLOWED_ORIGINS         comma-separated browser origins that may call the function (seller and admin apps)
//   KYC_KEK_BASE64          the key-encryption key: 32 random bytes, base64. DEV KEY ONLY until AWS KMS and the secrets vault exist.
//   KYC_KEK_ID              label stored beside every ciphertext so keys can be rotated (default "dev-1"; letters, digits, . _ -)
//   APP_ENV                 must be "dev" or "test". Any other value (or none) refuses to encrypt: no real PAN or bank numbers
//                           may be entered until KMS and the vault exist (owner decision, docs/SELLER-ONBOARDING.md section 1).

export interface Config {
  supabaseUrl: string;
  anonKey: string;
  allowedOrigins: string[];
  kek: Uint8Array;
  kekId: string;
}

export const DEFAULT_KEK_ID = "dev-1";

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

export function loadConfig(env: Record<string, string | undefined>): Config | { error: string } {
  const appEnv = (env.APP_ENV ?? "").trim();
  if (appEnv !== "dev" && appEnv !== "test")
    return { error: "APP_ENV must be dev or test (no real KYC data before KMS and the vault)" };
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
  const kek = decodeBase64((env.KYC_KEK_BASE64 ?? "").trim());
  if (!kek || kek.length !== 32) return { error: "KYC_KEK_BASE64 must be 32 bytes, base64" };
  const kekId = (env.KYC_KEK_ID ?? DEFAULT_KEK_ID).trim();
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(kekId)) return { error: "KYC_KEK_ID has a bad shape" };
  return { supabaseUrl, anonKey, allowedOrigins, kek, kekId };
}
