// Phone handling for the hook. Korza launches in India only: RULES section 7 requires a +91
// allowlist as SMS-pumping defence, so anything that is not an Indian mobile number is refused
// before a provider is ever called (a provider call costs money).

/**
 * Returns the number as `91XXXXXXXXXX` (country code plus 10 digits, no `+`, which is the form
 * MSG91 expects), or null when it is not an Indian mobile number. Indian mobiles start 6-9.
 * Strict on purpose: Supabase Auth always sends E.164, so spaces or dashes mean something is off.
 */
export function normaliseIndianMobile(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = /^\+?(91[6-9]\d{9})$/.exec(raw);
  return m?.[1] ?? null;
}

/** `919876543210` becomes `+91******3210`. Logs carry this, never the full number (RULES section 7). */
export function maskPhone(normalised: string): string {
  return `+91******${normalised.slice(-4)}`;
}
