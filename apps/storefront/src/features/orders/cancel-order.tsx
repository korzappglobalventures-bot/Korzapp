"use client";

import { Button, Card, Field, cn, inputClassName } from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useState } from "react";
import { ActionMessage } from "../cart/action-message";
import type { CancelOrderState } from "./action-types";
import { cancelOrder } from "./actions";

const MAX_REASON = 200; // mirrors api.cancel_my_order; the RPC is the authority

const KNOWN_CODES = [
  "not_found",
  "not_authenticated",
  "invalid_input",
  "cancel_fee_not_accepted",
  "invalid_state",
];
const errorKey = (code: string) =>
  KNOWN_CODES.includes(code) ? `cancel.errors.${code}` : "cancel.errors.generic";

/**
 * "Cancel order" with an inline confirmation (no modal, no timer, no guilt copy: DESIGN 6.1).
 * Rendered only when the server says `can_cancel`. Opening the confirmation moves focus to its
 * heading; "Keep order" returns focus to the button that opened it. A successful cancel redirects
 * to the order page, which shows the cancelled state and a success message.
 */
export function CancelOrder({
  locale,
  orderId,
  prepaid = false,
  afterAccept = false,
  feePaise = 0,
}: {
  locale: string;
  orderId: string;
  /** Paid online: the confirmation says the amount paid will be refunded. */
  prepaid?: boolean;
  /** The seller has accepted already (0294): the cancel goes through the after-accept path. */
  afterAccept?: boolean;
  /** The repeat-cancellation fee this cancel would cost, in paise (0 = none). Shown before the customer confirms. */
  feePaise?: number;
}) {
  const t = useTranslations("orders");
  const [open, setOpen] = useState(false);
  const [state, submit, pending] = useActionState<CancelOrderState, FormData>(cancelOrder, {
    status: "idle",
  });
  const openerRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) headingRef.current?.focus();
    else if (wasOpen.current) openerRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (!open) {
    return (
      <div>
        <Button ref={openerRef} variant="outline" onClick={() => setOpen(true)}>
          {t("cancel.button")}
        </Button>
      </div>
    );
  }

  return (
    <Card className="p-4">
      <form action={submit} className="flex flex-col gap-4" aria-labelledby="cancel-heading">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="order" value={orderId} />
        {afterAccept ? <input type="hidden" name="afterAccept" value="1" /> : null}
        {afterAccept ? <input type="hidden" name="fee" value={feePaise} /> : null}
        <div className="flex flex-col gap-1">
          <h2
            id="cancel-heading"
            ref={headingRef}
            tabIndex={-1}
            className="text-lg font-semibold outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            {t("cancel.heading")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {afterAccept
              ? t("cancel.bodyAccepted")
              : prepaid
                ? t("cancel.bodyPaid")
                : t("cancel.body")}
          </p>
          {afterAccept && feePaise > 0 ? (
            <p className="text-sm font-medium">
              {t(prepaid ? "cancel.feeNoticePaid" : "cancel.feeNotice", {
                amount: formatPaise(feePaise, locale === "hi" ? "hi" : "en"),
              })}
            </p>
          ) : null}
        </div>

        <Field label={t("cancel.reasonLabel")} hint={t("cancel.reasonHint", { max: MAX_REASON })}>
          {(control) => (
            <textarea
              {...control}
              name="reason"
              rows={3}
              maxLength={MAX_REASON}
              autoComplete="off"
              className={cn(inputClassName, "h-auto min-h-24 py-2")}
            />
          )}
        </Field>

        {state.status === "error" ? (
          <ActionMessage key={state.seq} variant="error">
            {t(errorKey(state.code))}
          </ActionMessage>
        ) : null}
        <p className="sr-only" role="status">
          {pending ? t("cancel.cancelling") : ""}
        </p>

        <div className="flex flex-wrap gap-3">
          <Button type="submit" variant="destructive" loading={pending}>
            {pending
              ? t("cancel.cancelling")
              : afterAccept && feePaise > 0
                ? t("cancel.confirmWithFee", {
                    amount: formatPaise(feePaise, locale === "hi" ? "hi" : "en"),
                  })
                : t("cancel.confirm")}
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => setOpen(false)}>
            {t("cancel.keep")}
          </Button>
        </div>
      </form>
    </Card>
  );
}
