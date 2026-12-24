import {
  Card,
  EmptyState,
  ErrorState,
  FileText,
  Skeleton,
  formatDate,
  useDelayed,
} from "@korza/ui";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "use-intl";
import { supabase } from "../../lib/supabase";

/**
 * The seller agreement as Korzapp staff published it on the admin Content desk (migration 0207, page key
 * `seller_agreement`), read through api.get_static_page. The text is plain text, rendered only as text, never as markup.
 * Nothing is invented here: with no published version the page says so and shows no wording of its own.
 */
export type PublishedAgreement = {
  title: string;
  body: string;
  version: number;
  publishedAt: string;
};

/** The published page, or null when nothing is published (an empty title or body counts as nothing). */
export function parseAgreement(data: unknown): PublishedAgreement | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as { title?: unknown; body?: unknown; version?: unknown; published_at?: unknown };
  if (typeof d.title !== "string" || d.title.trim() === "") return null;
  if (typeof d.body !== "string" || d.body.trim() === "") return null;
  return {
    title: d.title,
    body: d.body,
    version: typeof d.version === "number" ? d.version : 0,
    publishedAt: typeof d.published_at === "string" ? d.published_at : "",
  };
}

/** Paragraphs are separated by a blank line; a single line break stays inside its paragraph. */
export function paragraphs(body: string): string[] {
  return body
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p !== "");
}

async function fetchAgreement(locale: "en" | "hi"): Promise<PublishedAgreement | null> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("get_static_page", { p_key: "seller_agreement", p_locale: locale });
  if (error) throw new Error(error.message);
  return parseAgreement(data);
}

/**
 * The agreement in the page language; a Hindi reader whose Hindi text is not published yet gets the English text with a
 * line that says so, rather than nothing.
 */
async function fetchAgreementFor(
  locale: "en" | "hi",
): Promise<{ page: PublishedAgreement | null; fallback: boolean }> {
  const page = await fetchAgreement(locale);
  if (page || locale === "en") return { page, fallback: false };
  const en = await fetchAgreement("en");
  return { page: en, fallback: en !== null };
}

export function AgreementPage() {
  const t = useTranslations("store");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useQuery({
    queryKey: ["seller-agreement", locale],
    queryFn: () => fetchAgreementFor(locale),
    staleTime: 5 * 60_000,
    retry: 1,
  });
  const showSkeleton = useDelayed(q.isPending);

  if (q.isError) {
    return (
      <ErrorState
        title={t("agreement.loadError")}
        hint={t("agreement.loadErrorHint")}
        retryLabel={t("agreement.retry")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  }
  if (q.isPending) {
    return (
      <div aria-busy="true" className="h-96">
        {showSkeleton ? <Skeleton className="h-96 w-full" /> : null}
      </div>
    );
  }
  const { page, fallback } = q.data;
  if (!page) {
    return (
      <EmptyState
        icon={<FileText aria-hidden="true" />}
        title={t("agreement.notPublished")}
        hint={t("agreement.notPublishedHint")}
      />
    );
  }
  return (
    <Card className="space-y-4 rounded-2xl p-5 md:p-6">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{page.title}</h2>
        {page.publishedAt ? (
          <p className="text-sm text-muted-foreground">
            {t("agreement.published", {
              date: formatDate(page.publishedAt, locale),
              version: page.version,
            })}
          </p>
        ) : null}
        {fallback ? (
          <p className="text-sm text-muted-foreground">{t("agreement.englishOnly")}</p>
        ) : null}
      </div>
      <div
        lang={fallback ? "en" : undefined}
        className="max-w-prose space-y-3 text-base leading-relaxed"
      >
        {paragraphs(page.body).map((p, i) => (
          <p key={i} className="whitespace-pre-line">
            {p}
          </p>
        ))}
      </div>
    </Card>
  );
}
