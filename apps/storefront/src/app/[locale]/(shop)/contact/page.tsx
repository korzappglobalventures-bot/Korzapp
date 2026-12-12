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
    title: t("policy.contact.seo.title"),
    description: t("policy.contact.seo.description"),
    alternates: pageAlternates(locale, "/contact"),
    ...socialMeta(locale, {
      title: t("policy.contact.seo.title"),
      description: t("policy.contact.seo.description"),
      path: "/contact",
    }),
  };
}

// PLACEHOLDER. A dedicated contact page (channels, hours) is not built; the grievance form is the
// one live way to reach Korza about an order, seller or platform issue. See docs/STOREFRONT-BACKLOG.md.
export default async function ContactPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = legalT(locale);
  return (
    <PolicyPlaceholder locale={locale} heading={t("policy.contact.heading")}>
      <p>{t("policy.contact.intro")}</p>
    </PolicyPlaceholder>
  );
}
