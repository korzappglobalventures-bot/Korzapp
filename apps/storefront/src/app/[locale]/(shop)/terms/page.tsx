import { isLocale } from "@korza/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { pageAlternates, socialMeta } from "../../../../lib/seo";
import { legalT } from "../../../../features/legal/legal-t";
import { PublishedPolicy } from "../../../../features/legal/published-policy";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = legalT(locale);
  return {
    title: t("policy.terms.seo.title"),
    description: t("policy.terms.seo.description"),
    alternates: pageAlternates(locale, "/terms"),
    ...socialMeta(locale, {
      title: t("policy.terms.seo.title"),
      description: t("policy.terms.seo.description"),
      path: "/terms",
    }),
  };
}

// PLACEHOLDER. The real legal text comes from the client and a lawyer (CLAUDE.md: never invent a
// business value or legal clause). See docs/STOREFRONT-BACKLOG.md for the list of placeholder pages.
export default async function TermsPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = legalT(locale);
  return <PublishedPolicy locale={locale} pageKey="terms" heading={t("policy.terms.heading")} />;
}
