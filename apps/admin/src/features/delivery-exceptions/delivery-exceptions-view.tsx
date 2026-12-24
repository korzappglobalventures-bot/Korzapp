import {
  Card,
  EmptyState,
  FilterPills,
  Skeleton,
  Tabs,
  buttonVariants,
  cn,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { useLocale, useTranslations } from "use-intl";
import { QueueFooter } from "../shell/queue-footer";
import { AdminPage, DeskQueryError } from "../shell/admin-page";
import { CourierDesk } from "./courier-desk";
import { DESK_TABS, type DeliveryExceptionsSearch, type DeskTab } from "./filters";
import { RiderDesk } from "./rider-desk";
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

function Rows({ items, behindSheet }: { items: QueueItem[]; behindSheet: boolean }) {
  const t = useTranslations("adminDeliveryExceptions");
  // Behind an open sheet the list stays put; focus goes back to the row once the sheet closes and the list remounts.
  useEffect(() => {
    if (!behindSheet) restoreOpenedFocus();
  }, [behindSheet]);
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
                    aria-label={t("openLabel", { orderNo: ex.order_no ?? t("noOrderNo") })}
                    data-shipment-id={ex.shipment_id}
                    onClick={() => (lastOpened = ex.shipment_id)}
                    className="inline-flex min-h-11 items-center rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {ex.order_no ?? t("noOrderNo")}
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
                  aria-label={t("openLabel", { orderNo: ex.order_no ?? t("noOrderNo") })}
                  data-shipment-id={ex.shipment_id}
                  onClick={() => (lastOpened = ex.shipment_id)}
                  className="inline-flex min-h-11 items-center font-medium tabular-nums underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {ex.order_no ?? t("noOrderNo")}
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
  const navigate = useNavigate();
  return (
    <FilterPills
      label={t("filterLabel")}
      options={[
        { value: "all" as const, label: t("filterAll") },
        ...EXCEPTION_KINDS.map((k) => ({ value: k, label: t(`kinds.${k}`) })),
      ]}
      value={value ?? "all"}
      onValueChange={(v) =>
        void navigate({
          to: "/delivery-exceptions",
          search: v === "all" ? {} : { kind: v },
        })
      }
    />
  );
}

export function DeliveryExceptionsView({
  search,
  behindSheet = false,
}: {
  search: DeliveryExceptionsSearch;
  /** True when drawn behind an open exception's sheet. */
  behindSheet?: boolean;
}) {
  const t = useTranslations("adminDeliveryExceptions");
  const kind = search.kind;
  const q = useDeliveryExceptionsQueue(kind ?? null);
  const showSkeleton = useDelayed(q.isPending);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      <p className="max-w-[70ch] text-sm text-muted-foreground">{t("scopeNote")}</p>
      <KindFilter value={kind} />
      {/* Height reserved while loading, so the page does not jump when the rows arrive. */}
      <div className="min-h-64 space-y-4">
        {q.isError && !q.data ? (
          <DeskQueryError
            error={q.error}
            title={t("loadError")}
            onRetry={() => void q.refetch()}
            retrying={q.isRefetching}
          />
        ) : q.isPending ? (
          showSkeleton ? (
            <div className="space-y-2" aria-busy="true">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : null
        ) : items.length === 0 ? (
          <EmptyState
            title={kind ? t("emptyFiltered") : t("empty")}
            hint={kind ? t("emptyFilteredHint") : t("emptyHint")}
            secondaryAction={
              kind ? (
                <Link
                  to="/delivery-exceptions"
                  search={{}}
                  className={buttonVariants({ variant: "outline" })}
                >
                  {t("clearFilters")}
                </Link>
              ) : undefined
            }
          />
        ) : (
          <>
            <Rows items={items} behindSheet={behindSheet} />
            <QueueFooter
              status={t("showing", { shown: items.length })}
              hasMore={q.hasNextPage}
              loading={q.isFetchingNextPage}
              failed={q.isFetchNextPageError}
              onMore={() => void q.fetchNextPage()}
              moreLabel={t("loadMore")}
              loadingLabel={t("loadingMore")}
              failedLabel={t("loadMoreFailed")}
            />
          </>
        )}
      </div>
    </div>
  );
}

/**
 * /delivery-exceptions: the page with three tabs (wave 1 operations-5), the tab in the URL: the exceptions queue
 * (self-delivery and pickup), courier delivery and rider delivery. Also drawn behind an open exception's sheet.
 */
export function DeliveryExceptionsPage({
  search,
  behindSheet = false,
}: {
  search: DeliveryExceptionsSearch;
  behindSheet?: boolean;
}) {
  const t = useTranslations("adminDeliveryExceptions");
  const navigate = useNavigate();
  const tab: DeskTab = search.tab ?? "exceptions";
  // A filter change replaces the history entry; an empty value leaves the key out of the URL.
  const setFilter = (next: Record<string, string | undefined>) =>
    void navigate({
      to: "/delivery-exceptions",
      search: Object.fromEntries(Object.entries(next).filter(([, v]) => v)) as never,
      replace: true,
    });
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <Tabs
        label={t("tabsLabel")}
        tabs={DESK_TABS.map((value) => ({ value, label: t(`tabs.${value}`) }))}
        value={tab}
        onValueChange={(next) =>
          void navigate({
            to: "/delivery-exceptions",
            search: next === "exceptions" ? {} : { tab: next },
          })
        }
      >
        {tab === "courier" ? (
          <CourierDesk
            status={search.status}
            onStatusChange={(status) => setFilter({ tab: "courier", status })}
          />
        ) : tab === "rider" ? (
          <RiderDesk
            status={search.rider}
            onStatusChange={(rider) => setFilter({ tab: "rider", rider, pickup: search.pickup })}
            pickupStatus={search.pickup}
            onPickupStatusChange={(pickup) =>
              setFilter({ tab: "rider", rider: search.rider, pickup })
            }
          />
        ) : (
          <DeliveryExceptionsView search={search} behindSheet={behindSheet} />
        )}
      </Tabs>
    </AdminPage>
  );
}
