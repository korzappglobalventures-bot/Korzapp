import {
  Card,
  ErrorState,
  NotFoundState,
  Skeleton,
  StatusChip,
  buttonVariants,
  formatDateTime,
  formatSlot,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { codLine } from "./cod";
import { formatPaise } from "@korza/shared";
import { useTranslations } from "use-intl";
import { OrdersApiError } from "./api";
import { useOrdersLocale, useSellerOrder, useShipmentStatusLabel } from "./hooks";
import { detailTotalPaise } from "./schema";
import { FulfilmentPanel } from "../fulfilment/fulfilment-panel";
import { CourierPanel, useCourierQuery } from "../fulfilment/courier-panel";
import { RiderBooking, useRiderBookingQuery } from "../fulfilment/rider-booking";
import { useActions } from "../fulfilment/hooks";
import { ShipmentActions } from "./shipment-actions";

export function OrderDetail({ shipmentId }: { shipmentId: string }) {
  const t = useTranslations("orders");
  const locale = useOrdersLocale();
  const label = useShipmentStatusLabel();
  const q = useSellerOrder(shipmentId);
  // The step panels sit above the items (orders-7): the page waits for their reads too, so nothing jumps when they land.
  const mode = q.data?.delivery_mode;
  const actions = useActions(shipmentId);
  const rider = useRiderBookingQuery(shipmentId, mode === "HYPERLOCAL");
  const courier = useCourierQuery(shipmentId, mode === "COURIER");
  const panelsPending =
    actions.isPending ||
    (mode === "HYPERLOCAL" && rider.isPending) ||
    (mode === "COURIER" && courier.isPending);
  const loading = q.isPending || (!q.isError && panelsPending);
  const showSkeleton = useDelayed(loading);

  if (q.isError) {
    const notFound = q.error instanceof OrdersApiError && q.error.message === "not_found";
    return (
      <>
        {/* the page keeps its one h1 when the order itself could not be shown */}
        <h1 className="sr-only">{t("seller.title")}</h1>
        {notFound ? (
          <NotFoundState
            title={t("seller.notFoundTitle")}
            hint={t("seller.notFoundHint")}
            back={
              <Link to="/orders" className={buttonVariants({ variant: "outline", size: "lg" })}>
                {t("seller.allOrders")}
              </Link>
            }
          />
        ) : (
          <ErrorState
            title={t("seller.detailError")}
            hint={t("seller.errorHint")}
            retryLabel={t("retry")}
            onRetry={() => void q.refetch()}
            retrying={q.isFetching}
          />
        )}
      </>
    );
  }
  if (loading) {
    return (
      <div aria-live="polite" aria-busy="true">
        <h1 className="sr-only">{t("seller.title")}</h1>
        <p className="sr-only">{t("loading")}</p>
        {showSkeleton ? (
          <div className="space-y-4">
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-48 w-full rounded-xl" />
            <Skeleton className="h-56 w-full rounded-xl" />
            <Skeleton className="h-40 w-full rounded-xl" />
          </div>
        ) : null}
      </div>
    );
  }

  const d = q.data;
  const cash = codLine(d.payment_method, d.cod_amount_paise, d.status);
  return (
    <div className="space-y-4">
      {/* Below 640 px the chip goes under the number, so neither squeezes the other (same as the list card). */}
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:justify-between sm:gap-3">
        <h1 className="text-2xl font-semibold [overflow-wrap:anywhere]">
          {t("seller.orderNo", { no: d.order_no })}
        </h1>
        <StatusChip machine="shipment" status={d.status} label={label(d.status)} />
      </div>
      <p className="text-sm text-muted-foreground">
        {t("seller.placedExact", { when: formatDateTime(d.placed_at, locale) })}
      </p>

      {/* The step of the moment comes before the items and the summary, so it is on the first screen (orders-7). */}
      <ShipmentActions shipmentId={shipmentId} status={d.status} />
      <FulfilmentPanel shipmentId={shipmentId} />
      <RiderBooking shipmentId={shipmentId} mode={d.delivery_mode} />
      <CourierPanel shipmentId={shipmentId} mode={d.delivery_mode} />

      <Card className="p-4">
        <h2 className="text-lg font-semibold">{t("seller.itemsHeading")}</h2>
        <ul className="mt-2 divide-y divide-border">
          {d.items.map((i, idx) => (
            <li key={idx} className="flex items-start justify-between gap-3 py-3">
              <div>
                <p className="text-base font-medium">{i.title}</p>
                {i.variant ? (
                  <p className="text-sm text-muted-foreground">
                    {t("seller.variant", { variant: i.variant })}
                  </p>
                ) : null}
                <p className="text-sm text-muted-foreground tabular-nums">
                  {t("seller.qty", { qty: i.qty })}
                  {i.unit_price_paise != null
                    ? " · " + t("seller.each", { amount: formatPaise(i.unit_price_paise, locale) })
                    : ""}
                </p>
              </div>
              {i.line_total_paise != null ? (
                <p className="text-base font-medium tabular-nums">
                  {formatPaise(i.line_total_paise, locale)}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>

      <Card className="p-4">
        <h2 className="text-lg font-semibold">{t("seller.summary")}</h2>
        <dl className="mt-2 space-y-2 text-base">
          {d.delivery_mode ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("seller.delivery")}</dt>
              <dd>
                {t.has(`seller.deliveryMode.${d.delivery_mode}` as never)
                  ? t(`seller.deliveryMode.${d.delivery_mode}` as never)
                  : d.delivery_mode}
              </dd>
            </div>
          ) : null}
          {d.slot ? (
            <div className="space-y-0.5">
              <dt className="text-muted-foreground">{t("seller.slot")}</dt>
              <dd>
                {d.slot.label ? `${d.slot.label}, ` : ""}
                {formatSlot(d.slot.day, d.slot.from, d.slot.to, locale) ||
                  `${d.slot.day}, ${d.slot.from}–${d.slot.to}`}
              </dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{t("seller.payment")}</dt>
            <dd>{t(`paymentMethod.${d.payment_method}`)}</dd>
          </div>
          {cash ? (
            <div
              className={`flex justify-between gap-3 ${cash === "collect" ? "font-medium" : ""}`}
            >
              <dt className={cash === "collect" ? "" : "text-muted-foreground"}>
                {cash === "collect" ? t("seller.codLabel") : t("seller.codPaidLabel")}
              </dt>
              <dd className="tabular-nums">{formatPaise(d.cod_amount_paise, locale)}</dd>
            </div>
          ) : null}
          {d.delivery_fee_paise ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("seller.deliveryCharge")}</dt>
              <dd className="tabular-nums">{formatPaise(d.delivery_fee_paise, locale)}</dd>
            </div>
          ) : null}
          {detailTotalPaise(d) != null ? (
            <div className="flex justify-between gap-3 text-lg font-semibold">
              <dt>{t("seller.grandTotal")}</dt>
              <dd className="tabular-nums">
                {formatPaise((detailTotalPaise(d) ?? 0) + (d.delivery_fee_paise ?? 0), locale)}
              </dd>
            </div>
          ) : null}
        </dl>
        {cash === "collect" && d.cancel_fee_cash_paise > 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            {t("seller.feeCashNote", { amount: formatPaise(d.cancel_fee_cash_paise, locale) })}
          </p>
        ) : null}
        {d.cancel_fee_paise ? (
          <p className="mt-3 text-sm text-muted-foreground">
            {t("seller.feeCancelNote", { amount: formatPaise(d.cancel_fee_paise, locale) })}
          </p>
        ) : null}
      </Card>
    </div>
  );
}
