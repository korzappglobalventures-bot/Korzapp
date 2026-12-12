import { getMessages, type Locale } from "@korza/i18n";
import { createTranslator } from "next-intl";

/** Translator for the `legal` namespace (footer links, policy placeholders, grievance). */
export function legalT(locale: Locale) {
  return createTranslator({
    locale,
    messages: getMessages(locale, ["legal"]),
    namespace: "legal",
  });
}

export type LegalT = ReturnType<typeof legalT>;
