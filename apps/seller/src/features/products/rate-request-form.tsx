import { bpsToPercentText, formatPaise, percentTextToBps, quoteCommission } from "@korza/shared";
import { Alert, Button, Card, Field, inputClassName } from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useAgentOnly } from "../auth/seller-role";
import { shouldQuote } from "./commission";
import { useCommissionQuote } from "./hooks";
import {
  formatDay,
  mapRateRequestError,
  pendingRequestFor,
  REASON_MAX,
  REASON_MIN,
  type RateRequestErrorKey,
} from "./rate-requests";
import {
  useRateRequests,
  useRequestRateChange,
  useWithdrawRateRequest,
} from "./rate-requests-hooks";

const textareaClass = `${inputClassName} h-auto min-h-24 py-2 leading-relaxed`;

/**
 * "Ask for a lower rate" on a live or paused listing. Only a lower rate than the current one can be sent; a person at Korza decides.
 * Shows nothing until the current rate is known, and nothing to a delivery-agent-only person (no call).
 * If the product already has an open request, that is shown (with Withdraw) instead of the form.
 */
export function RateRequestSection({
  productId,
  pricePaise,
}: {
  productId: string;
  /** The lowest selling price the panel already uses. */
  pricePaise: number;
}) {
  const t = useTranslations("sellerCommission");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const { agentOnly, ready } = useAgentOnly();
  const enabled = ready && !agentOnly;
  const quoteQ = useCommissionQuote(
    { productId, categoryId: null, pricePaise },
    enabled && shouldQuote({ pricePaise, productId }),
  );
  const listQ = useRateRequests(enabled);
  const submit = useRequestRateChange();
  const withdraw = useWithdrawRateRequest();
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<RateRequestErrorKey | null>(null);

  if (!enabled || !quoteQ.data || quoteQ.isError) return null;
  const current = quoteQ.data;
  const open = listQ.data ? pendingRequestFor(listQ.data.items, productId) : undefined;
  const errorText = (k: RateRequestErrorKey) => t(`requestErrors.${k}`);

  if (open) {
    return (
      <Card className="space-y-2 p-4" role="status">
        <h2 className="text-base font-semibold">{t("request.openTitle")}</h2>
        <p className="text-sm">
          {t("request.openBody", {
            proposed: bpsToPercentText(open.proposed_bps),
            current: bpsToPercentText(open.current_bps),
            date: formatDay(open.created_at, locale),
          })}
        </p>
        {open.reason ? (
          <p className="text-sm text-muted-foreground">
            {t("request.yourReason", { reason: open.reason })}
          </p>
        ) : null}
        {withdraw.isError ? (
          <Alert variant="error">{errorText(mapRateRequestError(withdraw.error))}</Alert>
        ) : null}
        <Button
          variant="outline"
          disabled={withdraw.isPending}
          onClick={() => withdraw.mutate(open.id)}
        >
          {t("request.withdraw")}
        </Button>
      </Card>
    );
  }

  const trimmed = text.trim();
  const bps = trimmed === "" ? null : percentTextToBps(trimmed);
  const notPercent = trimmed !== "" && bps === null;
  const notLower = bps !== null && bps >= current.rate_bps;
  const reasonText = reason.trim();
  const reasonOk = reasonText.length >= REASON_MIN && reasonText.length <= REASON_MAX;
  const valid = bps !== null && !notLower && reasonOk;
  const after =
    bps !== null && !notLower
      ? quoteCommission({ pricePaise, bps, mode: current.rounding }).takeHomePaise
      : null;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!valid || bps === null) return;
    submit.mutate(
      { productId, bps, reason: reasonText },
      {
        onSuccess: () => {
          setText("");
          setReason("");
        },
        onError: (err) => setError(mapRateRequestError(err)),
      },
    );
  };

  const rateError = notPercent
    ? t("request.notPercent")
    : notLower
      ? t("request.notLower", { current: bpsToPercentText(current.rate_bps) })
      : undefined;

  return (
    <Card className="p-4">
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{t("request.title")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("request.hint", { current: bpsToPercentText(current.rate_bps) })}
          </p>
        </div>
        {error ? <Alert variant="error">{errorText(error)}</Alert> : null}
        <Field label={t("request.rateLabel")} hint={t("request.rateHint")} error={rateError}>
          {(p) => (
            <input
              {...p}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              className={inputClassName}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          )}
        </Field>
        <div aria-live="polite" className="text-sm text-muted-foreground">
          {after !== null ? (
            <p>
              {t("request.estimate", {
                rate: bpsToPercentText(bps as number),
                after: formatPaise(after, locale),
                before: formatPaise(current.take_home_paise, locale),
              })}
            </p>
          ) : null}
        </div>
        <Field
          label={t("request.reasonLabel")}
          hint={t("request.reasonHint", { min: REASON_MIN, max: REASON_MAX })}
        >
          {(p) => (
            <textarea
              {...p}
              className={textareaClass}
              maxLength={REASON_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
        <Button type="submit" disabled={!valid || submit.isPending}>
          {t("request.send")}
        </Button>
      </form>
    </Card>
  );
}
