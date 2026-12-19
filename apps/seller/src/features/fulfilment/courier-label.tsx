import { Button, Card, EmptyState, Skeleton, useDelayed } from "@korza/ui";
import { useQuery } from "@tanstack/react-query";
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
        <EmptyState role="alert" title={t("courier.label.notFound")} />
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
  const from = l.from.address as Record<string, unknown> | null | undefined;
  const fromLines = from
    ? Object.values(from)
        .filter((x) => typeof x === "string" && x)
        .map(String)
    : [];
  return (
    <>
      {heading}
      <Card className="space-y-4 p-4 print:border-0 print:shadow-none">
        <div className="flex items-center justify-between">
          <p className="text-2xl font-bold tracking-widest">{l.awb_code}</p>
          <p className="text-sm">{l.courier_name}</p>
        </div>
        <p className="text-sm text-muted-foreground">{t("courier.label.testOnly")}</p>
        <section aria-label={t("courier.label.to")} className="space-y-1">
          <h2 className="font-semibold">{t("courier.label.to")}</h2>
          <p>{l.to.name}</p>
          <p>{[l.to.line1, l.to.line2, l.to.city].filter(Boolean).join(", ")}</p>
          <p className="text-xl font-bold">{l.to.pincode}</p>
          <p>{l.to.phone}</p>
        </section>
        <section aria-label={t("courier.label.from")} className="space-y-1">
          <h2 className="font-semibold">{t("courier.label.from")}</h2>
          <p>{l.from.shop}</p>
          {fromLines.length > 0 ? <p>{fromLines.join(", ")}</p> : null}
          <p>{l.from.pincode}</p>
        </section>
        <p className="text-sm">
          {t("courier.label.summary", {
            items: l.items,
            grams: l.weight_g ?? 0,
            payment: l.payment,
          })}
        </p>
        <Button size="lg" className="print:hidden" onClick={() => window.print()}>
          {t("courier.label.print")}
        </Button>
      </Card>
    </>
  );
}
