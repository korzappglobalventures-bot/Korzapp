import { getMessages, isLocale, type Locale } from "@korza/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccountFrame, AccountSkeleton } from "../../../../../features/account/account-frame";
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
    <AccountFrame
      locale={locale}
      current="addresses"
      title={t("addresses.title")}
      intro={t("addresses.intro")}
    >
      <Suspense fallback={<AccountSkeleton />}>
        <Body locale={locale} />
      </Suspense>
    </AccountFrame>
  );
}
