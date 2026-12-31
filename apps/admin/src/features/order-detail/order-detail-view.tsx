import { GST_STATES, formatPaise, maskIndianMobile } from "@korza/shared";
import {
  Card,
  NotFoundState,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Skeleton,
  StatusChip,
  buttonVariants,
  formatDate,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useOrderStatusLabel, useShipmentStatusLabel } from "../orders/hooks";
import { DeskForbidden, DeskLoadError, isForbidden } from "../shell/admin-page";
import { useAdminOrderDetail } from "./hooks";
import { OverridesPanel } from "./overrides-panel";
import type { AdminOrderDetailItem, AdminOrderDetailShipment } from "./schema";

const useDetailLocale = () => (useLocale() === "hi" ? "hi" : "en");
const stateName = (code: string) => GST_STATES.find((s) => s.code === code)?.name ?? code;

function Section({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{heading}</h2>
      {children}
    </section>
  );
}

function PriceRow({ label, amount }: { label: ReactNode; amount: number }) {
  const locale = useDetailLocale();
  return (
    <div className="flex items-center justify-between text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      {/* a round-off is signed (oms.order.round_off_paise); formatPaise takes no negative amount */}
      <dd className="tabular-nums">
        {amount < 0 ? `\u2212${formatPaise(-amount, locale)}` : formatPaise(amount, locale)}
      </dd>
    </div>
  );
}

function Items({ items }: { items: AdminOrderDetailItem[] }) {
  const t = useTranslations("orders");
  const locale = useDetailLocale();
  return (
    <ul className="space-y-2">
      {items.map((it, i) => (
        <li key={i} className="flex items-center justify-between gap-2 text-sm">
          <div>
            <p>{it.title}</p>
            <p className="text-muted-foreground">
              {t("admin.detail.itemQty", { qty: it.qty })}
              {" · "}
              {it.seller_name ?? t("admin.detail.unknownSeller")}
            </p>
          </div>
          <p className="tabular-nums">{formatPaise(it.line_total_paise, locale)}</p>
        </li>
      ))}
    </ul>
  );
}

function Shipments({ shipments }: { shipments: AdminOrderDetailShipment[] }) {
  const t = useTranslations("orders");
  const shipmentLabel = useShipmentStatusLabel();
  const locale = useDetailLocale();
  if (shipments.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("admin.detail.shipmentsEmpty")}</p>;
  }
  return (
    <ul className="space-y-2">
      {shipments.map((s) => (
        <li key={s.shipment_id} className="space-y-1 rounded-md border border-border p-2 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">{s.seller_name ?? t("admin.detail.unknownSeller")}</span>
            <StatusChip machine="shipment" status={s.status} label={shipmentLabel(s.status)} />
          </div>
          <p className="text-muted-foreground">
            {t(`admin.detail.deliveryMode.${s.delivery_mode}` as never)}
            {s.payment_method === "cod" && s.cod_amount_paise > 0
              ? ` · ${t("admin.detail.codAmount", { amount: formatPaise(s.cod_amount_paise, locale) })}`
              : ""}
          </p>
          {s.slot ? (
            <p className="text-muted-foreground">
              {t("admin.detail.slotLine", {
                label: s.slot.label ?? "",
                day: formatDate(s.slot.day, locale),
                from: s.slot.from,
                to: s.slot.to,
              })}
            </p>
          ) : null}
          <p className="tabular-nums text-muted-foreground">
            {formatDateTime(s.created_at, locale)}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function OrderDetailView({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const t = useTranslations("orders");
  const label = useOrderStatusLabel();
  const locale = useDetailLocale();
  const q = useAdminOrderDetail(orderId);
  const showSkeleton = useDelayed(q.isPending);

  let body: ReactNode;
  if (q.isError) {
    body =
      q.error.message === "not_found" ? (
        <NotFoundState
          title={t("admin.detail.notFoundTitle")}
          hint={t("admin.detail.notFoundHint")}
          headingLevel={3}
          back={
            <button
              type="button"
              className={buttonVariants({ variant: "outline" })}
              onClick={onClose}
            >
              {t("admin.detail.backToList")}
            </button>
          }
        />
      ) : isForbidden(q.error) ? (
        <DeskForbidden headingLevel={3} />
      ) : (
        <DeskLoadError
          title={t("admin.detail.errorTitle")}
          headingLevel={3}
          onRetry={() => void q.refetch()}
          retrying={q.isRefetching}
        />
      );
  } else if (q.isPending) {
    body = showSkeleton ? (
      <div className="space-y-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24 w-full" />
        ))}
      </div>
    ) : null;
  } else {
    const order = q.data;
    const displayedStatus = order.status;
    const displayedAddress = {
      line1: order.ship_to.line1,
      line2: order.ship_to.line2 ?? "",
      city: order.ship_to.city,
      state: stateName(order.ship_to.state_code),
      pincode: order.ship_to.pincode,
    };

    body = (
      <>
        <Section
          heading={
            <span className="flex flex-wrap items-center gap-2">
              <StatusChip machine="order" status={displayedStatus} label={label(displayedStatus)} />
              <span>{t(`paymentMethod.${order.payment_method}` as never)}</span>
            </span>
          }
        >
          <p className="text-sm text-muted-foreground">{formatDateTime(order.placed_at, locale)}</p>
        </Section>

        <Section heading={t("admin.detail.headingCustomer")}>
          <Card className="space-y-1 p-3 text-sm">
            <p>
              <span className="text-muted-foreground">{t("admin.detail.customerName")}: </span>
              {order.customer.name ?? t("admin.detail.notProvided")}
            </p>
            <p className="tabular-nums">
              <span className="text-muted-foreground">{t("admin.detail.customerPhone")}: </span>
              {order.customer.phone_e164
                ? maskIndianMobile(order.customer.phone_e164)
                : t("admin.detail.notProvided")}
            </p>
          </Card>
        </Section>

        <Section heading={t("admin.detail.headingShipping")}>
          <Card className="space-y-1 p-3 text-sm">
            <p>{displayedAddress.line1}</p>
            {displayedAddress.line2 ? <p>{displayedAddress.line2}</p> : null}
            <p>
              {displayedAddress.city}, {displayedAddress.state}{" "}
              <span className="tabular-nums">{displayedAddress.pincode}</span>
            </p>
          </Card>
        </Section>

        <Section heading={t("admin.detail.headingItems")}>
          <Items items={order.items} />
        </Section>

        <Section heading={t("admin.detail.headingPrice")}>
          <dl className="space-y-1">
            <PriceRow
              label={t("admin.detail.price.itemsSubtotal")}
              amount={order.totals.items_paise}
            />
            <PriceRow
              label={t("admin.detail.price.deliveryFee")}
              amount={order.totals.delivery_fee_paise}
            />
            {order.totals.cod_fee_paise > 0 ? (
              <PriceRow
                label={t("admin.detail.price.codFee")}
                amount={order.totals.cod_fee_paise}
              />
            ) : null}
            {order.totals.round_off_paise !== 0 ? (
              <PriceRow
                label={t("admin.detail.price.roundOff")}
                amount={order.totals.round_off_paise}
              />
            ) : null}
            <div className="flex items-center justify-between border-t border-border pt-1 text-sm font-semibold">
              <dt>{t("admin.detail.price.grandTotal")}</dt>
              <dd className="tabular-nums">
                {formatPaise(order.totals.grand_total_paise, locale)}
              </dd>
            </div>
          </dl>
          <p className="text-xs text-muted-foreground">{t("admin.detail.taxPlaceholderNote")}</p>
        </Section>

        <Section heading={t("admin.detail.headingShipments")}>
          <Shipments shipments={order.shipments} />
        </Section>

        {order.cancellation_fees && order.cancellation_fees.length > 0 ? (
          <Section heading={t("admin.detail.headingCancelFees")}>
            <ul className="space-y-1 text-sm">
              {order.cancellation_fees.map((f, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-2">
                  <span>
                    {t(
                      f.kind === "carried"
                        ? "admin.detail.cancelFeeCarried"
                        : f.other_order_no
                          ? "admin.detail.cancelFeeCharged"
                          : "admin.detail.cancelFeeChargedOpen",
                      { orderNo: f.other_order_no ?? "" },
                    )}
                  </span>
                  <span className="tabular-nums">
                    {formatPaise(f.amount_paise, locale)} ·{" "}
                    {t(`admin.detail.cancelFeeStatus.${f.status}` as never)}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        <OverridesPanel order={order} />
      </>
    );
  }

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader className="pr-10">
          <SheetTitle className="tabular-nums">
            {q.data
              ? t("admin.detail.title", { orderNo: q.data.order_no })
              : t("admin.detail.headingSummary")}
          </SheetTitle>
          <SheetDescription>{t("admin.detail.dataNote")}</SheetDescription>
        </SheetHeader>

        <div aria-live="polite" aria-busy={q.isFetching} className="space-y-6">
          {body}
        </div>

        <SheetFooter className="sticky -bottom-6 z-10 -mx-6 -mb-6 border-t border-border bg-card px-6 py-3">
          <button
            type="button"
            className={buttonVariants({ variant: "outline" })}
            onClick={onClose}
          >
            {t("admin.detail.backToList")}
          </button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
