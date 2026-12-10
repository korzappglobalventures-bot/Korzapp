import { getMessages, type Locale } from "@korza/i18n";
import { createTranslator } from "next-intl";

/** Server-side translator for the `orders` namespace; ICU, whole sentences. */
export function ordersT(locale: Locale) {
  return createTranslator({
    locale,
    messages: getMessages(locale, ["orders"]),
    namespace: "orders",
  });
}
export type OrdersT = ReturnType<typeof ordersT>;

/** Message key for a status code, falling back to `unknown` so a new status never breaks the page. */
export function statusKey(
  group: "status" | "shipmentStatus" | "invoiceStatus" | "deliveryMode",
  code: string,
): string {
  const m = getMessages("en", ["orders"]).orders[group] as Record<string, string>;
  return code in m ? `${group}.${code}` : `${group}.unknown`;
}

/** Translated label for a status / delivery-mode code; unknown codes get the neutral label. */
export function statusLabel(
  t: OrdersT,
  group: "status" | "shipmentStatus" | "invoiceStatus" | "deliveryMode",
  code: string,
): string {
  return (t as unknown as (key: string) => string)(statusKey(group, code));
}
