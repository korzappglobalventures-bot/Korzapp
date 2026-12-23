import { getMessages, isLocale } from "@korza/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { IntlProvider } from "../../../../../i18n/intl-provider";
import { pageAlternates, socialMeta } from "../../../../../lib/seo";
import { legalT } from "../../../../../features/legal/legal-t";
import { StatusForm } from "../../../../../features/legal/status-form";
import { PageFrame } from "../../../../../features/layout/page-frame";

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
    <PageFrame title={t("grievance.status.heading")} description={t("grievance.status.intro")}>
      <IntlProvider locale={locale} messages={getMessages(locale, ["legal"])}>
        <StatusForm />
      </IntlProvider>
    </PageFrame>
  );
}
