// Sign-in calls. Raw Auth errors are mapped to a small code vocabulary: provider text can echo the
// phone number and is not translated (docs/RULES.md section 7: no PII in logs).
import {
  isIndianMobile,
  mapAuthError,
  OTP_LENGTH,
  toE164India,
  type AuthErrorCode,
} from "@korza/shared";
import { supabase } from "../../lib/supabase";
import { resetDrafts } from "../onboarding/drafts";
import { clearAccessCache } from "./access";

type Result = { ok: true } | { ok: false; error: AuthErrorCode };

export async function sendOtp(input: { phone: string }): Promise<Result> {
  if (typeof input?.phone !== "string" || !isIndianMobile(input.phone)) {
    return { ok: false, error: "invalid_phone" };
  }
  try {
    const { error } = await supabase.auth.signInWithOtp({
      phone: toE164India(input.phone),
      options: { channel: "sms", shouldCreateUser: true },
    });
    return error ? { ok: false, error: mapAuthError(error, "send") } : { ok: true };
  } catch {
    return { ok: false, error: "network" };
  }
}

export async function verifyOtp(input: { phone: string; code: string }): Promise<Result> {
  if (typeof input?.phone !== "string" || !isIndianMobile(input.phone)) {
    return { ok: false, error: "invalid_phone" };
  }
  if (typeof input.code !== "string" || !new RegExp(`^\\d{${OTP_LENGTH}}$`).test(input.code)) {
    return { ok: false, error: "invalid_code" };
  }
  try {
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
  resetDrafts();
  await supabase.auth.signOut();
}
