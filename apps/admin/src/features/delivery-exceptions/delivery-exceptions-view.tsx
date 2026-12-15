import {
  Alert,
  Button,
  Card,
  EmptyState,
  Skeleton,
  cn,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { useLocale, useTranslations } from "use-intl";
import { type DeliveryExceptionsSearch } from "./filters";
import { useDeliveryExceptionsQueue } from "./hooks";
import { EXCEPTION_KINDS, type ExceptionKind, type QueueItem } from "./schema";

function KindBadge({ kind }: { kind: ExceptionKind }) {
  const t = useTranslations("adminDeliveryExceptions");
  const cls: Record<ExceptionKind, string> = {
    delivery_failed: "border-destructive/50 bg-destructive/10 text-destructive",
    code_locked: "border-warning/50 bg-warning/10 text-warning",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-2 py-0.5 text-sm font-medium",
        cls[kind],
      )}
    >
      {t(`kinds.${kind}`)}
    </span>
  );
}

/** The seller's own reason for a delivery_failed row, or the OTP/pickup-code attempt count for a
 * code_locked row (whichever the item actually carries -- the two kinds never carry both). */
function DetailCell({ item }: { item: QueueItem }) {
  const t = useTranslations("adminDeliveryExceptions");
  if (item.kind === "delivery_failed") {
    return <span>{item.reason ?? t("detail.noReason")}</span>;
  }
  return (
    <span className="tabular-nums">
      {t("codeLockedAttempts", { count: item.otp_attempts ?? 0, max: item.otp_max_attempts ?? 0 })}
    </span>
  );
}

/** The detail is a sheet on its own route, so closing it remounts this list. Focus goes back to the row that opened it. */
let lastOpened: string | null = null;
function restoreOpenedFocus() {
  const id = lastOpened;
  lastOpened = null;
  if (!id) return;
  for (const link of document.querySelectorAll<HTMLElement>(`a[data-shipment-id="${id}"]`)) {
    if (link.offsetParent !== null) {
      link.focus();
      return;
    }
  }
}

function Rows({ items }: { items: QueueItem[] }) {
  const t = useTranslations("adminDeliveryExceptions");
  useEffect(restoreOpenedFocus, []);
  const locale = useLocale() === "hi" ? "hi" : "en";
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
                {t("columns.detail")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.opened")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((ex) => (
              <tr key={ex.shipment_id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium tabular-nums">
                  <Link
                    to="/delivery-exceptions/$exceptionId"
                    params={{ exceptionId: ex.shipment_id }}
                    aria-label={t("openLabel", { orderNo: ex.order_no ?? ex.shipment_id })}
                    data-shipment-id={ex.shipment_id}
                    onClick={() => (lastOpened = ex.shipment_id)}
                    className="inline-flex min-h-11 items-center rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {ex.order_no ?? ex.shipment_id}
                  </Link>
                </th>
                <td className="px-3 py-2">{ex.seller_name ?? t("detail.none")}</td>
                <td className="px-3 py-2">{t(`deliveryMode.${ex.delivery_mode}`)}</td>
                <td className="px-3 py-2">
                  <KindBadge kind={ex.kind} />
                </td>
                <td className="px-3 py-2">
                  <DetailCell item={ex} />
                </td>
                <td className="px-3 py-2 tabular-nums">{formatDateTime(ex.opened_at, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((ex) => (
          <li key={ex.shipment_id}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <Link
                  to="/delivery-exceptions/$exceptionId"
                  params={{ exceptionId: ex.shipment_id }}
                  aria-label={t("openLabel", { orderNo: ex.order_no ?? ex.shipment_id })}
                  data-shipment-id={ex.shipment_id}
                  onClick={() => (lastOpened = ex.shipment_id)}
                  className="inline-flex min-h-11 items-center font-medium tabular-nums underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {ex.order_no ?? ex.shipment_id}
                </Link>
                <KindBadge kind={ex.kind} />
              </div>
              <p className="text-sm text-muted-foreground">
                {ex.seller_name ?? t("detail.none")} · {t(`deliveryMode.${ex.delivery_mode}`)}
              </p>
              <p className="text-sm">
                <DetailCell item={ex} />
              </p>
              <p className="text-sm text-muted-foreground tabular-nums">
                {formatDateTime(ex.opened_at, locale)}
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
  const pill = (active: boolean) =>
    cn(
      "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
      active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
    );
  return (
    <div role="group" aria-label={t("filterLabel")} className="flex flex-wrap gap-2">
      <Link
        to="/delivery-exceptions"
        search={{}}
        aria-current={value === undefined ? "true" : undefined}
        className={pill(value === undefined)}
      >
        {t("filterAll")}
      </Link>
      {EXCEPTION_KINDS.map((k) => (
        <Link
          key={k}
          to="/delivery-exceptions"
          search={{ kind: k }}
          aria-current={value === k ? "true" : undefined}
          className={pill(value === k)}
        >
          {t(`kinds.${k}`)}
        </Link>
      ))}
    </div>
  );
}

export function DeliveryExceptionsView({ search }: { search: DeliveryExceptionsSearch }) {
  const t = useTranslations("adminDeliveryExceptions");
  const kind = search.kind;
  const q = useDeliveryExceptionsQueue(kind ?? null);
  const showSkeleton = useDelayed(q.isPending);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      <KindFilter value={kind} />
      <Alert variant="info">{t("scopeNote")}</Alert>
      {q.isError ? (
        <EmptyState
          role="alert"
          title={t(q.error.message === "forbidden" ? "forbidden" : "loadError")}
          action={<Button onClick={() => void q.refetch()}>{t("retry")}</Button>}
        />
      ) : q.isPending ? (
        showSkeleton ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : null
      ) : items.length === 0 ? (
        <EmptyState title={kind ? t("emptyFiltered") : t("empty")} hint={t("emptyHint")} />
      ) : (
        <Rows items={items} />
      )}
      {q.hasNextPage ? (
        <Button
          variant="outline"
          className="w-full"
          disabled={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          {q.isFetchingNextPage ? t("working") : t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}
