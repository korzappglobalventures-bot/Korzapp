import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { Alert, BackLink, buttonVariants, Card, PageHeader, Skeleton, StatusChip } from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { localePath } from "../../../../../features/catalog/paths";
import { formatSlotDay } from "../../../../../features/checkout/slot-format";
import { getMyOrder } from "../../../../../features/orders/api";
import { onlinePaymentMode } from "../../../../../features/checkout/payment-options";
import { getMyAddresses } from "../../../../../features/checkout/addresses";
import { stateName } from "../../../../../features/checkout/india-states";
import { BuyAgainForm } from "../../../../../features/orders/buy-again-form";
import { CancelOrder } from "../../../../../features/orders/cancel-order";
import { ChangeAddress, type AddressChoice } from "../../../../../features/orders/change-address";
import { orderNextKey } from "../../../../../features/orders/next-step";
import { OrderTimelineView } from "../../../../../features/orders/order-timeline";
import { DeliveryCodesView } from "../../../../../features/orders/delivery-codes";
import {
  getCancelAfterAccept,
  getDeliveryCodes,
  getOrderTimeline,
} from "../../../../../features/orders/tracking-api";
import { getDeliveryEtas } from "../../../../../features/orders/delivery-eta";
import { DeliveryEtaView } from "../../../../../features/orders/delivery-eta-view";
import { getRiderTracking } from "../../../../../features/orders/rider-tracking";
import { getCourierTracking } from "../../../../../features/orders/courier-tracking";
import { CourierTrackingView } from "../../../../../features/orders/courier-tracking-view";
import { RiderTrackingView } from "../../../../../features/orders/rider-tracking-view";
import { ordersT, statusLabel } from "../../../../../features/orders/orders-t";
import { customerStage, stageChip } from "../../../../../features/orders/customer-stage";
import { getReturnEligibility } from "../../../../../features/returns/api";
import { hasDeliveredShipment } from "../../../../../features/returns/core";
import { ReturnSection } from "../../../../../features/returns/return-section";
import { returnsT } from "../../../../../features/returns/returns-t";
import { supportT } from "../../../../../features/support/support-t";
import { PayNow } from "../../../../../features/orders/pay-now";
import { RefundAutoRefresh } from "../../../../../features/orders/refund-auto-refresh";
import { IntlProvider } from "../../../../../i18n/intl-provider";
import { withSignIn } from "../../../../../lib/auth-guard";

type Params = Promise<{ locale: string; id: string }>;
type Search = Promise<{
  placed?: string | string[];
  paid?: string | string[];
  cancelled?: string | string[];
  fee?: string | string[];
  addressChanged?: string | string[];
  cancelError?: string | string[];
}>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
/** Refusals the cancel action redirects back with; anything else is ignored. */
const CANCEL_ERRORS = ["invalid_state", "refund_required"] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: ordersT(locale)("title"), robots: { index: false } };
}

function refundReason(t: ReturnType<typeof ordersT>, reason: string): string {
  switch (reason) {
    case "cancel":
      return t("refunds.reason.cancel");
    case "return":
      return t("refunds.reason.return");
    case "late_capture":
      return t("refunds.reason.late_capture");
    case "rto":
      return t("refunds.reason.rto");
    case "goodwill":
      return t("refunds.reason.goodwill");
    case "claim":
      return t("refunds.reason.claim");
    default:
      return t("refunds.reason.unknown");
  }
}

function formatDate(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

async function OrderBody({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { locale: rawLocale, id } = await params;
  if (!isLocale(rawLocale) || !UUID.test(id)) notFound();
  const locale: Locale = rawLocale;
  const search = await searchParams;
  const justPlaced = first(search.placed) === "1";
  const justPaid = first(search.paid) === "1";
  const justCancelled = first(search.cancelled) === "1";
  const justChangedAddress = first(search.addressChanged) === "1";
  const rawFee = first(search.fee);
  const cancelFeePaid = rawFee && /^[0-9]{1,9}$/.test(rawFee) ? Number(rawFee) : 0;
  const cancelError = CANCEL_ERRORS.find((c) => c === first(search.cancelError));
  const t = ordersT(locale);
  const money = (p: number) => formatPaise(p, locale);

  // two reads, one round trip each, in parallel: no per-shipment calls
  const [order, timeline, deliveryCodes] = await withSignIn(locale, `/orders/${id}`, () =>
    Promise.all([getMyOrder(id), getOrderTimeline(id), getDeliveryCodes(id)]),
  );
  if (!order || !timeline) notFound();
  // After a seller accepted a COD order the customer may still cancel; a repeat canceller pays a fee (migration 0294). A failed read hides the button.
  const cancelAfterAccept =
    !order.canCancel && order.status === "confirmed"
      ? await withSignIn(locale, `/orders/${id}`, () => getCancelAfterAccept(id))
      : null;
  // Expected delivery window of a shop's own drop (migration 0236): one read per order; a failed read just hides the block.
  const etaItems = (await withSignIn(locale, `/orders/${id}`, () => getDeliveryEtas(id))).flatMap(
    (eta) => {
      const ship = order.shipments.find((s) => s.shipmentId === eta.shipmentId);
      return ship ? [{ sellerName: ship.sellerName, eta }] : [];
    },
  );
  // Rider delivery (migration 0182): one read per rider shipment; a failed read just hides the block.
  const riderItems = (
    await Promise.all(
      order.shipments
        .filter((s) => s.deliveryMode === "HYPERLOCAL")
        .map(async (s) => {
          const tracking = await withSignIn(locale, `/orders/${id}`, () =>
            getRiderTracking(s.shipmentId),
          );
          return tracking ? { sellerName: s.sellerName, tracking } : null;
        }),
    )
  ).filter((x): x is NonNullable<typeof x> => x !== null);
  // Courier delivery (migration 0212): one read per courier shipment; a failed read just hides the block.
  const courierItems = (
    await Promise.all(
      order.shipments
        .filter((s) => s.deliveryMode === "COURIER")
        .map(async (s) => {
          const tracking = await withSignIn(locale, `/orders/${id}`, () =>
            getCourierTracking(s.shipmentId),
          );
          return tracking ? { sellerName: s.sellerName, tracking } : null;
        }),
    )
  ).filter((x): x is NonNullable<typeof x> => x !== null);
  // Return or exchange (migration 0121): asked only once a parcel is delivered; renders nothing when returns are off.
  const returnEligibility = hasDeliveredShipment(order.shipments)
    ? await withSignIn(locale, `/orders/${id}`, () => getReturnEligibility(id))
    : ({ enabled: false } as const);
  // Same-state saved addresses other than the current one, offered only when the server says a change is allowed.
  const choices: AddressChoice[] = timeline.canChangeAddress
    ? (await getMyAddresses())
        .filter(
          (a) =>
            a.stateCode === timeline.placeOfSupplyState &&
            a.addressId !== timeline.shipTo.addressId,
        )
        .map((a) => ({
          addressId: a.addressId,
          label: a.name,
          detail: [
            a.line1,
            a.line2,
            a.landmark,
            `${a.city}, ${stateName(a.stateCode, locale)} ${a.pincode}`,
          ]
            .filter(Boolean)
            .join(", "),
        }))
    : [];
  const hasInvoice = order.invoices.length > 0;
  // Prepaid orders are invoiced later (no time promised); a cancelled or failed order never will be.
  const invoicePending =
    !hasInvoice &&
    order.paymentMethod === "prepaid" &&
    (order.status === "pending_payment" || order.status === "confirmed");
  const refundsInProgress = order.refunds.some(
    (r) => r.status === "initiated" || r.status === "pending",
  );
  const awaitingPayment = order.paymentMethod === "prepaid" && order.status === "pending_payment";
  const onlineMode = awaitingPayment ? await onlinePaymentMode() : null;
  const nextKey = orderNextKey({
    orderStatus: order.status,
    paymentMethod: order.paymentMethod,
    refundOpen: refundsInProgress,
    refunded: order.refunds.some((r) => r.status === "processed"),
    shipments: timeline.shipments,
  });

  return (
    <>
      {justCancelled && order.status === "cancelled" ? (
        <Alert variant="success">
          <p className="font-medium">{t("cancel.success", { orderNo: order.orderNo })}</p>
          <p>
            {order.paymentMethod === "prepaid"
              ? t("cancel.successHintPaid")
              : t("cancel.successHint")}
          </p>
          {cancelFeePaid > 0 ? (
            <p>{t("cancel.successFee", { amount: money(cancelFeePaid) })}</p>
          ) : null}
        </Alert>
      ) : null}
      {justChangedAddress ? <Alert variant="success">{t("address.success")}</Alert> : null}
      {cancelError ? <Alert variant="error">{t(`cancel.errors.${cancelError}`)}</Alert> : null}
      {justPaid && order.status === "confirmed" ? (
        <Alert variant="success">{t("awaitingPayment.paidBanner")}</Alert>
      ) : null}
      {justPlaced && !awaitingPayment ? (
        <Alert variant="success">
          <p className="font-medium">{t("detail.placedBanner", { orderNo: order.orderNo })}</p>
          <p>{order.status === "confirmed" ? t("detail.confirmedHint") : t("detail.placedHint")}</p>
          {order.status === "confirmed" ? <p>{t("detail.placedHint")}</p> : null}
        </Alert>
      ) : null}

      <PageHeader
        className="mb-0"
        back={
          <BackLink asChild>
            <Link href={localePath(locale, "/orders")}>{t("detail.back")}</Link>
          </BackLink>
        }
        title={t("orderNo", { orderNo: order.orderNo })}
        meta={
          // Decision D1: after confirmation the delivery stage ("Delivered") says more than the order record.
          awaitingPayment ? (
            <StatusChip machine="order" status={order.status} label={t("awaitingPayment.status")} />
          ) : (
            <StatusChip
              {...stageChip(
                customerStage(
                  order.status,
                  order.shipments.map((s) => s.status),
                ),
                (group, code) => statusLabel(t, group, code),
                t("partlyDelivered"),
              )}
              fallbackLabel={t("status.unknown")}
            />
          )
        }
        description={t("placedOn", { date: formatDate(order.placedAt, locale) })}
      />

      <p className="-mt-3 text-sm text-muted-foreground" data-testid="order-next">
        <span className="font-medium text-foreground">{t("next.label")}</span>{" "}
        {t(`next.${nextKey}`)}
      </p>

      <BuyAgainForm locale={locale} orderId={order.orderId} orderNo={order.orderNo} t={t} />

      <p className="text-sm" data-testid="order-help">
        {supportT(locale)("orderLink.text")}{" "}
        <Link
          href={`${localePath(locale, "/help/new")}?order=${order.orderId}${
            timeline.shipments.length === 1 ? `&shipment=${timeline.shipments[0]?.shipmentId}` : ""
          }`}
          className="inline-flex min-h-11 items-center underline underline-offset-4"
        >
          {supportT(locale)("orderLink.action")}
        </Link>
      </p>

      {awaitingPayment && onlineMode !== null ? (
        <div className="flex flex-col gap-2">
          <p>{t("awaitingPayment.hint")}</p>
          <PayNow
            orderId={order.orderId}
            locale={locale}
            label={t(
              onlineMode === "razorpay" ? "awaitingPayment.payNowOnline" : "awaitingPayment.payNow",
            )}
          />
        </div>
      ) : null}

      {!order.canCancel && cancelAfterAccept ? (
        <IntlProvider locale={locale} messages={getMessages(locale, ["orders"])}>
          <CancelOrder
            locale={locale}
            orderId={order.orderId}
            afterAccept
            prepaid={order.paymentMethod === "prepaid"}
            feePaise={cancelAfterAccept.feePaise}
          />
        </IntlProvider>
      ) : null}

      {order.canCancel ? (
        <IntlProvider locale={locale} messages={getMessages(locale, ["orders"])}>
          <CancelOrder
            locale={locale}
            orderId={order.orderId}
            prepaid={order.paymentMethod === "prepaid"}
          />
        </IntlProvider>
      ) : null}

      {/* From 1024 px: progress, items and returns on the left; what the customer checks most (price, address, invoice) in a sticky
          column on the right. Below that, one column in the same order. */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          <DeliveryCodesView codes={deliveryCodes} t={t} />

          <DeliveryEtaView items={etaItems} locale={locale} />

          <RiderTrackingView items={riderItems} t={t} locale={locale} />

          <CourierTrackingView items={courierItems} orderId={order.orderId} t={t} locale={locale} />

          <OrderTimelineView timeline={timeline} t={t} locale={locale} />

          <section
            aria-labelledby={order.refunds.length > 0 ? "refunds-heading" : undefined}
            aria-live="polite"
            className="flex flex-col gap-2"
          >
            {order.refunds.length > 0 ? (
              <>
                <h2 id="refunds-heading" className="text-lg font-semibold">
                  {t("refunds.heading")}
                </h2>
                <ul className="flex flex-col gap-2">
                  {order.refunds.map((r) => {
                    const done = r.status === "processed";
                    const attention = r.status === "failed" || r.status === "manual";
                    return (
                      <li key={r.refundId}>
                        <Card className="flex flex-col gap-1 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <p className="font-medium tabular-nums">
                              {t("refunds.amount", { amount: money(r.amountPaise) })}
                            </p>
                            <StatusChip
                              machine="payment"
                              status={done ? "captured" : attention ? "failed" : "pending"}
                              label={t(`refunds.status.${r.status}`)}
                            />
                          </div>
                          <p className="text-sm text-muted-foreground">
                            {refundReason(t, r.reason)}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {done && r.processedAt
                              ? t("refunds.processedOn", {
                                  date: formatDate(r.processedAt, locale),
                                })
                              : t("refunds.startedOn", { date: formatDate(r.initiatedAt, locale) })}
                          </p>
                          {attention ? <p className="text-sm">{t("refunds.attention")}</p> : null}
                        </Card>
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : null}
          </section>
          <RefundAutoRefresh active={refundsInProgress} />

          <section aria-labelledby="items-heading" className="flex flex-col gap-2">
            <h2 id="items-heading" className="text-lg font-semibold">
              {t("detail.itemsHeading")}
            </h2>
            <Card className="px-4">
              <ul className="divide-y divide-border">
                {order.items.map((i, n) => (
                  <li key={n} className="flex flex-wrap justify-between gap-3 py-3">
                    <div>
                      <p className="font-medium">{i.title}</p>
                      {i.variant ? (
                        <p className="text-sm text-muted-foreground">{i.variant}</p>
                      ) : null}
                      {i.customisation.length > 0 ? (
                        <ul className="text-sm text-muted-foreground">
                          {i.customisation.map((c) => (
                            <li key={c.code}>
                              {c.label}: {c.valueLabel}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      <p className="text-sm text-muted-foreground">
                        {t("detail.qty", { qty: i.qty })} ·{" "}
                        {t("detail.each", { price: money(i.unitPricePaise) })}
                      </p>
                      {i.discountPaise > 0 ? (
                        <p className="text-sm text-muted-foreground">
                          {t("detail.itemOff", { amount: money(i.discountPaise) })}
                        </p>
                      ) : null}
                    </div>
                    <p className="font-semibold tabular-nums">{money(i.lineTotalPaise)}</p>
                  </li>
                ))}
              </ul>
            </Card>
          </section>

          {order.shipments.length > 0 ? (
            <section aria-labelledby="ship-heading" className="flex flex-col gap-2">
              <h2 id="ship-heading" className="text-lg font-semibold">
                {t("detail.shipmentsHeading")}
              </h2>
              <ul className="flex flex-col gap-2">
                {order.shipments.map((s) => (
                  <li key={s.shipmentId}>
                    <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                      <div>
                        <p className="font-medium">
                          {t("detail.shipmentFrom", { seller: s.sellerName })}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {statusLabel(t, "deliveryMode", s.deliveryMode ?? "unknown")}
                        </p>
                        {s.slot ? (
                          <p className="text-sm text-muted-foreground">
                            {t("detail.slot", {
                              label: s.slot.label ?? "",
                              day: formatSlotDay(s.slot.day, locale),
                              from: s.slot.from,
                              to: s.slot.to,
                            })}
                          </p>
                        ) : null}
                      </div>
                      <StatusChip
                        machine="shipment"
                        status={s.status}
                        label={statusLabel(t, "shipmentStatus", s.status)}
                      />
                    </Card>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <ReturnSection locale={locale} eligibility={returnEligibility} t={returnsT(locale)} />
        </div>
        <aside className="flex flex-col gap-6 lg:sticky lg:top-20">
          <section aria-labelledby="totals-heading" className="flex flex-col gap-2">
            <h2 id="totals-heading" className="text-lg font-semibold">
              {t("detail.totalsHeading")}
            </h2>
            <Card className="p-4">
              <dl className="flex flex-col gap-2 text-sm">
                <div className="flex justify-between gap-4">
                  <dt>{t("detail.items")}</dt>
                  <dd className="tabular-nums">{money(order.totals.itemsPaise)}</dd>
                </div>
                {order.totals.discountPaise > 0 ? (
                  <div className="flex justify-between gap-4 text-success">
                    <dt>
                      {order.couponCode
                        ? t("detail.discountLine", { code: order.couponCode })
                        : t("detail.discount")}
                    </dt>
                    <dd className="tabular-nums">
                      {"−"}
                      {money(order.totals.discountPaise)}
                    </dd>
                  </div>
                ) : null}
                <div className="flex justify-between gap-4">
                  <dt>{t("detail.deliveryFee")}</dt>
                  <dd className="tabular-nums">{money(order.totals.deliveryFeePaise)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>{t("detail.codFee")}</dt>
                  <dd className="tabular-nums">{money(order.totals.codFeePaise)}</dd>
                </div>
                {order.totals.roundOffPaise !== 0 ? (
                  <div className="flex justify-between gap-4">
                    <dt>{t("detail.roundOff")}</dt>
                    <dd className="tabular-nums">
                      {order.totals.roundOffPaise < 0 ? "−" : ""}
                      {money(Math.abs(order.totals.roundOffPaise))}
                    </dd>
                  </div>
                ) : null}
                <div className="flex flex-col gap-0.5">
                  <dt>{t("detail.taxes")}</dt>
                  {/* PLACEHOLDER [VERIFY - CA]: tax_mode 'placeholder_no_gst'; no GST wording until confirmed. */}
                  <dd className="text-xs text-muted-foreground">{t("detail.taxesNote")}</dd>
                </div>
                <div className="flex justify-between gap-4 border-t border-border pt-2 text-base font-bold">
                  <dt>{t("detail.grandTotal")}</dt>
                  <dd className="tabular-nums">{money(order.totals.grandTotalPaise)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>{t("detail.paymentMethod")}</dt>
                  <dd className="text-right">
                    {order.paymentMethod === "cod" ? t("payCod") : t("payPrepaid")}
                  </dd>
                </div>
              </dl>
              {order.totals.discountPaise > 0 ? (
                <p className="mt-3 text-sm font-medium">
                  {t("detail.youSaved", { amount: money(order.totals.discountPaise) })}
                </p>
              ) : null}
            </Card>
          </section>
          <section aria-labelledby="address-section-heading" className="flex flex-col gap-2">
            <h2 id="address-section-heading" className="text-lg font-semibold">
              {t("address.heading")}
            </h2>
            <Card className="flex flex-col gap-1 p-4">
              <p className="font-medium">{timeline.shipTo.name}</p>
              <p className="text-sm text-muted-foreground">
                {[timeline.shipTo.line1, timeline.shipTo.line2, timeline.shipTo.landmark]
                  .filter(Boolean)
                  .join(", ")}
              </p>
              <p className="text-sm text-muted-foreground">
                {timeline.shipTo.city}, {stateName(timeline.shipTo.stateCode, locale)}{" "}
                {timeline.shipTo.pincode}
              </p>
              {timeline.addressChangedAt ? (
                <p className="text-sm text-muted-foreground">
                  {t("address.changedNote", {
                    date: formatDate(timeline.addressChangedAt, locale),
                  })}
                </p>
              ) : null}
            </Card>
            {timeline.canChangeAddress ? (
              <IntlProvider locale={locale} messages={getMessages(locale, ["orders"])}>
                <ChangeAddress locale={locale} orderId={order.orderId} choices={choices} />
              </IntlProvider>
            ) : null}
          </section>
          {hasInvoice || invoicePending ? (
            <section aria-labelledby="inv-heading" className="flex flex-col gap-2">
              <h2 id="inv-heading" className="text-lg font-semibold">
                {t("detail.invoicesHeading")}
              </h2>
              {hasInvoice ? (
                <>
                  <ul className="flex flex-col gap-1 text-sm">
                    {order.invoices.map((v) => (
                      <li key={v.number}>
                        {t("detail.invoiceLine", { number: v.number })} ·{" "}
                        {t("detail.invoiceStatus", {
                          status: statusLabel(t, "invoiceStatus", v.status),
                        })}
                      </li>
                    ))}
                  </ul>
                  <Link
                    href={localePath(locale, `/orders/${order.orderId}/invoice`)}
                    className={buttonVariants({ variant: "outline", className: "self-start" })}
                  >
                    {t("invoice.view")}
                  </Link>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">{t("invoice.unavailable")}</p>
              )}
            </section>
          ) : null}
          <Link
            href={localePath(locale, "/orders")}
            className={buttonVariants({ variant: "outline", className: "self-start" })}
          >
            {t("detail.back")}
          </Link>
        </aside>
      </div>
    </>
  );
}

export default function OrderPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 pb-8 pt-5 sm:gap-6 sm:pt-8">
      <Suspense fallback={<OrderSkeleton />}>
        <OrderBody params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** Shaped like the order page (header, then progress and items beside the summary), so the footer does not jump. */
function OrderSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden="true">
      <Skeleton className="h-6 w-28" />
      <Skeleton className="h-9 w-64" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex flex-col gap-6">
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
        <Skeleton className="h-80 w-full" />
      </div>
    </div>
  );
}
