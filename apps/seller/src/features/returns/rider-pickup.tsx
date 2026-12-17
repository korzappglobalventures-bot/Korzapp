import { Alert, Button, Card, Field, Textarea } from "@korza/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import * as api from "./api";
import { mapReturnsError, type ReturnsErrorKey } from "./errors";

/** A rider collects the parcel from the customer (HYPERLOCAL returns, migration 0194). Shown only when the database says a pickup exists or can be asked for.
 *  The return itself is never moved by the rider: the return code (or staff) still completes it. */
export function RiderPickupPanel({ returnId }: { returnId: string }) {
  const t = useTranslations("sellerReturns");
  const qc = useQueryClient();
  const [error, setError] = useState<ReturnsErrorKey | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const q = useQuery({
    queryKey: ["seller-returns", "rider", returnId],
    queryFn: () => api.fetchRiderPickup(returnId),
    retry: false,
    refetchInterval: 15_000,
  });
  const done = () => qc.invalidateQueries({ queryKey: ["seller-returns", "rider", returnId] });
  const request = useMutation({
    mutationFn: () => api.requestRiderPickup(returnId),
    onSuccess: done,
  });
  const cancel = useMutation({
    mutationFn: (r: string) => api.cancelRiderPickup({ returnId, reason: r }),
    onSuccess: done,
  });
  const d = q.data;
  // not a rider return, or the switch is off and nothing exists: show nothing
  if (!d || (!d.pickup && !d.can_request)) return null;
  const p = d.pickup;

  const ask = async () => {
    setError(null);
    try {
      await request.mutateAsync();
    } catch (err) {
      setError(mapReturnsError(err));
    }
  };
  const send = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const r = reason.trim();
    if (r.length < 3 || r.length > 300) return setError("invalid");
    try {
      await cancel.mutateAsync(r);
      setCancelling(false);
      setReason("");
    } catch (err) {
      setError(mapReturnsError(err));
    }
  };

  return (
    <Card className="space-y-2 p-4" aria-labelledby="rider-pickup-title">
      <h2 id="rider-pickup-title" className="text-base font-semibold">
        {t("riderPickup.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("riderPickup.intro")}</p>
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      {p ? (
        <div className="space-y-1 text-sm">
          <p className="font-medium">{t(`riderPickup.status.${p.status}` as never)}</p>
          {p.rider_label ? <p>{t("riderPickup.rider", { name: p.rider_label })}</p> : null}
          {p.tracking_url ? (
            <p>
              <a
                className="underline"
                href={p.tracking_url}
                target="_blank"
                rel="noreferrer noopener"
              >
                {t("riderPickup.track")}
              </a>
            </p>
          ) : null}
          {p.cancel_requested ? <p>{t("riderPickup.cancelAsked")}</p> : null}
          <p className="text-muted-foreground">{t("riderPickup.tries", { n: d.attempts })}</p>
        </div>
      ) : null}
      {d.can_request ? (
        <Button type="button" onClick={() => void ask()} disabled={request.isPending}>
          {t("riderPickup.request")}
        </Button>
      ) : null}
      {p?.can_cancel && !cancelling ? (
        <Button type="button" variant="secondary" onClick={() => setCancelling(true)}>
          {t("riderPickup.cancel")}
        </Button>
      ) : null}
      {cancelling ? (
        <form onSubmit={(e) => void send(e)} className="space-y-2">
          <Field label={t("riderPickup.cancelReason")}>
            {(control) => (
              <Textarea
                rows={3}
                maxLength={300}
                {...control}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button type="submit" disabled={cancel.isPending}>
              {t("riderPickup.confirmCancel")}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setCancelling(false)}>
              {t("riderPickup.keep")}
            </Button>
          </div>
        </form>
      ) : null}
    </Card>
  );
}
