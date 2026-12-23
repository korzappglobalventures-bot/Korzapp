import { getMessages, isLocale, type Locale } from "@korza/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getMyProfile } from "../../../../features/account/api";
import { AccountFrame, AccountSkeleton } from "../../../../features/account/account-frame";
import { ProfileForm, SessionCard } from "../../../../features/account/account-forms";
import { privacyT } from "../../../../features/account/privacy-t";
import { IntlProvider } from "../../../../i18n/intl-provider";
import { withSignIn } from "../../../../lib/auth-guard";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: privacyT(locale)("title"), robots: { index: false } };
}

async function Body({ locale }: { locale: Locale }) {
  const profile = await withSignIn(locale, "/account", getMyProfile);
  return (
    <IntlProvider locale={locale} messages={getMessages(locale, ["privacy"])}>
      <ProfileForm profile={profile} locale={locale} />
      <SessionCard locale={locale} />
    </IntlProvider>
  );
}

export default async function AccountPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <AccountFrame locale={locale} current="profile" title={privacyT(locale)("title")}>
      <Suspense fallback={<AccountSkeleton />}>
        <Body locale={locale} />
      </Suspense>
    </AccountFrame>
  );
}
