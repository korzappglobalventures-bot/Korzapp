import { getMessages, isLocale, type Locale } from "@korza/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { IntlProvider } from "../../../../i18n/intl-provider";
import { pageAlternates, socialMeta } from "../../../../lib/seo";
import { GrievanceForm } from "../../../../features/legal/grievance-form";
import { parseGrievancePrefill } from "../../../../features/legal/prefill";
import { legalT } from "../../../../features/legal/legal-t";
import { getGrievanceOfficerContact } from "../../../../features/legal/officer";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = legalT(locale);
  return {
    title: t("grievance.seo.title"),
    description: t("grievance.seo.description"),
    alternates: pageAlternates(locale, "/grievance"),
    ...socialMeta(locale, {
      title: t("grievance.seo.title"),
      description: t("grievance.seo.description"),
      path: "/grievance",
    }),
  };
}

/** Reads the config-backed officer contact (platform.config_value, uncached): its own Suspense
 * boundary so a slow or absent row never blocks prerendering the rest of the page. */
async function OfficerContact({ locale }: { locale: Locale }) {
  const t = legalT(locale);
  const { name: officerName, contact: officerContact } = await getGrievanceOfficerContact();
  return officerName || officerContact ? (
    <p className="mt-1 text-sm">{[officerName, officerContact].filter(Boolean).join(" · ")}</p>
  ) : (
    <p className="mt-1 text-sm text-muted-foreground">{t("grievance.officer.placeholder")}</p>
  );
}

type SearchParams = Promise<{ category?: string | string[]; about?: string | string[] }>;

/** The form with the optional ?category= and ?about= prefill. searchParams are runtime data, so this
 * is read inside <Suspense>; the shell (and the plain form as fallback) stay static. */
async function PrefilledForm({
  locale,
  searchParams,
}: {
  locale: Locale;
  searchParams: SearchParams;
}) {
  const prefill = parseGrievancePrefill(await searchParams);
  return (
    <IntlProvider locale={locale} messages={getMessages(locale, ["legal"])}>
      <GrievanceForm
        locale={locale}
        defaultCategory={prefill.category}
        defaultMessage={prefill.message}
      />
    </IntlProvider>
  );
}

export default async function GrievancePage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = legalT(locale);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold">{t("grievance.heading")}</h1>
        <p className="text-muted-foreground">{t("grievance.intro")}</p>
      </div>

      <div className="rounded-md border border-border p-4">
        <h2 className="font-semibold">{t("grievance.officer.heading")}</h2>
        <Suspense
          fallback={
            <p className="mt-1 text-sm text-muted-foreground">
              {t("grievance.officer.placeholder")}
            </p>
          }
        >
          <OfficerContact locale={locale} />
        </Suspense>
      </div>

      <Suspense
        fallback={
          <IntlProvider locale={locale} messages={getMessages(locale, ["legal"])}>
            <GrievanceForm locale={locale} />
          </IntlProvider>
        }
      >
        <PrefilledForm locale={locale} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
