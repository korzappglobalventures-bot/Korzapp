import { isLocale, type Locale } from "@korza/i18n";
import { getMessages } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { addressLines, Alert, BackLink, Card, formatDate, Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { localePath } from "../../../../../../features/catalog/paths";
import { stateName } from "../../../../../../features/checkout/india-states";
import { getMyOrder } from "../../../../../../features/orders/api";
import { ordersT } from "../../../../../../features/orders/orders-t";
import { PrintButton } from "../../../../../../features/orders/print-button";
import { getOrderInvoices, getOrderTimeline } from "../../../../../../features/orders/tracking-api";
import { withSignIn } from "../../../../../../lib/auth-guard";

type Params = Promise<{ locale: string; id: string }>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: ordersT(locale)("invoice.heading"), robots: { index: false } };
}

/** The fee line the database adds to an invoice (0118) in a fixed English text; shown in the page's language. */
const DELIVERY_CHARGE = "Delivery charge";

/**
 * Printable invoice (browser print / "Save as PDF"; the shop header and footer are hidden in print).
 * The seller is named as prominently as Korza (Consumer Protection E-Commerce Rules, PRD 4.1): the
 * same heading size and weight. Tax amounts are the provisional zeros of C-25 / C-27 and the page says so.
 */
async function InvoiceBody({ params }: { params: Params }) {
  const { locale: rawLocale, id } = await params;
  if (!isLocale(rawLocale) || !UUID.test(id)) notFound();
  const locale: Locale = rawLocale;
  const t = ordersT(locale);
  const money = (p: number) => formatPaise(p, locale);
  const brand = getMessages(locale, ["common"]).common.brand;

  // The invoice keeps only name, city, state and pincode of the customer; the order's frozen ship-to has the street
  // (decision D6: "Delivered to" shows the full address). A failed timeline read falls back to the short form.
  // The order read gives the coupon discount (a failed read only leaves the note out).
  const [data, timeline, order] = await withSignIn(locale, `/orders/${id}/invoice`, () =>
    Promise.all([
      getOrderInvoices(id),
      getOrderTimeline(id).catch(() => null),
      getMyOrder(id).catch(() => null),
    ]),
  );
  if (!data) notFound();
  const shipTo = timeline?.shipTo;
  const docLabel = { INV: t("invoice.docInv"), BOS: t("invoice.docBos"), SIM: t("invoice.docSim") };

  return (
    <>
      <div
        data-print="hide"
        className="flex flex-wrap items-center justify-between gap-3 print:hidden"
      >
        <BackLink asChild>
          <Link href={localePath(locale, `/orders/${id}`)}>{t("invoice.back")}</Link>
        </BackLink>
        {data.invoices.length > 0 ? <PrintButton label={t("invoice.print")} /> : null}
      </div>

      {/* MISSING A5: the coupon discount. The invoice lines are already net of it (migration 0162; how a discount is shown on a
          tax invoice is [VERIFY - CA]), so it is a note beside the invoices, never a line that would be subtracted twice. */}
      {data.invoices.length > 0 && order && order.totals.discountPaise > 0 ? (
        <p className="rounded-md bg-secondary px-4 py-3 text-sm">
          {order.couponCode
            ? t("invoice.couponNote", {
                code: order.couponCode,
                amount: money(order.totals.discountPaise),
              })
            : t("invoice.discountNote", { amount: money(order.totals.discountPaise) })}
        </p>
      ) : null}

      {data.invoices.length === 0 ? (
        <p>{data.paymentMethod === "prepaid" ? t("invoice.unavailable") : t("invoice.none")}</p>
      ) : null}

      {data.invoices.map((v) => (
        <article
          key={v.number}
          aria-labelledby={`inv-${v.number}`}
          className="flex flex-col gap-4 break-inside-avoid print:gap-3"
        >
          <Card className="flex flex-col gap-4 p-5 print:border-0 print:p-0 print:shadow-none">
            <header className="flex flex-col gap-3">
              <h1 id={`inv-${v.number}`} className="text-2xl font-bold">
                {docLabel[v.docType]}
              </h1>
              {/* Seller and Korza: the same size and weight, side by side. */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="text-sm text-muted-foreground">{t("invoice.soldBy")}</p>
                  <p className="text-xl font-bold">{v.sellerLegalName}</p>
                  <p>
                    {t("invoice.gstin")}: <span className="font-semibold">{v.sellerTaxId}</span>
                  </p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">{t("invoice.marketplace")}</p>
                  <p className="text-xl font-bold">{brand}</p>
                </div>
              </div>
              <p className="text-sm">{t("invoice.platformRole")}</p>
            </header>

            {/* Four sentences, not term and description pairs: a plain block, not a <dl> (axe definition-list). */}
            <div className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              <div>{t("invoice.number", { number: v.number })}</div>
              <div>{t("invoice.issuedOn", { date: formatDate(v.issuedAt, locale) })}</div>
              <div>{t("invoice.orderNo", { orderNo: data.orderNo })}</div>
              <div>
                {t("invoice.placeOfSupply", {
                  state: `${stateName(v.placeOfSupplyState, locale)} (${v.placeOfSupplyState})`,
                })}
              </div>
            </div>

            <section aria-label={t("invoice.billTo")} className="text-sm">
              <p className="font-medium">{t("invoice.billTo")}</p>
              {/* One line each, in reading order (addressLines): name, street, landmark, city, state and pincode. */}
              {addressLines(
                shipTo
                  ? {
                      name: shipTo.name,
                      line1: shipTo.line1,
                      line2: shipTo.line2,
                      landmark: shipTo.landmark,
                      city: shipTo.city,
                      state: stateName(shipTo.stateCode, locale),
                      pincode: shipTo.pincode,
                    }
                  : {
                      name: v.billTo.name,
                      city: v.billTo.city,
                      state: v.billTo.stateCode ? stateName(v.billTo.stateCode, locale) : "",
                      pincode: v.billTo.pincode,
                    },
                { includePhone: false },
              ).map((line, n) => (
                <p key={n}>{line}</p>
              ))}
            </section>

            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className="py-2 pr-2">
                    {t("invoice.colItem")}
                  </th>
                  <th scope="col" className="py-2 pr-2">
                    {t("invoice.colHsn")}
                  </th>
                  <th scope="col" className="py-2 pr-2 text-right">
                    {t("invoice.colQty")}
                  </th>
                  <th scope="col" className="py-2 pr-2 text-right">
                    {t("invoice.colTaxable")}
                  </th>
                  <th scope="col" className="py-2 text-right">
                    {t("invoice.colTax")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {/* Goods first, the delivery charge after them, in the page's language. */}
                {[
                  ...v.lines.filter((l) => l.description !== DELIVERY_CHARGE),
                  ...v.lines.filter((l) => l.description === DELIVERY_CHARGE),
                ].map((l, n) => (
                  <tr key={n} className="border-b border-border">
                    <td className="py-2 pr-2">
                      {l.description === DELIVERY_CHARGE
                        ? t("invoice.deliveryCharge")
                        : l.description}
                    </td>
                    <td className="py-2 pr-2">{l.hsn}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{l.qty}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{money(l.taxablePaise)}</td>
                    <td className="py-2 text-right tabular-nums">{money(l.taxPaise)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={4} className="py-2 pr-2 text-right">
                    {t("invoice.total")}
                  </th>
                  <td className="py-2 text-right text-base font-bold tabular-nums">
                    {money(v.totalPaise)}
                  </td>
                </tr>
              </tfoot>
            </table>

            {v.status === "cancelled" ? (
              <Alert variant="error">{t("invoice.cancelledInvoice")}</Alert>
            ) : null}
            {/* PLACEHOLDER [VERIFY - CA]: tax_mode 'placeholder_no_gst'. */}
            <p className="text-sm font-medium">{t("invoice.provisional")}</p>
          </Card>
        </article>
      ))}
    </>
  );
}

export default function InvoicePage({ params }: { params: Params }) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-6 pb-8 sm:pt-8 print:max-w-none print:px-0 print:pt-0">
      <Suspense fallback={<Skeleton className="h-[48rem] w-full" />}>
        <InvoiceBody params={params} />
      </Suspense>
    </div>
  );
}
