import type { Locale } from "@korza/i18n";
import enWave3 from "@korza/i18n/locales/en/wave3Seller.json";
import hiWave3 from "@korza/i18n/locales/hi/wave3Seller.json";
import { createTranslator } from "next-intl";

// Imports only the `wave3Seller` JSON, never the `@korza/i18n` barrel (see catalog-t.ts). Server only.
const catalogue = { en: enWave3, hi: hiWave3 } as const;

/** Server-side translator for the shop-notice strings (ready-by line, holiday notice, pickup hours). Do not import from client code. */
export function noticesT(locale: Locale) {
  return createTranslator({
    locale,
    messages: { wave3Seller: catalogue[locale] },
    namespace: "wave3Seller",
  });
}

export type NoticesT = ReturnType<typeof noticesT>;

/** "2027-01-12" as a short date in the visitor's language. The day is read as a calendar day, never shifted by a time zone. */
export function formatDay(day: string, locale: Locale): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(d);
}
