import { getMessages, type Locale } from "@korza/i18n";
import { createTranslator } from "next-intl";

/** Server-side translator for the `returns` namespace (customer return requests). */
export function returnsT(locale: Locale) {
  return createTranslator({
    locale,
    messages: getMessages(locale, ["returns"]),
    namespace: "returns",
  });
}
export type ReturnsT = ReturnType<typeof returnsT>;

/** Translates a key that is only known at run time (a status from the database); a missing key is a bug the catalogue tests catch. */
export function dyn(t: ReturnsT, key: string): string {
  return (t as unknown as (k: string) => string)(key);
}
