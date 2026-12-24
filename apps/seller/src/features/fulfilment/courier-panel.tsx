import { Alert, Button, Card, formatDateTime } from "@korza/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { advanceCourier, fetchCourier } from "./courier-api";
import { PanelError, PanelLoading } from "./panel-state";

const KNOWN = [
  "booked",
  "pickup_scheduled",
  "picked_up",
  "in_transit",
  "out_for_delivery",
  "delivery_attempt_failed",
  "delivered",
  "rto_initiated",
  "rto_in_transit",
  "rto_delivered",
  "lost",
  "damaged",
  "delayed",
  "pickup_missed",
];

/** The read behind this panel; the order page waits for it too, so the panel does not push the items down when it lands. */
export function useCourierQuery(shipmentId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["courier", shipmentId],
    queryFn: () => fetchCourier(shipmentId),
    enabled,
    refetchInterval: 15_000,
    retry: false,
  });
}

/** The courier waybill of a COURIER shipment: the system books after "packed"; the seller prints the label and watches. A tester can move it on ("Advance now", dev only). */
export function CourierPanel({
  shipmentId,
  mode,
}: {
  shipmentId: string;
  mode: string | null | undefined;
}) {
  const t = useTranslations("fulfilment");
  // Event times in the app's own locale ("19 Dec 2026, 12:06 pm"), not the browser default (it printed "12/19/2026, 12:06:23 PM").
  const dateLocale = useLocale() === "hi" ? "hi" : "en";
  const qc = useQueryClient();
  const enabled = mode === "COURIER";
  const q = useCourierQuery(shipmentId, enabled);
  const advance = useMutation({
    mutationFn: (assume: "reattempt" | "return" | null) => advanceCourier(shipmentId, assume),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["courier", shipmentId] });
      void qc.invalidateQueries({ queryKey: ["seller-order", shipmentId] });
    },
  });
  const [failed, setFailed] = useState(false);
  if (!enabled) return null;
  if (q.isPending) return <PanelLoading />;
  if (q.isError) {
    // a failed read says so with Try again instead of hiding the card (wave 1 T7)
    if (q.error.message === "not_found") return null;
    return (
      <PanelError
        title={t("courierError")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  }
  const d = q.data;
  const a = d.awb;
  const label = (s: string) => t(`courier.status.${KNOWN.includes(s) ? s : "unknown"}` as never);
  const waiting = d.ndr?.status === "open";

  const run = async (assume: "reattempt" | "return" | null) => {
    setFailed(false);
    try {
      await advance.mutateAsync(assume);
    } catch {
      setFailed(true);
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-lg font-semibold">{t("courier.title")}</h2>
      {!a ? (
        <p>{t("courier.willBook")}</p>
      ) : (
        <>
          <p>{t("courier.now", { status: label(a.status) })}</p>
          <p className="text-sm text-muted-foreground">
            {t("courier.waybill", { code: a.code, courier: a.courier_name })}
          </p>
          {a.weight_g ? (
            <p className="text-sm text-muted-foreground">
              {t("courier.weight", { grams: a.weight_g })}
            </p>
          ) : null}
          <Link
            to="/labels/$shipmentId"
            params={{ shipmentId }}
            className="inline-flex min-h-12 items-center text-primary underline"
          >
            {t("courier.printLabel")}
          </Link>
          {waiting ? <Alert variant="info">{t("courier.waitingCustomer")}</Alert> : null}
          {a.status === "rto_initiated" || a.status === "rto_in_transit" ? (
            <Alert variant="info">{t("courier.returning")}</Alert>
          ) : null}
        </>
      )}
      {failed ? <Alert variant="error">{t("courier.advanceFailed")}</Alert> : null}
      {d.can_advance ? (
        <div className="space-y-2 rounded-md border border-dashed border-border p-3">
          <p className="text-sm font-medium">{t("courier.testTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("courier.testHint")}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="lg"
              disabled={advance.isPending}
              onClick={() => void run(null)}
            >
              {t("courier.advanceNow")}
            </Button>
            {waiting ? (
              <>
                <Button
                  variant="outline"
                  size="lg"
                  disabled={advance.isPending}
                  onClick={() => void run("reattempt")}
                >
                  {t("courier.assumeReattempt")}
                </Button>
                <Button
                  variant="outline"
                  size="lg"
                  disabled={advance.isPending}
                  onClick={() => void run("return")}
                >
                  {t("courier.assumeReturn")}
                </Button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
      {d.events.length > 0 ? (
        <ol className="space-y-1 text-sm">
          {d.events.map((e, i) => (
            <li key={`${e.status}-${e.at}-${i}`}>
              {label(e.status)}{" "}
              <span className="text-muted-foreground">· {formatDateTime(e.at, dateLocale)}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </Card>
  );
}
