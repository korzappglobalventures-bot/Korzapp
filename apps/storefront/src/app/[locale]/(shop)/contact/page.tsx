import { isLocale } from "@korza/i18n";
import { buttonVariants } from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { pageAlternates, socialMeta } from "../../../../lib/seo";
import { localePath } from "../../../../features/catalog/paths";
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

// A dedicated contact page (channels, hours) is not built; Help and support (tickets) and the grievance form are the
// live ways to reach Korza, so both are linked here. See docs/STOREFRONT-BACKLOG.md.
export default async function ContactPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = legalT(locale);
  return (
    <PolicyPlaceholder locale={locale} heading={t("policy.contact.heading")}>
      <p className="max-w-prose">{t("policy.contact.intro")}</p>
      <div className="flex flex-wrap gap-3">
        {/* Outline: the header Cart is the page's one filled action. */}
        <Link href={localePath(locale, "/help")} className={buttonVariants({ variant: "outline" })}>
          {t("policy.contact.helpLink")}
        </Link>
        <Link
          href={localePath(locale, "/grievance")}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("policy.contact.grievanceLink")}
        </Link>
      </div>
    </PolicyPlaceholder>
  );
}
