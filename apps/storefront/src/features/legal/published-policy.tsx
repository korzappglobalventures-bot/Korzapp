import type { Locale } from "@korza/i18n";
import Link from "next/link";
import { localePath } from "../catalog/paths";
import { legalDate } from "./legal-date";
import { getPublishedPage } from "../content/api";
import { splitParagraphs } from "../content/parse";
import { legalT } from "./legal-t";
import { PolicyPlaceholder } from "./policy-placeholder";

/**
 * A policy page: the published text from the admin Content desk (migration 0207) when there is one for this language, otherwise the
 * placeholder with its draft banner. The text is rendered as plain paragraphs, never as markup.
 */
export async function PublishedPolicy({
  locale,
  pageKey,
  heading,
}: {
  locale: Locale;
  pageKey: "terms" | "privacy" | "shipping";
  heading: string;
}) {
  const page = await getPublishedPage(pageKey, locale);
  if (!page) return <PolicyPlaceholder locale={locale} heading={heading} />;
  const t = legalT(locale);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-8">
      <h1 className="text-3xl font-bold">{page.title}</h1>
      {splitParagraphs(page.body).map((p, i) => (
        <p key={i} className="whitespace-pre-line">
          {p}
        </p>
      ))}
      {page.publishedAt ? (
        <p className="text-sm text-muted-foreground">
          {t("policy.lastUpdated", { date: legalDate(page.publishedAt, locale) })}
        </p>
      ) : null}
      <p>
        <Link href={localePath(locale, "/")} className="underline underline-offset-4">
          {t("policy.back")}
        </Link>
      </p>
    </div>
  );
}
