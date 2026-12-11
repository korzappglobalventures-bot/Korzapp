import type { Locale } from "@korza/i18n";
import { buttonVariants } from "@korza/ui";
import Link from "next/link";
import { localePath } from "../catalog/paths";

/**
 * Link to the (test mode) payment page of a prepaid order that is still waiting for payment.
 * Presentational: the caller decides when to show it and passes the translated label, so this
 * file needs no message namespace. The owner wires it into the order detail page.
 */
export function PayNow({
  orderId,
  locale,
  label,
}: {
  orderId: string;
  locale: Locale;
  label: string;
}) {
  return (
    <Link
      href={localePath(locale, `/pay/${orderId}`)}
      className={buttonVariants({ size: "lg", className: "self-start" })}
    >
      {label}
    </Link>
  );
}
