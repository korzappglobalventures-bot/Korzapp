import { isLocale } from "@korza/i18n";
import { ProductGridSkeleton } from "@korza/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { parsePage } from "../../../../features/catalog/paths";
import { parseSearchParams, type RawParams } from "../../../../features/search/params";
import { ResultsView } from "../../../../features/search/results-view";
import { searchT } from "../../../../features/search/search-t";

type Params = Promise<{ locale: string }>;
type SearchParams = Promise<RawParams>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = searchT(locale);
  // The query is not in the title: reading searchParams here would make the whole route dynamic
  // before the shell. Search result pages are also kept out of the index (thin, endless URLs).
  return {
    title: t("seo.title"),
    description: t("seo.description"),
    robots: { index: false, follow: true },
  };
}

async function SearchBody({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const [{ locale }, sp] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  return (
    <ResultsView
      state={parseSearchParams(sp)}
      locale={locale}
      pincodeInvalid={sp["pinerr"] === "1"}
      listPage={parsePage(sp["page"])}
    />
  );
}

async function LoadingFallback({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = searchT(locale);
  return (
    <>
      <p role="status" className="sr-only">
        {t("page.loading")}
      </p>
      <ProductGridSkeleton />
    </>
  );
}

// The page itself is a static shell. ?q= and the filters are runtime data, so searchParams are
// read inside <Suspense>; the search read is `use cache` (tag: search) and shared per query.
export default function SearchPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-5 sm:gap-6 sm:py-8">
      <Suspense fallback={<LoadingFallback params={params} />}>
        <SearchBody params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
