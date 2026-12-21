// TOTP second factor for admin accounts (AAL2). Phone OTP alone leaves the session at AAL1; every
// admin screen needs AAL2. UX guard only: the server must enforce `aal2` too (see docs/DBSCHEMA.md
// section 29.1, C-29). Raw provider errors are mapped to MfaErrorCode and never shown.
import { supabase } from "../../../lib/supabase";

export const MFA_CODE_LENGTH = 6;
const ISSUER = "Korzapp Admin";

export type MfaStep = "ok" | "enroll" | "verify";
export type MfaErrorCode =
  | "invalid_code"
  | "wrong_code"
  | "expired"
  | "rate_limited"
  | "network"
  | "unavailable"
  | "no_email"
  | "no_factor";

export type MfaResult<T = undefined> = { ok: true; value: T } | { ok: false; error: MfaErrorCode };

/** What the session still needs, from its current and possible assurance levels. */
export function decideMfaStep(level: {
  currentLevel: string | null;
  nextLevel: string | null;
}): MfaStep {
  if (level.currentLevel === "aal2") return "ok";
  if (level.nextLevel === "aal2") return "verify";
  return "enroll";
}

/** The step the signed-in session needs next, or "error" when it could not be determined. */
export async function getMfaStep(): Promise<MfaStep | "error"> {
  try {
    const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (error || !data) return "error";
    return decideMfaStep(data);
  } catch {
    return "error";
  }
}

export function mapMfaError(error: unknown): MfaErrorCode {
  const e = (error ?? {}) as { code?: unknown; status?: unknown; name?: unknown };
  const code = typeof e.code === "string" ? e.code : "";
  if (code === "mfa_challenge_expired") return "expired";
  if (e.status === 429 || code.includes("rate_limit")) return "rate_limited";
  if (code === "mfa_verification_failed" || code === "mfa_verification_rejected")
    return "wrong_code";
  if (e.name === "AuthRetryableFetchError" || e.status === 0) return "network";
  return "unavailable";
}

export type EnrollSetup = { factorId: string; qrCode: string; secret: string };

/**
 * Supabase Auth builds the TOTP QR code with the account email as its label. A phone-only account has none, and
 * enrolment fails with HTTP 500 { code: "unexpected_failure", message: "Error generating QR Code" }. Name that
 * case (account without an email) so the screen can say what to do, instead of "check your connection".
 */
async function mapEnrollError(error: unknown): Promise<MfaErrorCode> {
  const e = (error ?? {}) as { code?: unknown; message?: unknown };
  const isQrFailure =
    e.code === "unexpected_failure" &&
    typeof e.message === "string" &&
    e.message.includes("generating QR Code");
  if (isQrFailure) {
    try {
      const { data } = await supabase.auth.getSession();
      if (data.session && !data.session.user.email) return "no_email";
    } catch {
      // fall through to the generic mapping
    }
  }
  return mapMfaError(error);
}

/**
 * Removes every existing TOTP factor (verified and unverified alike), then starts a fresh
 * enrolment. Under the current route guard (guard.ts) this screen is only reached when no
 * verified factor exists (decideMfaStep's "enroll" branch), so there is normally nothing verified
 * to remove here. This is still a defensive cleanup for the state in between: a half-finished
 * setup from a previous attempt, or a second verified factor created by a stale check elsewhere,
 * is never left to confuse `getVerifiedFactorId` below.
 */
export async function startEnrollment(): Promise<MfaResult<EnrollSetup>> {
  try {
    const listed = await supabase.auth.mfa.listFactors();
    if (listed.error) return { ok: false, error: mapMfaError(listed.error) };
    for (const factor of listed.data?.all ?? []) {
      if (factor.factor_type === "totp") {
        await supabase.auth.mfa.unenroll({ factorId: factor.id });
      }
    }
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", issuer: ISSUER });
    if (error || !data) return { ok: false, error: await mapEnrollError(error) };
    return {
      ok: true,
      value: { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret },
    };
  } catch (error) {
    return { ok: false, error: mapMfaError(error) };
  }
}

/**
 * The user's verified TOTP factor id: the most recently created one, when there is more than
 * one. Supabase does not guarantee `listFactors`' array order, and nothing elsewhere in this
 * module guarantees an account never ends up with two verified factors (see startEnrollment's
 * comment), so picking anything but the newest would risk challenging a factor the admin's
 * authenticator app no longer holds, and rejecting an otherwise-correct code forever.
 */
export async function getVerifiedFactorId(): Promise<MfaResult<string>> {
  try {
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) return { ok: false, error: mapMfaError(error) };
    const verified = data?.totp ?? [];
    if (verified.length === 0) return { ok: false, error: "no_factor" };
    const latest = verified.reduce((newest, factor) =>
      factor.created_at > newest.created_at ? factor : newest,
    );
    return { ok: true, value: latest.id };
  } catch (error) {
    return { ok: false, error: mapMfaError(error) };
  }
}

/** Challenge, verify, then confirm the session really reached AAL2. */
export async function submitCode(factorId: string, code: string): Promise<MfaResult> {
  if (!new RegExp(`^\\d{${MFA_CODE_LENGTH}}$`).test(code))
    return { ok: false, error: "invalid_code" };
  try {
    const challenge = await supabase.auth.mfa.challenge({ factorId });
    if (challenge.error || !challenge.data)
      return { ok: false, error: mapMfaError(challenge.error) };
    const verified = await supabase.auth.mfa.verify({
      factorId,
      challengeId: challenge.data.id,
      code,
    });
    if (verified.error) return { ok: false, error: mapMfaError(verified.error) };
    return (await getMfaStep()) === "ok"
      ? { ok: true, value: undefined }
      : { ok: false, error: "unavailable" };
  } catch (error) {
    return { ok: false, error: mapMfaError(error) };
  }
}
