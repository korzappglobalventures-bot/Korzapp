import {
  Alert,
  Button,
  CodeKeypad,
  ErrorState,
  Field,
  FormMessage,
  NotFoundState,
  Skeleton,
  StatusChip,
  Textarea,
  buttonVariants,
  focusFirstInvalid,
  formatDateTime,
  formatSlot,
  useDelayed,
  useOnlineStatus,
} from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { codLine } from "../orders/cod";
import { OrdersApiError } from "../orders/api";
import { useOrdersLocale, useSellerOrder, useShipmentStatusLabel } from "../orders/hooks";
import { currentPosition } from "../fulfilment/delivery-confirm";
import { mapFulfilmentError, type FulfilmentErrorKey } from "../fulfilment/errors";
import { DELIVERY_FAILED_KINDS, type DeliveryFailedKind } from "../fulfilment/api";
import {
  useActions,
  useConfirmDelivery,
  useReportFailed,
  useRetryDelivery,
  useStep,
} from "../fulfilment/hooks";
import { CODE_DIGITS, REASON_MAX, REASON_MIN } from "./model";

/** The way back to the list, 56 px (delivery mode's action size). */
function BackToList() {
  const t = useTranslations("fulfilment");
  return (
    <Link
      to="/deliveries"
      className={buttonVariants({ variant: "outline", size: "xl", block: true })}
    >
      {t("mode.backToList")}
    </Link>
  );
}

/**
 * One drop in delivery mode (DESIGN 2.3): who and what at the top, the cash to collect in large type, then the one task
 * of the moment in the thumb zone with 56 px buttons: take it out (packed), type the customer's code on the big pad
 * (out for delivery), or try again (failed). "Could not deliver" swaps the pad for the reason form. The server checks
 * the code and counts attempts; this screen never sees the code. The photo and the "received by" name stay on the full
 * order page (a link at the bottom).
 */
export function DropView({ shipmentId }: { shipmentId: string }) {
  const t = useTranslations("fulfilment");
  const ot = useTranslations("orders");
  const locale = useOrdersLocale();
  const label = useShipmentStatusLabel();
  const online = useOnlineStatus();
  const order = useSellerOrder(shipmentId);
  const actions = useActions(shipmentId);
  const step = useStep(shipmentId);
  const confirm = useConfirmDelivery(shipmentId);
  const failed = useReportFailed(shipmentId);
  const retry = useRetryDelivery(shipmentId);
  const showSkeleton = useDelayed(order.isPending || actions.isPending);

  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState(false);
  const [outcome, setOutcome] = useState<"invalid" | "locked" | "noGps" | null>(null);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");
  const [kind, setKind] = useState<DeliveryFailedKind>("customer_unavailable");
  const [reasonError, setReasonError] = useState(false);
  const [error, setError] = useState<FulfilmentErrorKey | null>(null);
  const [locating, setLocating] = useState(false);
  const codeForm = useRef<HTMLFormElement>(null);
  const reportForm = useRef<HTMLFormElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const reportOpener = useRef<HTMLButtonElement>(null);
  const wasReporting = useRef(false);
  // focus follows the swap: into the reason when the form opens, back to "Could not deliver" when it closes
  useEffect(() => {
    if (reporting) reasonInput.current?.focus();
    else if (wasReporting.current) reportOpener.current?.focus();
    wasReporting.current = reporting;
  }, [reporting]);

  if (order.isError || actions.isError) {
    const err = order.error ?? actions.error;
    const notFound =
      (err instanceof OrdersApiError && err.message === "not_found") ||
      err?.message === "not_found";
    return notFound ? (
      <NotFoundState
        headingLevel={1}
        title={t("mode.notFoundTitle")}
        hint={t("mode.notFoundHint")}
        back={<BackToList />}
      />
    ) : (
      <ErrorState
        headingLevel={1}
        title={t("mode.dropError")}
        hint={t("mode.errorHint")}
        retryLabel={t("retry")}
        onRetry={() => {
          void order.refetch();
          void actions.refetch();
        }}
        retrying={order.isFetching || actions.isFetching}
      />
    );
  }
  if (order.isPending || actions.isPending) {
    return (
      <div aria-busy="true" className="space-y-4">
        <h1 className="sr-only">{t("mode.title")}</h1>
        {showSkeleton ? (
          <>
            <Skeleton className="h-24 w-full rounded-2xl" />
            <Skeleton className="h-96 w-full rounded-2xl" />
          </>
        ) : null}
      </div>
    );
  }

  const d = order.data;
  const a = actions.data;
  const del = a.delivery;
  const cash = codLine(d.payment_method, d.cod_amount_paise, a.status);
  const lockedUntil = confirm.data?.locked_until ?? del?.locked_until ?? null;
  const locked = outcome === "locked" || (outcome === null && !!del?.locked_until);
  const busy =
    step.isPending || confirm.isPending || failed.isPending || retry.isPending || locating;
  const canConfirm = a.next.includes("confirm_delivery");
  const errorText = error ? t(`errors.${error}` as never) : null;

  const submitCode = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setOutcome(null);
    const bad = !new RegExp(`^[0-9]{${CODE_DIGITS}}$`).test(code);
    setCodeError(bad);
    if (bad) {
      requestAnimationFrame(() => focusFirstInvalid(codeForm.current));
      return;
    }
    setLocating(true);
    const gps = await currentPosition();
    setLocating(false);
    try {
      const r = await confirm.mutateAsync({
        code,
        gps,
        handedTo: null,
        capturedAt: new Date().toISOString(),
        photoPath: null,
      });
      if (!r.ok) {
        setOutcome(r.error === "code_locked" ? "locked" : "invalid");
        setCode("");
        requestAnimationFrame(() => codeInput.current?.focus());
      } else {
        setCode("");
        if (!gps) setOutcome("noGps");
      }
    } catch (err) {
      setError(mapFulfilmentError(err));
    }
  };

  const submitReport = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const r = reason.trim();
    const bad = r.length < REASON_MIN || r.length > REASON_MAX;
    setReasonError(bad);
    if (bad) {
      requestAnimationFrame(() => focusFirstInvalid(reportForm.current));
      return;
    }
    try {
      await failed.mutateAsync({ reason: r, kind });
      setReporting(false);
      setReason("");
      setKind("customer_unavailable");
    } catch (err) {
      setError(mapFulfilmentError(err));
    }
  };

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(mapFulfilmentError(err));
    }
  };

  const codeMessage = codeError
    ? t("delivery.codeInvalid")
    : outcome === "invalid"
      ? t("delivery.wrong", { left: confirm.data?.attempts_left ?? del?.attempts_left ?? 0 })
      : locked && lockedUntil
        ? t("delivery.locked", { when: formatDateTime(lockedUntil, locale) })
        : undefined;

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="flex flex-col items-start gap-2 sm:flex-row sm:justify-between">
          <h1 className="text-2xl font-semibold [overflow-wrap:anywhere]">
            {ot("seller.orderNo", { no: d.order_no })}
          </h1>
          <StatusChip machine="shipment" status={a.status} label={label(a.status)} />
        </div>
        <p className="text-base">
          {ot("seller.items", { count: d.items.reduce((n, i) => n + i.qty, 0) })}
        </p>
        {d.slot ? (
          <p className="text-base">
            {t("mode.slot", {
              slot:
                (d.slot.label ? `${d.slot.label}, ` : "") +
                (formatSlot(d.slot.day, d.slot.from, d.slot.to, locale) ||
                  `${d.slot.day}, ${d.slot.from}–${d.slot.to}`),
            })}
          </p>
        ) : null}
      </div>

      {cash === "collect" ? (
        <p className="rounded-2xl border-2 border-warning bg-card p-4 text-2xl font-semibold tabular-nums">
          {ot("seller.codToCollect", { amount: formatPaise(d.cod_amount_paise, locale) })}
        </p>
      ) : null}
      {cash === "collect" && d.cancel_fee_cash_paise > 0 ? (
        <p className="text-base text-muted-foreground">
          {ot("seller.feeCashNote", { amount: formatPaise(d.cancel_fee_cash_paise, locale) })}
        </p>
      ) : null}

      {del?.confirmed_at ? (
        <div className="space-y-4">
          <Alert variant="success">
            <p className="text-lg font-semibold">{t("delivery.delivered")}</p>
            <p className="text-base">
              {t("delivery.at", { when: formatDateTime(del.confirmed_at, locale) })}
            </p>
          </Alert>
          {outcome === "noGps" ? <Alert variant="info">{t("delivery.noGpsNote")}</Alert> : null}
          <BackToList />
        </div>
      ) : null}

      {a.next.includes("dispatch") ? (
        <div className="space-y-3">
          <p className="text-base">{t("mode.takeOutHint")}</p>
          <FormMessage tone="error">{errorText}</FormMessage>
          <Button
            size="xl"
            block
            loading={step.isPending}
            disabled={busy || !online}
            onClick={() => void run(() => step.mutateAsync("dispatch"))}
          >
            {step.isPending ? t("mode.takingOut") : t("steps.outForDelivery")}
          </Button>
        </div>
      ) : null}

      {canConfirm && !reporting ? (
        <form ref={codeForm} onSubmit={(e) => void submitCode(e)} noValidate className="space-y-4">
          <p className="text-base">{t("delivery.askDelivery")}</p>
          <Field label={t("delivery.code")} required error={codeMessage}>
            {(control) => (
              <CodeKeypad
                {...control}
                inputRef={codeInput}
                value={code}
                onValueChange={(v) => {
                  setCode(v);
                  setCodeError(false);
                }}
                maxDigits={CODE_DIGITS}
                deleteLabel={t("mode.keyDelete")}
                clearLabel={t("mode.keyClear")}
                disabled={busy || locked}
              />
            )}
          </Field>
          {!online ? <Alert variant="info">{t("mode.offlineCode")}</Alert> : null}
          <FormMessage tone="error">{errorText}</FormMessage>
          <Button
            type="submit"
            size="xl"
            block
            loading={confirm.isPending || locating}
            disabled={busy || locked || !online}
          >
            {locating
              ? t("delivery.locating")
              : confirm.isPending
                ? t("delivery.confirming")
                : t("delivery.confirm")}
          </Button>
        </form>
      ) : null}

      {a.next.includes("report_delivery_failed") ? (
        reporting ? (
          <form
            ref={reportForm}
            onSubmit={(e) => void submitReport(e)}
            noValidate
            className="space-y-3"
          >
            <Field label={t("delivery.kindLabel")} required>
              {(control) => (
                <select
                  {...control}
                  className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as DeliveryFailedKind)}
                >
                  {DELIVERY_FAILED_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(`delivery.kinds.${k}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field
              label={t("delivery.reasonLabel")}
              required
              {...(reasonError ? { error: t("delivery.reasonInvalid") } : {})}
            >
              {(control) => (
                <Textarea
                  ref={reasonInput}
                  rows={3}
                  maxLength={REASON_MAX}
                  {...control}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              )}
            </Field>
            <FormMessage tone="error">{errorText}</FormMessage>
            <div className="flex flex-col gap-3">
              <Button
                type="submit"
                variant="destructive"
                size="xl"
                block
                disabled={busy || !online}
              >
                {failed.isPending ? t("mode.saving") : t("delivery.reportConfirm")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="xl"
                block
                onClick={() => {
                  setReporting(false);
                  setReasonError(false);
                }}
              >
                {t("delivery.cancel")}
              </Button>
            </div>
          </form>
        ) : (
          <Button
            ref={reportOpener}
            variant="outline"
            size="xl"
            block
            disabled={busy}
            onClick={() => {
              setError(null);
              setReporting(true);
            }}
          >
            {t("delivery.report")}
          </Button>
        )
      ) : null}

      {a.next.includes("retry_delivery") ? (
        <div className="space-y-3">
          <Alert variant="info">{t("delivery.failedInfo")}</Alert>
          {!canConfirm ? <FormMessage tone="error">{errorText}</FormMessage> : null}
          <Button
            size="xl"
            block
            loading={retry.isPending}
            disabled={busy || !online}
            onClick={() => void run(() => retry.mutateAsync())}
          >
            {t("delivery.retry")}
          </Button>
        </div>
      ) : null}

      {!del?.confirmed_at &&
      !a.next.some((n) =>
        ["dispatch", "confirm_delivery", "report_delivery_failed", "retry_delivery"].includes(n),
      ) ? (
        <Alert variant="info">{t("mode.nothingToDo")}</Alert>
      ) : null}

      <p className="text-base">
        <Link
          to="/orders/$shipmentId"
          params={{ shipmentId }}
          className="inline-flex min-h-12 items-center font-semibold underline"
        >
          {t("mode.fullOrder")}
        </Link>
      </p>
    </div>
  );
}
