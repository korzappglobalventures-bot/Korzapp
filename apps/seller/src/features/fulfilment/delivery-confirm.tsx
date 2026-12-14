import { Alert, Button, Field, Input } from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { ImageError } from "../products/product-image";
import { useSellerId } from "../products/hooks";
import { uploadDeliveryPhoto, type GpsFix } from "./api";
import { mapFulfilmentError, type FulfilmentErrorKey } from "./errors";
import { useConfirmDelivery, useReportFailed, useRetryDelivery } from "./hooks";
import type { ShipmentActions } from "./schema";

const GPS_TIMEOUT_MS = 8000;

/** The phone's position, or null when the seller says no, the device has none, or it takes too long. A missing fix never blocks a delivery. */
export function currentPosition(): Promise<GpsFix | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({
          lat: p.coords.latitude,
          lng: p.coords.longitude,
          accuracy_m: Math.max(0, Math.round(p.coords.accuracy)),
        }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: GPS_TIMEOUT_MS, maximumAge: 30_000 },
    );
  });
}

function fmt(iso: string, locale: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleString(locale === "hi" ? "hi-IN" : "en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

/**
 * Delivery step of a SELF or PICKUP shipment (migration 0071): type the customer's 6-digit code at the door, report a failed attempt, retry,
 * and see the proof once it is recorded. The server compares the code and counts attempts; this screen never sees the code.
 */
export function DeliveryConfirm({ shipmentId, a }: { shipmentId: string; a: ShipmentActions }) {
  const t = useTranslations("fulfilment");
  const locale = useLocale();
  const confirm = useConfirmDelivery(shipmentId);
  const failed = useReportFailed(shipmentId);
  const retry = useRetryDelivery(shipmentId);
  const [code, setCode] = useState("");
  const [handedTo, setHandedTo] = useState("");
  const [reason, setReason] = useState("");
  const [reporting, setReporting] = useState(false);
  const [codeError, setCodeError] = useState(false);
  const [reasonError, setReasonError] = useState(false);
  const [outcome, setOutcome] = useState<"invalid" | "locked" | "noGps" | null>(null);
  const [error, setError] = useState<FulfilmentErrorKey | null>(null);
  const [locating, setLocating] = useState(false);
  const sellerId = useSellerId();
  const [photo, setPhoto] = useState<File | null>(null);
  // kept across a wrong code, so the photo is uploaded once
  const [photoPath, setPhotoPath] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const pickup = a.delivery_mode === "PICKUP";
  const d = a.delivery;
  const busy = confirm.isPending || failed.isPending || retry.isPending || locating || uploading;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setOutcome(null);
    const clean = code.trim();
    const bad = !/^[0-9]{6}$/.test(clean);
    setCodeError(bad);
    if (bad) return;
    let path = photoPath;
    if (photo && !path) {
      setUploading(true);
      try {
        if (!sellerId.data) throw new Error("not_found");
        path = await uploadDeliveryPhoto({ sellerId: sellerId.data, shipmentId, file: photo });
        setPhotoPath(path);
      } catch (err) {
        setUploading(false);
        setError(
          err instanceof ImageError
            ? err.message === "type"
              ? "imageType"
              : "invalid"
            : mapFulfilmentError(err),
        );
        return;
      }
      setUploading(false);
    }
    setLocating(true);
    const gps = await currentPosition();
    setLocating(false);
    try {
      const r = await confirm.mutateAsync({
        code: clean,
        gps,
        handedTo: handedTo.trim() || null,
        capturedAt: new Date().toISOString(),
        photoPath: path,
      });
      if (!r.ok) setOutcome(r.error === "code_locked" ? "locked" : "invalid");
      else {
        setCode("");
        setPhoto(null);
        setPhotoPath(null);
        if (!gps) setOutcome("noGps");
      }
    } catch (err) {
      setError(mapFulfilmentError(err));
    }
  };

  const report = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const r = reason.trim();
    setReasonError(r.length < 3 || r.length > 500);
    if (r.length < 3 || r.length > 500) return;
    try {
      await failed.mutateAsync(r);
      setReporting(false);
      setReason("");
    } catch (err) {
      setError(mapFulfilmentError(err));
    }
  };

  const doRetry = async () => {
    setError(null);
    try {
      await retry.mutateAsync();
    } catch (err) {
      setError(mapFulfilmentError(err));
    }
  };

  return (
    <div className="space-y-3">
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}

      {d?.confirmed_at ? (
        <Alert variant="success">
          <p className="font-medium">{pickup ? t("delivery.pickedUp") : t("delivery.delivered")}</p>
          <p className="text-sm">{t("delivery.at", { when: fmt(d.confirmed_at, locale) })}</p>
          {d.handed_to ? (
            <p className="text-sm">{t("delivery.handedTo", { name: d.handed_to })}</p>
          ) : null}
          <p className="text-sm">{d.gps_recorded ? t("delivery.gpsYes") : t("delivery.gpsNo")}</p>
          <p className="text-sm">{d.has_photo ? t("delivery.photoYes") : t("delivery.photoNo")}</p>
        </Alert>
      ) : null}

      {a.next.includes("confirm_delivery") ? (
        <form onSubmit={(e) => void submit(e)} noValidate className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {pickup ? t("delivery.askPickup") : t("delivery.askDelivery")}
          </p>
          <Field
            label={pickup ? t("delivery.pickupCode") : t("delivery.code")}
            hint={t("delivery.codeHint")}
            required
            {...(codeError ? { error: t("delivery.codeInvalid") } : {})}
          >
            {(control) => (
              <Input
                size="lg"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                {...control}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
            )}
          </Field>
          {!pickup ? (
            <Field label={t("delivery.handedToLabel")} hint={t("delivery.handedToHint")}>
              {(control) => (
                <Input
                  size="lg"
                  maxLength={100}
                  {...control}
                  value={handedTo}
                  onChange={(e) => setHandedTo(e.target.value)}
                />
              )}
            </Field>
          ) : null}
          <Field
            label={t("delivery.photoLabel")}
            hint={photoPath ? t("delivery.photoKept") : t("delivery.photoHint")}
          >
            {(control) => (
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="h-12 w-full rounded-md border border-border bg-background py-2"
                {...control}
                onChange={(e) => {
                  setPhoto(e.target.files?.[0] ?? null);
                  setPhotoPath(null);
                }}
              />
            )}
          </Field>
          {outcome === "invalid" ? (
            <Alert variant="error">
              {t("delivery.wrong", { left: confirm.data?.attempts_left ?? d?.attempts_left ?? 0 })}
            </Alert>
          ) : null}
          {outcome === "locked" || (d?.locked_until && outcome === null) ? (
            <Alert variant="error">
              {t("delivery.locked", {
                when: fmt(confirm.data?.locked_until ?? d?.locked_until ?? "", locale),
              })}
            </Alert>
          ) : null}
          {outcome === "noGps" ? <Alert variant="info">{t("delivery.noGpsNote")}</Alert> : null}
          <Button type="submit" size="lg" disabled={busy}>
            {uploading
              ? t("proof.uploading")
              : locating
                ? t("delivery.locating")
                : confirm.isPending
                  ? t("delivery.confirming")
                  : pickup
                    ? t("delivery.confirmPickup")
                    : t("delivery.confirm")}
          </Button>
        </form>
      ) : null}

      {a.next.includes("report_delivery_failed") ? (
        reporting ? (
          <form onSubmit={(e) => void report(e)} noValidate className="space-y-2">
            <Field
              label={t("delivery.reasonLabel")}
              required
              {...(reasonError ? { error: t("delivery.reasonInvalid") } : {})}
            >
              {(control) => (
                <Input
                  size="lg"
                  maxLength={500}
                  {...control}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              )}
            </Field>
            <div className="flex gap-2">
              <Button type="submit" variant="outline" size="lg" disabled={busy}>
                {t("delivery.reportConfirm")}
              </Button>
              <Button type="button" variant="ghost" size="lg" onClick={() => setReporting(false)}>
                {t("delivery.cancel")}
              </Button>
            </div>
          </form>
        ) : (
          <Button variant="outline" size="lg" disabled={busy} onClick={() => setReporting(true)}>
            {t("delivery.report")}
          </Button>
        )
      ) : null}

      {a.next.includes("retry_delivery") ? (
        <>
          <Alert variant="info">{t("delivery.failedInfo")}</Alert>
          <Button size="lg" disabled={busy} onClick={() => void doRetry()}>
            {t("delivery.retry")}
          </Button>
        </>
      ) : null}
    </div>
  );
}
