// Money display and entry helpers for the shared UI (docs/DESIGN.md 1.6 and 3.6). Money is integer paise everywhere;
// the one formatter is `formatPaise` in @korza/shared, wrapped here so a screen never builds "₹" strings by hand.
import { formatPaise, type MoneyLocale } from "@korza/shared";

/**
 * "₹1,05,000" / "₹12.50" in en-IN or hi-IN (Western digits in both, DESIGN 1.6). Negative amounts (refunds,
 * adjustments) print a leading minus sign: "-₹50". Returns "" for a value that is not a whole number of paise,
 * so a bad read never shows "NaN".
 *
 * @example formatMoney(order.total_paise, locale)
 */
export function formatMoney(paise: number, locale: MoneyLocale): string {
  if (!Number.isSafeInteger(paise)) return "";
  return paise < 0 ? `-${formatPaise(-paise, locale)}` : formatPaise(paise, locale);
}

/** Digits with Indian grouping and no symbol, for an input that shows ₹ beside it: 10500050 -> "1,05,000.50". */
export function groupRupees(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise < 0) return "";
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

/** Rupees as typed, no grouping: 125050 -> "1250.50", 125000 -> "1250". */
export function plainRupees(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise < 0) return "";
  const whole = Math.trunc(paise / 100);
  const rest = paise % 100;
  return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(2, "0")}`;
}

/** Keeps digits and ONE decimal point with at most two decimals; drops ₹, commas, spaces, e, +, -. */
export function sanitizeRupees(raw: string): string {
  const cleaned = raw.replace(/[^\d.]/g, "");
  const dot = cleaned.indexOf(".");
  if (dot === -1) return cleaned;
  const whole = cleaned.slice(0, dot);
  const frac = cleaned
    .slice(dot + 1)
    .replace(/\./g, "")
    .slice(0, 2);
  return `${whole}.${frac}`;
}

/**
 * Rupees text to paise with string arithmetic (no float rounding): "1,250.5" -> 125050, "12." -> 1200.
 * null for an empty value or one with no digits, or a value past Number.MAX_SAFE_INTEGER paise.
 */
export function parseRupeesToPaise(text: string): number | null {
  const s = sanitizeRupees(text);
  if (!/\d/.test(s)) return null;
  const [whole = "", frac = ""] = s.split(".");
  const paise = Number(whole || "0") * 100 + Number(frac.padEnd(2, "0") || "0");
  return Number.isSafeInteger(paise) ? paise : null;
}
