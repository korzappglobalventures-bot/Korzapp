/** 150 -> "1.5%", 5 -> "0.05%", 500 -> "5%" (basis points are stored, a percentage is shown). Integer arithmetic only. */
export function bpsToPercent(bps: number): string {
  const whole = Math.floor(bps / 100);
  const frac = bps % 100;
  if (frac === 0) return `${whole}%`;
  const digits = String(frac).padStart(2, "0").replace(/0$/, "");
  return `${whole}.${digits}%`;
}

/** "1.5" -> 150, "0.01" -> 1, "50" -> 5000. Up to two decimals, 0 to 50 percent; anything else is null. Never uses floats. */
export function percentToBps(text: string): number | null {
  const m = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
  return bps >= 0 && bps <= 5000 ? bps : null;
}

/** "250" -> 25000, "99.5" -> 9950. Up to two decimals; anything else is null. Never uses floats. */
export function rupeesToPaise(text: string): number | null {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
}

/** A date chosen in the form (yyyy-mm-dd) means the start of that day in India. */
export const startOfDayIst = (date: string): string => `${date}T00:00:00+05:30`;

const KNOWN_ERRORS = [
  "forbidden",
  "invalid_input",
  "not_found",
  "invalid_state",
  "maker_checker",
  "reason_required",
  "valid_from_passed",
  "overlaps_existing",
  "band_overlaps",
  "proposal_pending",
  "no_change",
  "notice_period_not_set",
  "notice_too_short",
  "commission_rate_missing",
  "price_required",
  "not_a_decrease",
  "rate_outside_guardrail",
  "guardrail_misconfigured",
  "bulk_too_large",
  "nothing_to_change",
  "in_batch",
  "request_pending",
];

/** The error key a screen shows for a server error code. */
export function errorKey(message: string): string {
  if (message === "not_authenticated") return "forbidden";
  if (KNOWN_ERRORS.includes(message)) return message;
  return /fetch|network|load failed|timeout/i.test(message) ? "network" : "unknown";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (text: string): boolean => UUID.test(text.trim());

/** Send for approval is allowed only after a preview of the same inputs that has something to change and nothing blocked by the guardrail or the notice rule. */
export function canSendBulk(p: {
  ok: number;
  outside_guardrail: number;
  notice_blocked: number;
}): boolean {
  return p.ok > 0 && p.outside_guardrail === 0 && p.notice_blocked === 0;
}
