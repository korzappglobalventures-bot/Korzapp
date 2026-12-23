import { formatPaise } from "@korza/shared";
import {
  Alert,
  Card,
  EmptyState,
  ErrorState,
  NotFoundState,
  Skeleton,
  buttonVariants,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { failedBeforeData, LoadMore } from "../shell/load-more";
import { Link } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { useEarnings } from "./hooks";
import type { Earnings, EarningsItem } from "./schema";

function Money({ paise, className }: { paise: number; className?: string }) {
  const locale = useLocale() === "hi" ? "hi" : "en";
  return <span className={`tabular-nums ${className ?? ""}`}>{formatPaise(paise, locale)}</span>;
}

function Balances({ balances }: { balances: Earnings["balances"] }) {
  const t = useTranslations("earnings");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const payable = balances.seller_payable;
  const receivable = balances.seller_receivable;
  const reserve = balances.seller_reserve;
  const deposit = balances.seller_deposit_liability;
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("balances.title")}</h2>
      <dl className="space-y-3">
        <div>
          <dt className="text-sm text-muted-foreground">{t("balances.owedToYou")}</dt>
          <dd className="text-xl font-semibold">
            <Money paise={payable?.posted_paise ?? 0} />
          </dd>
          {payable && payable.pending_paise > 0 ? (
            <dd className="text-sm text-muted-foreground">
              {t("balances.pendingAmount", { amount: formatPaise(payable.pending_paise, locale) })}
            </dd>
          ) : null}
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{t("balances.youOwe")}</dt>
          <dd className="text-xl font-semibold">
            <Money paise={receivable?.posted_paise ?? 0} />
          </dd>
          {receivable && receivable.pending_paise > 0 ? (
            <dd className="text-sm text-muted-foreground">
              {t("balances.pendingAmount", {
                amount: formatPaise(receivable.pending_paise, locale),
              })}
            </dd>
          ) : null}
          <dd className="text-sm text-muted-foreground">{t("balances.youOweHint")}</dd>
        </div>
        {reserve && (reserve.posted_paise > 0 || reserve.pending_paise > 0) ? (
          <div>
            <dt className="text-sm text-muted-foreground">{t("balances.reserve")}</dt>
            <dd className="font-medium">
              <Money paise={reserve.posted_paise + reserve.pending_paise} />
            </dd>
          </div>
        ) : null}
        {deposit && (deposit.posted_paise > 0 || deposit.pending_paise > 0) ? (
          <div>
            <dt className="text-sm text-muted-foreground">{t("balances.deposit")}</dt>
            <dd className="font-medium">
              <Money paise={deposit.posted_paise + deposit.pending_paise} />
            </dd>
          </div>
        ) : null}
      </dl>
    </Card>
  );
}

function Totals({ totals }: { totals: Earnings["totals"] }) {
  const t = useTranslations("earnings");
  const rows = [
    ["inProgress", totals.in_progress],
    ["delivered", totals.delivered],
  ] as const;
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("totals.title")}</h2>
      {rows.map(([key, g]) => (
        <div key={key} className="border-b border-border pb-3 last:border-0 last:pb-0">
          <p className="font-medium">{t(`totals.${key}`, { count: g.shipments })}</p>
          <dl className="mt-1 grid grid-cols-3 gap-2 text-sm">
            <div>
              <dt className="text-muted-foreground">{t("totals.sales")}</dt>
              <dd>
                <Money paise={g.sales_paise} />
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("totals.commission")}</dt>
              <dd>
                <Money paise={g.commission_paise} />
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("totals.net")}</dt>
              <dd className="font-medium">
                <Money paise={g.net_paise} />
              </dd>
            </div>
          </dl>
        </div>
      ))}
      {totals.not_counted > 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("totals.notCounted", { count: totals.not_counted })}
        </p>
      ) : null}
    </Card>
  );
}

function Row({ item }: { item: EarningsItem }) {
  const t = useTranslations("earnings");
  const locale = useLocale() === "hi" ? "hi" : "en";
  return (
    <Link
      to="/orders/$shipmentId"
      params={{ shipmentId: item.shipment_id }}
      className="block rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <Card className="space-y-1 p-3">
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
    <div className="space-y-4">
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
          <ul className="space-y-3">
            {items.map((i) => (
              <li key={i.shipment_id}>
                <Row item={i} />
              </li>
            ))}
          </ul>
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
