import { formatPaise } from "@korza/shared";
import {
  Button,
  Card,
  ErrorState,
  NotFoundState,
  Skeleton,
  addressLines,
  buttonVariants,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { useInvoice } from "./hooks";

/** /invoices/$shipmentId: the sale invoice of one shipment, printable. GST figures are the placeholder the platform issued (C-25). */
export function InvoiceView({ shipmentId }: { shipmentId: string }) {
  const t = useTranslations("fulfilment");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useInvoice(shipmentId);
  const showSkeleton = useDelayed(q.isPending);

  // the page keeps its one h1 while loading and when the invoice could not be shown
  const heading = <h1 className="sr-only">{t("invoice.title")}</h1>;
  if (q.isError) {
    return (
      <>
        {heading}
        {q.error.message === "not_found" ? (
          <NotFoundState
            title={t("invoice.notFound")}
            hint={t("invoice.notFoundHint")}
            back={
              <Link
                to="/orders/$shipmentId"
                params={{ shipmentId }}
                className={buttonVariants({ variant: "outline", size: "lg" })}
              >
                {t("invoice.back")}
              </Link>
            }
          />
        ) : (
          <ErrorState
            title={t("invoice.loadError")}
            hint={t("errorHint")}
            retryLabel={t("retry")}
            onRetry={() => void q.refetch()}
            retrying={q.isFetching}
          />
        )}
      </>
    );
  }
  if (q.isPending)
    return (
      <>
        {heading}
        {showSkeleton ? <Skeleton className="h-64 w-full" aria-busy="true" /> : null}
      </>
    );

  const v = q.data;
  const money = (n: number) => formatPaise(n, locale);
  // The round-off is signed (0013: the only residual field); formatPaise takes no negative amount.
  const signedMoney = (n: number) => (n < 0 ? `\u2212${money(-n)}` : money(n));
  return (
    <div className="space-y-4">
      <Card className="space-y-4 p-4 print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold">{t("invoice.title")}</h1>
            <p className="text-sm tabular-nums">{t("invoice.number", { number: v.number })}</p>
            <p className="text-sm text-muted-foreground">{formatDateTime(v.issued_at, locale)}</p>
          </div>
          {v.status === "cancelled" ? (
            <span className="rounded-full border border-destructive px-3 py-1 text-sm">
              {t("invoice.cancelled")}
            </span>
          ) : null}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-sm font-medium">{t("invoice.soldBy")}</p>
            <p>{v.seller.legal_name}</p>
            {v.seller.tax_id ? (
              <p className="text-sm">{t("invoice.taxId", { id: v.seller.tax_id })}</p>
            ) : null}
            {/* Named address parts in reading order, never Object.values of the snapshot (wave 1 T10). */}
            {addressLines(
              {
                ...(v.seller.address ?? {}),
                pincode: v.seller.address?.["pincode"] ?? v.seller.pincode,
              },
              { includeName: false, includePhone: false },
            ).map((l, i) => (
              <p key={i} className="text-sm">
                {l}
              </p>
            ))}
          </div>
          <div>
            <p className="text-sm font-medium">{t("invoice.soldTo")}</p>
            {addressLines(v.customer, { includePhone: false }).map((l, i) => (
              <p key={i} className="text-sm">
                {l}
              </p>
            ))}
          </div>
        </div>
        <table className="w-full text-sm">
          <caption className="sr-only">{t("invoice.linesLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="py-2 font-medium">
                {t("invoice.item")}
              </th>
              <th scope="col" className="py-2 font-medium">
                {t("invoice.hsn")}
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                {t("invoice.qty")}
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                {t("invoice.amount")}
              </th>
            </tr>
          </thead>
          <tbody>
            {v.lines.map((l, i) => (
              <tr key={i} className="border-b border-border last:border-0">
                <td className="py-2">{l.description}</td>
                <td className="py-2 tabular-nums">{l.hsn}</td>
                <td className="py-2 text-right tabular-nums">{l.qty}</td>
                <td className="py-2 text-right tabular-nums">{money(l.taxable_paise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="ml-auto max-w-xs space-y-1 text-sm">
          <div className="flex justify-between">
            <dt>{t("invoice.taxable")}</dt>
            <dd className="tabular-nums">{money(v.taxable_paise)}</dd>
          </div>
          {v.cgst_paise > 0 ? (
            <div className="flex justify-between">
              <dt>CGST</dt>
              <dd className="tabular-nums">{money(v.cgst_paise)}</dd>
            </div>
          ) : null}
          {v.sgst_paise > 0 ? (
            <div className="flex justify-between">
              <dt>SGST</dt>
              <dd className="tabular-nums">{money(v.sgst_paise)}</dd>
            </div>
          ) : null}
          {v.igst_paise > 0 ? (
            <div className="flex justify-between">
              <dt>IGST</dt>
              <dd className="tabular-nums">{money(v.igst_paise)}</dd>
            </div>
          ) : null}
          {v.round_off_paise !== 0 ? (
            <div className="flex justify-between">
              <dt>{t("invoice.roundOff")}</dt>
              <dd className="tabular-nums">{signedMoney(v.round_off_paise)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between border-t border-border pt-1 text-base font-semibold">
            <dt>{t("invoice.total")}</dt>
            <dd className="tabular-nums">{money(v.total_paise)}</dd>
          </div>
        </dl>
        <p className="text-xs text-muted-foreground">{t("invoice.placeholderNote")}</p>
      </Card>
      <Button size="lg" data-print="hide" onClick={() => window.print()}>
        {t("invoice.print")}
      </Button>
    </div>
  );
}
