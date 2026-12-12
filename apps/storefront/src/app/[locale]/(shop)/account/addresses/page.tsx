import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccountNav } from "../../../../../features/account/account-nav";
import { AddressBook } from "../../../../../features/account/address-book";
import { privacyT } from "../../../../../features/account/privacy-t";
import { getMyAddresses } from "../../../../../features/checkout/addresses";
import { IntlProvider } from "../../../../../i18n/intl-provider";
import { withSignIn } from "../../../../../lib/auth-guard";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: privacyT(locale)("addresses.title"), robots: { index: false } };
}

async function Body({ locale }: { locale: Locale }) {
  const addresses = await withSignIn(locale, "/account/addresses", getMyAddresses);
  return (
    <IntlProvider locale={locale} messages={getMessages(locale, ["privacy", "checkout"])}>
      <AddressBook locale={locale} addresses={addresses} />
    </IntlProvider>
  );
}

export default async function AddressesPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = privacyT(locale);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-8 pt-8">
      <h1 className="text-2xl font-bold md:text-3xl">{t("addresses.title")}</h1>
      <AccountNav locale={locale} current="addresses" />
      <p className="text-sm text-muted-foreground">{t("addresses.intro")}</p>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <Body locale={locale} />
      </Suspense>
    </div>
  );
}
