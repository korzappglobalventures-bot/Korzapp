import "server-only";
import type { Locale } from "@korza/i18n";
import { HEADER_KEYS, MAX_SUGGESTIONS, type HeaderKey, type HeaderStrings } from "./header-strings";
import { searchT } from "./search-t";

// Placeholders the client fills (headerT). An ICU argument value is inserted as plain text, so
// passing "{pincode}" leaves the token in the formatted sentence, in the translator's word order.
const PLACEHOLDERS = { pincode: "{pincode}" };

/** The header controls' words for one locale, formatted on the server. */
export function headerStrings(locale: Locale): HeaderStrings {
  const t = searchT(locale);
  const messages = Object.fromEntries(
    HEADER_KEYS.map((key) => [key, t(key, PLACEHOLDERS)]),
  ) as Record<HeaderKey, string>;
  const suggestionsCount = Array.from({ length: MAX_SUGGESTIONS + 1 }, (_, count) =>
    t("box.suggestionsCount", { count }),
  );
  return { messages, suggestionsCount };
}
