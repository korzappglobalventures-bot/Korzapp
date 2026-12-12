import { isLocale } from "@korza/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { localePath } from "../../../../features/catalog/paths";
import { pageAlternates, socialMeta } from "../../../../lib/seo";
import { searchT } from "../../../../features/search/search-t";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = searchT(locale);
  return {
    title: t("rank.title"),
    description: t("rank.description"),
    alternates: pageAlternates(locale, "/how-we-rank"),
    ...socialMeta(locale, {
      title: t("rank.title"),
      description: t("rank.description"),
      path: "/how-we-rank",
    }),
  };
}

// PLACEHOLDER. The real text of this page depends on the published ranking disclosure, which is
// versioned by compliance.ranking_version (docs/05-system-design.md compliance module). Until
// that version and its wording exist (and the client has approved them), this page must NOT
// describe how ranking works, so it only says the explanation is coming. Replace the copy here
// (search.rank.* messages) when compliance publishes the first ranking_version.
export default async function HowWeRankPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = searchT(locale);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-8">
      <h1 className="text-3xl font-bold">{t("rank.heading")}</h1>
      <p className="text-lg">{t("rank.intro")}</p>
      <p className="text-muted-foreground">{t("rank.placeholder")}</p>
      <p>
        <Link href={localePath(locale, "/search")} className="underline underline-offset-4">
          {t("rank.back")}
        </Link>
      </p>
    </div>
  );
}
