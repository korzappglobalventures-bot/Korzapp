import { isLocale } from "@korza/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { pageAlternates, socialMeta } from "../../../../lib/seo";
import { legalT } from "../../../../features/legal/legal-t";
import { PolicyPlaceholder } from "../../../../features/legal/policy-placeholder";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = legalT(locale);
  return {
    title: t("policy.returns.seo.title"),
    description: t("policy.returns.seo.description"),
    alternates: pageAlternates(locale, "/returns"),
    ...socialMeta(locale, {
      title: t("policy.returns.seo.title"),
      description: t("policy.returns.seo.description"),
      path: "/returns",
    }),
  };
}

// PLACEHOLDER. The real legal text comes from the client and a lawyer (CLAUDE.md: never invent a
// business value or legal clause, e.g. return windows or fees). See docs/STOREFRONT-BACKLOG.md.
export default async function ReturnsPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = legalT(locale);
  return <PolicyPlaceholder locale={locale} heading={t("policy.returns.heading")} />;
}
