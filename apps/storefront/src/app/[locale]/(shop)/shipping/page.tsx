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
    title: t("policy.shipping.seo.title"),
    description: t("policy.shipping.seo.description"),
    alternates: pageAlternates(locale, "/shipping"),
    ...socialMeta(locale, {
      title: t("policy.shipping.seo.title"),
      description: t("policy.shipping.seo.description"),
      path: "/shipping",
    }),
  };
}

// PLACEHOLDER. The real legal text comes from the client and a lawyer (CLAUDE.md: never invent a
// business value or legal clause). See docs/STOREFRONT-BACKLOG.md for the list of placeholder pages.
export default async function ShippingPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = legalT(locale);
  return (
    <PublishedPolicy locale={locale} pageKey="shipping" heading={t("policy.shipping.heading")} />
  );
}
