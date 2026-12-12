import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getMyConsents, getMyErasure, getMyExports } from "../../../../../features/account/api";
import { AccountNav } from "../../../../../features/account/account-nav";
import { privacyT } from "../../../../../features/account/privacy-t";
import {
  ConsentCard,
  ErasureCard,
  ExportCard,
} from "../../../../../features/account/privacy-panels";
import { IntlProvider } from "../../../../../i18n/intl-provider";
import { withSignIn } from "../../../../../lib/auth-guard";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: privacyT(locale)("privacy.title"), robots: { index: false } };
}

async function Body({ locale }: { locale: Locale }) {
  const [consents, exports, erasure] = await withSignIn(locale, "/account/privacy", () =>
    Promise.all([getMyConsents(), getMyExports(), getMyErasure()]),
  );
  return (
    <IntlProvider locale={locale} messages={getMessages(locale, ["privacy"])}>
      <ConsentCard items={consents} />
      <ExportCard view={exports} locale={locale} />
      <ErasureCard view={erasure} locale={locale} />
    </IntlProvider>
  );
}

export default async function PrivacyPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = privacyT(locale);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-8 pt-8">
      <h1 className="text-2xl font-bold md:text-3xl">{t("privacy.title")}</h1>
      <AccountNav locale={locale} current="privacy" />
      <p className="text-sm text-muted-foreground">{t("privacy.intro")}</p>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <Body locale={locale} />
      </Suspense>
    </div>
  );
}
