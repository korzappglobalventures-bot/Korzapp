import { getMessages, isLocale, type Locale } from "@korza/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createTranslator } from "next-intl";
import { Suspense } from "react";
import { AccountFrame, AccountSkeleton } from "../../../../../features/account/account-frame";
import { getMyNotificationPrefs } from "../../../../../features/notifications/api";
import { NotificationPrefsCard } from "../../../../../features/notifications/prefs-panel";
import { IntlProvider } from "../../../../../i18n/intl-provider";
import { withSignIn } from "../../../../../lib/auth-guard";

type Params = Promise<{ locale: string }>;

const tr = (locale: Locale) =>
  createTranslator({
    locale,
    messages: getMessages(locale, ["notifyPrefs"]),
    namespace: "notifyPrefs",
  });

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: tr(locale)("title"), robots: { index: false } };
}

async function Body({ locale }: { locale: Locale }) {
  const view = await withSignIn(locale, "/account/notifications", () => getMyNotificationPrefs());
  return (
    <IntlProvider locale={locale} messages={getMessages(locale, ["notifyPrefs"])}>
      <NotificationPrefsCard view={view} />
    </IntlProvider>
  );
}

export default async function NotificationsPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = tr(locale);
  return (
    <AccountFrame locale={locale} current="notifications" title={t("title")} intro={t("intro")}>
      <Suspense fallback={<AccountSkeleton />}>
        <Body locale={locale} />
      </Suspense>
    </AccountFrame>
  );
}
