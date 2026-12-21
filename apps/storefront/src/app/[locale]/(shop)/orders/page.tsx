import { isLocale, type Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { buttonVariants, Card, EmptyState, PaginationNav, Skeleton, StatusChip } from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { localePath, parsePage } from "../../../../features/catalog/paths";
import { getMyOrders } from "../../../../features/orders/api";
import { BuyAgainForm } from "../../../../features/orders/buy-again-form";
import { ordersT, statusLabel } from "../../../../features/orders/orders-t";
import { withSignIn } from "../../../../lib/auth-guard";

type Params = Promise<{ locale: string }>;
type Search = Promise<{ page?: string | string[] }>;

const PAGE_SIZE = 10;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: ordersT(locale)("title"), robots: { index: false } };
}

function formatDate(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

async function OrdersBody({ locale, searchParams }: { locale: Locale; searchParams: Search }) {
  const t = ordersT(locale);
  const page = parsePage((await searchParams).page);
  const data = await withSignIn(locale, page > 1 ? `/orders?page=${page}` : "/orders", () =>
    getMyOrders(page, PAGE_SIZE),
  );

  if (data.items.length === 0 && page === 1) {
    return (
      <EmptyState
        title={t("emptyTitle")}
        hint={t("emptyHint")}
        action={
          <Link href={localePath(locale, "/")} className={buttonVariants()}>
            {t("emptyAction")}
          </Link>
        }
      />
    );
  }

  const href = (p: number) => localePath(locale, p > 1 ? `/orders?page=${p}` : "/orders");
  const hasNext = data.offset + data.items.length < data.total;
  return (
    <>
      <ul className="flex flex-col gap-3">
        {data.items.map((o) => (
          <li key={o.orderId}>
            <Card className="flex flex-col gap-3 rounded-2xl p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="font-semibold [overflow-wrap:anywhere]">
                    {t("orderNo", { orderNo: o.orderNo })}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t("placedOn", { date: formatDate(o.placedAt, locale) })} ·{" "}
                    {t("itemCount", { count: o.itemCount })}
                  </p>
                </div>
                <p className="shrink-0 text-right font-bold tabular-nums">
                  {t("total", { total: formatPaise(o.grandTotalPaise, locale) })}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip
                  machine="order"
                  status={o.status}
                  label={statusLabel(t, "status", o.status)}
                />
                <div className="ml-auto flex flex-wrap justify-end gap-2">
                  <BuyAgainForm locale={locale} orderId={o.orderId} orderNo={o.orderNo} t={t} />
                  <Link
                    href={localePath(locale, `/orders/${o.orderId}`)}
                    aria-label={t("viewLabel", { orderNo: o.orderNo })}
                    className={buttonVariants({ variant: "outline" })}
                  >
                    {t("view")}
                  </Link>
                </div>
              </div>
            </Card>
          </li>
        ))}
      </ul>
      <PaginationNav
        label={t("pagination.label")}
        status={t("pagination.status", { page })}
        {...(page > 1 ? { prev: { href: href(page - 1), label: t("pagination.previous") } } : {})}
        {...(hasNext ? { next: { href: href(page + 1), label: t("pagination.next") } } : {})}
      />
    </>
  );
}

export default async function OrdersPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pb-8 pt-5 sm:gap-6 sm:pt-8">
      <h1 className="text-2xl font-bold md:text-3xl">{ordersT(locale)("title")}</h1>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <OrdersBody locale={locale} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
