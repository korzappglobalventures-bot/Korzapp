import {
  Button,
  Card,
  ErrorState,
  NotFoundState,
  Skeleton,
  addressLines,
  buttonVariants,
  useDelayed,
} from "@korza/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { fetchCourierLabel } from "./courier-api";

/** /labels/$shipmentId: the shipping label of a courier parcel, printable. The mock prints it from data; a real courier's label is a file. */
export function CourierLabelView({ shipmentId }: { shipmentId: string }) {
  const t = useTranslations("fulfilment");
  const q = useQuery({
    queryKey: ["courier-label", shipmentId],
    queryFn: () => fetchCourierLabel(shipmentId),
    retry: false,
  });
  const showSkeleton = useDelayed(q.isPending);
  const heading = <h1 className="sr-only">{t("courier.label.title")}</h1>;
  if (q.isError)
    return (
      <>
        {heading}
        {q.error.message === "not_found" ? (
          <NotFoundState
            title={t("courier.label.notFound")}
            back={
              <Link
                to="/orders/$shipmentId"
                params={{ shipmentId }}
                className={buttonVariants({ variant: "outline", size: "lg" })}
              >
                {t("courier.label.back")}
              </Link>
            }
          />
        ) : (
          <ErrorState
            title={t("courier.label.loadError")}
            hint={t("errorHint")}
            retryLabel={t("retry")}
            onRetry={() => void q.refetch()}
            retrying={q.isFetching}
          />
        )}
      </>
    );
  if (q.isPending)
    return (
      <>
        {heading}
        {showSkeleton ? <Skeleton className="h-64 w-full" aria-busy="true" /> : null}
      </>
    );
  const l = q.data;
  // Named parts in reading order (wave 1 T10): never Object.values of a jsonb snapshot.
  const fromLines = addressLines(
    { ...(l.from.address ?? {}), pincode: l.from.address?.["pincode"] ?? l.from.pincode },
    { includeName: false, includePhone: false },
  );
  const toLines = addressLines(l.to, { includeName: false, includePhone: false });
  const payment = ["PREPAID", "COD"].includes(l.payment.toUpperCase())
    ? t(`courier.label.payment.${l.payment.toUpperCase()}` as never)
    : t("courier.label.payment.other");
  return (
    <>
      {heading}
      <Card className="space-y-4 p-4 print:border-0 print:shadow-none">
        <div className="flex items-center justify-between">
          <p className="text-2xl font-bold tracking-widest">{l.awb_code}</p>
          <p className="text-sm">{l.courier_name}</p>
        </div>
        {l.order_no != null ? (
          <p className="text-lg font-semibold">
            {t("courier.label.order", { no: String(l.order_no) })}
          </p>
        ) : null}
        <p className="text-sm text-muted-foreground">{t("courier.label.testOnly")}</p>
        <section aria-label={t("courier.label.to")} className="space-y-1">
          <h2 className="font-semibold">{t("courier.label.to")}</h2>
          <p className="font-medium">{l.to.name}</p>
          {toLines.map((line, i) => (
            <p
              key={i}
              className={line.endsWith(l.to.pincode ?? "\u0000") ? "text-xl font-bold" : ""}
            >
              {line}
            </p>
          ))}
          <p>{l.to.phone}</p>
        </section>
        <section aria-label={t("courier.label.from")} className="space-y-1">
          <h2 className="font-semibold">{t("courier.label.from")}</h2>
          <p className="font-medium">{l.from.shop}</p>
          {fromLines.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </section>
        <p className="text-sm">
          {t("courier.label.summary", {
            items: l.items,
            grams: l.weight_g ?? 0,
            payment,
          })}
        </p>
        <Button size="lg" data-print="hide" onClick={() => window.print()}>
          {t("courier.label.print")}
        </Button>
      </Card>
    </>
  );
}
