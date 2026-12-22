import type { Locale } from "@korza/i18n";
import enCatalog from "@korza/i18n/locales/en/catalog.json";
import hiCatalog from "@korza/i18n/locales/hi/catalog.json";
import { createTranslator } from "next-intl";

// Imports only the `catalog` JSON, never the `@korza/i18n` barrel, which carries every namespace of
// every app (about 60 KB gzip). Server only in practice: it carries both languages and next-intl's
// translator, so client views get plain strings instead (status-strings.tsx; lib/client-bundle.test.ts).
const catalogue = { en: enCatalog, hi: hiCatalog } as const;

/** Server-side translator for the `catalog` namespace; ICU, whole sentences. Do not import from client code. */
export function catalogT(locale: Locale) {
  return createTranslator({
    locale,
    messages: { catalog: catalogue[locale] },
    namespace: "catalog",
  });
}

export type CatalogT = ReturnType<typeof catalogT>;
