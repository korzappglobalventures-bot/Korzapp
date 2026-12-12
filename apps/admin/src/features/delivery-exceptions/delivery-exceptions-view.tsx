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
import { offsetForPage, type DeliveryExceptionsSearch } from "./filters";
import { useDeliveryExceptions } from "./hooks";
import { EXCEPTION_KINDS, isSlaBreached, type DeliveryException, type ExceptionKind } from "./mock";

const LOCALE = "en" as const;

export function ResolutionBadge({ resolution }: { resolution: DeliveryException["resolution"] }) {
  const t = useTranslations("adminDeliveryExceptions");
  const cls: Record<DeliveryException["resolution"], string> = {
    open: "border-warning/50 bg-warning/10 text-warning",
    resolved: "border-success/50 bg-success/10 text-success",
    escalated: "border-destructive/50 bg-destructive/10 text-destructive",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-2 py-0.5 text-sm font-medium",
        cls[resolution],
      )}
    >
      {t(`resolution.${resolution}`)}
    </span>
  );
}

function SlaCell({ ex }: { ex: DeliveryException }) {
  const t = useTranslations("adminDeliveryExceptions");
  const [now] = useState(() => Date.now());
  const breached = isSlaBreached(ex, now);
  const hours = Math.round(Math.abs(new Date(ex.sla_due_at).getTime() - now) / 3_600_000);
  return (
    <span className={cn("tabular-nums", breached ? "font-medium text-destructive" : undefined)}>
      {breached ? t("slaBreached", { hours }) : t("slaDue", { hours })}
    </span>
  );
}

function Rows({ items }: { items: DeliveryException[] }) {
  const t = useTranslations("adminDeliveryExceptions");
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
                {t("columns.mode")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.exception")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.sla")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.resolution")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((ex) => (
              <tr key={ex.exception_id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium tabular-nums">
                  <Link
                    to="/delivery-exceptions/$exceptionId"
                    params={{ exceptionId: ex.exception_id }}
                    aria-label={t("openLabel", { orderNo: ex.order_no })}
                    className="rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {ex.order_no}
                  </Link>
                </th>
                <td className="px-3 py-2">{ex.seller_name}</td>
                <td className="px-3 py-2">{t(`deliveryMode.${ex.delivery_mode}`)}</td>
                <td className="px-3 py-2">
                  <StatusChip machine="shipment" status={ex.kind} label={t(`kinds.${ex.kind}`)} />
                </td>
                <td className="px-3 py-2">
                  <SlaCell ex={ex} />
                </td>
                <td className="px-3 py-2">
                  <ResolutionBadge resolution={ex.resolution} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((ex) => (
          <li key={ex.exception_id}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <Link
                  to="/delivery-exceptions/$exceptionId"
                  params={{ exceptionId: ex.exception_id }}
                  aria-label={t("openLabel", { orderNo: ex.order_no })}
                  className="font-medium tabular-nums underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {ex.order_no}
                </Link>
                <ResolutionBadge resolution={ex.resolution} />
              </div>
              <StatusChip machine="shipment" status={ex.kind} label={t(`kinds.${ex.kind}`)} />
              <p className="text-sm text-muted-foreground">
                {ex.seller_name} · {t(`deliveryMode.${ex.delivery_mode}`)}
              </p>
              <p className="text-sm">
                <SlaCell ex={ex} />
              </p>
              <p className="text-sm text-muted-foreground tabular-nums">
                {formatDateTime(ex.opened_at, LOCALE)}
              </p>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

function KindFilter({ value }: { value: ExceptionKind | undefined }) {
  const t = useTranslations("adminDeliveryExceptions");
  return (
    <div role="group" aria-label={t("filterLabel")} className="flex flex-wrap gap-2">
      <Link
        to="/delivery-exceptions"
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
      {EXCEPTION_KINDS.map((k) => (
        <Link
          key={k}
          to="/delivery-exceptions"
          search={{ kind: k }}
          aria-current={value === k ? "true" : undefined}
          className={cn(
            "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
            value === k
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-background",
          )}
        >
          {t(`kinds.${k}`)}
        </Link>
      ))}
    </div>
  );
}

export function DeliveryExceptionsView({ search }: { search: DeliveryExceptionsSearch }) {
  const t = useTranslations("adminDeliveryExceptions");
  const { kind, page = 1 } = search;
  const { items, total } = useDeliveryExceptions(kind, page);
  const offset = offsetForPage(page);
  const hasPrev = page > 1;
  const hasNext = offset + items.length < total;
  const btn = (off: boolean) =>
    cn(
      buttonVariants({ variant: "outline", size: "sm" }),
      "min-h-11 md:min-h-9",
      off && "invisible",
    );

  return (
    <div className="space-y-4">
      <KindFilter value={kind} />
      <div className="space-y-4">
        {items.length === 0 ? (
          <EmptyState title={kind ? t("emptyFiltered") : t("empty")} hint={t("emptyHint")} />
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
                    to="/delivery-exceptions"
                    search={{ ...(kind ? { kind } : {}), ...(page > 2 ? { page: page - 1 } : {}) }}
                    rel="prev"
                    className={btn(!hasPrev)}
                    aria-hidden={!hasPrev}
                    tabIndex={hasPrev ? undefined : -1}
                  >
                    {t("pager.previous")}
                  </Link>
                ) : (
                  <Link
                    to="/delivery-exceptions"
                    search={{ ...(kind ? { kind } : {}), page: page + 1 }}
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
