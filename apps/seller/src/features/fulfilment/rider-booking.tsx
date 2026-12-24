import { Alert, Button, Card, Checkbox, Field, Input, formatDateTime } from "@korza/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { cancelRiderBooking, fetchRiderBooking, type RiderBookingData } from "./rider-api";
import { PanelError, PanelLoading } from "./panel-state";

const KNOWN = [
  "requested",
  "booked",
  "assigned",
  "picked_up",
  "out_for_delivery",
  "delivered",
  "cancelled",
  "failed",
];

/** The read behind this panel; the order page waits for it too, so the panel does not push the items down when it lands. */
export function useRiderBookingQuery(shipmentId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["rider-booking", shipmentId],
    queryFn: () => fetchRiderBooking(shipmentId),
    enabled,
    refetchInterval: 15_000,
    retry: false,
  });
}

/** The rider booking of a HYPERLOCAL shipment: the system books after "packed"; the seller can only watch, or cancel while no rider has the parcel. */
export function RiderBooking({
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
  const enabled = mode === "HYPERLOCAL";
  const q = useRiderBookingQuery(shipmentId, enabled);
  const cancel = useMutation<RiderBookingData, Error, { reason: string; rebook: boolean }>({
    mutationFn: (v) => cancelRiderBooking(shipmentId, v.reason, v.rebook),
    onSuccess: (d) => qc.setQueryData(["rider-booking", shipmentId], d),
  });
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [rebook, setRebook] = useState(true);
  const [error, setError] = useState<"reason" | "failed" | null>(null);
  if (!enabled) return null;
  if (q.isPending) return <PanelLoading />;
  if (q.isError) {
    // a failed read says so with Try again instead of hiding the card (wave 1 T7)
    if (q.error.message === "not_found") return null;
    return (
      <PanelError
        title={t("riderError")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  }
  const d = q.data;
  const b = d.booking;
  const label = (s: string) => t(`rider.status.${KNOWN.includes(s) ? s : "unknown"}` as never);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (reason.trim().length < 1) return setError("reason");
    try {
      await cancel.mutateAsync({ reason: reason.trim(), rebook });
      setOpen(false);
      setReason("");
    } catch {
      setError("failed");
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-lg font-semibold">{t("rider.title")}</h2>
      {!b ? (
        <p>{d.status === "partner_unavailable" ? t("rider.unavailable") : t("rider.willBook")}</p>
      ) : (
        <>
          <p>{t("rider.now", { status: label(b.status) })}</p>
          {b.rider_label ? (
            <p className="text-sm text-muted-foreground">
              {t("rider.rider", { name: b.rider_label })}
            </p>
          ) : null}
          {b.tracking_url?.startsWith("https://") ? (
            <a
              href={b.tracking_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-12 items-center text-primary underline"
            >
              {t("rider.link")}
            </a>
          ) : null}
          {b.cancel_requested ? <Alert variant="info">{t("rider.cancelRequested")}</Alert> : null}
          {(b.status === "failed" || d.status === "partner_unavailable") && !b.cancel_requested ? (
            <Alert variant="info">{t("rider.unavailable")}</Alert>
          ) : null}
        </>
      )}
      {error ? <Alert variant="error">{t(`rider.errors.${error}` as never)}</Alert> : null}
      {b?.can_cancel ? (
        open ? (
          <form onSubmit={(e) => void submit(e)} noValidate className="space-y-2">
            <Field label={t("rider.reasonLabel")}>
              {(control) => (
                <Input
                  size="lg"
                  maxLength={300}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  {...control}
                />
              )}
            </Field>
            <Checkbox
              label={t("rider.rebook")}
              checked={rebook}
              onChange={(e) => setRebook(e.target.checked)}
            />
            <div className="flex gap-2">
              <Button type="submit" variant="destructive" size="lg" disabled={cancel.isPending}>
                {t("rider.confirmCancel")}
              </Button>
              <Button type="button" variant="outline" size="lg" onClick={() => setOpen(false)}>
                {t("rider.keep")}
              </Button>
            </div>
          </form>
        ) : (
          <Button variant="outline" size="lg" onClick={() => setOpen(true)}>
            {t("rider.cancel")}
          </Button>
        )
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
