/** Phone-OTP sign-in constants. One source for the storefront, seller and admin (docs/RULES.md section 3). */

/** Supabase phone OTP length. Fixed by Auth; the UI input and the validation must match it. */
export const OTP_LENGTH = 6;

/**
 * Seconds before the UI lets a user ask for another code. Supabase hosted Auth allows one SMS per
 * 60 s per number (docs/ARCHITECTURE.md section 4.4), so a shorter countdown would only show an
 * error. docs/PHASES.md says 30 s resend; reconcile when the Auth limit is raised.
 */
export const OTP_RESEND_COOLDOWN_SECONDS = 60;

/** Country calling code. Korza launches in India only (+91 allowlist, docs/RULES.md section 7). */
export const INDIA_DIAL_CODE = "+91";
