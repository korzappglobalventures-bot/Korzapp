import { getMessages, isLocale, locales, type Locale } from "@korza/i18n";
import type { Metadata, Viewport } from "next";
import { catalogT } from "../../features/catalog/catalog-t";
import { JsonLd } from "../../lib/json-ld";
import { SITE_NAME, siteJsonLd, siteUrl, socialMeta } from "../../lib/seo";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { devanagari, latin } from "../../i18n/fonts";
import { InstallBanner } from "../../features/pwa/install-banner";
import { PwaRegister } from "../../features/pwa/pwa-register";
import "../globals.css";

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

// Site-wide defaults. metadataBase makes every relative canonical, hreflang and image URL absolute
// (SITE_URL, src/lib/seo.ts). Pages set their own title (shown as "%s | Korza") and call
// socialMeta() because a page's openGraph replaces this one whole.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = catalogT(locale);
  const title = t("seo.siteTitle");
  const description = t("seo.siteDescription");
  return {
    metadataBase: new URL(siteUrl()),
    title: { default: title, template: `%s | ${SITE_NAME}` },
    description,
    ...socialMeta(locale, { title, description }),
    icons: { icon: "/favicon.ico", apple: "/apple-touch-icon-180x180.png" },
    appleWebApp: { capable: true, title: SITE_NAME },
  };
}

// Same value as theme_color in src/app/manifest.ts (--primary as sRGB).
export const viewport: Viewport = { themeColor: "#007A7B" };

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const messages = getMessages(locale as Locale, ["common", "pwa"]);

  return (
    <html lang={locale} className={`${latin.variable} ${devanagari.variable}`}>
      <body>
        <JsonLd
          json={siteJsonLd({
            name: SITE_NAME,
            description: catalogT(locale)("seo.siteDescription"),
            locale,
          })}
        />
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
        >
          {messages.common.skipToContent}
        </a>
        {/* No site-wide IntlProvider: it put next-intl's message parser into every page's first
            load. Pages whose client components translate wrap them in their own IntlProvider. */}
        {children}
        {/* usePathname() is runtime data: it streams in so every page stays prerendered. */}
        <Suspense fallback={null}>
          <InstallBanner
            strings={{
              installTitle: messages.pwa.installTitle,
              installBody: messages.pwa.installBody,
              iosHint: messages.pwa.iosHint,
              install: messages.pwa.install,
              notNow: messages.pwa.notNow,
            }}
          />
        </Suspense>
        <PwaRegister />
      </body>
    </html>
  );
}
