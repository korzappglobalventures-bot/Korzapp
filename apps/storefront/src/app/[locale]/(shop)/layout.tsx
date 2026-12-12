import { getMessages, isLocale } from "@korza/i18n";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { CartLink, CartLinkPlain } from "../../../features/cart/cart-link";
import { catalogT } from "../../../features/catalog/catalog-t";
import { LanguageSwitch } from "../../../features/catalog/language-switch";
import { localePath } from "../../../features/catalog/paths";
import { SearchBox, SearchBoxPlain } from "../../../features/search/search-box";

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
  const brand = getMessages(locale, ["common"]).common.brand;
  const other = locale === "hi" ? "en" : "hi";

  return (
    <div className="flex min-h-dvh flex-col">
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
            {brand}
          </Link>
          <div className="order-last w-full md:order-none md:max-w-md md:flex-1">
            <Suspense fallback={<SearchBoxPlain locale={locale} />}>
              <SearchBox locale={locale} />
            </Suspense>
          </div>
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
          </div>
        </nav>
      </header>
      <main id="main-content" className="flex-1">
        {children}
      </main>
      <footer className="border-t border-border bg-background print:hidden">
        <div className="mx-auto w-full max-w-6xl px-4 py-6 text-sm text-muted-foreground">
          {/* Legal links (terms, privacy, returns) are added when those routes exist. */}
          <p>{t("footer.tagline")}</p>
        </div>
      </footer>
    </div>
  );
}
