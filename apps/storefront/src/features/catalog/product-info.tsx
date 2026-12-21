import { Alert, RotateCcw, Truck } from "@korza/ui";
import type { ReactNode } from "react";
import type { Locale } from "@korza/i18n";
import Link from "next/link";
import { legalT } from "../legal/legal-t";
import { catalogT } from "./catalog-t";
import { localePath } from "./paths";
import type { DeliveryModes, Sku } from "./types";

// Product-page information blocks. They state only what the data or the PRD already fixes:
//  - delivery: the modes the seller switched on. No date, no fee, no area (promise engine, fee engine
//    and zones are not built; docs/STOREFRONT-BACKLOG.md section 2).
//  - returns: the PRD 5.5 positions (perishable and made-to-order are not returnable for change of
//    mind; defects, not-as-described and late delivery stay covered). The window in days is [TBD] and
//    is never shown; the draft banner is the same one the other placeholder policy pages use.

export function DeliveryOptions({
  locale,
  delivery,
  children,
}: {
  locale: Locale;
  delivery: DeliveryModes;
  /** The visitor-specific "delivers to your pincode" block (its own <Suspense> hole), placed under the modes. */
  children?: ReactNode;
}) {
  const t = catalogT(locale);
  return (
    <section
      aria-labelledby="delivery-heading"
      className="flex flex-col gap-3 rounded-2xl border border-border p-4"
    >
      <h2 id="delivery-heading" className="flex items-center gap-2 text-base font-semibold">
        <Truck aria-hidden="true" className="size-5 text-primary" />
        {t("product.deliveryHeading")}
      </h2>
      {delivery.self || delivery.pickup ? (
        <ul className="list-disc pl-5 text-sm leading-relaxed">
          {delivery.self ? <li>{t("product.deliverySelf")}</li> : null}
          {delivery.pickup ? <li>{t("product.deliveryPickup")}</li> : null}
        </ul>
      ) : (
        <p className="text-sm">{t("product.deliveryNone")}</p>
      )}
      {children}
      <p className="text-sm text-muted-foreground">{t("product.deliveryTimingUnknown")}</p>
    </section>
  );
}

export function ReturnTerms({ locale, skus }: { locale: Locale; skus: Sku[] }) {
  const t = catalogT(locale);
  const banner = legalT(locale)("policy.draftBanner");
  const perishable = skus.some((s) => s.perishable);
  const madeToOrder = skus.some((s) => s.stockType === "made_to_order");
  return (
    <section
      aria-labelledby="returns-heading"
      className="flex flex-col gap-3 rounded-2xl border border-border p-4"
    >
      <h2 id="returns-heading" className="flex items-center gap-2 text-base font-semibold">
        <RotateCcw aria-hidden="true" className="size-5 text-primary" />
        {t("product.returnsHeading")}
      </h2>
      <ul className="list-disc pl-5 text-sm leading-relaxed">
        {perishable ? <li>{t("product.returnsPerishable")}</li> : null}
        {madeToOrder ? <li>{t("product.returnsMadeToOrder")}</li> : null}
        <li>{t("product.returnsCovered")}</li>
        <li>{t("product.returnsWindowTbd")}</li>
      </ul>
      <p>
        <Link
          href={localePath(locale, "/returns")}
          className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline underline-offset-4"
        >
          {t("product.returnsReadPolicy")}
        </Link>
      </p>
      <Alert variant="info">{banner}</Alert>
    </section>
  );
}
