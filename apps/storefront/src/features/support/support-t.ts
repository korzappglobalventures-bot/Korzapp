import { getMessages, type Locale } from "@korza/i18n";
import { createTranslator } from "next-intl";

/** Server-side translator for the `support` namespace (help centre, tickets). */
export function supportT(locale: Locale) {
  return createTranslator({
    locale,
    messages: getMessages(locale, ["support"]),
    namespace: "support",
  });
}
export type SupportT = ReturnType<typeof supportT>;
