import { getMessages, isLocale } from "@korza/i18n";
import { BrandMark } from "@korza/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { CartLink, CartLinkPlain } from "../../../features/cart/cart-link";
import { catalogT } from "../../../features/catalog/catalog-t";
import { LanguageSwitch } from "../../../features/catalog/language-switch";
import { localePath } from "../../../features/catalog/paths";
import { legalT } from "../../../features/legal/legal-t";
import { HeaderPincode } from "../../../features/search/header-pincode";
import { SearchBox, SearchBoxPlain } from "../../../features/search/search-box";
import { SiteNotice } from "../../../features/site-notice/site-notice";
import { DeliveryProvider } from "../../../features/search/delivery-live";
import { WishlistProvider } from "../../../features/wishlist/provider";
import { sellerOnboardingUrl } from "../../../lib/env";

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
  const brand = getMessages(locale, ["common"]).common.brand;
  const other = locale === "hi" ? "en" : "hi";
  const footerLinks: { href: string; label: string }[] = [
    { href: "/terms", label: tLegal("footer.terms") },
    { href: "/privacy", label: tLegal("footer.privacy") },
    { href: "/returns", label: tLegal("footer.returns") },
    { href: "/shipping", label: tLegal("footer.shipping") },
    { href: "/grievance", label: tLegal("footer.grievance") },
    { href: "/how-we-rank", label: tLegal("footer.rank") },
    { href: "/help", label: tLegal("footer.help") },
    { href: "/contact", label: tLegal("footer.contact") },
    { href: "/about", label: tLegal("footer.about") },
  ];

  return (
    <div className="flex min-h-dvh flex-col">
      <Suspense fallback={null}>
        <SiteNotice locale={locale} />
      </Suspense>
      <header className="border-b border-border bg-background print:hidden">
        <nav
          aria-label={t("nav.primary")}
          className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2"
        >
          <Link
            href={localePath(locale, "/")}
            aria-label={t("nav.homeLabel")}
            className="inline-flex min-h-11 items-center text-xl font-semibold"
          >
            <BrandMark name={brand} />
          </Link>
          <div className="order-last w-full md:order-none md:max-w-md md:flex-1">
            <Suspense fallback={<SearchBoxPlain locale={locale} />}>
              <SearchBox locale={locale} />
            </Suspense>
          </div>
          <Suspense fallback={null}>
            <HeaderPincode locale={locale} />
          </Suspense>
          <div className="flex items-center gap-2">
            <Suspense
              fallback={
                <Link
                  href={localePath(other, "/")}
                  lang={other}
                  hrefLang={other}
                  className="inline-flex min-h-11 items-center px-2 underline underline-offset-4"
                >
                  {other === "hi" ? "हिन्दी" : "English"}
                </Link>
              }
            >
              <LanguageSwitch locale={locale} label={t("nav.language")} />
            </Suspense>
            <Suspense fallback={<CartLinkPlain locale={locale} />}>
              <CartLink locale={locale} />
            </Suspense>
            {/* /orders and /account are behind the proxy: signed-out visitors are sent on to sign in. */}
            <Link
              href={localePath(locale, "/orders")}
              className="inline-flex min-h-11 items-center px-2 underline underline-offset-4"
            >
              {t("nav.orders")}
            </Link>
            {/* /account is behind the proxy: signed-out visitors are sent on to sign in. */}
            <Link
              href={localePath(locale, "/account")}
              className="inline-flex min-h-11 items-center px-2 underline underline-offset-4"
            >
              {t("nav.account")}
            </Link>
            {/* apps/seller is a separate app (SELLER_APP_URL, apps/storefront/.env.example): a plain cross-origin link, not next/link. */}
            <a
              href={sellerOnboardingUrl()}
              className="inline-flex min-h-11 items-center px-2 underline underline-offset-4"
            >
              {t("nav.sell")}
            </a>
          </div>
        </nav>
      </header>
      <main id="main-content" className="flex-1">
        {/* The saved-items state for the hearts: client-side, loaded on first use, so the pages stay static. */}
        <WishlistProvider>
          <DeliveryProvider locale={locale}>{children}</DeliveryProvider>
        </WishlistProvider>
      </main>
      <footer className="border-t border-border bg-background print:hidden">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-4 py-6 text-sm text-muted-foreground">
          <nav aria-label={tLegal("footer.landmarkLabel")}>
            <ul className="flex flex-wrap gap-x-4 gap-y-2">
              {footerLinks.map((link) => (
                <li key={link.href}>
                  <Link
                    href={localePath(locale, link.href)}
                    className="inline-flex min-h-11 items-center underline underline-offset-4"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
              <li>
                {/* apps/seller is a separate app (SELLER_APP_URL, apps/storefront/.env.example): a plain cross-origin link. */}
                <a
                  href={sellerOnboardingUrl()}
                  className="inline-flex min-h-11 items-center underline underline-offset-4"
                >
                  {tLegal("footer.sell")}
                </a>
              </li>
            </ul>
          </nav>
          <p>{t("footer.tagline")}</p>
        </div>
      </footer>
    </div>
  );
}
