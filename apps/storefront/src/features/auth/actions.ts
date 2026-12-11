"use server";

// Server Actions for sign-in. They call Supabase Auth with the publishable key through the
// cookie-aware server client, so the session cookie is set by the server and no token ever passes
// through client JavaScript. Raw Auth errors are mapped to a small code vocabulary: provider text
// can echo the phone number and is not translated (docs/RULES.md section 7: no PII in logs).
import {
  mapAuthError,
  OTP_LENGTH,
  toE164India,
  isIndianMobile,
  type AuthErrorCode,
} from "@korza/shared";
import { redirect } from "next/navigation";
import { createClient } from "../../lib/supabase/server";
import { mergeGuestCartAfterSignIn } from "../cart/guest-merge";

type Result = { ok: true } | { ok: false; error: AuthErrorCode };

export async function sendOtp(input: { phone: string }): Promise<Result> {
  if (typeof input?.phone !== "string" || !isIndianMobile(input.phone)) {
    return { ok: false, error: "invalid_phone" };
  }
  try {
    const supabase = await createClient();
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
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({
      phone: toE164India(input.phone),
      token: input.code,
      type: "sms",
    });
    if (error) return { ok: false, error: mapAuthError(error, "verify") };
    // Signed in: move the cart built as a guest into the account (never fails the sign-in).
    await mergeGuestCartAfterSignIn(supabase);
    return { ok: true };
  } catch {
    return { ok: false, error: "network" };
  }
}

/** Bound to the current locale by the page: `signOut.bind(null, locale)`. */
export async function signOut(locale: string): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect(locale === "hi" ? "/hi/login" : "/login");
}
