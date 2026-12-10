import { getMessages, type Locale } from "@korza/i18n";
import { createTranslator } from "next-intl";

/** Server-side translator for the `checkout` namespace (cart, checkout, add-to-cart); ICU. */
export function checkoutT(locale: Locale) {
  return createTranslator({
    locale,
    messages: getMessages(locale, ["checkout"]),
    namespace: "checkout",
  });
}
export type CheckoutT = ReturnType<typeof checkoutT>;
