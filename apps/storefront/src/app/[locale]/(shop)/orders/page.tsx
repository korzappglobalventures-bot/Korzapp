import { isLocale, type Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import {
  buttonVariants,
  Card,
  EmptyState,
  formatDate,
  Package,
  PaginationNav,
  Skeleton,
  StatusChip,
} from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { localePath, parsePage } from "../../../../features/catalog/paths";
import { AccountFrame } from "../../../../features/account/account-frame";
import { getMyOrder, getMyOrders } from "../../../../features/orders/api";
import { customerStage, stageChip } from "../../../../features/orders/customer-stage";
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

/**
 * The shipment stages of the confirmed orders on this page (decision D1), read from each order's own detail, in
 * parallel. The list RPC does not return them; a failed read leaves that order on its order status.
 */
async function shipmentStatuses(
  items: { orderId: string; status: string }[],
): Promise<Map<string, string[]>> {
  const confirmed = items.filter((o) => o.status === "confirmed");
  const settled = await Promise.allSettled(confirmed.map((o) => getMyOrder(o.orderId)));
  const out = new Map<string, string[]>();
  settled.forEach((r, i) => {
    if (r.status === "fulfilled" && r.value) {
      out.set(
        confirmed[i]!.orderId,
        r.value.shipments.map((s) => s.status),
      );
    }
  });
  return out;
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
        icon={<Package />}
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
  const stages = await shipmentStatuses(data.items);
  const label = (group: "status" | "shipmentStatus", code: string) => statusLabel(t, group, code);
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
                  {...stageChip(
                    customerStage(o.status, stages.get(o.orderId) ?? []),
                    label,
                    t("partlyDelivered"),
                  )}
                  fallbackLabel={t("status.unknown")}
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
        status={
          data.items.length > 0
            ? t("pagination.range", {
                from: data.offset + 1,
                to: data.offset + data.items.length,
                total: data.total,
              })
            : t("pagination.status", { page })
        }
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
    <AccountFrame locale={locale} current="orders" title={ordersT(locale)("title")}>
      <Suspense fallback={<OrdersSkeleton />}>
        <OrdersBody locale={locale} searchParams={searchParams} />
      </Suspense>
    </AccountFrame>
  );
}

/** Shaped like the order cards (about a page of them), so the footer does not jump when they arrive. */
function OrdersSkeleton() {
  return (
    <ul className="flex flex-col gap-3" aria-hidden="true">
      {Array.from({ length: 5 }, (_, i) => (
        <li key={i}>
          <Skeleton className="h-32 w-full rounded-2xl" />
        </li>
      ))}
    </ul>
  );
}
