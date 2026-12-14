import { getMessages, type Locale } from "@korza/i18n";
import { createTranslator } from "next-intl";

/** Server-side translator for the `reviews` namespace. */
export function reviewsT(locale: Locale) {
  return createTranslator({
    locale,
    messages: getMessages(locale, ["reviews"]),
    namespace: "reviews",
  });
}
export type ReviewsT = ReturnType<typeof reviewsT>;
