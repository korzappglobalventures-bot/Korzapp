import {
  EmptyState,
  ErrorState,
  Skeleton,
  StatusChip,
  Truck,
  buttonVariants,
  useDelayed,
} from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { codLine } from "../orders/cod";
import { useOrdersLocale, useSellerOrders, useShipmentStatusLabel } from "../orders/hooks";
import type { SellerOrderSummary } from "../orders/schema";
import { DROP_GROUPS, orderDrops, type DropGroup } from "./model";

function DropCard({ o }: { o: SellerOrderSummary }) {
  const t = useTranslations("fulfilment");
  const ot = useTranslations("orders");
  const locale = useOrdersLocale();
  const label = useShipmentStatusLabel();
  const cash = codLine(o.payment_method, o.cod_amount_paise, o.status);
  return (
    <li className="space-y-3 rounded-2xl border-2 border-border bg-card p-4">
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:justify-between">
        <h3 className="text-xl font-semibold [overflow-wrap:anywhere]">
          {ot("seller.orderNo", { no: o.order_no })}
        </h3>
        <StatusChip machine="shipment" status={o.status} label={label(o.status)} />
      </div>
      <p className="text-base">{ot("seller.items", { count: o.item_count })}</p>
      {cash === "collect" ? (
        <p className="text-lg font-semibold tabular-nums">
          {ot("seller.codToCollect", { amount: formatPaise(o.cod_amount_paise, locale) })}
        </p>
      ) : null}
      <Link
        to="/deliveries/$shipmentId"
        params={{ shipmentId: o.shipment_id }}
        className={buttonVariants({ size: "xl", block: true })}
      >
        {o.status === "packed"
          ? t("mode.open.packed", { no: o.order_no })
          : o.status === "delivery_failed"
            ? t("mode.open.failed", { no: o.order_no })
            : t("mode.open.drop", { no: o.order_no })}
      </Link>
    </li>
  );
}

function Group({ group }: { group: DropGroup }) {
  const t = useTranslations("fulfilment");
  const q = useSellerOrders(group, 1);
  const showSkeleton = useDelayed(q.isPending);
  if (q.isPending) {
    return showSkeleton ? <Skeleton aria-busy="true" className="h-48 w-full rounded-2xl" /> : null;
  }
  if (q.isError) {
    return (
      <ErrorState
        headingLevel={2}
        title={t(`mode.groupError.${group}` as never)}
        hint={t("mode.errorHint")}
        retryLabel={t("retry")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  }
  const drops = orderDrops(q.data.items);
  if (drops.length === 0) return null;
  const more = q.data.total > q.data.items.length;
  return (
    <section aria-labelledby={`drops-${group}`} className="space-y-3">
      <h2 id={`drops-${group}`} className="text-xl font-semibold">
        {group === "out_for_delivery"
          ? t("mode.groups.out_for_delivery", { count: drops.length })
          : group === "delivery_failed"
            ? t("mode.groups.delivery_failed", { count: drops.length })
            : t("mode.groups.packed", { count: drops.length })}
      </h2>
      <ol className="space-y-3">
        {drops.map((o) => (
          <DropCard key={o.shipment_id} o={o} />
        ))}
      </ol>
      {more ? (
        <p className="text-base">
          {t("mode.more")}{" "}
          <Link
            to="/orders"
            search={{ status: group }}
            className="inline-flex min-h-12 items-center font-semibold underline"
          >
            {t("mode.allOrders")}
          </Link>
        </p>
      ) : null}
    </section>
  );
}

/** Delivery mode's list: the shop's own drops, on the way first, then failed ones to try again, then packed parcels to take out. */
export function DeliveriesList() {
  const t = useTranslations("fulfilment");
  // one call per group, in a fixed order (the same cached reads the groups below use)
  const onTheWay = useSellerOrdersCount("out_for_delivery");
  const failed = useSellerOrdersCount("delivery_failed");
  const packed = useSellerOrdersCount("packed");
  const counts = [onTheWay, failed, packed];
  const none = counts.every((x) => x.loaded && x.count === 0);
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">{t("mode.title")}</h1>
        <p className="text-base">{t("mode.intro")}</p>
      </div>
      {none ? (
        <EmptyState
          icon={<Truck aria-hidden="true" className="size-8" />}
          title={t("mode.emptyTitle")}
          hint={t("mode.emptyHint")}
          action={
            <Link to="/orders" className={buttonVariants({ variant: "outline", size: "lg" })}>
              {t("mode.allOrders")}
            </Link>
          }
        />
      ) : (
        DROP_GROUPS.map((g) => <Group key={g} group={g} />)
      )}
    </div>
  );
}

/** Whether a group has loaded without error and how many own drops it holds (the shared query, not a second read). */
function useSellerOrdersCount(group: DropGroup): { loaded: boolean; count: number } {
  const q = useSellerOrders(group, 1);
  return q.isSuccess
    ? { loaded: true, count: orderDrops(q.data.items).length }
    : { loaded: false, count: 0 };
}
