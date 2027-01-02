// Sign-in calls for the admin SPA. Raw Auth errors are mapped to the AuthErrorCode vocabulary
// because provider text can echo the phone number (docs/RULES.md section 7: no PII in logs).
import {
  isIndianMobile,
  mapAuthError,
  OTP_LENGTH,
  toE164India,
  type AuthErrorCode,
} from "@korza/shared";
import { supabase } from "../../lib/supabase";
import { clearAccessCache } from "./access";
import { isDevOtpPhone, startDevOtp, verifyDevOtp } from "./dev-otp";

export type AuthResult = { ok: true } | { ok: false; error: AuthErrorCode };

export async function sendOtp(input: { phone: string }): Promise<AuthResult> {
  if (typeof input?.phone !== "string" || !isIndianMobile(input.phone)) {
    return { ok: false, error: "invalid_phone" };
  }
  try {
    // Test mode only (VITE_DEV_OTP=1): no SMS for a number the dev function accepts.
    if (await startDevOtp(toE164India(input.phone))) return { ok: true };
    const { error } = await supabase.auth.signInWithOtp({
      phone: toE164India(input.phone),
      // Admins must already exist; sign-in never creates an account here.
      options: { channel: "sms", shouldCreateUser: false },
    });
    return error ? { ok: false, error: mapAuthError(error, "send") } : { ok: true };
  } catch {
    return { ok: false, error: "network" };
  }
}

export async function verifyOtp(input: { phone: string; code: string }): Promise<AuthResult> {
  if (typeof input?.phone !== "string" || !isIndianMobile(input.phone)) {
    return { ok: false, error: "invalid_phone" };
  }
  if (typeof input.code !== "string" || !new RegExp(`^\\d{${OTP_LENGTH}}$`).test(input.code)) {
    return { ok: false, error: "invalid_code" };
  }
  try {
    const e164 = toE164India(input.phone);
    if (isDevOtpPhone(e164)) {
      const dev = await verifyDevOtp(e164, input.code);
      if (!dev.ok) return { ok: false, error: dev.error };
      const { error } = await supabase.auth.signInWithPassword({
        phone: e164,
        password: dev.password,
      });
      return error ? { ok: false, error: mapAuthError(error, "verify") } : { ok: true };
    }
    const { error } = await supabase.auth.verifyOtp({
      phone: toE164India(input.phone),
      token: input.code,
      type: "sms",
    });
    return error ? { ok: false, error: mapAuthError(error, "verify") } : { ok: true };
  } catch {
    return { ok: false, error: "network" };
  }
}

export async function signOut(): Promise<void> {
  clearAccessCache();
  await supabase.auth.signOut();
}
