import type { Locale } from "@korza/i18n";
import Link from "next/link";
import { localePath } from "../catalog/paths";
import { privacyT } from "./privacy-t";

type Section = "profile" | "addresses" | "privacy" | "wishlist" | "returns" | "notifications";

/** Links between the account pages; the current one is marked for assistive technology. */
export function AccountNav({ locale, current }: { locale: Locale; current: Section }) {
  const t = privacyT(locale);
  const items: Array<{ key: Section | "orders"; href: string; label: string }> = [
    { key: "profile", href: "/account", label: t("nav.profile") },
    { key: "addresses", href: "/account/addresses", label: t("nav.addresses") },
    { key: "wishlist", href: "/account/wishlist", label: t("nav.wishlist") },
    { key: "returns", href: "/account/returns", label: t("nav.returns") },
    { key: "notifications", href: "/account/notifications", label: t("nav.notifications") },
    { key: "privacy", href: "/account/privacy", label: t("nav.privacy") },
    { key: "orders", href: "/orders", label: t("nav.orders") },
  ];
  return (
    <nav aria-label={t("nav.label")}>
      {/* One row of chips that scrolls sideways on a phone (7 links used to wrap into 3 rows); wraps from 768 px. */}
      <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
        {items.map((i) => (
          <li key={i.key}>
            <Link
              href={localePath(locale, i.href)}
              aria-current={i.key === current ? "page" : undefined}
              className={`inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${i.key === current ? "border-primary bg-primary/10 text-primary" : "border-border bg-background hover:border-primary/40 hover:bg-secondary"}`}
            >
              {i.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
