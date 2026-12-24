import {
  Alert,
  Button,
  Card,
  Field,
  FileInput,
  FormMessage,
  buttonVariants,
  focusFirstInvalid,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useRef, useState, type FormEvent } from "react";
import { PanelError, PanelLoading } from "./panel-state";
import { useTranslations } from "use-intl";
import { ImageError } from "../products/product-image";
import { useSellerId } from "../products/hooks";
import { mapFulfilmentError, type FulfilmentErrorKey } from "./errors";
import { useActions, usePackProof, useStep } from "./hooks";
import type { Step } from "./api";
import { DeliveryConfirm } from "./delivery-confirm";
import { DeliveryEtaForm } from "./eta-form";

/** Steps after the seller accepted: production (made to order), pack photo, packed, dispatch, and the invoice. The server decides what is allowed. */
export function FulfilmentPanel({ shipmentId }: { shipmentId: string }) {
  const t = useTranslations("fulfilment");
  const q = useActions(shipmentId);
  const step = useStep(shipmentId);
  const proof = usePackProof(shipmentId);
  const sellerId = useSellerId();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<FulfilmentErrorKey | "fileMissing" | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  if (q.isPending) return <PanelLoading />;
  if (q.isError) {
    // nothing to show for this order yet; any other failure says so, with Try again (wave 1 T7)
    if (q.error.message === "not_found") return null;
    return (
      <PanelError
        title={t("panelError")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  }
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
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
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

  // The card is named for the task of the moment (orders-8), not "Pack and send" at every stage.
  const heading = a.delivery?.confirmed_at
    ? t("headings.done")
    : a.status === "ready_for_pickup"
      ? t("headings.handOver")
      : ["out_for_delivery", "delivery_failed"].includes(a.status)
        ? t("headings.deliver")
        : t("title");
  // The step of the moment is the screen's large action: full width and 56 px on a phone (DESIGN 2.2, orders-7).
  const stepButton = "sm:w-auto";
  const dispatchLabel =
    a.delivery_mode === "PICKUP" ? t("steps.readyForPickup") : t("steps.outForDelivery");
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-lg font-semibold">{heading}</h2>
      {/* Rider and courier orders: the booking card below carries the one sentence about who books the partner. */}
      {a.status === "packed" &&
      !a.dispatch_supported &&
      a.delivery_mode !== "HYPERLOCAL" &&
      a.delivery_mode !== "COURIER" ? (
        <Alert variant="info">{t("modeNotSupported")}</Alert>
      ) : null}
      {a.status === "out_for_delivery" ? (
        <Alert variant="success">{t("outForDelivery")}</Alert>
      ) : null}
      {a.status === "out_for_delivery" && a.delivery_mode === "SELF" ? (
        <DeliveryEtaForm shipmentId={shipmentId} />
      ) : null}
      {a.status === "ready_for_pickup" ? (
        <Alert variant="success">{t("readyForPickup")}</Alert>
      ) : null}
      <DeliveryConfirm shipmentId={shipmentId} a={a} />

      {a.next.includes("add_pack_proof") ? (
        <form ref={formRef} onSubmit={(e) => void upload(e)} noValidate className="space-y-2">
          <Field
            label={t("proof.label")}
            hint={a.has_pack_proof ? t("proof.added") : t("proof.hint")}
            error={error === "fileMissing" ? t("errors.fileMissing") : undefined}
          >
            {(control) => (
              <FileInput
                {...control}
                size="lg"
                buttonLabel={t("proof.choose")}
                noFileLabel={t("proof.noFile")}
                fileName={file?.name ?? ""}
                accept="image/*"
                capture="environment"
                onFilesChange={(files) => {
                  setFile(files[0] ?? null);
                  setError(null);
                }}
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

      {/* The result of a step or an upload sits right above the step buttons (wave 1 T1). */}
      <FormMessage tone="error">
        {error && error !== "fileMissing" ? t(`errors.${error}` as never) : null}
      </FormMessage>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {a.next.includes("start_production") ? (
          <Button
            size="xl"
            block
            className={stepButton}
            disabled={busy}
            onClick={() => void run("start_production")}
          >
            {t("steps.startProduction")}
          </Button>
        ) : null}
        {a.next.includes("mark_ready") ? (
          <Button
            size="xl"
            block
            className={stepButton}
            disabled={busy}
            onClick={() => void run("mark_ready")}
          >
            {t("steps.markReady")}
          </Button>
        ) : null}
        {a.next.includes("mark_packed") ? (
          <Button
            size="xl"
            block
            className={stepButton}
            disabled={busy || !a.has_pack_proof}
            onClick={() => void run("mark_packed")}
          >
            {t("steps.markPacked")}
          </Button>
        ) : null}
        {a.next.includes("dispatch") ? (
          <Button
            size="xl"
            block
            className={stepButton}
            disabled={busy}
            onClick={() => void run("dispatch")}
          >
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
