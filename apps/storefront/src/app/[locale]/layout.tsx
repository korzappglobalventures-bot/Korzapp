import { getMessages, isLocale, locales, type Locale } from "@korza/i18n";
import type { Metadata, Viewport } from "next";
import { IntlProvider } from "../../i18n/intl-provider";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { devanagari, latin } from "../../i18n/fonts";
import { InstallBanner } from "../../features/pwa/install-banner";
import { PwaRegister } from "../../features/pwa/pwa-register";
import "../globals.css";

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export const metadata: Metadata = {
  title: "Korza",
  icons: { apple: "/apple-touch-icon-180x180.png" },
  appleWebApp: { capable: true, title: "Korza" },
};

// Same value as theme_color in src/app/manifest.ts (--primary as sRGB).
export const viewport: Viewport = { themeColor: "#284CAC" };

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
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
        >
          {messages.common.skipToContent}
        </a>
        <IntlProvider locale={locale} messages={messages}>
          {children}
          {/* usePathname() is runtime data: it streams in so every page stays prerendered. */}
          <Suspense fallback={null}>
            <InstallBanner />
          </Suspense>
          <PwaRegister />
        </IntlProvider>
      </body>
    </html>
  );
}
