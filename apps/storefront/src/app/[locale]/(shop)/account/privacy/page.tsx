import { getMessages, isLocale, type Locale } from "@korza/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getMyConsents, getMyErasure, getMyExports } from "../../../../../features/account/api";
import { AccountFrame, AccountSkeleton } from "../../../../../features/account/account-frame";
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
    <AccountFrame
      locale={locale}
      current="privacy"
      title={t("privacy.title")}
      intro={t("privacy.intro")}
    >
      <Suspense fallback={<AccountSkeleton />}>
        <Body locale={locale} />
      </Suspense>
    </AccountFrame>
  );
}
