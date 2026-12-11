import { getMessages, type Locale } from "@korza/i18n";
import { createTranslator } from "next-intl";

/** Translator for the `search` namespace; server- and client-safe (ICU, whole sentences). */
export function searchT(locale: Locale) {
  return createTranslator({
    locale,
    messages: getMessages(locale, ["search"]),
    namespace: "search",
  });
}

export type SearchT = ReturnType<typeof searchT>;
