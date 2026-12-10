import { getMessages, type Locale } from "@korza/i18n";
import { createTranslator } from "next-intl";

/** Server-side (and client-safe) translator for the `catalog` namespace; ICU, whole sentences. */
export function catalogT(locale: Locale) {
  return createTranslator({
    locale,
    messages: getMessages(locale, ["catalog"]),
    namespace: "catalog",
  });
}

export type CatalogT = ReturnType<typeof catalogT>;
