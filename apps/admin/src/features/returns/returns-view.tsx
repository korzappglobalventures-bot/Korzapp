import {
  Card,
  EmptyState,
  PaginationNav,
  StatusChip,
  buttonVariants,
  cn,
  formatDateTime,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { offsetForPage, type ReturnsSearch } from "./filters";
import { useReturns } from "./hooks";
import {
  isRefundSlaAlerting,
  isRefundSlaBreached,
  type ReturnFilter,
  type ReturnRequest,
} from "./mock";

const LOCALE = "en" as const;
const FILTERS: ReturnFilter[] = [
  "awaiting_pickup",
  "qc_pending",
  "claim_open",
  "refunded",
  "closed",
];

export function DisputedBadge() {
  const t = useTranslations("adminReturns");
  return (
    <span className="inline-flex items-center rounded-md border border-destructive/50 bg-destructive/10 px-2 py-0.5 text-sm font-medium text-destructive">
      {t("disputed")}
    </span>
  );
}

function RefundSlaCell({ r }: { r: ReturnRequest }) {
  const t = useTranslations("adminReturns");
  const [now] = useState(() => Date.now());
  if (r.refundDueAt === null) {
    return <span className="text-muted-foreground">{t("sla.notStarted")}</span>;
  }
  const breached = isRefundSlaBreached(r, now);
  const alerting = isRefundSlaAlerting(r, now);
  const hours = Math.round(Math.abs(Date.parse(r.refundDueAt) - now) / 3_600_000);
  return (
    <span
      className={cn(
        "tabular-nums",
        breached
          ? "font-medium text-destructive"
          : alerting
            ? "font-medium text-warning"
            : undefined,
      )}
    >
      {breached ? t("sla.breached", { hours }) : t("sla.due", { hours })}
    </span>
  );
}

function Rows({ items }: { items: ReturnRequest[] }) {
  const t = useTranslations("adminReturns");
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.order")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.seller")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.customer")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.status")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.refundSla")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.flags")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.returnId} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium tabular-nums">
                  <Link
                    to="/returns/$returnId"
                    params={{ returnId: r.returnId }}
                    aria-label={t("openLabel", { orderNo: r.orderNo })}
                    className="inline-flex min-h-11 items-center rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {r.orderNo}
                  </Link>
                </th>
                <td className="px-3 py-2">{r.sellerName}</td>
                <td className="px-3 py-2">{r.customerName}</td>
                <td className="px-3 py-2">
                  <StatusChip
                    machine="return"
                    status={r.status}
                    label={t(`returnStatus.${r.status}`)}
                  />
                </td>
                <td className="px-3 py-2">
                  <RefundSlaCell r={r} />
                </td>
                <td className="px-3 py-2">
                  {r.disputed ? (
                    <DisputedBadge />
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((r) => (
          <li key={r.returnId}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <Link
                  to="/returns/$returnId"
                  params={{ returnId: r.returnId }}
                  aria-label={t("openLabel", { orderNo: r.orderNo })}
                  className="inline-flex min-h-11 items-center font-medium tabular-nums underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {r.orderNo}
                </Link>
                {r.disputed ? <DisputedBadge /> : null}
              </div>
              <StatusChip
                machine="return"
                status={r.status}
                label={t(`returnStatus.${r.status}`)}
              />
              <p className="text-sm text-muted-foreground">
                {r.sellerName} · {r.customerName}
              </p>
              <p className="text-sm">
                <RefundSlaCell r={r} />
              </p>
              <p className="text-sm text-muted-foreground tabular-nums">
                {formatDateTime(r.openedAt, LOCALE)}
              </p>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

function FilterTabs({ value }: { value: ReturnFilter | undefined }) {
  const t = useTranslations("adminReturns");
  return (
    <div role="group" aria-label={t("filterLabel")} className="flex flex-wrap gap-2">
      <Link
        to="/returns"
        search={{}}
        aria-current={value === undefined ? "true" : undefined}
        className={cn(
          "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
          value === undefined
            ? "border-primary bg-primary text-primary-foreground"
            : "border-border bg-background",
        )}
      >
        {t("filterAll")}
      </Link>
      {FILTERS.map((f) => (
        <Link
          key={f}
          to="/returns"
          search={{ filter: f }}
          aria-current={value === f ? "true" : undefined}
          className={cn(
            "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
            value === f
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-background",
          )}
        >
          {t(`filters.${f}`)}
        </Link>
      ))}
    </div>
  );
}

export function ReturnsView({ search }: { search: ReturnsSearch }) {
  const t = useTranslations("adminReturns");
  const { filter, page = 1 } = search;
  const { items, total } = useReturns(filter, page);
  const offset = offsetForPage(page);
  const hasPrev = page > 1;
  const hasNext = offset + items.length < total;
  const btn = (off: boolean) =>
    cn(buttonVariants({ variant: "outline", size: "sm" }), "min-h-11", off && "invisible");

  return (
    <div className="space-y-4">
      <FilterTabs value={filter} />
      <div className="space-y-4">
        {items.length === 0 ? (
          <EmptyState
            title={filter === undefined ? t("empty") : t("emptyFiltered")}
            hint={t("emptyHint")}
          />
        ) : (
          <>
            <Rows items={items} />
            <PaginationNav
              label={t("pager.label")}
              prev={{ href: "#", label: t("pager.previous") }}
              next={{ href: "#", label: t("pager.next") }}
              status={t("showing", { shown: offset + items.length, total })}
              renderLink={({ side }) =>
                side === "prev" ? (
                  <Link
                    to="/returns"
                    search={{
                      ...(filter ? { filter } : {}),
                      ...(page > 2 ? { page: page - 1 } : {}),
                    }}
                    rel="prev"
                    className={btn(!hasPrev)}
                    aria-hidden={!hasPrev}
                    tabIndex={hasPrev ? undefined : -1}
                  >
                    {t("pager.previous")}
                  </Link>
                ) : (
                  <Link
                    to="/returns"
                    search={{ ...(filter ? { filter } : {}), page: page + 1 }}
                    rel="next"
                    className={btn(!hasNext)}
                    aria-hidden={!hasNext}
                    tabIndex={hasNext ? undefined : -1}
                  >
                    {t("pager.next")}
                  </Link>
                )
              }
            />
          </>
        )}
      </div>
    </div>
  );
}
