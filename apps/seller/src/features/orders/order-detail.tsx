import {
  Card,
  EmptyState,
  Skeleton,
  StatusChip,
  formatDateTime,
  useDelayed,
  Button,
} from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { useTranslations } from "use-intl";
import { OrdersApiError } from "./api";
import { useOrdersLocale, useSellerOrder, useShipmentStatusLabel } from "./hooks";
import { detailTotalPaise } from "./schema";
import { FulfilmentPanel } from "../fulfilment/fulfilment-panel";
import { CourierPanel } from "../fulfilment/courier-panel";
import { RiderBooking } from "../fulfilment/rider-booking";
import { ShipmentActions } from "./shipment-actions";

export function OrderDetail({ shipmentId }: { shipmentId: string }) {
  const t = useTranslations("orders");
  const locale = useOrdersLocale();
  const label = useShipmentStatusLabel();
  const q = useSellerOrder(shipmentId);
  const showSkeleton = useDelayed(q.isPending);

  if (q.isError) {
    const notFound = q.error instanceof OrdersApiError && q.error.message === "not_found";
    return (
      <>
        {/* the page keeps its one h1 when the order itself could not be shown */}
        <h1 className="sr-only">{t("seller.title")}</h1>
        {notFound ? (
          <EmptyState title={t("seller.notFoundTitle")} hint={t("seller.notFoundHint")} />
        ) : (
          <EmptyState
            role="alert"
            title={t("seller.detailError")}
            hint={t("seller.errorHint")}
            action={
              <Button size="lg" onClick={() => void q.refetch()}>
                {t("retry")}
              </Button>
            }
          />
        )}
      </>
    );
  }
  if (q.isPending) {
    return (
      <div aria-live="polite" aria-busy="true">
        <h1 className="sr-only">{t("seller.title")}</h1>
        <p className="sr-only">{t("loading")}</p>
        {showSkeleton ? <Skeleton className="h-64 w-full rounded-xl" /> : null}
      </div>
    );
  }

  const d = q.data;
  const cod = d.payment_method === "cod";
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <h1 className="text-xl font-semibold">{t("seller.orderNo", { no: d.order_no })}</h1>
        <StatusChip machine="shipment" status={d.status} label={label(d.status)} />
      </div>
      <p className="text-sm text-muted-foreground">
        {t("seller.placedExact", { when: formatDateTime(d.placed_at, locale) })}
      </p>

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
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("seller.slot")}</dt>
              <dd className="text-right">
                {d.slot.label ? `${d.slot.label}, ` : ""}
                {d.slot.day}, {d.slot.from}–{d.slot.to}
              </dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{t("seller.payment")}</dt>
            <dd>{t(`paymentMethod.${d.payment_method}`)}</dd>
          </div>
          {cod && d.cod_amount_paise > 0 ? (
            <div className="flex justify-between gap-3 font-medium">
              <dt>{t("seller.codLabel")}</dt>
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
      </Card>

      <ShipmentActions shipmentId={shipmentId} status={d.status} />
      <FulfilmentPanel shipmentId={shipmentId} />
      <RiderBooking shipmentId={shipmentId} mode={d.delivery_mode} />
      <CourierPanel shipmentId={shipmentId} mode={d.delivery_mode} />
    </div>
  );
}
