import type { Locale } from "@korza/i18n";
import enCatalog from "@korza/i18n/locales/en/catalog.json";
import hiCatalog from "@korza/i18n/locales/hi/catalog.json";
import { createTranslator } from "next-intl";

// Imports only the `catalog` JSON, never the `@korza/i18n` barrel: this module is reached from client
// components (route error views), and the barrel carries every namespace of every app (about 60 KB gzip).
const catalogue = { en: enCatalog, hi: hiCatalog } as const;

/** Server-side (and client-safe) translator for the `catalog` namespace; ICU, whole sentences. */
export function catalogT(locale: Locale) {
  return createTranslator({
    locale,
    messages: { catalog: catalogue[locale] },
    namespace: "catalog",
  });
}

export type CatalogT = ReturnType<typeof catalogT>;
