import { getMessages, isLocale } from "@korza/i18n";
import { BrandMark, cn, Package, Store } from "@korza/ui";
import { createTranslator } from "next-intl";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { CartLink, CartLinkPlain } from "../../../features/cart/cart-link";
import { AccountLinkPlain, AccountMenu } from "../../../features/layout/account-menu";
import { BrokenImageGuard } from "../../../features/catalog/broken-image-guard";
import { catalogT } from "../../../features/catalog/catalog-t";
import { LanguageSwitch } from "../../../features/catalog/language-switch";
import { StatusStringsProvider } from "../../../features/catalog/status-strings";
import { localePath } from "../../../features/catalog/paths";
import { legalT } from "../../../features/legal/legal-t";
import { ordersT } from "../../../features/orders/orders-t";
import { HeaderPincode } from "../../../features/search/header-pincode";
import { headerStrings } from "../../../features/search/header-strings-server";
import { SearchBox, SearchBoxPlain } from "../../../features/search/search-box";
import { SiteNotice } from "../../../features/site-notice/site-notice";
import { DeliveryProvider } from "../../../features/search/delivery-live";
import { WishlistProvider } from "../../../features/wishlist/provider";
import { sellerOnboardingUrl } from "../../../lib/env";

const headerLink =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-1.5 text-sm font-medium hover:bg-accent sm:px-2";
const footerLink =
  "inline-flex min-h-11 items-center text-muted-foreground hover:text-foreground hover:underline underline-offset-4";

// Chrome for the public shop pages (home, category, product). Login and account keep their own
// AuthShell and sit outside this route group. Static: it reads nothing per request.
export default async function ShopLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = catalogT(locale);
  const tLegal = legalT(locale);
  // Plain strings for the header's client controls (no translator in the browser bundle).
  const searchStrings = headerStrings(locale);
  const tCheckout = createTranslator({
    locale,
    messages: getMessages(locale, ["checkout"]),
    namespace: "checkout",
  });
  const tOrders = ordersT(locale);
  const brand = getMessages(locale, ["common"]).common.brand;
  const other = locale === "hi" ? "en" : "hi";
  const footerGroups: {
    heading: string;
    links: { href: string; label: string; external?: boolean }[];
  }[] = [
    {
      heading: t("footer.shopHeading"),
      links: [
        { href: "/orders", label: t("nav.orders") },
        { href: "/account", label: t("nav.account") },
        { href: "/help", label: tLegal("footer.help") },
        { href: sellerOnboardingUrl(), label: tLegal("footer.sell"), external: true },
      ],
    },
    {
      heading: t("footer.policiesHeading"),
      links: [
        { href: "/terms", label: tLegal("footer.terms") },
        { href: "/privacy", label: tLegal("footer.privacy") },
        { href: "/returns", label: tLegal("footer.returns") },
        { href: "/shipping", label: tLegal("footer.shipping") },
        { href: "/grievance/policy", label: tLegal("footer.grievancePolicy") },
        { href: "/how-we-rank", label: tLegal("footer.rank") },
      ],
    },
    {
      heading: t("footer.companyHeading"),
      links: [
        { href: "/about", label: tLegal("footer.about") },
        { href: "/contact", label: tLegal("footer.contact") },
        { href: "/grievance", label: tLegal("footer.grievance") },
      ],
    },
  ];

  return (
    <div className="flex min-h-dvh flex-col">
      <Suspense fallback={null}>
        <SiteNotice locale={locale} />
      </Suspense>
      <header className="sticky top-0 z-10 border-b border-border bg-background print:hidden">
        <nav
          aria-label={t("nav.primary")}
          className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-0.5 gap-y-2 px-4 py-2 sm:gap-x-4"
        >
          <Link
            href={localePath(locale, "/")}
            aria-label={t("nav.homeLabel")}
            className="inline-flex min-h-11 shrink-0 items-center"
          >
            <BrandMark name={brand} className="h-9 sm:h-10" />
          </Link>
          <Suspense fallback={null}>
            <HeaderPincode strings={searchStrings} />
          </Suspense>
          <div className="order-last w-full lg:order-none lg:flex-1">
            <Suspense fallback={<SearchBoxPlain locale={locale} strings={searchStrings} />}>
              <SearchBox locale={locale} strings={searchStrings} />
            </Suspense>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1 lg:ml-0">
            <Suspense
              fallback={
                <Link
                  href={localePath(other, "/")}
                  lang={other}
                  hrefLang={other}
                  className={headerLink}
                >
                  {other === "hi" ? "हिन्दी" : "English"}
                </Link>
              }
            >
              <LanguageSwitch locale={locale} label={t("nav.language")} />
            </Suspense>
            {/* /orders and /account are behind the proxy: signed-out visitors are sent on to sign in. */}
            <Link
              href={localePath(locale, "/orders")}
              className={cn(headerLink, "hidden lg:inline-flex")}
            >
              <Package aria-hidden="true" className="size-5" />
              {t("nav.orders")}
            </Link>
            {/* apps/seller is a separate app (SELLER_APP_URL): a plain cross-origin link, not next/link. */}
            <a href={sellerOnboardingUrl()} className={cn(headerLink, "hidden xl:inline-flex")}>
              <Store aria-hidden="true" className="size-5" />
              {t("nav.sell")}
            </a>
            {/* Sign in, or the account menu (orders, account sections, sign out) once the session is known. */}
            <Suspense fallback={<AccountLinkPlain locale={locale} />}>
              <AccountMenu locale={locale} />
            </Suspense>
            <Suspense fallback={<CartLinkPlain locale={locale} />}>
              <CartLink locale={locale} />
            </Suspense>
          </div>
        </nav>
      </header>
      <main id="main-content" className="flex-1">
        <BrokenImageGuard />
        {/* The saved-items state for the hearts: client-side, loaded on first use, so the pages stay static. */}
        <WishlistProvider>
          <StatusStringsProvider
            strings={{
              errorTitle: t("error.title"),
              errorHint: t("error.hint"),
              errorRetry: t("error.retry"),
              notFoundTitle: t("notFound.title"),
              notFoundHint: t("notFound.hint"),
              notFoundAction: t("notFound.action"),
              notFoundSearch: t("notFound.search"),
              signedIn: {
                checkout: {
                  title: tCheckout("error.title"),
                  hint: tCheckout("error.hint"),
                  retry: tCheckout("error.retry"),
                },
                orders: {
                  title: tOrders("error.title"),
                  hint: tOrders("error.hint"),
                  retry: tOrders("error.retry"),
                },
              },
            }}
          >
            <DeliveryProvider locale={locale}>{children}</DeliveryProvider>
          </StatusStringsProvider>
        </WishlistProvider>
      </main>
      <footer data-site-footer="" className="mt-8 border-t border-border bg-secondary print:hidden">
        <div className="mx-auto grid w-full max-w-6xl gap-8 px-4 py-8 text-sm lg:grid-cols-4">
          <div className="flex flex-col gap-3">
            <BrandMark name={brand} className="h-12" />
            <p className="font-semibold">{t("footer.brandLine")}</p>
            <p className="text-muted-foreground">{t("footer.tagline")}</p>
          </div>
          <nav
            aria-label={tLegal("footer.landmarkLabel")}
            className="grid grid-cols-2 gap-6 sm:grid-cols-3 lg:col-span-3"
          >
            {footerGroups.map((group) => (
              <div key={group.heading} className="flex flex-col gap-1">
                <h2 className="font-semibold">{group.heading}</h2>
                <ul className="flex flex-col">
                  {group.links.map((link) => (
                    <li key={link.href}>
                      {link.external ? (
                        // apps/seller is a separate app (SELLER_APP_URL, apps/storefront/.env.example): a plain cross-origin link.
                        <a href={link.href} className={footerLink}>
                          {link.label}
                        </a>
                      ) : (
                        <Link href={localePath(locale, link.href)} className={footerLink}>
                          {link.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
}
