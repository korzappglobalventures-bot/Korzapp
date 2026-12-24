import type { Locale } from "@korza/i18n";
import { cn } from "@korza/ui";
import Link from "next/link";
import { localePath } from "../catalog/paths";
import { privacyT } from "./privacy-t";
import { wave3T } from "../wave3/wave3-t";
import { ScrollCurrentChip } from "./scroll-current-chip";

export type AccountSection =
  | "profile"
  | "addresses"
  | "privacy"
  | "wishlist"
  | "returns"
  | "notifications"
  | "orders"
  | "inbox";

/**
 * Links between the account pages; the current one is marked for assistive technology. Below 1024 px one row of
 * chips that scrolls sideways (the current chip is scrolled into view, and a fade at the right edge says the row
 * goes on); from 1024 px a side list beside the page.
 */
export function AccountNav({ locale, current }: { locale: Locale; current: AccountSection }) {
  const t = privacyT(locale);
  const items: Array<{ key: AccountSection; href: string; label: string }> = [
    { key: "profile", href: "/account", label: t("nav.profile") },
    { key: "orders", href: "/orders", label: t("nav.orders") },
    { key: "inbox", href: "/account/inbox", label: wave3T(locale)("inbox.navLabel") },
    { key: "addresses", href: "/account/addresses", label: t("nav.addresses") },
    { key: "wishlist", href: "/account/wishlist", label: t("nav.wishlist") },
    { key: "returns", href: "/account/returns", label: t("nav.returns") },
    { key: "notifications", href: "/account/notifications", label: t("nav.notifications") },
    { key: "privacy", href: "/account/privacy", label: t("nav.privacy") },
  ];
  return (
    <nav aria-label={t("nav.label")} data-print="hide">
      <ul
        data-account-chips=""
        className={cn(
          "-mx-4 flex gap-2 overflow-x-auto px-4 pr-10 pb-1 [scrollbar-width:none]",
          "[mask-image:linear-gradient(to_right,#000_calc(100%-2.5rem),transparent)]",
          "lg:mx-0 lg:flex-col lg:gap-1 lg:overflow-visible lg:px-0 lg:pr-0 lg:[mask-image:none]",
        )}
      >
        {items.map((i) => (
          <li key={i.key}>
            <Link
              href={localePath(locale, i.href)}
              aria-current={i.key === current ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-medium whitespace-nowrap",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                "lg:flex lg:w-full lg:rounded-md lg:border-transparent lg:px-3",
                i.key === current
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border bg-background hover:border-primary/40 hover:bg-secondary",
              )}
            >
              {i.label}
            </Link>
          </li>
        ))}
      </ul>
      <ScrollCurrentChip />
    </nav>
  );
}
