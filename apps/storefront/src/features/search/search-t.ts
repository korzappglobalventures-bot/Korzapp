import type { Locale } from "@korza/i18n";
import enSearch from "@korza/i18n/locales/en/search.json";
import hiSearch from "@korza/i18n/locales/hi/search.json";
import { createTranslator } from "next-intl";

// Imports only the `search` JSON, never the `@korza/i18n` barrel (see catalog-t.ts). Server only in
// practice: it carries both languages and next-intl's translator, so the header's client controls get
// plain strings instead (header-strings.ts; guarded by lib/client-bundle.test.ts).
const catalogue = { en: enSearch, hi: hiSearch } as const;

/** Translator for the `search` namespace (ICU, whole sentences). Do not import from client code. */
export function searchT(locale: Locale) {
  return createTranslator({
    locale,
    messages: { search: catalogue[locale] },
    namespace: "search",
  });
}

export type SearchT = ReturnType<typeof searchT>;
