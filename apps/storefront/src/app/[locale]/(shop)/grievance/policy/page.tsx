import { isLocale } from "@korza/i18n";
import { buttonVariants } from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { localePath } from "../../../../../features/catalog/paths";
import { legalT } from "../../../../../features/legal/legal-t";
import { PublishedPolicy } from "../../../../../features/legal/published-policy";
import { pageAlternates, socialMeta } from "../../../../../lib/seo";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = legalT(locale);
  return {
    title: t("policy.grievance.seo.title"),
    description: t("policy.grievance.seo.description"),
    alternates: pageAlternates(locale, "/grievance/policy"),
    ...socialMeta(locale, {
      title: t("policy.grievance.seo.title"),
      description: t("policy.grievance.seo.description"),
      path: "/grievance/policy",
    }),
  };
}

// The public grievance redressal policy (MISSING A2). The text is the content desk's "grievance" page (migration 0207);
// until staff publish it, the shared "being prepared" line shows. The form itself stays at /grievance, linked below.
export default async function GrievancePolicyPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = legalT(locale);
  return (
    <PublishedPolicy locale={locale} pageKey="grievance" heading={t("policy.grievance.heading")}>
      <p>
        <Link
          href={localePath(locale, "/grievance")}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("policy.grievance.raise")}
        </Link>
      </p>
    </PublishedPolicy>
  );
}
