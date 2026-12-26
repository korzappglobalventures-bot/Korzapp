import { getMessages, type Locale } from "@korza/i18n";
import { createTranslator } from "next-intl";

/** Server-side translator for the `wave3Storefront` namespace (wave 3 customer features: inbox, credit note, delivery card, ...). */
export function wave3T(locale: Locale) {
  return createTranslator({
    locale,
    messages: getMessages(locale, ["wave3Storefront"]),
    namespace: "wave3Storefront",
  });
}
export type Wave3T = ReturnType<typeof wave3T>;

/** Translates a key that is only known at run time (a kind or status from the database). */
export function w3dyn(t: Wave3T, key: string, values?: Record<string, string | number>): string {
  return (t as unknown as (k: string, v?: Record<string, string | number>) => string)(key, values);
}
