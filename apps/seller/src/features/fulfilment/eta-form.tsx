import { Alert, Button, Field, inputClassName, formatDateTime } from "@korza/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { clearEta, fetchEta, setEta } from "./eta-api";

const MAX_WINDOW_MS = 12 * 60 * 60 * 1000;

/** Both fields are `datetime-local` values (the phone's own time). Valid: both set, to after from, at most 12 hours wide. */
export function etaWindowValid(from: string, to: string): boolean {
  if (!from || !to) return false;
  const f = new Date(from).getTime();
  const t = new Date(to).getTime();
  return Number.isFinite(f) && Number.isFinite(t) && t > f && t - f <= MAX_WINDOW_MS;
}

/** Expected delivery window for a SELF drop that is out for delivery (migration 0236). The shop's own estimate, never a promise. */
export function DeliveryEtaForm({ shipmentId }: { shipmentId: string }) {
  const t = useTranslations("wave3Seller");
  const locale = useLocale();
  const qc = useQueryClient();
  const key = ["seller-delivery-eta", shipmentId];
  const q = useQuery({ queryKey: key, queryFn: () => fetchEta(shipmentId), retry: false });
  const save = useMutation({
    mutationFn: setEta,
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
  const clear = useMutation({
    mutationFn: clearEta,
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  if (q.isPending || q.isError) return null;
  const valid = etaWindowValid(from, to);
  const fmt = (iso: string) => formatDateTime(iso, locale === "hi" ? "hi" : "en");

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    save.mutate(
      {
        shipmentId,
        from: new Date(from).toISOString(),
        to: new Date(to).toISOString(),
        idempotencyKey: crypto.randomUUID(),
      },
      {
        onSuccess: () => {
          setFrom("");
          setTo("");
        },
      },
    );
  };

  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-lg border border-border p-3" noValidate>
      <div className="space-y-1">
        <h3 className="font-semibold">{t("eta.title")}</h3>
        <p className="text-sm text-muted-foreground">{t("eta.hint")}</p>
      </div>
      {save.isError || clear.isError ? <Alert variant="error">{t("eta.error")}</Alert> : null}
      {q.data ? (
        <p className="text-sm font-medium">
          {t("eta.current", { from: fmt(q.data.from), to: fmt(q.data.to) })}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{t("eta.none")}</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("eta.from")}>
          {(p) => (
            <input
              {...p}
              type="datetime-local"
              className={inputClassName}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("eta.to")} error={from && to && !valid ? t("eta.invalid") : undefined}>
          {(p) => (
            <input
              {...p}
              type="datetime-local"
              className={inputClassName}
              value={to}
              min={from || undefined}
              onChange={(e) => setTo(e.target.value)}
            />
          )}
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!valid || save.isPending}>
          {t("eta.save")}
        </Button>
        {q.data ? (
          <Button
            type="button"
            variant="outline"
            disabled={clear.isPending}
            onClick={() => clear.mutate({ shipmentId, idempotencyKey: crypto.randomUUID() })}
          >
            {t("eta.clear")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
