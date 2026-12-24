import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { AuthShell, BrandMark } from "@korza/ui";
import { IntlProvider } from "../../../i18n/intl-provider";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import type { Metadata } from "next";
import { LoginClient } from "../../../features/auth/login-client";
import { catalogT } from "../../../features/catalog/catalog-t";
import { SiteNotice } from "../../../features/site-notice/site-notice";

// Sign-in has no search value and often carries ?next=: keep it out of the index.
export const metadata: Metadata = { robots: { index: false } };

async function LoginBody({
  locale,
  searchParams,
}: {
  locale: Locale;
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const sp = await searchParams;
  const next = Array.isArray(sp.next) ? sp.next[0] : sp.next;
  return <LoginClient locale={locale} next={next} />;
}

export default async function LoginPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const messages = getMessages(locale, ["auth", "common"]);
  const other =
    locale === "hi" ? { href: "/login", label: "English" } : { href: "/hi/login", label: "हिन्दी" };

  return (
    <IntlProvider locale={locale} messages={messages}>
      {/* The site notice (maintenance and the like, MISSING A6) shows on sign-in too, the first screen many see. */}
      <Suspense fallback={null}>
        <SiteNotice locale={locale} />
      </Suspense>
      <AuthShell
        brand={
          // The logo centred with the tagline under it: sign-in is the first screen many customers see.
          <div className="flex flex-col items-center gap-2 text-center">
            <Link
              href={locale === "hi" ? "/hi" : "/"}
              aria-label={catalogT(locale)("nav.homeLabel")}
            >
              <BrandMark name={messages.common.brand} className="h-16" />
            </Link>
            <p className="text-sm font-medium text-muted-foreground">
              {catalogT(locale)("footer.brandLine")}
            </p>
          </div>
        }
        footer={
          <Link
            href={other.href}
            hrefLang={locale === "hi" ? "en" : "hi"}
            lang={locale === "hi" ? "en" : "hi"}
            className="inline-flex min-h-11 min-w-11 items-center justify-center underline underline-offset-4"
          >
            {other.label}
          </Link>
        }
      >
        <Suspense fallback={<div className="h-64" aria-hidden="true" />}>
          <LoginBody locale={locale} searchParams={searchParams} />
        </Suspense>
      </AuthShell>
    </IntlProvider>
  );
}
