import { getMessages, isLocale } from "@korza/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { IntlProvider } from "../../../../../i18n/intl-provider";
import { pageAlternates, socialMeta } from "../../../../../lib/seo";
import { legalT } from "../../../../../features/legal/legal-t";
import { StatusForm } from "../../../../../features/legal/status-form";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = legalT(locale);
  return {
    title: t("grievance.status.seo.title"),
    description: t("grievance.status.seo.description"),
    alternates: pageAlternates(locale, "/grievance/status"),
    ...socialMeta(locale, {
      title: t("grievance.status.seo.title"),
      description: t("grievance.status.seo.description"),
      path: "/grievance/status",
    }),
  };
}

export default async function GrievanceStatusPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = legalT(locale);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-8">
      <h1 className="text-3xl font-bold">{t("grievance.status.heading")}</h1>
      <p className="text-muted-foreground">{t("grievance.status.intro")}</p>
      <IntlProvider locale={locale} messages={getMessages(locale, ["legal"])}>
        <StatusForm />
      </IntlProvider>
    </div>
  );
}
