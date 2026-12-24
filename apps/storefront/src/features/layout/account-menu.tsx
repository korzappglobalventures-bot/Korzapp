import type { Locale } from "@korza/i18n";
import { Bell, ChevronDown, cn, LogOut, User } from "@korza/ui";
import Link from "next/link";
import { createClient } from "../../lib/supabase/server";
import { privacyT } from "../account/privacy-t";
import { signOut } from "../auth/actions";
import { catalogT } from "../catalog/catalog-t";
import { localePath } from "../catalog/paths";
import { getInboxUnread } from "../inbox/api";
import { wave3T } from "../wave3/wave3-t";
import { MenuCloser } from "./menu-closer";

export const headerLinkClass =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-1.5 text-sm font-medium hover:bg-accent sm:px-2";
const itemClass =
  "flex min-h-11 w-full items-center rounded-md px-3 text-left text-sm font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** The header's account link before the sign-in state is known (Suspense fallback): it goes to the account page. */
export function AccountLinkPlain({ locale }: { locale: Locale }) {
  const t = catalogT(locale);
  return (
    <Link href={localePath(locale, "/account")} className={headerLinkClass}>
      <User aria-hidden="true" className="size-5" />
      <span className="sr-only sm:not-sr-only">{t("nav.account")}</span>
    </Link>
  );
}

/**
 * The header knows whether the visitor is signed in (MISSING 26). Signed out: "Sign in". Signed in: an "Account" menu
 * (a native disclosure, so it works before any script) with Your orders (reachable on a phone, where the header has no
 * Orders link), the account sections and Sign out. Behind <Suspense>: it reads the session cookie.
 */
export async function AccountMenu({ locale }: { locale: Locale }) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const t = catalogT(locale);
  if (!data?.claims) {
    return (
      <Link href={localePath(locale, "/login")} className={headerLinkClass}>
        <User aria-hidden="true" className="size-5" />
        <span className="sr-only sm:not-sr-only">{t("nav.signIn")}</span>
      </Link>
    );
  }
  const tp = privacyT(locale);
  const unread = await getInboxUnread();
  const tw = wave3T(locale);
  const links = [
    { href: "/orders", label: tp("nav.orders") },
    {
      href: "/account/inbox",
      label: tw("inbox.navLabel"),
      badge: unread,
      aria: unread > 0 ? tw("inbox.navUnread", { count: unread }) : undefined,
    },
    { href: "/account", label: tp("nav.profile") },
    { href: "/account/wishlist", label: tp("nav.wishlist") },
    { href: "/account/returns", label: tp("nav.returns") },
  ];
  return (
    <details data-account-menu="" className="relative">
      <summary
        className={cn(
          headerLinkClass,
          "cursor-pointer list-none [&::-webkit-details-marker]:hidden",
        )}
      >
        <User aria-hidden="true" className="size-5" />
        <span className="sr-only sm:not-sr-only">{t("nav.account")}</span>
        {unread > 0 ? (
          <span
            aria-hidden="true"
            className="-ml-1 inline-flex size-2.5 rounded-full bg-primary sm:hidden"
          />
        ) : null}
        <ChevronDown aria-hidden="true" className="hidden size-4 sm:block" />
      </summary>
      <div className="absolute right-0 z-20 mt-1 flex w-56 flex-col gap-0.5 rounded-xl border border-border bg-background p-1.5 shadow-md">
        <ul className="flex flex-col gap-0.5">
          {links.map((l) => (
            <li key={l.href}>
              <Link
                href={localePath(locale, l.href)}
                className={cn(itemClass, "justify-between gap-2")}
                aria-label={l.aria}
              >
                {l.label}
                {l.badge ? (
                  <span
                    aria-hidden="true"
                    className="inline-flex min-w-6 items-center justify-center gap-1 rounded-full bg-primary px-2 text-xs text-primary-foreground"
                  >
                    <Bell className="size-3" />
                    {l.badge > 99 ? "99+" : l.badge}
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
        <form action={signOut.bind(null, locale)} className="border-t border-border pt-1">
          <button type="submit" className={cn(itemClass, "gap-2")}>
            <LogOut aria-hidden="true" className="size-4" />
            {tp("session.signOut")}
          </button>
        </form>
      </div>
      <MenuCloser />
    </details>
  );
}
