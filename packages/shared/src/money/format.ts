// Money is integer paise everywhere (docs/05 D-rules). Floats are used ONLY here, after the
// integer check, to render a display string.
export type MoneyLocale = "en" | "hi";

export function formatPaise(paise: number, locale: MoneyLocale): string {
  if (!Number.isSafeInteger(paise) || paise < 0) {
    throw new RangeError("formatPaise: paise must be a non-negative integer");
  }
  return new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}
