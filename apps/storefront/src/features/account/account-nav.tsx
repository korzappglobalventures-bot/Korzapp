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
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {items.map((i) => (
          <li key={i.key}>
            <Link
              href={localePath(locale, i.href)}
              aria-current={i.key === current ? "page" : undefined}
              className={`inline-flex min-h-11 items-center underline-offset-4 ${i.key === current ? "font-semibold underline" : "hover:underline"}`}
            >
              {i.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
