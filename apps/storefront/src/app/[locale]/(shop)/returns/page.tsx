import { isLocale } from "@korza/i18n";
import { buttonVariants } from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { localePath } from "../../../../features/catalog/paths";
import { legalT } from "../../../../features/legal/legal-t";
import { PublishedPolicy } from "../../../../features/legal/published-policy";
import { pageAlternates, socialMeta } from "../../../../lib/seo";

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

// The public return and refund policy (the footer and every product page link here). The text is the content desk's
// "returns" page (migration 0207); until staff publish it, the shared "being prepared" line shows. A signed-in
// customer's own returns stay at /account/returns, linked below.
export default async function ReturnsPolicyPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = legalT(locale);
  return (
    <PublishedPolicy locale={locale} pageKey="returns" heading={t("policy.returns.heading")}>
      <p>
        <Link
          href={localePath(locale, "/account/returns")}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("policy.returns.yourReturns")}
        </Link>
      </p>
    </PublishedPolicy>
  );
}
