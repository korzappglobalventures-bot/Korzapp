import { getMessages, type Locale } from "@korza/i18n";
import { createTranslator } from "next-intl";

/** Server-side translator for the `privacy` namespace (account pages). */
export function privacyT(locale: Locale) {
  return createTranslator({
    locale,
    messages: getMessages(locale, ["privacy"]),
    namespace: "privacy",
  });
}
