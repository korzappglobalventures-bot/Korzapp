import { isLocale } from "@korza/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { localePath } from "../../../../features/catalog/paths";
import { GrievanceForm } from "../../../../features/legal/grievance-form";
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
    alternates: { canonical: localePath(locale, "/grievance") },
  };
}

export default async function GrievancePage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = legalT(locale);
  const { name: officerName, contact: officerContact } = await getGrievanceOfficerContact();

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold">{t("grievance.heading")}</h1>
        <p className="text-muted-foreground">{t("grievance.intro")}</p>
      </div>

      <div className="rounded-md border border-border p-4">
        <h2 className="font-semibold">{t("grievance.officer.heading")}</h2>
        {officerName || officerContact ? (
          <p className="mt-1 text-sm">
            {[officerName, officerContact].filter(Boolean).join(" · ")}
          </p>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">{t("grievance.officer.placeholder")}</p>
        )}
      </div>

      <GrievanceForm locale={locale} />

      <p>
        <Link
          href={localePath(locale, "/grievance/status")}
          className="underline underline-offset-4"
        >
          {t("grievance.success.checkStatusLink")}
        </Link>
      </p>
    </div>
  );
}
