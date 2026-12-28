import {
  Alert,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  Field,
  Skeleton,
  Textarea,
} from "@korza/ui";
import { useDoneToast } from "../shell/done-toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { REASON_MAX, REASON_MIN } from "./filters";
import {
  cancelRiderPickup,
  fetchRiderPickup,
  mapRiderPickupError,
  requestRiderPickup,
  type RiderPickupAttempt,
  type RiderPickupErrorKey,
} from "./rider-pickup-api";
import { useWhen } from "./returns-view";

const STATUSES = [
  "requested",
  "booked",
  "assigned",
  "picked_up",
  "delivered",
  "cancelled",
  "failed",
];
const FAILURES = [
  "unserviceable",
  "no_rider",
  "price_changed",
  "provider_error",
  "timeout",
  "rejected",
];

const money = (p: number | null | undefined) =>
  p == null
    ? null
    : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(p / 100);

/**
 * The rider pickup of a HYPERLOCAL return, for staff: every attempt, its stage, the rider's first name, the recorded partner charge (only for people who may see it),
 * and the two actions (ask for a rider, cancel). The partner charge is only recorded; nothing here posts money. The seller's pickup code still ends the return.
 * Shows nothing when there is no rider history and none can be asked for (the usual case while the rider chain is off).
 */
export function RiderPickupSection({ returnId }: { returnId: string }) {
  const t = useTranslations("adminReturns");
  const when = useWhen();
  const qc = useQueryClient();
  const done = useDoneToast();
  const key = ["admin-return-rider", returnId] as const;
  const q = useQuery({ queryKey: key, queryFn: () => fetchRiderPickup(returnId), retry: false });
  const [flow, setFlow] = useState<"request" | "cancel" | null>(null);
  const [reason, setReason] = useState("");
  const [showReasonError, setShowReasonError] = useState(false);
  const [error, setError] = useState<RiderPickupErrorKey | null>(null);
  const [saved, setSaved] = useState<"requested" | "cancelled" | null>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ["admin-return-detail", returnId] });
  };
  const request = useMutation<void, Error, void>({
    mutationFn: () => requestRiderPickup(returnId),
    onSuccess: () => done("returns.riderRequested"),
    onSettled: refresh,
  });
  const cancel = useMutation<void, Error, string>({
    mutationFn: (r) => cancelRiderPickup(returnId, r),
    onSuccess: () => done("returns.riderCancelled"),
    onSettled: refresh,
  });
  const busy = request.isPending || cancel.isPending;

  if (q.isPending) return <Skeleton className="h-16 w-full" />;
  // A failed read must not break the return page: say so quietly and leave the rest alone.
  if (q.isError)
    return <p className="text-sm text-muted-foreground">{t("riderPickup.loadError")}</p>;
  const d = q.data;
  const live = d.summary.pickup;
  if (d.attempts.length === 0 && !d.summary.can_request) return null;

  const close = () => {
    setFlow(null);
    setReason("");
    setShowReasonError(false);
  };
  const doRequest = async () => {
    close();
    setError(null);
    setSaved(null);
    try {
      await request.mutateAsync();
      setSaved("requested");
    } catch (e) {
      setError(mapRiderPickupError(e));
    }
  };
  const doCancel = async () => {
    const r = reason.trim();
    if (r.length < REASON_MIN) return setShowReasonError(true);
    close();
    setError(null);
    setSaved(null);
    try {
      await cancel.mutateAsync(r);
      setSaved("cancelled");
    } catch (e) {
      setError(mapRiderPickupError(e));
    }
  };

  const failure = (c: string) =>
    FAILURES.includes(c) ? t(`riderPickup.failure.${c}` as never) : c;
  const row = (a: RiderPickupAttempt) => {
    const fare = money(a.final_fare_paise ?? a.fare_paise);
    return (
      <li key={a.attempt}>
        <Card className="space-y-1 p-3 text-sm">
          <p className="font-medium">
            {t("riderPickup.attempt", { n: a.attempt })} ·{" "}
            {STATUSES.includes(a.status) ? t(`riderPickup.status.${a.status}` as never) : a.status}
            {a.failure_code ? ` (${failure(a.failure_code)})` : ""}
          </p>
          {a.rider_label ? <p>{t("riderPickup.rider", { name: a.rider_label })}</p> : null}
          {a.provider ? <p className="text-muted-foreground">{a.provider}</p> : null}
          {fare ? (
            <p className="tabular-nums">{t("riderPickup.charge", { amount: fare })}</p>
          ) : null}
          {a.cancel_requested ? (
            <p>
              {a.cancel_reason
                ? t("riderPickup.cancelAskedWhy", { reason: a.cancel_reason })
                : t("riderPickup.cancelAsked")}
            </p>
          ) : null}
          <p className="text-muted-foreground tabular-nums">{when(a.created_at)}</p>
        </Card>
      </li>
    );
  };
  const link =
    live?.tracking_url && live.tracking_url.startsWith("https://") ? live.tracking_url : null;

  return (
    <section aria-labelledby="rider-pickup-title" className="space-y-2">
      <h2 id="rider-pickup-title" className="text-sm font-semibold text-muted-foreground">
        {t("riderPickup.heading")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("riderPickup.intro")}</p>
      {d.stuck ? (
        <Alert variant="info">
          <p className="font-medium">{t("riderPickup.stuck.heading")}</p>
          <p>
            {(t as unknown as (k: string, v: { minutes: number }) => string)(
              `riderPickup.stuck.reason.${d.stuck.reason}`,
              { minutes: d.stuck.minutes },
            )}
          </p>
        </Alert>
      ) : null}
      {saved ? <Alert variant="success">{t(`riderPickup.saved.${saved}` as never)}</Alert> : null}
      {error ? <Alert variant="error">{t(`riderPickup.errors.${error}` as never)}</Alert> : null}
      {d.attempts.length > 0 ? (
        <ol className="space-y-2">{d.attempts.map(row)}</ol>
      ) : (
        <p className="text-sm text-muted-foreground">{t("riderPickup.none")}</p>
      )}
      {d.attempts.some((a) => a.fare_paise != null || a.final_fare_paise != null) ? (
        <p className="text-xs text-muted-foreground">{t("riderPickup.chargeNote")}</p>
      ) : null}
      {link ? (
        <a className="text-sm underline" href={link} target="_blank" rel="noreferrer noopener">
          {t("riderPickup.track")}
        </a>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {d.summary.can_request ? (
          <Button disabled={busy} onClick={() => setFlow("request")}>
            {t("riderPickup.request")}
          </Button>
        ) : null}
        {live?.can_cancel ? (
          <Button variant="outline" disabled={busy} onClick={() => setFlow("cancel")}>
            {t("riderPickup.cancel")}
          </Button>
        ) : null}
      </div>

      <AlertDialog open={flow === "request"} onOpenChange={(next) => !next && close()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("riderPickup.requestTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("riderPickup.requestBody", { n: d.summary.attempts + 1 })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void doRequest()}>
              {t("riderPickup.requestConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={flow === "cancel"} onOpenChange={(next) => !next && close()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("riderPickup.cancelTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("riderPickup.cancelBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <Field
            label={t("actions.reasonLabel")}
            hint={t("actions.reasonHint", { min: REASON_MIN, max: REASON_MAX })}
            error={showReasonError ? t("actions.reasonRequired", { min: REASON_MIN }) : undefined}
            required
          >
            {(c) => (
              <Textarea
                {...c}
                value={reason}
                maxLength={REASON_MAX}
                onChange={(e) => {
                  setReason(e.target.value);
                  setShowReasonError(false);
                }}
              />
            )}
          </Field>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("riderPickup.keep")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={(e) => {
                e.preventDefault();
                void doCancel();
              }}
            >
              {t("riderPickup.cancelConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
