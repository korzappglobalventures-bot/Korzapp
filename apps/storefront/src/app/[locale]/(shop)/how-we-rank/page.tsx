import { isLocale } from "@korza/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { localePath } from "../../../../features/catalog/paths";
import { getRankDisclosure } from "../../../../features/search/ranking-api";
import type { RankDisclosure } from "../../../../features/search/ranking";
import { searchT, type SearchT } from "../../../../features/search/search-t";
import { pageAlternates, socialMeta } from "../../../../lib/seo";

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

// This page says what the ranking really does. The first section is fixed (the retrieval); the list of boosts is read from the
// database (api.get_ranking_disclosure: only the signals with an APPROVED weight above 0), so the text cannot drift from the
// ranking. When that read fails the page says so and claims nothing about boosts. The wording is a draft until the client and
// counsel approve it (docs/PHASES.md section 15); compliance.ranking_version (a versioned disclosure) is not built.
function Boosts({ d, t }: { d: RankDisclosure; t: SearchT }) {
  if (d.signals.length === 0) return <p>{t("rank.noBoost")}</p>;
  return (
    <>
      <p>{t("rank.boostIntro")}</p>
      <ul className="list-disc space-y-2 pl-6">
        {d.signals.map((s) => (
          <li key={s.key}>
            {s.key === "stock" ? t("rank.signal.stock", { weight: s.weight }) : null}
            {s.key === "rating"
              ? t("rank.signal.rating", { weight: s.weight, reviews: d.ratingMinReviews ?? 0 })
              : null}
            {s.key === "recency"
              ? t("rank.signal.recency", { weight: s.weight, days: d.recencyDays ?? 0 })
              : null}
            {s.key === "delivery" ? t("rank.signal.delivery", { weight: s.weight }) : null}
          </li>
        ))}
      </ul>
    </>
  );
}

async function BoostSection({ locale }: { locale: string }) {
  if (!isLocale(locale)) notFound();
  const t = searchT(locale);
  let disclosure: RankDisclosure | null = null;
  try {
    disclosure = await getRankDisclosure();
  } catch (e) {
    console.error("ranking disclosure failed", e instanceof Error ? e.message : e);
  }
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xl font-semibold">{t("rank.boostHeading")}</h2>
      {disclosure ? <Boosts d={disclosure} t={t} /> : <p role="status">{t("rank.unavailable")}</p>}
    </section>
  );
}

export default async function HowWeRankPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = searchT(locale);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8">
      <h1 className="text-3xl font-bold">{t("rank.heading")}</h1>
      <p className="text-lg">{t("rank.intro")}</p>
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">{t("rank.matchHeading")}</h2>
        <p>{t("rank.matchBody")}</p>
      </section>
      <Suspense fallback={<p role="status">{t("rank.loading")}</p>}>
        <BoostSection locale={locale} />
      </Suspense>
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">{t("rank.sortHeading")}</h2>
        <p>{t("rank.sortBody")}</p>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">{t("rank.payHeading")}</h2>
        <p>{t("rank.payBody")}</p>
      </section>
      <p>
        <Link href={localePath(locale, "/search")} className="underline underline-offset-4">
          {t("rank.back")}
        </Link>
      </p>
    </div>
  );
}
