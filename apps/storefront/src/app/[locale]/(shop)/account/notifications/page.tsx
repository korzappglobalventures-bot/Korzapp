import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createTranslator } from "next-intl";
import { Suspense } from "react";
import { AccountNav } from "../../../../../features/account/account-nav";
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
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-8 pt-8">
      <h1 className="text-2xl font-bold md:text-3xl">{t("title")}</h1>
      <AccountNav locale={locale} current="notifications" />
      <p className="text-sm text-muted-foreground">{t("intro")}</p>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <Body locale={locale} />
      </Suspense>
    </div>
  );
}
