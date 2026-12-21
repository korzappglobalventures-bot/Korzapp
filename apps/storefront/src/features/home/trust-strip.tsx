import { BadgeCheck, ReceiptText, Store } from "@korza/ui";
import type { CatalogT } from "../catalog/catalog-t";

/**
 * Three promises Korzapp keeps today (docs/BRAND.md section 3.2). Only claims that are true now: shops from the city,
 * every charge shown before payment (checkout rules), and the Verified Maker check by staff. No delivery-time or refund
 * claim until those promises are live.
 */
export function TrustStrip({ t }: { t: CatalogT }) {
  const items = [
    { icon: Store, label: t("home.trustLocal") },
    { icon: ReceiptText, label: t("home.trustPrices") },
    { icon: BadgeCheck, label: t("home.trustMakers") },
  ];
  return (
    <section aria-label={t("home.trustLabel")}>
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- keeps list semantics in Safari/VoiceOver when list-style is none */}
      <ul
        role="list"
        className="grid grid-cols-1 gap-2 rounded-2xl bg-secondary p-3 sm:grid-cols-3 sm:gap-4 sm:p-4"
      >
        {items.map(({ icon: Icon, label }) => (
          <li key={label} className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-background text-primary">
              <Icon aria-hidden="true" className="size-5" />
            </span>
            <span className="text-sm font-medium">{label}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
