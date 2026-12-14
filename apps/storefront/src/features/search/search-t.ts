import type { Locale } from "@korza/i18n";
import enSearch from "@korza/i18n/locales/en/search.json";
import hiSearch from "@korza/i18n/locales/hi/search.json";
import { createTranslator } from "next-intl";

// Imports only the `search` JSON, never the `@korza/i18n` barrel (see catalog-t.ts): the header search
// box is a client component on every shop page.
const catalogue = { en: enSearch, hi: hiSearch } as const;

/** Translator for the `search` namespace; server- and client-safe (ICU, whole sentences). */
export function searchT(locale: Locale) {
  return createTranslator({
    locale,
    messages: { search: catalogue[locale] },
    namespace: "search",
  });
}

export type SearchT = ReturnType<typeof searchT>;
