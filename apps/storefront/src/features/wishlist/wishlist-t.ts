import { getMessages, type Locale } from "@korza/i18n";
import { createTranslator } from "next-intl";

/** Server-side translator for the `wishlist` namespace. Pages and cards translate on the server; the client heart gets strings as props. */
export function wishlistT(locale: Locale) {
  return createTranslator({
    locale,
    messages: getMessages(locale, ["wishlist"]),
    namespace: "wishlist",
  });
}
export type WishlistT = ReturnType<typeof wishlistT>;
