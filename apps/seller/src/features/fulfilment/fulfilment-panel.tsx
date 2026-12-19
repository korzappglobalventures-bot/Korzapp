import { Alert, Button, Card, Field, buttonVariants } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { ImageError } from "../products/product-image";
import { useSellerId } from "../products/hooks";
import { mapFulfilmentError, type FulfilmentErrorKey } from "./errors";
import { useActions, usePackProof, useStep } from "./hooks";
import type { Step } from "./api";
import { DeliveryConfirm } from "./delivery-confirm";

/** Steps after the seller accepted: production (made to order), pack photo, packed, dispatch, and the invoice. The server decides what is allowed. */
export function FulfilmentPanel({ shipmentId }: { shipmentId: string }) {
  const t = useTranslations("fulfilment");
  const q = useActions(shipmentId);
  const step = useStep(shipmentId);
  const proof = usePackProof(shipmentId);
  const sellerId = useSellerId();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<FulfilmentErrorKey | "fileMissing" | null>(null);

  if (q.isPending || q.isError) return null; // before acceptance there is nothing to show; errors surface in the order detail
  const a = q.data;
  if (
    !["seller_accepted", "in_production", "ready", "packed"].includes(a.status) &&
    a.next.length === 0 &&
    !a.delivery?.confirmed_at &&
    !a.has_invoice
  ) {
    // later states (out for delivery, ready for pickup, delivered ...) only offer the invoice
    return null;
  }
  const busy = step.isPending || proof.isPending;

  const run = async (s: Step) => {
    setError(null);
    try {
      await step.mutateAsync(s);
    } catch (e) {
      setError(mapFulfilmentError(e));
    }
  };
  const upload = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!file) {
      setError("fileMissing");
      return;
    }
    try {
      if (!sellerId.data) throw new Error("not_found");
      await proof.mutateAsync({ sellerId: sellerId.data, file });
      setFile(null);
    } catch (err) {
      setError(
        err instanceof ImageError
          ? err.message === "type"
            ? "imageType"
            : "invalid"
          : mapFulfilmentError(err),
      );
    }
  };

  const dispatchLabel =
    a.delivery_mode === "PICKUP" ? t("steps.readyForPickup") : t("steps.outForDelivery");
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-lg font-semibold">{t("title")}</h2>
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      {a.status === "packed" && !a.dispatch_supported ? (
        <Alert variant="info">
          {a.delivery_mode === "HYPERLOCAL"
            ? t("riderAuto")
            : a.delivery_mode === "COURIER"
              ? t("courierAuto")
              : t("modeNotSupported")}
        </Alert>
      ) : null}
      {a.status === "out_for_delivery" ? (
        <Alert variant="success">{t("outForDelivery")}</Alert>
      ) : null}
      {a.status === "ready_for_pickup" ? (
        <Alert variant="success">{t("readyForPickup")}</Alert>
      ) : null}
      <DeliveryConfirm shipmentId={shipmentId} a={a} />

      {a.next.includes("add_pack_proof") ? (
        <form onSubmit={(e) => void upload(e)} noValidate className="space-y-2">
          <Field
            label={t("proof.label")}
            hint={a.has_pack_proof ? t("proof.added") : t("proof.hint")}
          >
            {(control) => (
              <input
                type="file"
                accept="image/*"
                className="h-12 w-full rounded-md border border-border bg-background py-2"
                {...control}
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            )}
          </Field>
          <Button type="submit" variant="outline" size="lg" disabled={busy}>
            {proof.isPending
              ? t("proof.uploading")
              : a.has_pack_proof
                ? t("proof.replace")
                : t("proof.upload")}
          </Button>
        </form>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {a.next.includes("start_production") ? (
          <Button size="lg" disabled={busy} onClick={() => void run("start_production")}>
            {t("steps.startProduction")}
          </Button>
        ) : null}
        {a.next.includes("mark_ready") ? (
          <Button size="lg" disabled={busy} onClick={() => void run("mark_ready")}>
            {t("steps.markReady")}
          </Button>
        ) : null}
        {a.next.includes("mark_packed") ? (
          <Button
            size="lg"
            disabled={busy || !a.has_pack_proof}
            onClick={() => void run("mark_packed")}
          >
            {t("steps.markPacked")}
          </Button>
        ) : null}
        {a.next.includes("dispatch") ? (
          <Button size="lg" disabled={busy} onClick={() => void run("dispatch")}>
            {dispatchLabel}
          </Button>
        ) : null}
        {a.has_invoice ? (
          <Link
            to="/invoices/$shipmentId"
            params={{ shipmentId }}
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            {t("invoice.view")}
          </Link>
        ) : null}
      </div>
      {a.next.includes("mark_packed") && !a.has_pack_proof ? (
        <p className="text-sm text-muted-foreground">{t("proof.needed")}</p>
      ) : null}
    </Card>
  );
}
