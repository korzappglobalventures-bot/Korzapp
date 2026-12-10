import { Alert, Button, Field, Input } from "@korza/ui";
import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { useTranslations } from "use-intl";
import { OrdersApiError } from "./api";
import { useAcceptShipment, useRejectShipment } from "./hooks";
import { REJECT_REASON_MAX } from "./schema";

type Done = "accepted" | "rejected" | null;

/**
 * Accept / Reject for a shipment awaiting the seller (status `confirmed`). Accept is one tap.
 * Reject is two steps: the first tap opens an inline form that asks for the reason (stock-out or
 * capacity), the second confirms. The server (migration 0038) re-checks everything; this is UX only.
 * The component stays mounted after success so the result message is not lost when the status
 * changes and the buttons go away.
 */
export function ShipmentActions({ shipmentId, status }: { shipmentId: string; status: string }) {
  const t = useTranslations("orders");
  const accept = useAcceptShipment(shipmentId);
  const reject = useRejectShipment(shipmentId);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState(false);
  const [done, setDone] = useState<Done>(null);

  const rejectButton = useRef<HTMLButtonElement>(null);
  const reasonInput = useRef<HTMLInputElement>(null);
  const resultBox = useRef<HTMLDivElement>(null);
  const wasRejecting = useRef(false);

  // focus: into the reason field when the form opens, back to the Reject button when it closes
  useEffect(() => {
    if (rejecting) reasonInput.current?.focus();
    else if (wasRejecting.current) rejectButton.current?.focus();
    wasRejecting.current = rejecting;
  }, [rejecting]);

  // focus: the success message takes focus (the buttons that had it are gone)
  useEffect(() => {
    if (done) resultBox.current?.focus();
  }, [done]);

  if (done) {
    return (
      <div ref={resultBox} tabIndex={-1} className="outline-none">
        <Alert variant="success">
          {done === "accepted" ? t("seller.actions.accepted") : t("seller.actions.rejected")}
        </Alert>
      </div>
    );
  }
  if (status !== "confirmed") return null;

  const busy = accept.isPending || reject.isPending;
  const error = accept.error ?? reject.error;

  function message(err: unknown): string {
    const code = err instanceof OrdersApiError ? err.message : "";
    switch (code) {
      case "not_found":
        return t("seller.actions.errorNotFound");
      case "invalid_state":
        return t("seller.actions.errorInvalidState");
      case "invalid_input":
        return t("seller.actions.errorInvalidInput");
      case "not_authenticated":
        return t("seller.actions.errorSignedOut");
      default:
        return t("seller.actions.errorGeneric");
    }
  }

  function onAccept() {
    reject.reset();
    accept.mutate(undefined, { onSuccess: () => setDone("accepted") });
  }

  function onRejectSubmit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const trimmed = reason.trim();
    if (trimmed.length === 0) {
      setReasonError(true);
      reasonInput.current?.focus();
      return;
    }
    setReasonError(false);
    accept.reset();
    reject.mutate(trimmed, { onSuccess: () => setDone("rejected") });
  }

  function closeReject() {
    reject.reset();
    setReasonError(false);
    setReason("");
    setRejecting(false);
  }

  return (
    <section aria-labelledby="shipment-actions-heading" className="space-y-3">
      <h2 id="shipment-actions-heading" className="text-lg font-semibold">
        {t("seller.actions.heading")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("seller.actions.hint")}</p>

      {error ? <Alert variant="error">{message(error)}</Alert> : null}

      {rejecting ? (
        <form
          onSubmit={onRejectSubmit}
          noValidate
          className="space-y-3 rounded-xl border border-border bg-card p-4"
        >
          <Field
            label={t("seller.actions.reasonLabel")}
            hint={t("seller.actions.reasonHint", { max: REJECT_REASON_MAX })}
            error={reasonError ? t("seller.actions.reasonRequired") : undefined}
            required
          >
            {(control) => (
              <Input
                {...control}
                ref={reasonInput}
                size="lg"
                value={reason}
                maxLength={REJECT_REASON_MAX}
                onChange={(e) => setReason(e.target.value)}
                disabled={busy}
              />
            )}
          </Field>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" variant="destructive" size="lg" block loading={reject.isPending}>
              {reject.isPending ? t("seller.actions.rejecting") : t("seller.actions.confirmReject")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="lg"
              block
              onClick={closeReject}
              disabled={busy}
            >
              {t("seller.actions.cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <Button
            size="xl"
            block
            loading={accept.isPending}
            onClick={onAccept}
            disabled={reject.isPending}
          >
            {accept.isPending ? t("seller.actions.accepting") : t("seller.actions.accept")}
          </Button>
          <Button
            ref={rejectButton}
            variant="secondary"
            size="lg"
            block
            disabled={busy}
            onClick={() => {
              accept.reset();
              setRejecting(true);
            }}
          >
            {t("seller.actions.reject")}
          </Button>
        </div>
      )}
    </section>
  );
}
