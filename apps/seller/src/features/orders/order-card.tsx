import { StatusChip, formatDateTime, formatRelative } from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { useOrdersLocale, useShipmentStatusLabel } from "./hooks";
import type { SellerOrderSummary } from "./schema";
import { codLine } from "./cod";

/** One shipment as a large tap target (whole card is the link, 48px+ tall). */
export function OrderCard({ order }: { order: SellerOrderSummary }) {
  const t = useTranslations("orders");
  const locale = useOrdersLocale();
  const label = useShipmentStatusLabel();
  const cash = codLine(order.payment_method, order.cod_amount_paise, order.status);
  return (
    <Link
      to="/orders/$shipmentId"
      params={{ shipmentId: order.shipment_id }}
      className="block min-h-14 rounded-2xl border border-border bg-card p-4 text-card-foreground hover:border-primary/40 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {/* Below 640 px the status goes under the number, so a long status never splits the order number in two. */}
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:justify-between sm:gap-3">
        <p className="text-lg font-semibold [overflow-wrap:anywhere]">
          {t("seller.orderNo", { no: order.order_no })}
        </p>
        <StatusChip machine="shipment" status={order.status} label={label(order.status)} />
      </div>
      <p className="mt-1 text-base text-muted-foreground">
        {t("seller.items", { count: order.item_count })}
        {order.total_paise != null ? (
          <>
            {" · "}
            <span className="tabular-nums">
              {t("seller.total", { amount: formatPaise(order.total_paise, locale) })}
            </span>
          </>
        ) : null}
      </p>
      {cash === "collect" ? (
        <p className="mt-1 text-base font-medium tabular-nums">
          {t("seller.codToCollect", { amount: formatPaise(order.cod_amount_paise, locale) })}
        </p>
      ) : cash === "handedOver" ? (
        <p className="mt-1 text-base text-muted-foreground tabular-nums">
          {t("seller.codOnDelivery", { amount: formatPaise(order.cod_amount_paise, locale) })}
        </p>
      ) : null}
      <p className="mt-1 text-sm text-muted-foreground">
        <time dateTime={order.placed_at} title={formatDateTime(order.placed_at, locale)}>
          {t("seller.placed", { relative: formatRelative(order.placed_at, locale) })}
        </time>
        {" · "}
        {formatDateTime(order.placed_at, locale)}
      </p>
    </Link>
  );
}
