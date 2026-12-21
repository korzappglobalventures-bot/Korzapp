import { isLocale, type Locale } from "@korza/i18n";
import { EmptyState, RotateCcw, Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccountNav } from "../../../../../features/account/account-nav";
import { localePath } from "../../../../../features/catalog/paths";
import { listMyReturns } from "../../../../../features/returns/api";
import { parseCursor, statusMessage } from "../../../../../features/returns/core";
import { dyn, returnsT, type ReturnsT } from "../../../../../features/returns/returns-t";
import { ReturnStatusPill } from "../../../../../features/returns/status-pill";
import { withSignIn } from "../../../../../lib/auth-guard";

type Params = Promise<{ locale: string }>;
type Search = Promise<{ after?: string | string[] }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: returnsT(locale)("list.title"), robots: { index: false } };
}

function formatDate(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

async function List({
  locale,
  t,
  searchParams,
}: {
  locale: Locale;
  t: ReturnsT;
  searchParams: Search;
}) {
  const sp = await searchParams;
  const cursor = parseCursor(Array.isArray(sp.after) ? sp.after[0] : sp.after);
  const page = await withSignIn(locale, "/account/returns", () => listMyReturns(cursor));
  if (page.items.length === 0 && !cursor) {
    return <EmptyState icon={<RotateCcw />} title={t("list.empty")} />;
  }
  return (
    <>
      <ul className="flex flex-col gap-3">
        {page.items.map((r) => (
          <li key={r.returnId}>
            <Link
              href={localePath(locale, `/account/returns/${r.returnId}`)}
              aria-label={t("list.rowLabel", { code: r.shortCode, orderNo: r.orderNo })}
              className="flex min-h-11 flex-col gap-1 rounded-lg border border-border p-3 hover:bg-muted"
            >
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{t("list.rowTitle", { code: r.shortCode })}</span>
                <ReturnStatusPill status={r.status} label={dyn(t, statusMessage(r.status))} />
              </span>
              <span className="text-sm text-muted-foreground">
                {t("list.rowMeta", {
                  orderNo: r.orderNo,
                  seller: r.sellerName,
                  count: r.itemCount,
                  date: formatDate(r.createdAt, locale),
                })}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {page.next ? (
        <p>
          <Link
            href={`${localePath(locale, "/account/returns")}?after=${encodeURIComponent(JSON.stringify(page.next))}`}
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            {t("list.older")}
          </Link>
        </p>
      ) : null}
    </>
  );
}

export default async function ReturnsListPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = returnsT(locale);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-8 pt-8">
      <h1 className="text-2xl font-bold md:text-3xl">{t("list.title")}</h1>
      <AccountNav locale={locale} current="returns" />
      <p className="text-muted-foreground">{t("list.intro")}</p>
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <List locale={locale} t={t} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
