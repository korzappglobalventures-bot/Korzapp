import { getMessages, isLocale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { addressLines, BackLink, Card, formatDate, Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { localePath } from "../../../../../../../features/catalog/paths";
import { stateName } from "../../../../../../../features/checkout/india-states";
import { getReturnCreditNote } from "../../../../../../../features/credit-note/api";
import { PrintButton } from "../../../../../../../features/orders/print-button";
import { isUuid } from "../../../../../../../features/returns/core";
import { wave3T } from "../../../../../../../features/wave3/wave3-t";
import { withSignIn } from "../../../../../../../lib/auth-guard";

type Params = Promise<{ locale: string; id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: wave3T(locale)("creditNote.heading"), robots: { index: false } };
}

/**
 * The credit note of a refunded return, in the same printable layout as the invoice (browser print / "Save as PDF"). The seller is named
 * as prominently as Korzapp. Every tax amount is the provisional zero of C-25 / C-27 and the page says so ([VERIFY - CA]).
 */
async function Body({ params }: { params: Params }) {
  const { locale, id } = await params;
  if (!isLocale(locale) || !isUuid(id)) notFound();
  const t = wave3T(locale);
  const money = (p: number) => formatPaise(p, locale);
  const brand = getMessages(locale, ["common"]).common.brand;
  const data = await withSignIn(locale, `/account/returns/${id}/credit-note`, () =>
    getReturnCreditNote(id),
  );
  if (!data) notFound();
  const cn = data.creditNote;
  const back = localePath(locale, `/account/returns/${id}`);

  return (
    <>
      <div
        data-print="hide"
        className="flex flex-wrap items-center justify-between gap-3 print:hidden"
      >
        <BackLink asChild>
          <Link href={back}>{t("creditNote.back")}</Link>
        </BackLink>
        {cn ? <PrintButton label={t("creditNote.print")} /> : null}
      </div>
      {cn ? (
        <article
          aria-labelledby="cn-h"
          className="flex flex-col gap-4 break-inside-avoid print:gap-3"
        >
          <Card className="flex flex-col gap-4 p-5 print:border-0 print:p-0 print:shadow-none">
            <header className="flex flex-col gap-3">
              <h1 id="cn-h" className="text-2xl font-bold">
                {t("creditNote.heading")}
              </h1>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="text-sm text-muted-foreground">{t("creditNote.soldBy")}</p>
                  <p className="text-xl font-bold">{cn.sellerLegalName}</p>
                  <p>
                    {t("creditNote.gstin")}: <span className="font-semibold">{cn.sellerTaxId}</span>
                  </p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">{t("creditNote.marketplace")}</p>
                  <p className="text-xl font-bold">{brand}</p>
                </div>
              </div>
              <p className="text-sm">{t("creditNote.platformRole")}</p>
            </header>
            <div className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              <div>{t("creditNote.number", { number: cn.number })}</div>
              <div>{t("creditNote.issuedOn", { date: formatDate(cn.issuedAt, locale) })}</div>
              <div>
                {t("creditNote.againstInvoice", {
                  invoice: cn.invoiceNumber,
                  date: formatDate(cn.invoiceIssuedAt, locale),
                })}
              </div>
              <div>
                {t("creditNote.returnRef", { code: data.shortCode, orderNo: data.orderNo })}
              </div>
              <div>
                {t("creditNote.placeOfSupply", {
                  state: `${stateName(cn.placeOfSupplyState, locale)} (${cn.placeOfSupplyState})`,
                })}
              </div>
            </div>
            <section aria-label={t("creditNote.billTo")} className="text-sm">
              <p className="font-medium">{t("creditNote.billTo")}</p>
              {addressLines(
                {
                  name: cn.billTo.name,
                  city: cn.billTo.city,
                  state: cn.billTo.stateCode ? stateName(cn.billTo.stateCode, locale) : "",
                  pincode: cn.billTo.pincode,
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
                    {t("creditNote.colItem")}
                  </th>
                  <th scope="col" className="py-2 pr-2 text-right">
                    {t("creditNote.colQty")}
                  </th>
                  <th scope="col" className="py-2 text-right">
                    {t("creditNote.colRefund")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {cn.lines.map((l, n) => (
                  <tr key={n} className="border-b border-border">
                    <td className="py-2 pr-2">{l.title}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{l.qty}</td>
                    <td className="py-2 text-right tabular-nums">{money(l.refundPaise)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={2} className="py-2 pr-2 text-right">
                    {t("creditNote.total")}
                  </th>
                  <td className="py-2 text-right text-base font-bold tabular-nums">
                    {money(cn.totalPaise)}
                  </td>
                </tr>
              </tfoot>
            </table>
            {/* PLACEHOLDER [VERIFY - CA]: tax_mode 'placeholder_no_gst'. */}
            <p className="text-sm font-medium">{t("creditNote.provisional")}</p>
          </Card>
        </article>
      ) : (
        <p>{t("creditNote.none")}</p>
      )}
    </>
  );
}

export default function CreditNotePage({ params }: { params: Params }) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-6 pb-8 sm:pt-8 print:max-w-none print:px-0 print:pt-0">
      <Suspense fallback={<Skeleton className="h-[40rem] w-full" />}>
        <Body params={params} />
      </Suspense>
    </div>
  );
}
