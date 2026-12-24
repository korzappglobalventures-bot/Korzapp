import { formatPaise } from "@korza/shared";
import {
  Alert,
  Card,
  EmptyState,
  ErrorState,
  NotFoundState,
  Package,
  Percent,
  ShieldCheck,
  Skeleton,
  Wallet,
  buttonVariants,
  cn,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { failedBeforeData, LoadMore } from "../shell/load-more";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useEarnings } from "./hooks";
import type { Earnings, EarningsItem } from "./schema";

function Money({ paise, className }: { paise: number; className?: string }) {
  const locale = useLocale() === "hi" ? "hi" : "en";
  return <span className={`tabular-nums ${className ?? ""}`}>{formatPaise(paise, locale)}</span>;
}

/** One KPI tile: icon chip, big tabular-nums figure, optional hint lines. The icon row is a `<p>`,
 * never a `<div>`, so `.closest("div")` from the label lands on this outer card (tests anchor there). */
function Kpi({
  icon: Icon,
  chipTone,
  cardTone,
  label,
  hint,
  children,
}: {
  icon: typeof Wallet;
  chipTone: string;
  cardTone?: string | undefined;
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={cn("space-y-2 rounded-2xl border p-4 md:p-5", cardTone ?? "border-border bg-card")}
    >
      <p className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-muted-foreground">{label}</span>
        <span
          aria-hidden="true"
          className={cn(
            "inline-flex size-8 shrink-0 items-center justify-center rounded-lg",
            chipTone,
          )}
        >
          <Icon className="size-4" />
        </span>
      </p>
      <p className="text-2xl font-semibold tabular-nums">{children}</p>
      {hint ? <div className="space-y-0.5 text-sm text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

function Balances({ balances }: { balances: Earnings["balances"] }) {
  const t = useTranslations("earnings");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const payable = balances.seller_payable;
  const receivable = balances.seller_receivable;
  const reserve = balances.seller_reserve;
  const deposit = balances.seller_deposit_liability;
  const owesHighlighted = receivable
    ? receivable.posted_paise > 0 || receivable.pending_paise > 0
    : false;
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Kpi
        icon={Wallet}
        chipTone="bg-primary/10 text-primary"
        cardTone="border-primary/40 bg-primary/5"
        label={t("balances.owedToYou")}
        hint={
          payable && payable.pending_paise > 0 ? (
            <p>
              {t("balances.pendingAmount", { amount: formatPaise(payable.pending_paise, locale) })}
            </p>
          ) : undefined
        }
      >
        <Money paise={payable?.posted_paise ?? 0} />
      </Kpi>
      <Kpi
        icon={Percent}
        chipTone={owesHighlighted ? "bg-warning/10 text-warning" : "bg-muted text-muted-foreground"}
        cardTone={owesHighlighted ? "border-warning/40 bg-warning/5" : undefined}
        label={t("balances.youOwe")}
        hint={
          <>
            {receivable && receivable.pending_paise > 0 ? (
              <p>
                {t("balances.pendingAmount", {
                  amount: formatPaise(receivable.pending_paise, locale),
                })}
              </p>
            ) : null}
            <p>{t("balances.youOweHint")}</p>
          </>
        }
      >
        <Money paise={receivable?.posted_paise ?? 0} />
      </Kpi>
      {reserve && (reserve.posted_paise > 0 || reserve.pending_paise > 0) ? (
        <Kpi icon={Package} chipTone="bg-muted text-muted-foreground" label={t("balances.reserve")}>
          <Money paise={reserve.posted_paise + reserve.pending_paise} />
        </Kpi>
      ) : null}
      {deposit && (deposit.posted_paise > 0 || deposit.pending_paise > 0) ? (
        <Kpi
          icon={ShieldCheck}
          chipTone="bg-muted text-muted-foreground"
          label={t("balances.deposit")}
        >
          <Money paise={deposit.posted_paise + deposit.pending_paise} />
        </Kpi>
      ) : null}
    </div>
  );
}

function TotalsGroup({
  titleKey,
  group,
}: {
  titleKey: "inProgress" | "delivered";
  group: Earnings["totals"]["in_progress"];
}) {
  const t = useTranslations("earnings");
  return (
    <Card className="space-y-4 rounded-2xl p-4 md:p-5">
      <p className="font-medium">{t(`totals.${titleKey}`, { count: group.shipments })}</p>
      <dl className="grid grid-cols-3 gap-2 text-sm">
        <div>
          <dt className="text-muted-foreground">{t("totals.sales")}</dt>
          <dd className="tabular-nums">
            <Money paise={group.sales_paise} />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("totals.commission")}</dt>
          <dd className="tabular-nums">
            <Money paise={group.commission_paise} />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("totals.net")}</dt>
          <dd className="font-semibold tabular-nums">
            <Money paise={group.net_paise} />
          </dd>
        </div>
      </dl>
    </Card>
  );
}

function Totals({ totals }: { totals: Earnings["totals"] }) {
  const t = useTranslations("earnings");
  return (
    <div className="space-y-3">
      <h2 className="text-base font-semibold">{t("totals.title")}</h2>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <TotalsGroup titleKey="inProgress" group={totals.in_progress} />
        <TotalsGroup titleKey="delivered" group={totals.delivered} />
      </div>
      {totals.not_counted > 0 ? (
        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          {t("totals.notCounted", { count: totals.not_counted })}
        </p>
      ) : null}
    </div>
  );
}

/** Mobile card for one order, unchanged in structure from before this redesign: the "not counted"
 * marker stays appended to the SAME text node as the payment method (not a separate pill) so two
 * cash-on-delivery rows, one of them not counted, never render identical text twice. */
function Row({ item }: { item: EarningsItem }) {
  const t = useTranslations("earnings");
  const locale = useLocale() === "hi" ? "hi" : "en";
  return (
    <Link
      to="/orders/$shipmentId"
      params={{ shipmentId: item.shipment_id }}
      className="block rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <Card className="space-y-1 rounded-2xl p-3">
        <div className="flex items-start justify-between gap-2">
          <p className="font-medium">{t("orderNo", { no: item.order_no })}</p>
          <p className="text-sm text-muted-foreground">{formatDateTime(item.created_at, locale)}</p>
        </div>
        <p className="text-sm text-muted-foreground">
          {t(`payment.${item.payment_method}` as never)}
          {item.counted ? "" : ` · ${t("notCountedRow")}`}
        </p>
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <div>
            <dt className="text-muted-foreground">{t("totals.sales")}</dt>
            <dd>
              <Money paise={item.sales_paise} />
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("totals.commission")}</dt>
            <dd>
              <Money paise={item.commission_paise} />
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("totals.net")}</dt>
            <dd className="font-medium">
              <Money paise={item.net_paise} />
            </dd>
          </div>
        </dl>
      </Card>
    </Link>
  );
}

/** /earnings: what the ledger holds for the seller, and an estimate from orders. Read only, not a payout. Error before empty. */
export function EarningsView() {
  const t = useTranslations("earnings");
  const c = useTranslations("common");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useEarnings();
  const showSkeleton = useDelayed(q.isPending);

  if (failedBeforeData(q)) {
    if (q.error?.message === "not_found") {
      return (
        <NotFoundState
          title={t("noStore")}
          back={
            <Link to="/more" className={buttonVariants({ variant: "outline", size: "lg" })}>
              {c("sellerUi.backToMore")}
            </Link>
          }
        />
      );
    }
    return (
      <ErrorState
        title={t("errorTitle")}
        hint={t("errorHint")}
        retryLabel={t("retry")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  }
  if (!q.data) {
    return showSkeleton ? (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    ) : null;
  }
  const first = q.data.pages[0]!;
  const items = q.data.pages.flatMap((p) => p.items);
  return (
    <div className="space-y-5">
      <Alert variant="info">
        <p>{t("notAPayout")}</p>
        <Link
          to="/payments"
          className="mt-1 inline-flex min-h-12 items-center font-medium text-foreground underline underline-offset-4"
        >
          {t("goToPayments")}
        </Link>
      </Alert>
      <Balances balances={first.balances} />
      <Totals totals={first.totals} />
      <section className="space-y-3">
        <h2 className="text-base font-semibold">{t("ordersTitle")}</h2>
        {items.length === 0 ? (
          <EmptyState title={t("empty")} />
        ) : (
          <>
            <Card className="hidden overflow-hidden rounded-2xl md:block">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t("ordersTitle")}</caption>
                  <thead>
                    <tr className="border-b border-border bg-secondary/40 text-left text-muted-foreground">
                      <th scope="col" className="px-4 py-3 font-medium">
                        {t("columns.order")}
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        {t("columns.payment")}
                      </th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">
                        {t("totals.sales")}
                      </th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">
                        {t("totals.commission")}
                      </th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">
                        {t("totals.net")}
                      </th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">
                        {t("columns.placed")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((i) => (
                      <tr key={i.shipment_id} className="border-b border-border last:border-0">
                        <th scope="row" className="px-4 py-3 text-left font-medium">
                          <Link
                            to="/orders/$shipmentId"
                            params={{ shipmentId: i.shipment_id }}
                            className="font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline"
                          >
                            {t("orderNo", { no: i.order_no })}
                          </Link>
                        </th>
                        <td className="px-4 py-3">
                          <p>{t(`payment.${i.payment_method}` as never)}</p>
                          {!i.counted ? (
                            <span className="mt-1 inline-flex items-center rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                              {t("notCountedRow")}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          <Money paise={i.sales_paise} />
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          <Money paise={i.commission_paise} />
                        </td>
                        <td
                          className={cn(
                            "px-4 py-3 text-right font-semibold tabular-nums",
                            i.counted ? undefined : "font-normal text-muted-foreground",
                          )}
                        >
                          <Money paise={i.net_paise} />
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          <time dateTime={i.created_at}>
                            {formatDateTime(i.created_at, locale)}
                          </time>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <ul className="space-y-2 md:hidden">
              {items.map((i) => (
                <li key={i.shipment_id}>
                  <Row item={i} />
                </li>
              ))}
            </ul>
          </>
        )}
        <LoadMore
          hasNextPage={q.hasNextPage}
          isFetchingNextPage={q.isFetchingNextPage}
          isFetchNextPageError={q.isFetchNextPageError}
          fetchNextPage={() => q.fetchNextPage()}
        />
      </section>
      <p className="text-xs text-muted-foreground">{t("estimateNote")}</p>
    </div>
  );
}
