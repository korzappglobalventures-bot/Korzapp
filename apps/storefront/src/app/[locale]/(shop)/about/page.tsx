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
    title: t("policy.about.seo.title"),
    description: t("policy.about.seo.description"),
    alternates: pageAlternates(locale, "/about"),
    ...socialMeta(locale, {
      title: t("policy.about.seo.title"),
      description: t("policy.about.seo.description"),
      path: "/about",
    }),
  };
}

// PLACEHOLDER. The client has not supplied the about-page copy yet. See docs/STOREFRONT-BACKLOG.md.
export default async function AboutPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = legalT(locale);
  return <PolicyPlaceholder locale={locale} heading={t("policy.about.heading")} />;
}
