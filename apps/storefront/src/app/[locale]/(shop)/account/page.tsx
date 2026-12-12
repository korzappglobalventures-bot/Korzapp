import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getMyProfile } from "../../../../features/account/api";
import { AccountNav } from "../../../../features/account/account-nav";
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
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-8 pt-8">
      <h1 className="text-2xl font-bold md:text-3xl">{privacyT(locale)("title")}</h1>
      <AccountNav locale={locale} current="profile" />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <Body locale={locale} />
      </Suspense>
    </div>
  );
}
