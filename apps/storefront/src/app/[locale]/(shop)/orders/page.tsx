import { isLocale, type Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import {
  buttonVariants,
  Card,
  EmptyState,
  formatDate,
  Package,
  ShoppingBag,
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
import { readLineCards } from "../../../../features/cart/api";
import { imageSources } from "../../../../features/catalog/image-url";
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

type CardExtras = {
  /** Shipment stages (decision D1); used for confirmed orders only. */
  stages: string[];
  /** The first item, so ten cards do not look alike (storefront-buy-help-16). */
  firstTitle: string | null;
  firstSkuId: string | null;
  moreItems: number;
};

/**
 * Per-card extras read from each order's own detail, in parallel (the list RPC returns neither shipment stages nor
 * item names): the stages behind the status chip and the first item's name. A failed read leaves that card as before
 * (order status, no item line).
 */
async function cardExtras(items: { orderId: string }[]): Promise<Map<string, CardExtras>> {
  const settled = await Promise.allSettled(items.map((o) => getMyOrder(o.orderId)));
  const out = new Map<string, CardExtras>();
  settled.forEach((r, i) => {
    if (r.status === "fulfilled" && r.value) {
      const first = r.value.items[0];
      out.set(items[i]!.orderId, {
        stages: r.value.shipments.map((s) => s.status),
        firstTitle: first?.title ?? null,
        firstSkuId: first?.skuId ?? null,
        moreItems: Math.max(0, r.value.items.length - 1),
      });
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
  const extras = await cardExtras(data.items);
  // One photo read for the whole page (api.cart_line_cards by SKU); a failure only leaves the bag placeholder.
  const cards = await readLineCards(
    [...extras.values()].flatMap((e) => (e.firstSkuId ? [{ skuId: e.firstSkuId }] : [])),
  );
  const label = (group: "status" | "shipmentStatus", code: string) => statusLabel(t, group, code);
  return (
    <>
      <ul className="flex flex-col gap-3">
        {data.items.map((o) => {
          const extra = extras.get(o.orderId);
          const photo = extra?.firstSkuId ? cards.get(extra.firstSkuId)?.imagePath : null;
          const img = photo ? imageSources(photo) : null;
          return (
            <li key={o.orderId}>
              <Card className="flex flex-col gap-3 rounded-2xl p-4">
                {extra?.firstTitle ? (
                  <div className="flex items-center gap-3">
                    <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
                      {img ? (
                        // Decorative: the item name beside it says what it is.
                        <img
                          src={img.url}
                          {...(img.srcSet ? { srcSet: img.srcSet, sizes: "56px" } : {})}
                          alt=""
                          width={56}
                          height={56}
                          loading="lazy"
                          decoding="async"
                          className="size-full object-cover"
                        />
                      ) : (
                        <ShoppingBag aria-hidden="true" className="size-6 text-muted-foreground" />
                      )}
                    </span>
                    <p className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">
                      {extra.moreItems > 0
                        ? t("firstItemMore", { title: extra.firstTitle, count: extra.moreItems })
                        : extra.firstTitle}
                    </p>
                  </div>
                ) : null}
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
                      customerStage(o.status, extra?.stages ?? []),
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
          );
        })}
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
          <Skeleton className="h-48 w-full rounded-2xl" />
        </li>
      ))}
    </ul>
  );
}
