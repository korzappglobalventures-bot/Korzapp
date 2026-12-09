// Indian mobile number helpers. Mirrors supabase/functions/auth-send-sms/phone.ts, which is the
// server-side gate: anything this accepts must also pass there, so keep the two in step.

const INDIAN_MOBILE = /^[6-9]\d{9}$/;

/**
 * Turns whatever a user typed or pasted into the 10-digit national number: keeps digits only and
 * drops a leading country code (91) or trunk zero (0). Does not validate.
 */
export function toNationalDigits(input: string): string {
  const digits = input.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

/** True for a 10-digit Indian mobile number (starts 6-9). */
export function isIndianMobile(national: string): boolean {
  return INDIAN_MOBILE.test(national);
}

/** `9876543210` becomes `+919876543210`, the form Supabase Auth expects. Throws on invalid input. */
export function toE164India(national: string): string {
  if (!isIndianMobile(national)) throw new RangeError("not an Indian mobile number");
  return `+91${national}`;
}

/** `+919876543210` or `9876543210` becomes `+91 ******3210` for display. */
export function maskIndianMobile(value: string): string {
  const national = toNationalDigits(value);
  return national.length === 10 ? `+91 ******${national.slice(-4)}` : "";
}
