import type { Locale } from "@korza/i18n";
import type { ReactNode } from "react";
import { PageFrame } from "../layout/page-frame";
import { legalDate } from "./legal-date";
import { getPublishedPage } from "../content/api";
import { splitParagraphs } from "../content/parse";
import { legalT } from "./legal-t";
import { HomeBackLink, PolicyPlaceholder } from "./policy-placeholder";

/**
 * A policy page: the published text from the admin Content desk (migration 0207) when there is one for this language, otherwise the
 * placeholder with its draft banner. The text is rendered as plain paragraphs, never as markup.
 */
export async function PublishedPolicy({
  locale,
  pageKey,
  heading,
  children,
}: {
  locale: Locale;
  pageKey: "terms" | "privacy" | "shipping" | "returns" | "grievance";
  heading: string;
  /** Extra links under the text, on the placeholder too (the returns page's "Your returns"). */
  children?: ReactNode;
}) {
  const page = await getPublishedPage(pageKey, locale);
  if (!page) {
    return (
      <PolicyPlaceholder locale={locale} heading={heading}>
        {children}
      </PolicyPlaceholder>
    );
  }
  const t = legalT(locale);
  return (
    <PageFrame
      title={page.title}
      back={<HomeBackLink locale={locale} label={t("policy.back")} />}
      description={
        page.publishedAt
          ? t("policy.lastUpdated", { date: legalDate(page.publishedAt, locale) })
          : undefined
      }
    >
      <div className="flex max-w-prose flex-col gap-4">
        {splitParagraphs(page.body).map((p, i) => (
          <p key={i} className="whitespace-pre-line">
            {p}
          </p>
        ))}
      </div>
      {children}
    </PageFrame>
  );
}
